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

async function goi(p: PageKhoa, duong: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(`${BASE}/pages/${encodeURIComponent(p.id)}${duong}${duong.includes("?") ? "&" : "?"}page_access_token=${encodeURIComponent(p.khoa)}`, {
    ...init,
    headers: { Accept: "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(10_000),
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
async function traLenh(qdId: number) {
  await db().from("cham_khach_quyet_dinh").update({ xu_ly_luc: null, ket_qua: null }).eq("id", qdId).eq("ket_qua", "dang_gui_may_chu");
}
/** Ghi kết quả cuối cho lệnh máy chủ đang giữ; gửi được thì thẻ thành Đã gửi. */
async function xongLenh(qdId: number, theId: string, ketQua: string, daGui: boolean) {
  const now = new Date().toISOString();
  await db().from("cham_khach_quyet_dinh").update({ xu_ly_luc: now, ket_qua: ketQua.slice(0, 300) }).eq("id", qdId);
  if (daGui) await db().from("cham_khach_the").update({ trang_thai: "da_gui", cap_nhat: now }).eq("id", theId).eq("trang_thai", "duyet");
}

export type KetQuaGui = { gui: "da_gui"; ghi_chu?: string } | { gui: "sale_da_tra_loi" } | { gui: "de_ai"; ly_do: string };

/**
 * Gửi ngay một quyết định send / edit_send vừa ghi. Không ném lỗi: lỗi thì trả `de_ai` và để nguyên quyết định cho AI.
 */
export async function guiNgay(qdId: number, the: { id: string; du_lieu: Record<string, unknown> }, text: string, images: string[], now = Date.now()): Promise<KetQuaGui> {
  const p = pageTokens().find((x) => x.id === String(the.du_lieu?.page_id ?? ""));
  const ly = lyDoKhongGui(the, !!p, now);
  if (ly || !p) return { gui: "de_ai", ly_do: ly ?? "page chưa có khóa" };
  const cid = String(the.du_lieu.conversation_id);
  let daGuiAnh = false;
  try {
    if (!(await giuLenh(qdId))) return { gui: "de_ai", ly_do: "lệnh đã có bên khác xử lý" };
  } catch (err) {
    return { gui: "de_ai", ly_do: err instanceof Error ? err.message : String(err) };
  }
  try {
    // Sale đã trả lời trên Pancake sau câu khách hỏi thì không gửi chồng.
    const mb = await goi(p, `/conversations/${encodeURIComponent(cid)}/messages`);
    const tin = ((mb?.messages ?? []) as any[]).map((m) => tinChoThe(m, p.id)).filter((t): t is TinThe => !!t);
    if (saleDaTraLoi(tin, String(the.du_lieu.customer_at ?? ""))) {
      await xongLenh(qdId, the.id, "loi: sale đã trả lời trên Pancake, máy chủ không gửi", false);
      await db().from("cham_khach_the").update({ trang_thai: "dong", cap_nhat: new Date().toISOString() }).eq("id", the.id).eq("trang_thai", "duyet");
      return { gui: "sale_da_tra_loi" };
    }
    const anh = images.filter((u) => /^https:\/\//i.test(u)).slice(0, 10);
    const ids: string[] = [];
    for (const u of anh) ids.push(await taiAnh(p, u));
    const gui = (body: Record<string, unknown>) =>
      goi(p, `/conversations/${encodeURIComponent(cid)}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reply_inbox", ...body }) });
    if (ids.length) {
      await gui({ content_ids: ids });
      daGuiAnh = true;
    }
    await gui({ message: text });
  } catch (err) {
    const loi = err instanceof Error ? err.message : String(err);
    if (daGuiAnh) {
      // Ảnh đã tới khách mà chữ lỗi: đánh dấu đã xử lý để AI không gửi lại ảnh; người duyệt thấy lỗi trên trang.
      await xongLenh(qdId, the.id, `loi: máy chủ đã gửi ảnh, chưa gửi được chữ (${loi})`, false);
      return { gui: "de_ai", ly_do: `đã gửi ảnh, chữ lỗi: ${loi}` };
    }
    await traLenh(qdId);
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
