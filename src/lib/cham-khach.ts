/**
 * Bàn chăm khách (/cham-khach). Anh Tùng chốt 11/12/2026: "cho làm luôn phần mềm" (đặc tả: nhan-vien/cskh/ban-cham-khach/DAC-TA-V1.md).
 * Luồng: AI soạn câu và ghi thẻ (công cụ MCP mk_cham_khach_ghi) → người duyệt đăng nhập, bấm Gửi / Soạn lại / Để người làm
 * (POST /api/cham-khach) → AI đọc quyết định (mk_cham_khach_doc), gửi tin hoặc soạn lại, rồi báo đã xử lý.
 * Trang không tự gửi tin cho khách. Bảng: migration 0054.
 */
import { db } from "./supabase";

export type TrangThai = "cho" | "soan_lai" | "duyet" | "bo" | "da_gui" | "dong";
export type HanhDong = "send" | "edit_send" | "skip" | "redraft";
export const HANH_DONG: readonly HanhDong[] = ["send", "edit_send", "skip", "redraft"];
export const KHOA_KV = ["ton", "danh_muc", "combo", "trang_thai"] as const;
export type KhoaKv = (typeof KHOA_KV)[number];

export interface TheRow {
  id: string;
  rev: number;
  kenh: string | null;
  trang_thai: TrangThai;
  du_lieu: Record<string, unknown>;
  cap_nhat: string;
}

export interface TheVao {
  id: string;
  rev?: number;
  [k: string]: unknown;
}

const GIO_XONG_MS = 12 * 3600_000;
const chuoi = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
const mang = (x: unknown, max: number, dai: number) =>
  Array.isArray(x) ? x.filter((v): v is string => typeof v === "string" && v.trim() !== "").map((v) => v.trim().slice(0, dai)).slice(0, max) : [];

/** Trạng thái thẻ sau một quyết định. */
export function trangThaiSau(h: HanhDong): TrangThai {
  return h === "redraft" ? "soan_lai" : h === "skip" ? "bo" : "duyet";
}

/**
 * Kiểm và làm gọn một quyết định từ trang. Câu gửi khác câu AI soạn thì tự thành edit_send (bài học).
 * Trả lỗi dạng chuỗi khi không hợp lệ.
 */
export function chuanQuyetDinh(body: any, the: Pick<TheRow, "rev" | "trang_thai" | "du_lieu">): { hanh_dong: HanhDong; noi_dung: Record<string, unknown> } | string {
  let h = body?.action as HanhDong;
  if (!HANH_DONG.includes(h)) return "Hành động không hợp lệ";
  if (the.trang_thai !== "cho") return the.trang_thai === "soan_lai" ? "Thẻ đang chờ soạn lại" : "Thẻ này đã có người xử lý";
  if (Number(body?.rev ?? 0) !== the.rev) return "Thẻ vừa được soạn lại, tải lại trang rồi xem câu mới";
  const goc = chuoi(the.du_lieu?.draft, 4000);
  const text = chuoi(body?.text, 4000);
  if (h === "send" || h === "edit_send") {
    if (!text) return "Câu gửi đang trống";
    h = text !== goc ? "edit_send" : "send";
    return { hanh_dong: h, noi_dung: { text, original: goc, images: mang(the.du_lieu?.images, 10, 600) } };
  }
  if (h === "skip") return { hanh_dong: h, noi_dung: { original: goc } };
  const products = mang(body?.products, 10, 40);
  const upsell = mang(body?.upsell, 10, 40);
  const note = chuoi(body?.note, 600);
  if (!products.length && !upsell.length && !note) return "Chưa đổi sản phẩm hay ghi chú nào để soạn lại";
  return { hanh_dong: h, noi_dung: { products, upsell, note, original: goc } };
}

/** Thẻ gửi ra trang: nội dung thẻ + trạng thái (giống bản thử: decided, redrafting). */
export function theRaTrang(r: TheRow, qd?: { hanh_dong: string; noi_dung: any; boi: string } | null) {
  const c: Record<string, unknown> = { ...r.du_lieu, id: r.id, rev: r.rev, channel: r.du_lieu?.channel ?? r.kenh ?? "" };
  c.decided = r.trang_thai === "duyet" || r.trang_thai === "bo" || r.trang_thai === "da_gui";
  c.sent = r.trang_thai === "da_gui";
  c.skipped = r.trang_thai === "bo";
  c.redrafting = r.trang_thai === "soan_lai";
  if (qd) {
    c.by = qd.boi;
    if (r.trang_thai === "soan_lai") {
      const p = (qd.noi_dung?.products ?? []).join(", ");
      const u = (qd.noi_dung?.upsell ?? []).length ? ` + bán kèm ${(qd.noi_dung.upsell as string[]).join(", ")}` : "";
      c.redraft_products = `${p}${u}` || qd.noi_dung?.note || "";
    }
  }
  return c;
}

