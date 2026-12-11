/**
 * Bàn chăm khách: MÁY CHỦ GỬI TIN NGAY khi người duyệt bấm Gửi (anh Tùng chọn "Làm cả 2" trên popup 11/12/2026 09:45).
 * Trước: AI (phiên CSKH) thức theo lịch mới gửi, mất ~1 phút mỗi lệnh. Nay máy chủ gửi qua Pancake trong vài giây.
 * Người vẫn duyệt từng tin: chỉ chạy sau khi có quyết định send / edit_send do người bấm trên trang.
 *
 * Không gửi (để AI xử lý như cũ) khi: thẻ không phải hội thoại inbox máy chủ kéo từ Pancake, page chưa có khóa,
 * ngoài giờ 7h–22h (luật không nhắn khách ban đêm), thẻ mẫu, hoặc Pancake báo lỗi.
 * Sale đã trả lời khách sau câu khách hỏi: KHÔNG gửi, đóng thẻ, ghi kết quả "loi: sale đã trả lời".
 *
 * API Pancake (developer.pancake.biz, đọc 11/12): tải ảnh POST /pages/{page}/upload_contents (multipart, ảnh ≤ 500 KB) → id;
 * gửi POST /pages/{page}/conversations/{cid}/messages {action:"reply_inbox", message} hoặc {content_ids} (KHÔNG gửi cả hai
 * trong một lệnh); gắn thẻ POST .../conversations/{cid}/tags {action:"add", tag_id}, danh sách thẻ GET /pages/{page}/tags.
 */
import { db } from "./supabase";
import { pageTokens, type PageKhoa } from "./cskh/pancake-chat";
import { tinChoThe, type TinThe } from "./cham-khach-keo";

const BASE = "https://pages.fm/api/public_api/v1";
const ANH_TOI_DA = 480 * 1024;

/** Giờ Việt Nam (0–23). */
export function gioVN(now: number): number {
  return new Date(now + 7 * 3600_000).getUTCHours();
}

/** Lý do không gửi ngay được (để AI gửi), hoặc null nếu gửi được. Hàm thuần. */
export function lyDoKhongGui(the: { id: string; du_lieu: Record<string, unknown> }, coKhoa: boolean, now: number): string | null {
  if (the.id.startsWith("mau-")) return "thẻ mẫu";
  if (the.du_lieu?.nguon_tin !== "pancake") return "thẻ không phải tin inbox máy chủ kéo từ Pancake";
  if (!the.du_lieu?.page_id || !the.du_lieu?.conversation_id) return "thẻ thiếu mã page / hội thoại";
  if (!coKhoa) return "page chưa có khóa trên máy chủ";
  const h = gioVN(now);
  if (h < 7 || h >= 22) return "ngoài giờ 7h–22h, sáng mai AI gửi";
  return null;
}

/** Sale đã nhắn khách sau câu khách hỏi (bỏ qua sticker / like). Hàm thuần. */
export function saleDaTraLoi(tin: TinThe[], customerAt: string): boolean {
  const hoi = Date.parse(customerAt);
  if (Number.isNaN(hoi)) return false;
  const that = [...tin].filter((t) => !t.cam_xuc).sort((a, b) => a.luc - b.luc);
  const cuoi = that[that.length - 1];
  return !!cuoi && cuoi.who === "shop" && !cuoi.qc && cuoi.luc > hoi;
}

/**
 * Khách nhắn thêm (tin thật, không tính sticker / like) sau tin cuối mà câu soạn đã dựa vào: câu đang duyệt đã cũ. Hàm thuần.
 * Mốc = soan_cho (tin cuối lúc AI soạn), không có thì pk_tin_cuoi (tin cuối máy chủ thấy), rồi customer_at.
 * Máy chủ kéo tin mới vào thẻ đang chờ thì pk_tin_cuoi đổi mà câu soạn chưa đổi, nên phải so với soan_cho.
 */
