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
export const KHOA_KV = ["ton", "danh_muc", "combo", "trang_thai", "luat_soan", "soan_api"] as const;
export type KhoaKv = (typeof KHOA_KV)[number];

export interface TheRow {
  id: string;
  rev: number;
  kenh: string | null;
  trang_thai: TrangThai;
  du_lieu: Record<string, unknown>;
  cap_nhat: string;
  /** Ai ghi câu soạn gần nhất: 'may-api' (máy chủ Gemini) hay 'may-ai' (phòng Trực chat / CSKH). */
  nguon?: string | null;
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
  c.nguon_soan = r.nguon ?? null;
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

/** Số phút khách đã chờ tính tới `now`. */
export function phutCho(customerAt: unknown, now: number = Date.now()): number | null {
  const t = typeof customerAt === "string" ? Date.parse(customerAt) : NaN;
  return Number.isNaN(t) ? null : Math.max(0, Math.round((now - t) / 60_000));
}
const maCua = (x: unknown): string[] =>
  Array.isArray(x) ? x.map((p) => (typeof p === "string" ? p : typeof (p as any)?.ma === "string" ? (p as any).ma : "")).filter(Boolean) : [];

/** Ảnh chụp số của thẻ lúc người duyệt bấm (để tổng kết sau khi thẻ rút khỏi bàn). */
export function chupThe(dl: Record<string, unknown>, now: number = Date.now()) {
  const o = (dl?.order ?? null) as { tong?: unknown; items?: { sl?: unknown }[] } | null;
  return {
    channel: chuoi(dl?.channel, 60),
    wait_min: phutCho(dl?.customer_at, now),
    chac: chuoi(dl?.chac, 10),
    products: maCua(dl?.products),
    order_tong: o && Number(o.tong) > 0 ? Number(o.tong) : null,
  };
}

export interface QdRow {
  the_id: string;
  hanh_dong: string;
  noi_dung: any;
  boi: string;
  luc: string;
}
interface Nhom {
  khach: number; gui: number; gui_nguyen: number; sua: number; nguoi_lam: number; soan_lai: number; dang_soan_lai: number; chot: number; doanh_thu: number;
  cho_tb: number | null; cho_trung_vi: number | null;
}
const ngayVN = (t: number | string) => new Date((typeof t === "number" ? t : Date.parse(t)) + 7 * 3600_000).toISOString().slice(0, 10);

/**
 * Tổng kết từ các quyết định (cũ trước). Mỗi khách = 1 thẻ đã có người bấm. "Gửi nguyên câu" = bấm Gửi, không sửa chữ, không bắt soạn lại.
 * "Chờ" = phút từ lúc khách nhắn tới lúc bấm Gửi. Chốt và doanh thu lấy từ đơn nháp trên thẻ (chưa đối chiếu POS). Hàm thuần.
 */
export function tinhTongKet(qd: QdRow[], days: number, mau: boolean, now: number = Date.now()) {
  const den = ngayVN(now);
  const tu = ngayVN(now - (days - 1) * 86400_000);
  const per = new Map<string, { redraft: number; final: QdRow | null; last: QdRow; saiSp: boolean }>();
  for (const d of qd) {
    if (!mau && d.the_id.startsWith("mau-")) continue;
    if (ngayVN(d.luc) < tu) continue;
    const r = per.get(d.the_id) ?? { redraft: 0, final: null, last: d, saiSp: false };
    if (d.hanh_dong === "redraft") {
      r.redraft++;
      const a = [...maCua(d.noi_dung?.products)].sort().join();
      const b = [...maCua(d.noi_dung?.snap?.products)].sort().join();
      if (d.noi_dung?.snap && a !== b) r.saiSp = true;
    } else r.final = d;
    r.last = d;
    per.set(d.the_id, r);
  }
  type Tam = Nhom & { _w: number[] };
  const trong = (): Tam => ({ khach: 0, gui: 0, gui_nguyen: 0, sua: 0, nguoi_lam: 0, soan_lai: 0, dang_soan_lai: 0, chot: 0, doanh_thu: 0, cho_tb: null, cho_trung_vi: null, _w: [] });
  const tong = trong();
  const ngay = new Map<string, Tam>();
  const kenh = new Map<string, Tam>();
  const nguoi = new Map<string, Tam>();
  const sp = new Map<string, number>();
  for (let i = 0; i < days; i++) ngay.set(ngayVN(now - (days - 1 - i) * 86400_000), trong());
  const lay = (m: Map<string, Tam>, k: string) => m.get(k) ?? (m.set(k, trong()), m.get(k)!);
  let saiSp = 0;
  for (const r of per.values()) {
    const d = r.final ?? r.last;
    const sn = d.noi_dung?.snap ?? {};
    for (const g of [tong, lay(ngay, ngayVN(d.luc)), lay(kenh, sn.channel || "(chưa rõ kênh)"), lay(nguoi, d.boi || "(chưa ghi tên)")]) {
      g.khach++;
      g.soan_lai += r.redraft;
      if (!r.final) { g.dang_soan_lai++; continue; }
      if (d.hanh_dong === "skip") { g.nguoi_lam++; continue; }
      g.gui++;
      if (d.hanh_dong === "send" && !r.redraft) g.gui_nguyen++; else g.sua++;
      if (typeof sn.wait_min === "number") g._w.push(sn.wait_min);
      if (sn.order_tong) { g.chot++; g.doanh_thu += Number(sn.order_tong); }
    }
    if (r.saiSp) saiSp++;
    for (const m of maCua(d.noi_dung?.products).length ? maCua(d.noi_dung?.products) : maCua(sn.products)) sp.set(m, (sp.get(m) ?? 0) + 1);
  }
  const xong = ({ _w, ...g }: Tam): Nhom => {
    const w = [..._w].sort((a, b) => a - b);
    return { ...g, cho_tb: w.length ? Math.round(w.reduce((a, b) => a + b, 0) / w.length) : null, cho_trung_vi: w.length ? w[Math.floor(w.length / 2)] : null };
  };
  const xep = (m: Map<string, Tam>) => [...m.entries()].sort((a, b) => b[1].khach - a[1].khach).map(([ten, v]) => ({ ten, ...xong(v) }));
  return {
    tu, den, days, mau,
    tong: xong(tong),
    sai_sp: saiSp,
    ngay: [...ngay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => ({ ngay: k, ...xong(v) })),
    kenh: xep(kenh),
    nguoi: xep(nguoi),
    san_pham: [...sp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12),
  };
}

export const KET_QUA = ["can_nhac", "chot", "het_hang", "che_gia", "khong_tra_loi", "khac"] as const;

/** Số ngày còn tới ngày hẹn (âm = quá hạn); null khi chưa hẹn. */
export function conNgay(hen: string | null | undefined, now: number = Date.now()): number | null {
  if (!hen) return null;
  return Math.round((Date.parse(`${hen}T00:00:00Z`) - Date.parse(`${ngayVN(now)}T00:00:00Z`)) / 86400_000);
}

/** Kiểm thân yêu cầu ghi lịch chăm lại; trả các cột cần ghi hoặc câu lỗi. */
export function chuanChamLai(body: any): { the_id: string; loai: string; cot: Record<string, unknown> } | string {
  const the_id = chuoi(body?.card_id ?? body?.the_id, 120);
  if (!the_id) return "Thiếu mã thẻ";
  const loai = body?.loai === undefined || body.loai === "" ? "hen_tay" : String(body.loai);
  if (!/^[a-z0-9_]{1,40}$/.test(loai)) return "Loại chăm không hợp lệ";
  const cot: Record<string, unknown> = {};
  if (body?.khach && typeof body.khach === "object" && !Array.isArray(body.khach)) {
    if (JSON.stringify(body.khach).length > 8000) return "Tóm tắt khách quá dài";
    cot.khach = body.khach;
  }
  if (body?.ket_qua !== undefined) {
    if (body.ket_qua !== "" && !KET_QUA.includes(body.ket_qua)) return "Kết quả không hợp lệ";
    cot.ket_qua = body.ket_qua || null;
  }
  if (body?.hen !== undefined) {
    if (body.hen !== "" && !(/^\d{4}-\d{2}-\d{2}$/.test(String(body.hen)) && !Number.isNaN(Date.parse(`${body.hen}T00:00:00Z`)))) return "Ngày hẹn không hợp lệ";
    cot.hen = body.hen || null;
  }
  if (body?.ghi_chu !== undefined) cot.ghi_chu = chuoi(body.ghi_chu, 500);
  if (body?.trang_thai !== undefined) cot.trang_thai = body.trang_thai === "xong" ? "xong" : "cho";
  if (!Object.keys(cot).length) return "Chưa có gì để lưu";
  return { the_id, loai, cot };
}

/**
 * Loại chăm lại (anh nói rõ 11/12/2026): tin nhắc lại theo quy trình anh đặt, thêm loại mới sau này được.
 * Loại chưa có tên ở đây vẫn ghi và hiện được (hiện bằng mã).
 */
export const LOAI_CHAM: Record<string, string> = {
  bao_gia_im: "Đã báo giá, khách chưa phản hồi",
  nhan_hang: "Hỏi thăm sau khi nhận hàng",
  hen_tay: "Người trực hẹn",
};

/** Tóm tắt khách của một thẻ cho trang Chăm lại và hội thoại. */
function tomTatKhach(dl: Record<string, unknown>) {
  return { customer: dl?.customer ?? "", channel: dl?.channel ?? "", ask: dl?.ask ?? "", profile: dl?.profile ?? "", products: maCua(dl?.products), thread: Array.isArray(dl?.thread) ? dl.thread : [], order: dl?.order ?? null };
}

// ---------- đọc cho trang ----------

export async function docTrang() {
  const tu = new Date(Date.now() - GIO_XONG_MS).toISOString();
  const [mo, xong, kv] = await Promise.all([
    db().from("cham_khach_the").select("id, rev, kenh, trang_thai, du_lieu, cap_nhat, nguon").in("trang_thai", ["cho", "soan_lai", "duyet"]).order("tao_luc").limit(300),
    db().from("cham_khach_the").select("id, rev, kenh, trang_thai, du_lieu, cap_nhat, nguon").in("trang_thai", ["bo", "da_gui"]).gte("cap_nhat", tu).order("cap_nhat", { ascending: false }).limit(40),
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
  // Kết quả và lịch hẹn tay đã lưu của các thẻ đang hiện (bảng chưa có thì bỏ qua).
  const chamLai: Record<string, unknown> = {};
  if (rows.length) {
    const cl = await db().from("cham_khach_cham_lai").select("the_id, ket_qua, hen, ghi_chu, trang_thai").eq("loai", "hen_tay").in("the_id", rows.map((r) => r.id));
    for (const f of cl.error ? [] : cl.data ?? []) chamLai[f.the_id] = f;
  }
  return {
    cham_lai: chamLai,
    cards: rows.map((r) => theRaTrang(r, moiNhat.get(r.id))),
    updated: (k.get("trang_thai")?.du_lieu as any)?.updated ?? k.get("trang_thai")?.cap_nhat ?? "",
    stock: k.get("ton")?.du_lieu ?? { lay_luc: "", ton: {} },
    catalog: k.get("danh_muc")?.du_lieu ?? [],
    combos: k.get("combo")?.du_lieu ?? [],
  };
}

/** Người duyệt bấm nút: ghi quyết định kèm tên đăng nhập, đổi trạng thái thẻ (chỉ khi thẻ còn chờ và đúng rev). */
export async function ghiQuyetDinh(
  body: any,
  boi: string
): Promise<{ ok: true; hanh_dong: HanhDong; qd_id: number; the: { id: string; du_lieu: Record<string, unknown> }; noi_dung: Record<string, unknown> } | { error: string; status: 400 | 404 | 409 }> {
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
  const { data: qd, error: e3 } = await db()
    .from("cham_khach_quyet_dinh")
    .insert({ the_id: id, rev: (the as TheRow).rev, hanh_dong: q.hanh_dong, noi_dung: { ...q.noi_dung, snap: chupThe((the as TheRow).du_lieu) }, boi })
    .select("id")
    .single();
  if (e3) throw e3;
  return { ok: true, hanh_dong: q.hanh_dong, qd_id: Number(qd?.id), the: { id, du_lieu: ((the as TheRow).du_lieu ?? {}) as Record<string, unknown> }, noi_dung: q.noi_dung };
}

// ---------- AI ghi và đọc (công cụ MCP) ----------

/**
 * AI ghi thẻ. Thẻ mới → trạng thái chờ. Thẻ đã có: rev lớn hơn (soạn lại) → mở lại thành chờ; cùng rev mà thẻ còn chờ → cập nhật nội dung;
 * thẻ đã được người duyệt bấm (duyet/bo/da_gui) và rev không tăng → giữ nguyên, không ghi đè quyết định của người.
 * `dong` = id các thẻ rút khỏi bàn (khách đã được trả lời, hết cần). Thẻ đã duyệt chờ gửi thì không rút.
 */
/**
 * AI có được ghi đè thẻ đang có không. Hàm thuần.
 * - rev nhỏ hơn: bản cũ → không.
 * - cùng rev: chỉ khi thẻ còn chờ.
 * - rev lớn hơn (soạn lại / khách hỏi tiếp): được, TRỪ thẻ máy chủ kéo từ Pancake đã rút, đã gửi, đã để người làm hay đã duyệt.
 *   Vòng đời thẻ Pancake do máy chủ giữ: khách nhắn tiếp thì máy chủ tự mở lại. Không chặn thì bản AI soạn từ trước
 *   sẽ mở lại thẻ khách đã được trả lời (11/12: sale trả lời 08:08, AI đẩy bản soạn cũ 08:15, thẻ nằm chờ đến 9h).
 */
export function aiDuocGhi(o: { rev: number; trang_thai: TrangThai; du_lieu?: Record<string, unknown> }, rev: number): boolean {
  if (rev < o.rev) return false;
  if (rev === o.rev) return o.trang_thai === "cho";
  if (o.du_lieu?.nguon_tin === "pancake" && o.trang_thai !== "cho" && o.trang_thai !== "soan_lai") return false;
  return true;
}

export async function ghiThe(cards: TheVao[], dong: string[] = [], nguon = "may-ai") {
  const ids = cards.map((c) => c.id);
  const cu = new Map<string, { rev: number; trang_thai: TrangThai; du_lieu: Record<string, unknown> }>();
  if (ids.length) {
    const { data, error } = await db().from("cham_khach_the").select("id, rev, trang_thai, du_lieu").in("id", ids);
    if (error) throw error;
    for (const r of data ?? []) cu.set(r.id, r as { rev: number; trang_thai: TrangThai; du_lieu: Record<string, unknown> });
  }
  const now = new Date().toISOString();
  const ghi: Record<string, unknown>[] = [];
  const giu: string[] = [];
  const doSoan: number[] = [];
  for (const c of cards) {
    const { id, rev: r0, ...duLieu } = c;
    const rev = Number.isInteger(r0) ? (r0 as number) : 0;
    const o = cu.get(id);
    if (o && !aiDuocGhi(o, rev)) { giu.push(id); continue; }
    // Đo thời gian soạn (Kiều Giao giao 11/12, việc 6): từ tin khách mới nhất tới lúc câu soạn lên thẻ.
    const tinKhach = Date.parse(String(o?.du_lieu?.pk_tin_cuoi ?? ""));
    if (o?.du_lieu?.cho_soan === true && String(duLieu.draft ?? "").trim() && Number.isFinite(tinKhach)) doSoan.push(Math.max(0, Math.round((Date.parse(now) - tinKhach) / 1000)));
    ghi.push({ id, rev, kenh: chuoi(o?.du_lieu?.channel ?? duLieu.channel, 60) || null, trang_thai: "cho", du_lieu: gopTheAi(o?.du_lieu, duLieu), nguon, cap_nhat: now });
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
  const { data: tt } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "trang_thai").maybeSingle();
  const tt0 = (tt?.du_lieu ?? {}) as Record<string, unknown>;
  await ghiKv("trang_thai", { ...tt0, updated: now, ...(doSoan.length ? { soan_do: themDoSoan(tt0.soan_do, ngayVN(now), nguon, doSoan) } : {}) });
  return { da_ghi: ghi.length, giu_nguyen: giu, da_dong: daDong };
}

/** Sổ đo thời gian soạn: { ngày: { nguồn: [giây…] } }, giữ 35 ngày, tối đa 1.000 số mỗi nguồn mỗi ngày. Hàm thuần. */
export function themDoSoan(cu: unknown, ngay: string, nguon: string, giay: number[]): Record<string, Record<string, number[]>> {
  const so = { ...((cu && typeof cu === "object" ? cu : {}) as Record<string, Record<string, number[]>>) };
  const d = { ...(so[ngay] ?? {}) };
  d[nguon] = [...(d[nguon] ?? []), ...giay].slice(-1000);
  so[ngay] = d;
  return Object.fromEntries(Object.entries(so).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 35));
}

/** Thống kê thời gian soạn trong khoảng ngày: số câu, trung vị, lâu nhất, % dưới 30 giây; theo ngày và theo nguồn. Hàm thuần. */
export function tinhDoSoan(so: unknown, tu: string, den: string) {
  const tom = (ds: number[]) => {
    const x = [...ds].sort((a, b) => a - b);
    return { cau: x.length, trung_vi_giay: x.length ? x[Math.floor(x.length / 2)] : null, lau_nhat_giay: x.length ? x[x.length - 1] : null, duoi_30s: x.length ? Math.round((x.filter((v) => v < 30).length * 100) / x.length) : null };
  };
  const tat: number[] = [];
  const theoNguon = new Map<string, number[]>();
  const ngay: Array<{ ngay: string } & ReturnType<typeof tom>> = [];
  for (const [n, d] of Object.entries((so && typeof so === "object" ? so : {}) as Record<string, Record<string, number[]>>)) {
    if (n < tu || n > den) continue;
    const moiNgay: number[] = [];
    for (const [ng, ds] of Object.entries(d ?? {})) {
      const v = (Array.isArray(ds) ? ds : []).filter((x) => Number.isFinite(x));
      moiNgay.push(...v);
      theoNguon.set(ng, [...(theoNguon.get(ng) ?? []), ...v]);
    }
    tat.push(...moiNgay);
    ngay.push({ ngay: n, ...tom(moiNgay) });
  }
  const TEN: Record<string, string> = { "may-api": "Máy chủ (Gemini)", "may-ai": "Phòng Trực chat" };
  return { muc_tieu_giay: 30, ...tom(tat), ngay: ngay.sort((a, b) => b.ngay.localeCompare(a.ngay)), nguon: [...theoNguon].map(([k, v]) => ({ ten: TEN[k] ?? k, ...tom(v) })) };
}

/** Gộp danh sách {ma, mau, size} khách hỏi mà hết/không có, bỏ trùng, tối đa 20. Hàm thuần. */
export function gopHetSize(cu: unknown, moi: unknown): Array<{ ma: string; mau: string; size: string }> {
  const out = new Map<string, { ma: string; mau: string; size: string }>();
  for (const x of [...(Array.isArray(cu) ? cu : []), ...(Array.isArray(moi) ? moi : [])]) {
    const ma = chuoi((x as any)?.ma, 20).toUpperCase().replace(/\s/g, "");
    const size = chuoi((x as any)?.size, 20).trim();
    if (!ma || !size) continue;
    const mau = chuoi((x as any)?.mau, 40).trim();
    out.set(`${ma}|${mau.toLowerCase()}|${size}`, { ma, mau, size });
  }
  return [...out.values()].slice(0, 20);
}

/** Đếm khách hỏi size không có theo mã × size (mỗi hội thoại tính 1), từ thẻ cập nhật trong khoảng ngày. Hàm thuần. */
export function demHetSize(the: Array<{ du_lieu: any }>): Array<{ ma: string; size: string; khach: number; mau: Record<string, number> }> {
  const m = new Map<string, { ma: string; size: string; khach: number; mau: Record<string, number> }>();
  for (const t of the) {
    const da = new Set<string>();
    for (const x of gopHetSize(t?.du_lieu?.het_size, [])) {
      const k = `${x.ma}|${x.size}`;
      const r = m.get(k) ?? { ma: x.ma, size: x.size, khach: 0, mau: {} };
      if (!da.has(k)) { r.khach++; da.add(k); }
      if (x.mau) r.mau[x.mau] = (r.mau[x.mau] ?? 0) + 1;
      m.set(k, r);
    }
  }
  return [...m.values()].sort((a, b) => b.khach - a.khach || a.ma.localeCompare(b.ma));
}

/** Các trường máy chủ kéo từ Pancake: AI ghi thẻ không được ghi đè. */
const TRUONG_MAY_CHU = ["customer", "channel", "page_id", "conversation_id", "nguon_tin", "customer_at", "pk_tin_cuoi", "pk_v", "ask", "customer_images", "thread", "quang_cao"] as const;

/**
 * AI ghi câu soạn lên thẻ do máy chủ kéo từ Pancake: giữ hội thoại và thông tin khách máy chủ đã kéo, nhận phần AI soạn
 * (sản phẩm, câu soạn, ảnh…), và đánh dấu đã soạn cho tin khách mới nhất (cho_soan = false). Thẻ AI tự tạo thì ghi nguyên.
 */
export function gopTheAi(cu: Record<string, unknown> | undefined, moi: Record<string, unknown>): Record<string, unknown> {
  if (cu?.nguon_tin !== "pancake") return moi;
  const out: Record<string, unknown> = { ...cu, ...moi };
  for (const k of TRUONG_MAY_CHU) out[k] = cu[k];
  out.cho_soan = false;
  // "Khách hỏi size không có" cộng dồn qua các lần soạn của cùng hội thoại (Ngọc Anh đề nghị 12/12, Kiều Trinh cần để quyết tái).
  out.het_size = gopHetSize(cu.het_size, moi.het_size);
  out.soan_cho = cu.pk_tin_cuoi;
  return out;
}

export async function ghiKv(khoa: KhoaKv, duLieu: unknown) {
  const { error } = await db().from("cham_khach_kv").upsert({ khoa, du_lieu: duLieu, cap_nhat: new Date().toISOString() });
  if (error) throw error;
}

/** Quyết định chưa xử lý (cũ trước), kèm thông tin gửi tin của thẻ (page, hội thoại) để AI gửi qua Pancake. */
export async function docQuyetDinhCho(toiDa = 50) {
  const { data, error } = await db().from("cham_khach_quyet_dinh").select("id, the_id, rev, hanh_dong, noi_dung, boi, luc, ket_qua").is("xu_ly_luc", null).order("luc").limit(toiDa);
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

// ---------- tổng kết, hội thoại đã lưu, lịch chăm lại ----------

export async function docTongKet(days: number, mau: boolean) {
  const now = Date.now();
  const tu = new Date(now - days * 86400_000).toISOString();
  const [qd, ban, cl] = await Promise.all([
    db().from("cham_khach_quyet_dinh").select("the_id, hanh_dong, noi_dung, boi, luc").gte("luc", tu).order("luc").limit(5000),
    db().from("cham_khach_the").select("id, du_lieu").in("trang_thai", ["cho", "soan_lai"]).limit(500),
    db().from("cham_khach_cham_lai").select("the_id, hen, trang_thai").eq("trang_thai", "cho").limit(2000),
  ]);
  const { data: ttDo } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "trang_thai").maybeSingle();
  const { data: hs } = await db().from("cham_khach_the").select("id, du_lieu").gte("cap_nhat", tu).not("du_lieu->het_size", "is", null).limit(3000);
  const loi = qd.error ?? ban.error;
  if (loi) throw loi;
  const t = tinhTongKet((qd.data ?? []) as QdRow[], days, mau, now);
  const cho = (ban.data ?? []).filter((c) => mau || !String(c.id).startsWith("mau-")).map((c) => phutCho((c.du_lieu as any)?.customer_at, now)).filter((w): w is number => w != null);
  const lich = (cl.error ? [] : cl.data ?? []).filter((f) => mau || !String(f.the_id).startsWith("mau-")).map((f) => conNgay(f.hen, now));
  return {
    ...t,
    ban: { dang_cho: cho.length, cho_tren_15p: cho.filter((w) => w > 15).length, cho_lau_nhat: cho.length ? Math.max(...cho) : null },
    cham_lai: { den_han: lich.filter((n) => n != null && n <= 0).length, sap_toi: lich.filter((n) => n != null && n > 0).length },
    het_size: demHetSize((hs ?? []).filter((c) => mau || !String(c.id).startsWith("mau-"))),
    soan: tinhDoSoan((ttDo?.du_lieu as any)?.soan_do, t.tu, t.den),
    tinh_luc: new Date(now).toISOString(),
  };
}

/** Trang Chăm lại và hội thoại: lịch chăm lại (kèm tóm tắt khách) và các hội thoại đã có người bấm Gửi / Để người làm. */
export async function docLuu() {
  const now = Date.now();
  const [cl, qd] = await Promise.all([
    db().from("cham_khach_cham_lai").select("the_id, loai, khach, ket_qua, hen, ghi_chu, trang_thai, boi, cap_nhat").order("cap_nhat", { ascending: false }).limit(500),
    db().from("cham_khach_quyet_dinh").select("id, the_id, hanh_dong, noi_dung, boi, luc").in("hanh_dong", ["send", "edit_send", "skip"]).order("luc", { ascending: false }).limit(300),
  ]);
  const loi = cl.error ?? qd.error;
  if (loi) throw loi;
  const ids = [...new Set([...(cl.data ?? []).map((r) => r.the_id), ...(qd.data ?? []).map((r) => r.the_id)])];
  const the = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < ids.length; i += 100) {
    const r = await db().from("cham_khach_the").select("id, du_lieu").in("id", ids.slice(i, i + 100));
    if (r.error) throw r.error;
    for (const t of r.data ?? []) the.set(t.id, t.du_lieu as Record<string, unknown>);
  }
  const lich = (cl.data ?? []).map((f) => ({ card_id: f.the_id, loai: f.loai, loai_ten: LOAI_CHAM[f.loai] ?? f.loai, ket_qua: f.ket_qua, hen: f.hen, ghi_chu: f.ghi_chu, trang_thai: f.trang_thai, by: f.boi, at: f.cap_nhat, con_ngay: conNgay(f.hen, now), khach: tomTatKhach(the.get(f.the_id) ?? (f.khach as Record<string, unknown> | null) ?? {}) }));
  const theoThe = new Map(lich.map((f) => [f.card_id, f]));
  const hoiThoai = (qd.data ?? []).map((d) => {
    const f = theoThe.get(d.the_id);
    return {
      card_id: d.the_id, at: d.luc, by: d.boi, action: d.hanh_dong,
      da_gui: d.hanh_dong === "skip" ? "" : d.noi_dung?.text ?? "",
      cau_goc: d.noi_dung?.original ?? "",
      khach: tomTatKhach(the.get(d.the_id) ?? {}),
      followup: f ? { ket_qua: f.ket_qua, hen: f.hen, ghi_chu: f.ghi_chu, trang_thai: f.trang_thai, con_ngay: f.con_ngay } : null,
    };
  });
  return { lich, hoi_thoai: hoiThoai, loai_cham: LOAI_CHAM };
}

export async function ghiChamLai(body: any, boi: string): Promise<{ ok: true } | { error: string; status: 400 }> {
  const q = chuanChamLai(body);
  if (typeof q === "string") return { error: q, status: 400 };
  const { error } = await db().from("cham_khach_cham_lai").upsert({ the_id: q.the_id, loai: q.loai, ...q.cot, boi, cap_nhat: new Date().toISOString() }, { onConflict: "the_id,loai" });
  if (error) throw error;
  return { ok: true };
}