// ---------- đọc cho trang ----------

export async function docTrang() {
  const tu = new Date(Date.now() - GIO_XONG_MS).toISOString();
  const [mo, xong, kv] = await Promise.all([
    db().from("cham_khach_the").select("id, rev, kenh, trang_thai, du_lieu, cap_nhat").in("trang_thai", ["cho", "soan_lai", "duyet"]).order("tao_luc").limit(300),
    db().from("cham_khach_the").select("id, rev, kenh, trang_thai, du_lieu, cap_nhat").in("trang_thai", ["bo", "da_gui"]).gte("cap_nhat", tu).order("cap_nhat", { ascending: false }).limit(40),
    db().from("cham_khach_kv").select("khoa, du_lieu, cap_nhat"),
  ]);
  const loi = mo.error ?? xong.error ?? kv.error;
  if (loi) throw loi;
  const rows = [...(mo.data ?? []), ...(xong.data ?? [])] as TheRow[];
  const can = rows.filter((r) => r.trang_thai !== "cho").map((r) => r.id);
  const moiNhat = new Map<string, { hanh_dong: string; noi_dung: any; boi: string }>();
  if (can.length) {
    const { data, error } = await db().from("cham_khach_quyet_dinh").select("the_id, hanh_dong, noi_dung, boi, luc").in("the_id", can).order("luc", { ascending: false }).limit(1000);
    if (error) throw error;
    for (const d of data ?? []) if (!moiNhat.has(d.the_id)) moiNhat.set(d.the_id, d);
  }
  const k = new Map((kv.data ?? []).map((r) => [r.khoa as KhoaKv, r]));
  return {
    cards: rows.map((r) => theRaTrang(r, moiNhat.get(r.id))),
    updated: (k.get("trang_thai")?.du_lieu as any)?.updated ?? k.get("trang_thai")?.cap_nhat ?? "",
    stock: k.get("ton")?.du_lieu ?? { lay_luc: "", ton: {} },
    catalog: k.get("danh_muc")?.du_lieu ?? [],
    combos: k.get("combo")?.du_lieu ?? [],
  };
}

/** Người duyệt bấm nút: ghi quyết định kèm tên đăng nhập, đổi trạng thái thẻ (chỉ khi thẻ còn chờ và đúng rev). */
export async function ghiQuyetDinh(body: any, boi: string): Promise<{ ok: true; hanh_dong: HanhDong } | { error: string; status: 400 | 404 | 409 }> {
  const id = chuoi(body?.card_id, 120);
  if (!id) return { error: "Thiếu mã thẻ", status: 400 };
  const { data: the, error } = await db().from("cham_khach_the").select("id, rev, trang_thai, du_lieu").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!the) return { error: "Không còn thẻ này, tải lại trang", status: 404 };
  const q = chuanQuyetDinh(body, the as TheRow);
  if (typeof q === "string") return { error: q, status: q.startsWith("Thẻ") ? 409 : 400 };
  // Đổi trạng thái trước, có điều kiện, để hai người bấm cùng lúc thì chỉ một người được ghi.
  const { data: doi, error: e2 } = await db()
    .from("cham_khach_the")
    .update({ trang_thai: trangThaiSau(q.hanh_dong), cap_nhat: new Date().toISOString() })
    .eq("id", id)
    .eq("rev", (the as TheRow).rev)
    .eq("trang_thai", "cho")
    .select("id");
  if (e2) throw e2;
  if (!doi?.length) return { error: "Thẻ này vừa có người khác xử lý", status: 409 };
  const { error: e3 } = await db().from("cham_khach_quyet_dinh").insert({ the_id: id, rev: (the as TheRow).rev, hanh_dong: q.hanh_dong, noi_dung: q.noi_dung, boi });
  if (e3) throw e3;
  return { ok: true, hanh_dong: q.hanh_dong };
}

// ---------- AI ghi và đọc (công cụ MCP) ----------

/**
 * AI ghi thẻ. Thẻ mới → trạng thái chờ. Thẻ đã có: rev lớn hơn (soạn lại) → mở lại thành chờ; cùng rev mà thẻ còn chờ → cập nhật nội dung;
 * thẻ đã được người duyệt bấm (duyet/bo/da_gui) và rev không tăng → giữ nguyên, không ghi đè quyết định của người.
 * `dong` = id các thẻ rút khỏi bàn (khách đã được trả lời, hết cần). Thẻ đã duyệt chờ gửi thì không rút.
 */