export function khachNhanThem(tin: TinThe[], duLieu: Record<string, unknown>): boolean {
  const moc = Date.parse(String(duLieu.soan_cho ?? duLieu.pk_tin_cuoi ?? duLieu.customer_at ?? ""));
  if (Number.isNaN(moc)) return false;
  return tin.some((t) => t.who === "khach" && !t.cam_xuc && t.luc > moc + 1000);
}

async function goi(p: PageKhoa, duong: string, init: RequestInit = {}, hanMs = 10_000): Promise<any> {
  const res = await fetch(`${BASE}/pages/${encodeURIComponent(p.id)}${duong}${duong.includes("?") ? "&" : "?"}page_access_token=${encodeURIComponent(p.khoa)}`, {
    ...init,
    headers: { Accept: "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(hanMs),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body?.success === false) throw new Error(`Pancake ${res.status}: ${String(body?.message ?? body?.error ?? "lỗi").slice(0, 160)}`);
  return body;
}

/** Tải một ảnh lên page, trả content id. Ảnh quá 480 KB thì thu nhỏ về JPEG 1280 px. */
async function taiAnh(p: PageKhoa, url: string): Promise<string> {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`không tải được ảnh (${r.status})`);
  let buf: Buffer = Buffer.from(await r.arrayBuffer());
  let kieu = r.headers.get("content-type") ?? "image/jpeg";
  if (buf.length > ANH_TOI_DA || !/jpe?g|png/i.test(kieu)) {
    const sharp = (await import("sharp")).default;
    for (const w of [1280, 1000, 800]) {
      buf = await sharp(buf).rotate().resize({ width: w, height: w, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      if (buf.length <= ANH_TOI_DA) break;
    }
    kieu = "image/jpeg";
  }
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array(buf)], { type: kieu }), kieu === "image/png" ? "anh.png" : "anh.jpg");
  const body = await goi(p, "/upload_contents", { method: "POST", body: fd });
  const id = String(body?.id ?? body?.content_id ?? "");
  if (!id) throw new Error("Pancake không trả mã ảnh");
  return id;
}

const theCache = new Map<string, { at: number; tags: Array<{ id: string; text: string }> }>();
async function ganThe(p: PageKhoa, cid: string, ten: string): Promise<boolean> {
  let c = theCache.get(p.id);
  if (!c || Date.now() - c.at > 3600_000) {
    const b = await goi(p, "/tags");
    c = { at: Date.now(), tags: ((b?.tags ?? []) as any[]).map((t) => ({ id: String(t?.id ?? ""), text: String(t?.text ?? "") })) };
    theCache.set(p.id, c);
  }
  const t = c.tags.find((x) => x.text.trim().toLowerCase() === ten.trim().toLowerCase());
  if (!t) return false;
  await goi(p, `/conversations/${encodeURIComponent(cid)}/tags`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add", tag_id: t.id }) });
  return true;
}

/** Giữ lệnh trước khi gửi: đánh dấu đang xử lý để AI không gửi trùng trong lúc máy chủ gửi. Trả false nếu đã có bên khác giữ. */
async function giuLenh(qdId: number): Promise<boolean> {
  const { data, error } = await db().from("cham_khach_quyet_dinh").update({ xu_ly_luc: new Date().toISOString(), ket_qua: "dang_gui_may_chu" }).eq("id", qdId).is("xu_ly_luc", null).select("id");
  if (error) throw error;
  return !!data?.length;
}
/** Trả lệnh lại cho AI (máy chủ không gửi được, chưa có gì tới khách). */
async function traLenh(qdId: number, lyDo: string) {
  // Ghi lý do vào ket_qua (xu_ly_luc vẫn trống nên AI vẫn thấy lệnh): để biết vì sao máy chủ không gửi được.
  await db().from("cham_khach_quyet_dinh").update({ xu_ly_luc: null, ket_qua: `may_chu_chua_gui: ${lyDo}`.slice(0, 300) }).eq("id", qdId).eq("ket_qua", "dang_gui_may_chu");
}
/** Ghi kết quả cuối cho lệnh máy chủ đang giữ; gửi được thì thẻ thành Đã gửi. */
async function xongLenh(qdId: number, theId: string, ketQua: string, daGui: boolean) {
  const now = new Date().toISOString();
  await db().from("cham_khach_quyet_dinh").update({ xu_ly_luc: now, ket_qua: ketQua.slice(0, 300) }).eq("id", qdId);
  if (daGui) await db().from("cham_khach_the").update({ trang_thai: "da_gui", cap_nhat: now }).eq("id", theId).eq("trang_thai", "duyet");
}

/** Thẻ đã duyệt mà câu đã cũ: đưa về chờ, cần soạn, và xóa dấu "đã xem" để lượt kéo sau đọc lại tin mới vào thẻ. */
async function moLaiDeSoan(theId: string, page: string, cid: string) {
  const { data: t } = await db().from("cham_khach_the").select("rev, du_lieu").eq("id", theId).maybeSingle();
  if (t) {
    const du = { ...((t.du_lieu ?? {}) as Record<string, unknown>), cho_soan: true, pk_tin_cuoi: null };
    await db().from("cham_khach_the").update({ trang_thai: "cho", rev: Number(t.rev ?? 0) + 1, du_lieu: du, cap_nhat: new Date().toISOString() }).eq("id", theId).eq("trang_thai", "duyet");
  }
  const { data: kv } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "trang_thai").maybeSingle();
  const tt = (kv?.du_lieu ?? {}) as Record<string, any>;
  if (tt.da_xem && `${page}|${cid}` in tt.da_xem) {
    const daXem = { ...tt.da_xem };
    delete daXem[`${page}|${cid}`];
    await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...tt, da_xem: daXem }, cap_nhat: new Date().toISOString() });
  }
}