export async function ghiThe(cards: TheVao[], dong: string[] = [], nguon = "may-ai") {
  const ids = cards.map((c) => c.id);
  const cu = new Map<string, { rev: number; trang_thai: TrangThai }>();
  if (ids.length) {
    const { data, error } = await db().from("cham_khach_the").select("id, rev, trang_thai").in("id", ids);
    if (error) throw error;
    for (const r of data ?? []) cu.set(r.id, r as { rev: number; trang_thai: TrangThai });
  }
  const now = new Date().toISOString();
  const ghi: Record<string, unknown>[] = [];
  const giu: string[] = [];
  for (const c of cards) {
    const { id, rev: r0, ...duLieu } = c;
    const rev = Number.isInteger(r0) ? (r0 as number) : 0;
    const o = cu.get(id);
    if (o && rev < o.rev) { giu.push(id); continue; }
    if (o && rev === o.rev && o.trang_thai !== "cho") { giu.push(id); continue; }
    ghi.push({ id, rev, kenh: chuoi(duLieu.channel, 60) || null, trang_thai: "cho", du_lieu: duLieu, nguon, cap_nhat: now });
  }
  if (ghi.length) {
    const { error } = await db().from("cham_khach_the").upsert(ghi);
    if (error) throw error;
  }
  let daDong = 0;
  if (dong.length) {
    const { data, error } = await db().from("cham_khach_the").update({ trang_thai: "dong", cap_nhat: now }).in("id", dong).in("trang_thai", ["cho", "soan_lai", "bo"]).select("id");
    if (error) throw error;
    daDong = data?.length ?? 0;
  }
  await ghiKv("trang_thai", { updated: now });
  return { da_ghi: ghi.length, giu_nguyen: giu, da_dong: daDong };
}

export async function ghiKv(khoa: KhoaKv, duLieu: unknown) {
  const { error } = await db().from("cham_khach_kv").upsert({ khoa, du_lieu: duLieu, cap_nhat: new Date().toISOString() });
  if (error) throw error;
}

/** Quyết định chưa xử lý (cũ trước), kèm thông tin gửi tin của thẻ (page, hội thoại) để AI gửi qua Pancake. */
export async function docQuyetDinhCho(toiDa = 50) {
  const { data, error } = await db().from("cham_khach_quyet_dinh").select("id, the_id, rev, hanh_dong, noi_dung, boi, luc").is("xu_ly_luc", null).order("luc").limit(toiDa);
  if (error) throw error;
  const ids = [...new Set((data ?? []).map((d) => d.the_id))];
  const the = new Map<string, TheRow>();
  if (ids.length) {
    const r = await db().from("cham_khach_the").select("id, rev, kenh, trang_thai, du_lieu, cap_nhat").in("id", ids);
    if (r.error) throw r.error;
    for (const t of r.data ?? []) the.set(t.id, t as TheRow);
  }
  return (data ?? []).map((d) => {
    const t = the.get(d.the_id);
    const dl = (t?.du_lieu ?? {}) as Record<string, unknown>;
    return {
      ...d,
      the_mau: d.the_id.startsWith("mau-"), // thẻ mẫu: KHÔNG gửi cho khách
      the: t ? { kenh: t.kenh, trang_thai: t.trang_thai, rev: t.rev, customer: dl.customer, page_id: dl.page_id, conversation_id: dl.conversation_id, content_ids: dl.content_ids, tag_after: dl.tag_after, size: dl.size } : null,
    };
  });
}

/** AI báo đã xử lý quyết định: đã gửi tin (thẻ → da_gui), gửi lỗi, hoặc đã nhận yêu cầu soạn lại. */
export async function danhDauXuLy(ids: number[], ketQua: string) {
  const now = new Date().toISOString();
  const { data, error } = await db().from("cham_khach_quyet_dinh").update({ xu_ly_luc: now, ket_qua: ketQua.slice(0, 300) }).in("id", ids).is("xu_ly_luc", null).select("id, the_id, hanh_dong");
  if (error) throw error;
  const gui = (data ?? []).filter((d) => d.hanh_dong === "send" || d.hanh_dong === "edit_send").map((d) => d.the_id);
  if (gui.length && /^da_gui/.test(ketQua)) {
    const r = await db().from("cham_khach_the").update({ trang_thai: "da_gui", cap_nhat: now }).in("id", gui).eq("trang_thai", "duyet");
    if (r.error) throw r.error;
  }
  return { da_danh_dau: data?.length ?? 0 };
}

/** Bài học: các lần người duyệt sửa câu hoặc bắt soạn lại, mới nhất trước. */
export async function docBaiHoc(soNgay = 7, toiDa = 100) {
  const tu = new Date(Date.now() - soNgay * 86400_000).toISOString();
  const { data, error } = await db().from("cham_khach_quyet_dinh").select("id, the_id, hanh_dong, noi_dung, boi, luc").in("hanh_dong", ["edit_send", "redraft"]).gte("luc", tu).order("luc", { ascending: false }).limit(toiDa);
  if (error) throw error;
  return data ?? [];
}