export type KetQuaGui = { gui: "da_gui"; ghi_chu?: string } | { gui: "sale_da_tra_loi" } | { gui: "khach_nhan_them" } | { gui: "de_ai"; ly_do: string };

/**
 * Gửi ngay một quyết định send / edit_send vừa ghi. Không ném lỗi: lỗi thì trả `de_ai` và để nguyên quyết định cho AI.
 */
/**
 * Bước 1 (chạy ngay trong lượt bấm): kiểm gửi ngay được không và GIỮ lệnh để AI không gửi trùng.
 * Trả null nếu máy chủ sẽ gửi (gọi guiNgay ở chế độ nền), hoặc lý do để AI gửi.
 */
export async function nhanGuiNgay(qdId: number, the: { id: string; du_lieu: Record<string, unknown> }, now = Date.now()): Promise<string | null> {
  const p = pageTokens().find((x) => x.id === String(the.du_lieu?.page_id ?? ""));
  const ly = lyDoKhongGui(the, !!p, now);
  if (ly) return ly;
  try {
    return (await giuLenh(qdId)) ? null : "lệnh đã có bên khác xử lý";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Bước 2 (chạy nền sau khi trang đã nhận trả lời): gửi lệnh đã giữ ở bước 1. Không ném lỗi. */
export async function guiNgay(qdId: number, the: { id: string; du_lieu: Record<string, unknown> }, text: string, images: string[]): Promise<KetQuaGui> {
  const p = pageTokens().find((x) => x.id === String(the.du_lieu?.page_id ?? ""));
  if (!p) {
    await traLenh(qdId, "page chưa có khóa");
    return { gui: "de_ai", ly_do: "page chưa có khóa" };
  }
  const cid = String(the.du_lieu.conversation_id);
  let daGuiAnh = false;
  try {
    // Sale đã trả lời trên Pancake sau câu khách hỏi thì không gửi chồng.
    const mb = await goi(p, `/conversations/${encodeURIComponent(cid)}/messages`);
    const tin = ((mb?.messages ?? []) as any[]).map((m) => tinChoThe(m, p.id)).filter((t): t is TinThe => !!t);
    if (saleDaTraLoi(tin, String(the.du_lieu.customer_at ?? ""))) {
      await xongLenh(qdId, the.id, "loi: sale đã trả lời trên Pancake, máy chủ không gửi", false);
      await db().from("cham_khach_the").update({ trang_thai: "dong", cap_nhat: new Date().toISOString() }).eq("id", the.id).eq("trang_thai", "duyet");
      return { gui: "sale_da_tra_loi" };
    }
    // Khách vừa nhắn thêm sau tin câu soạn dựa vào: không gửi câu cũ, mở lại thẻ để AI soạn theo tin mới.
    if (khachNhanThem(tin, the.du_lieu)) {
      await xongLenh(qdId, the.id, "loi: khách vừa nhắn thêm, không gửi câu cũ, chờ soạn lại", false);
      await moLaiDeSoan(the.id, p.id, cid);
      return { gui: "khach_nhan_them" };
    }
    const anh = images.filter((u) => /^https:\/\//i.test(u)).slice(0, 10);
    const ids: string[] = [];
    // Tải ảnh song song: 5 ảnh tải lần lượt từng làm quá giờ (quyết định 133, 11/12 17:16).
    ids.push(...(await Promise.all(anh.map((u) => taiAnh(p, u)))));
    // Pancake rất chậm khi gửi nhiều ảnh một lần (11/12 17:22: 5 ảnh quá 30 giây không tới, 2 ảnh quá giờ nhưng vẫn tới).
    // Nên: gửi ảnh từng lô 2, chờ lâu hơn; quá giờ thì mở lại hội thoại xem đã tới chưa trước khi coi là lỗi (tránh gửi trùng).
    const gui = (body: Record<string, unknown>) =>
      goi(p, `/conversations/${encodeURIComponent(cid)}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reply_inbox", ...body }) }, 40_000);
    const daToi = async (tu: number, la: (t: TinThe) => boolean) => {
      const mb = await goi(p, `/conversations/${encodeURIComponent(cid)}/messages`);
      return ((mb?.messages ?? []) as any[]).map((m) => tinChoThe(m, p.id)).some((t) => !!t && t.who === "shop" && t.luc >= tu - 5_000 && la(t));
    };
    for (let i = 0; i < ids.length; i += 2) {
      const tu = Date.now();
      try {
        await gui({ content_ids: ids.slice(i, i + 2) });
      } catch (err) {
        if (!(await daToi(tu, (t) => t.imgs.length > 0).catch(() => false))) throw err;
      }
      daGuiAnh = true;
    }
    const tuChu = Date.now();
    try {
      await gui({ message: text });
    } catch (err) {
      const dau = text.slice(0, 30);
      if (!(await daToi(tuChu, (t) => t.text.includes(dau)).catch(() => false))) throw err;
    }
  } catch (err) {
    const loi = err instanceof Error ? err.message : String(err);
    if (daGuiAnh) {
      // Ảnh đã tới khách mà chữ lỗi: đánh dấu đã xử lý để AI không gửi lại ảnh; người duyệt thấy lỗi trên trang.
      await xongLenh(qdId, the.id, `loi: máy chủ đã gửi ảnh, chưa gửi được chữ (${loi})`, false);
      return { gui: "de_ai", ly_do: `đã gửi ảnh, chữ lỗi: ${loi}` };
    }
    await traLenh(qdId, loi);
    return { gui: "de_ai", ly_do: loi };
  }
  let ghiChu: string | undefined;
  const tag = String(the.du_lieu.tag_after ?? "").trim();
  if (tag) {
    try {
      if (!(await ganThe(p, cid, tag))) ghiChu = `chưa gắn thẻ "${tag}" (không thấy thẻ này trên page)`;
    } catch (err) {
      ghiChu = `chưa gắn thẻ "${tag}": ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  await xongLenh(qdId, the.id, `da_gui_may_chu${ghiChu ? `; ${ghiChu}` : ""}`, true);
  return { gui: "da_gui", ...(ghiChu ? { ghi_chu: ghiChu } : {}) };
}
