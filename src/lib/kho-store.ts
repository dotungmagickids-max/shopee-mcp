import { normSku } from "./autopilot/pancake";
import { allRows, db } from "./supabase";

/**
 * Dữ liệu vận hành của phần mềm quay đóng hàng trên Supabase (migration 0022):
 * danh sách đơn cần đóng theo ngày, ghi chú soát đơn, tình trạng kiện hoàn, sổ video.
 * Không lưu video. Mục đích: xem kết quả của máy kho từ xa, và để AI nhập đơn cần đóng theo lệnh anh Tùng.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CODE = /^[A-Z0-9_-]{4,40}$/;
const KEY = /^[\w.:+@ -]{1,200}$/;

export const validDay = (s: unknown): s is string => typeof s === "string" && DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const validKey = (s: unknown): s is string => typeof s === "string" && KEY.test(s);

/** Lọc và chuẩn hóa mã đơn: viết hoa, bỏ khoảng trắng, bỏ trùng, bỏ thứ không phải mã. */
export function cleanCodes(v: unknown, max = 3000): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const x of v) {
    const c = normSku(x == null ? "" : String(x));
    if (CODE.test(c)) out.add(c);
    if (out.size >= max) break;
  }
  return [...out];
}

const NOTE_FIELDS = ["lyDo", "xuLy", "state", "note"] as const;
/** Chỉ giữ các trường ghi chú đã biết, cắt 500 ký tự. */
export function cleanNote(v: any): Record<string, string> {
  const o: Record<string, string> = {};
  for (const k of NOTE_FIELDS) if (v && v[k] != null) o[k] = String(v[k]).slice(0, 500);
  return o;
}

const str = (x: unknown, n: number) => (x == null ? "" : String(x).slice(0, n));
const num = (x: unknown) => (Number.isFinite(Number(x)) ? Number(x) : 0);

/**
 * Tình trạng một kiện hoàn: ngoài ghi chú còn giữ sản phẩm đã quét lúc mở kiện (items), sản phẩm của đơn (need),
 * các mã của kiện (codes, code) và dấu "video đã tự xóa" (gone). Không có tên, SĐT, địa chỉ khách.
 */
export function cleanMark(v: any): Record<string, unknown> {
  const o: Record<string, unknown> = cleanNote(v);
  if (Array.isArray(v?.items)) o.items = v.items.slice(0, 100).map((u: any) => ({ code: normSku(str(u?.code, 60)), name: str(u?.name, 200), ok: !!u?.ok, at: num(u?.at) })).filter((u: any) => u.code);
  if (Array.isArray(v?.need)) o.need = v.need.slice(0, 100).map((u: any) => ({ sku: normSku(str(u?.sku, 60)), name: str(u?.name, 200), quantity: Math.min(999, Math.max(1, Math.round(num(u?.quantity)) || 1)) })).filter((u: any) => u.sku);
  if (Array.isArray(v?.codes)) o.codes = v.codes.slice(0, 10).map((x: unknown) => normSku(str(x, 60))).filter(Boolean);
  if (v?.code != null) o.code = normSku(str(v.code, 60));
  if (num(v?.gone) > 0) o.gone = num(v.gone);
  if (v?.nguoi) o.nguoi = str(v.nguoi, 60).trim();   // người quét / chọn tình trạng (tên tài khoản kho, không phải khách)
  return o;
}

export interface NhapHoan {
  id: string;
  sku: string;
  code: string;
  qty: number;
  kind: "nhap" | "bo";
  note: string;
  at: number;
  may: string;
}

/** Một lượt nhập hàng hoàn vào kho (kind "bo": ghi "không nhập"). qty âm là lượt hủy. null nếu thiếu mã hoặc số lượng. */
export function nhapEntry(v: any): NhapHoan | null {
  const id = str(v?.id, 80);
  const sku = normSku(str(v?.sku, 60));
  const qty = Math.round(num(v?.qty));
  if (!/^[\w.-]{6,80}$/.test(id) || !sku || !qty || Math.abs(qty) > 999) return null;
  return { id, sku, code: normSku(str(v?.code, 60)), qty, kind: v?.kind === "bo" ? "bo" : "nhap", note: str(v?.note, 200), at: num(v?.at) || Date.now(), may: str(v?.may, 40) };
}

export interface LayLech {
  id: string;
  don: string;
  sku: string;
  code: string;
  thay: string;
  lyDo: string;
  at: number;
  may: string;
}

/** Một lần lấy hàng lệch khi đóng: lấy mã `sku` thay cho mã `thay` của đơn `don`. null nếu thiếu mã. */
export function lechEntry(v: any): LayLech | null {
  const id = str(v?.id, 80);
  const sku = normSku(str(v?.sku, 60));
  const thay = normSku(str(v?.thay, 60));
  const don = normSku(str(v?.don, 60));
  if (!/^[\w.-]{6,80}$/.test(id) || !sku || !thay || !don) return null;
  return { id, don, sku, code: normSku(str(v?.code, 60)), thay, lyDo: str(v?.lyDo, 100), at: num(v?.at) || Date.now(), may: str(v?.may, 40) };
}

export interface KiemKe {
  id: string;
  sku: string;
  code: string;
  qty: number;
  ke: string;
  note: string;
  at: number;
  may: string;
  nguoi?: string;
}

/** Một lượt đếm khi tổng kiểm kho: đếm được `qty` cái mã `sku` ở kệ `ke`. qty âm là lượt hủy. */
export function kiemEntry(v: any): KiemKe | null {
  const id = str(v?.id, 80);
  const sku = normSku(str(v?.sku, 60));
  const qty = Math.round(num(v?.qty));
  if (!/^[\w.-]{6,80}$/.test(id) || !sku || !qty || Math.abs(qty) > 9999) return null;
  const e: KiemKe = { id, sku, code: normSku(str(v?.code, 60)), qty, ke: str(v?.ke, 40), note: str(v?.note, 200), at: num(v?.at) || Date.now(), may: str(v?.may, 40) };
  if (v?.nguoi) e.nguoi = str(v.nguoi, 60).trim();   // tên tài khoản kho người quét (không phải khách)
  return e;
}

export interface VideoRow {
  file: string;
  ma: string;
  ma_don: string | null;
  so_don: string | null;
  che_do: string;
  bat_dau: string;
  giay: number | null;
  kich_thuoc: number | null;
  soat: string | null;
  kenh: string | null;
  loai_ma: string | null;
  may: string | null;
  da_xoa: boolean;
  cap_nhat: string;
}

/** Một dòng sổ video từ máy kho → dòng bảng kho_video. null nếu thiếu tên file, mã hoặc giờ quay. */
export function videoRow(v: any, may: string, now: Date): VideoRow | null {
  const file = String(v?.fileName ?? v?.file ?? "");
  const ma = normSku(v?.code ?? v?.ma ?? "");
  const t = Number(v?.startedAt);
  if (!/^[\w.-]{5,160}\.mp4$/i.test(file) || !ma || !Number.isFinite(t) || t <= 0) return null;
  const s = (x: unknown, n: number) => (x == null || x === "" ? null : String(x).slice(0, n));
  return {
    file,
    ma: ma.slice(0, 60),
    ma_don: s(v?.orderId, 60),
    so_don: s(v?.sysId, 30),
    che_do: v?.mode === "HH" ? "HH" : "DH",
    bat_dau: new Date(t).toISOString(),
    giay: Number.isFinite(Number(v?.durationSec)) ? Number(v.durationSec) : null,
    kich_thuoc: Number.isFinite(Number(v?.size)) ? Math.round(Number(v.size)) : null,
    soat: s(v?.check, 120),
    kenh: s(v?.source, 60),
    loai_ma: s(v?.type, 60),
    may: s(may, 40),
    da_xoa: !!v?.del,
    cap_nhat: now.toISOString(),
  };
}

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

/** Một món đổi của đơn: kho lấy `so_luong` cái mã phân loại `sang` thay cho mã `tu` của đơn. */
export interface MonDoi {
  tu: string;
  sang: string;
  so_luong: number;
}

/** Sản phẩm đổi của một đơn trong Soát đơn (quy trình "Check đơn thiếu hàng"): AI ghi sau khi khách đồng ý. */
export interface DoiDon {
  mon: MonDoi[];
  ghi_chu: string;
  nguoi: string;   // tên khóa / phòng ghi (không phải khách)
  luc: number;     // ms
}

/** Ghi chú một đơn trong Soát đơn: lý do, xử lý, tình trạng do kho ghi; `doi` do AI ghi. */
export interface SoatNote {
  lyDo?: string;
  xuLy?: string;
  state?: string;
  note?: string;
  at?: number;
  doi?: DoiDon;
  [k: string]: unknown;
}

const SKU = /^[A-Z0-9_.-]{2,60}$/;

/**
 * Kiểm danh sách món đổi: mã viết hoa, bỏ khoảng trắng; số lượng nguyên 1–99; tối đa 20 món.
 * Món sai thì báo lỗi cả danh sách (không ghi nửa vời).
 */
export function cleanDoi(v: unknown): { mon: MonDoi[]; loi: string[] } {
  const list = Array.isArray(v) ? v : [];
  const loi: string[] = [];
  const mon: MonDoi[] = [];
  if (list.length > 20) loi.push("tối đa 20 món đổi mỗi đơn");
  list.slice(0, 20).forEach((x: any, i) => {
    const tu = normSku(str(x?.tu, 60));
    const sang = normSku(str(x?.sang, 60));
    const sl = Number(x?.so_luong ?? 1);
    if (!SKU.test(tu)) loi.push(`món ${i + 1}: mã cũ "tu" không hợp lệ`);
    else if (!SKU.test(sang)) loi.push(`món ${i + 1}: mã mới "sang" không hợp lệ`);
    else if (tu === sang) loi.push(`món ${i + 1}: mã cũ và mã mới giống nhau (${tu})`);
    else if (!Number.isInteger(sl) || sl < 1 || sl > 99) loi.push(`món ${i + 1}: số lượng phải là số nguyên 1–99`);
    else mon.push({ tu, sang, so_luong: sl });
  });
  return { mon, loi };
}

/** Ghi chú mới của đơn sau khi ghi món đổi: giữ nguyên lý do / xử lý / tình trạng của kho. doi null hoặc rỗng = xóa món đổi. */
export function apDoi(note: SoatNote | null | undefined, doi: DoiDon | null): SoatNote {
  const o: SoatNote = { ...(note ?? {}) };
  if (doi && doi.mon.length) o.doi = doi;
  else delete o.doi;
  return o;
}

export interface DayDoc {
  ngay: string;
  codes: string[];
  notes: Record<string, SoatNote>;
  resetAt: number;
  updatedAt: number;
}

export async function dayGet(ngay: string): Promise<DayDoc> {
  const [codes, notes, reset] = await Promise.all([
    db().from("kho_don").select("ma, tao_luc").eq("ngay", ngay).order("tao_luc").order("ma").limit(5000),
    db().from("kho_ghi_chu").select("khoa, du_lieu, cap_nhat").eq("pham_vi", `soat:${ngay}`).limit(5000),
    db().from("kho_ghi_chu").select("du_lieu").eq("pham_vi", "ngay-reset").eq("khoa", ngay).maybeSingle(),
  ]);
  fail("kho_don", codes.error);
  fail("kho_ghi_chu", notes.error);
  fail("kho_ghi_chu", reset.error);
  let updatedAt = 0;
  const outNotes: DayDoc["notes"] = {};
  for (const r of notes.data ?? []) {
    outNotes[r.khoa] = r.du_lieu ?? {};
    updatedAt = Math.max(updatedAt, Date.parse(r.cap_nhat) || 0);
  }
  for (const r of codes.data ?? []) updatedAt = Math.max(updatedAt, Date.parse(r.tao_luc) || 0);
  const resetAt = Number((reset.data?.du_lieu as any)?.at) || 0;
  return { ngay, codes: (codes.data ?? []).map((r) => r.ma), notes: outNotes, resetAt, updatedAt: Math.max(updatedAt, resetAt) };
}

async function notesMerge(phamVi: string, notes: Record<string, unknown>, clean: (v: any) => Record<string, unknown> = cleanNote): Promise<void> {
  const keys = Object.keys(notes).filter(validKey).slice(0, 500);
  if (!keys.length) return;
  const cur = await db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", phamVi).in("khoa", keys);
  fail("kho_ghi_chu", cur.error);
  const old = new Map((cur.data ?? []).map((r) => [r.khoa, r.du_lieu ?? {}]));
  const now = new Date().toISOString();
  const rows = keys.map((k) => ({ pham_vi: phamVi, khoa: k, du_lieu: { ...(old.get(k) as object), ...clean(notes[k]), at: Date.now() }, cap_nhat: now }));
  fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert(rows)).error);
}

/**
 * Sửa danh sách và ghi chú của một ngày.
 *   add: thêm mã (bỏ qua mã đã có).   set: thay toàn bộ danh sách (đánh dấu resetAt để các máy khác bỏ bản cũ).
 *   clearNotes: xóa mọi ghi chú của ngày.   notes: gộp ghi chú theo từng mã.
 */
export async function dayWrite(ngay: string, body: { add?: unknown; set?: unknown; notes?: unknown; clearNotes?: unknown; nguon?: unknown }): Promise<DayDoc> {
  const nguon = String(body.nguon ?? "").slice(0, 40) || null;
  if (Array.isArray(body.set)) {
    const codes = cleanCodes(body.set);
    fail("kho_don", (await db().from("kho_don").delete().eq("ngay", ngay)).error);
    if (codes.length) fail("kho_don", (await db().from("kho_don").insert(codes.map((ma) => ({ ngay, ma, nguon })))).error);
    fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert({ pham_vi: "ngay-reset", khoa: ngay, du_lieu: { at: Date.now() }, cap_nhat: new Date().toISOString() })).error);
  } else {
    const codes = cleanCodes(body.add);
    if (codes.length) fail("kho_don", (await db().from("kho_don").upsert(codes.map((ma) => ({ ngay, ma, nguon })), { onConflict: "ngay,ma", ignoreDuplicates: true })).error);
  }
  if (body.clearNotes) fail("kho_ghi_chu", (await db().from("kho_ghi_chu").delete().eq("pham_vi", `soat:${ngay}`)).error);
  if (body.notes && typeof body.notes === "object") await notesMerge(`soat:${ngay}`, body.notes as Record<string, unknown>);
  return dayGet(ngay);
}

/**
 * Ghi (hoặc xóa khi `mon` rỗng) sản phẩm đổi của một đơn trong Soát đơn ngày `ngay`. Lưu vào ghi chú soát của đơn
 * (kho_ghi_chu, pham_vi soat:<ngay>, trường `doi`), giữ nguyên lý do / xử lý / tình trạng kho đã ghi.
 * Mã đơn phải có trong danh sách của ngày, không thì báo lỗi. Trang kho ghi ghi chú chỉ gửi lyDo/xuLy/state nên không xóa mất `doi`.
 */
export async function doiGhi(ngay: string, maDon: string, mon: MonDoi[], ghiChu: string, nguoi: string, now = Date.now()): Promise<{ ma: string; truoc: DoiDon | null; sau: DoiDon | null }> {
  const ma = normSku(maDon);
  const day = await dayGet(ngay);
  if (!day.codes.includes(ma)) {
    throw new Error(`Mã đơn ${ma} không có trong Soát đơn ngày ${ngay} (${day.codes.length} mã). Thêm đơn bằng mk_kho_them_don trước, hoặc kiểm lại ngày.`);
  }
  const cu = day.notes[ma] ?? {};
  const doi: DoiDon | null = mon.length ? { mon, ghi_chu: str(ghiChu, 300).trim(), nguoi: str(nguoi, 60).trim(), luc: now } : null;
  const moi = apDoi(cu, doi);
  moi.at = now;
  fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert({ pham_vi: `soat:${ngay}`, khoa: ma, du_lieu: moi, cap_nhat: new Date(now).toISOString() })).error);
  return { ma, truoc: cu.doi ?? null, sau: doi };
}

/** Tình trạng kiện hoàn (đúng đủ / thiếu / lỗi / sai, ghi chú) của 90 ngày gần nhất. */
export async function marksGet(): Promise<{ marks: Record<string, Record<string, unknown>> }> {
  const since = new Date(Date.now() - 90 * 86400_000).toISOString();
  const rows = await allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "hoan").gte("cap_nhat", since).order("khoa"));
  return { marks: Object.fromEntries(rows.map((r) => [r.khoa, r.du_lieu ?? {}])) };
}

export async function markSet(khoa: string, duLieu: unknown): Promise<void> {
  await notesMerge("hoan", { [khoa]: duLieu }, cleanMark);
}

/** Sổ chỉ thêm (mỗi lượt một dòng, không sửa; dòng đã có thì bỏ qua) lưu trong kho_ghi_chu theo phạm vi. */
async function logAdd<T extends { id: string }>(phamVi: string, rows: unknown, clean: (v: any) => T | null): Promise<{ saved: number; skipped: number }> {
  const list = Array.isArray(rows) ? rows.slice(0, 500) : [];
  const good = new Map<string, T>();
  for (const v of list) {
    const e = clean(v);
    if (e) good.set(e.id, e);
  }
  if (good.size) {
    const now = new Date().toISOString();
    const up = [...good.values()].map(({ id, ...d }) => ({ pham_vi: phamVi, khoa: id, du_lieu: d, cap_nhat: now }));
    fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert(up, { onConflict: "pham_vi,khoa", ignoreDuplicates: true })).error);
  }
  return { saved: good.size, skipped: list.length - good.size };
}

async function logList<T extends { id: string }>(phamVi: string, days: number): Promise<{ entries: T[] }> {
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const rows = await allRows<{ khoa: string; du_lieu: Omit<T, "id"> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", phamVi).gte("cap_nhat", since).order("khoa"));
  return { entries: rows.map((r) => ({ id: r.khoa, ...r.du_lieu }) as T) };
}

/** Sổ nhập hàng hoàn (lượt hủy là một dòng số âm), 180 ngày gần nhất. */
export const nhapAdd = (rows: unknown) => logAdd("nhap-hoan", rows, nhapEntry);
export const nhapList = () => logList<NhapHoan>("nhap-hoan", 180);

/** Sổ đếm của một đợt tổng kiểm kho (đợt đặt theo ngày bắt đầu, YYYY-MM-DD). */
export const kiemAdd = (dot: string, rows: unknown) => logAdd(`kiem-ke:${dot}`, rows, kiemEntry);
export const kiemList = (dot: string) => logList<KiemKe>(`kiem-ke:${dot}`, 365);

/** Sổ quét kiểm một phiếu hàng xưởng về (id lần hàng về sx_hang_ve): mỗi lượt quét một dòng, lượt hủy là số âm. */
export const veAdd = (phieu: number, rows: unknown) => logAdd(`kiem-ve:${phieu}`, rows, kiemEntry);
export const veList = (phieu: number) => logList<KiemKe>(`kiem-ve:${phieu}`, 365);

/** Sổ lấy hàng lệch khi đóng, 90 ngày gần nhất. */
export const lechAdd = (rows: unknown) => logAdd("lay-lech", rows, lechEntry);
export const lechList = () => logList<LayLech>("lay-lech", 90);

export async function videoUpsert(rows: unknown, may: unknown): Promise<{ saved: number; skipped: number }> {
  const list = Array.isArray(rows) ? rows.slice(0, 500) : [];
  const now = new Date();
  const good = new Map<string, VideoRow>();
  for (const v of list) {
    const r = videoRow(v, String(may ?? ""), now);
    if (r) good.set(r.file, r);
  }
  if (good.size) fail("kho_video", (await db().from("kho_video").upsert([...good.values()])).error);
  return { saved: good.size, skipped: list.length - good.size };
}

export async function videoList(days: number): Promise<{ rows: VideoRow[] }> {
  const since = new Date(Date.now() - Math.min(90, Math.max(1, days)) * 86400_000).toISOString();
  const rows = await allRows<VideoRow>(() => db().from("kho_video").select("*").eq("da_xoa", false).gte("bat_dau", since).order("bat_dau", { ascending: false }).order("file"));
  return { rows };
}

/* Danh sách đơn Viettel Post đang hoàn, lấy từ mail "Báo cáo vận hành" hằng ngày của Viettel Post. */

export interface VtpMailDoc {
  status: string;
  reason: string;
  ngay: string;
  first: number;
  /** Lần cuối phòng Vận hành kiểm trang Viettel Post thấy đơn này (ms). Chỉ có khi đơn được ghi từ lượt kiểm trang. */
  kiem?: number;
  /** "trang" = ghi từ lượt kiểm trang Viettel Post; không có = từ báo cáo mail. */
  nguon?: string;
  id?: string;
  channel?: string;
  kind?: string;
  codes?: string[];
  items?: Array<{ sku: string; name: string; detail: string; quantity: number }>;
}

/** Dòng từ báo cáo mail → { mã, trạng thái, lý do }. Bỏ dòng không phải mã, bỏ trùng (giữ dòng đầu). */
export function cleanVtpRows(v: unknown, max = 300): Array<{ ma: string; status: string; reason: string }> {
  if (!Array.isArray(v)) return [];
  const out = new Map<string, { ma: string; status: string; reason: string }>();
  for (const x of v) {
    const ma = normSku(x?.ma == null ? "" : String(x.ma));
    if (!CODE.test(ma) || out.has(ma)) continue;
    out.set(ma, { ma, status: String(x?.status ?? x?.trang_thai ?? "").trim().slice(0, 80), reason: String(x?.reason ?? x?.ly_do ?? "").trim().slice(0, 200) });
    if (out.size >= max) break;
  }
  return [...out.values()];
}

/** Khâu của báo cáo mail Viettel Post mà phần mềm giữ: hoàn (kiện đang về) và giao (đơn giao có vấn đề). */
export type VtpKhau = "hoan" | "giao";
const VTP_SCOPE: Record<VtpKhau, string> = { hoan: "hoan-vtp", giao: "giao-vtp" };

/** Các đơn Viettel đã lưu của một khâu (45 ngày kể từ lần cuối có trong báo cáo) và ngày báo cáo mới nhất đã nhận. */
export async function vtpMailGet(khau: VtpKhau = "hoan"): Promise<{ docs: Record<string, VtpMailDoc>; last: { ngay: string; at: number; n: number } | null }> {
  const scope = VTP_SCOPE[khau];
  const since = new Date(Date.now() - 45 * 86400_000).toISOString();
  const [rows, meta] = await Promise.all([
    allRows<{ khoa: string; du_lieu: VtpMailDoc }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", scope).gte("cap_nhat", since).order("khoa")),
    db().from("kho_ghi_chu").select("du_lieu").eq("pham_vi", `${scope}-meta`).eq("khoa", "last").maybeSingle(),
  ]);
  fail("kho_ghi_chu", meta.error);
  const m = meta.data?.du_lieu as any;
  return { docs: Object.fromEntries(rows.map((r) => [r.khoa, r.du_lieu])), last: m?.ngay ? { ngay: String(m.ngay), at: Number(m.at) || 0, n: Number(m.n) || 0 } : null };
}

export async function vtpMailSave(ngay: string, docs: Record<string, VtpMailDoc>, khau: VtpKhau = "hoan", opt: { giuMeta?: boolean } = {}): Promise<void> {
  const scope = VTP_SCOPE[khau];
  if (khau === "hoan") await cacheDrop("hoan");
  const now = new Date().toISOString();
  const rows = Object.entries(docs).map(([khoa, du_lieu]) => ({ pham_vi: scope, khoa, du_lieu, cap_nhat: now }));
  if (rows.length) fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert(rows)).error);
  // Lượt kiểm trang chỉ thêm/cập nhật đơn, không đổi "ngày báo cáo mới nhất" của báo cáo mail.
  if (opt.giuMeta) return;
  fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert({ pham_vi: `${scope}-meta`, khoa: "last", du_lieu: { ngay, at: Date.now(), n: rows.length }, cap_nhat: now })).error);
}

/* Kết quả xử lý đơn giao có vấn đề (CSKH, sale ghi): một trong các kết quả đã biết và một dòng ghi chú. */

export const GIAO_KQ = ["phat-lai", "cho-hoan", "sua-thong-tin", "chua-lien-lac"] as const;

/** Chỉ giữ kết quả đã biết (hoặc rỗng = bỏ chọn) và ghi chú tối đa 300 ký tự. */
export function cleanGiaoMark(v: any): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (v?.state != null) {
    const s = String(v.state);
    if (s === "" || (GIAO_KQ as readonly string[]).includes(s)) o.state = s;
  }
  if (v?.note != null) o.note = String(v.note).trim().slice(0, 300);
  return o;
}

export async function giaoMarksGet(): Promise<Record<string, Record<string, unknown>>> {
  const since = new Date(Date.now() - 45 * 86400_000).toISOString();
  const rows = await allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "giao-vtp-xl").gte("cap_nhat", since).order("khoa"));
  return Object.fromEntries(rows.map((r) => [r.khoa, r.du_lieu ?? {}]));
}

/* Đơn đã hủy sau khi kho đóng: kho ghi đã lấy lại hàng hay hàng đã đi mất. */
export const HUY_KQ = ["lay-lai", "da-di"] as const;

export function cleanHuyMark(v: any): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (v?.state != null) {
    const s = String(v.state);
    if (s === "" || (HUY_KQ as readonly string[]).includes(s)) o.state = s;
  }
  if (v?.note != null) o.note = String(v.note).trim().slice(0, 300);
  return o;
}

export async function huyMarksGet(): Promise<Record<string, Record<string, unknown>>> {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const rows = await allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "huy-sau-dong").gte("cap_nhat", since).order("khoa"));
  return Object.fromEntries(rows.map((r) => [r.khoa, r.du_lieu ?? {}]));
}

export async function huyMarkSet(ma: string, duLieu: unknown): Promise<void> {
  await notesMerge("huy-sau-dong", { [ma]: duLieu }, cleanHuyMark);
}

export async function giaoMarkSet(ma: string, duLieu: unknown): Promise<void> {
  await notesMerge("giao-vtp-xl", { [ma]: duLieu }, cleanGiaoMark);
}

/* Bộ nhớ đệm cho các lời gọi chậm (hàng hoàn ~1 phút, danh mục sản phẩm ~6 giây): lưu kết quả vào kho_ghi_chu. */

/** Bản đã lưu còn dùng được không: có giờ lưu, chưa quá hạn, không nằm ở tương lai. */
export function cacheFresh(at: unknown, ttlMs: number, now: number): boolean {
  const t = Number(at);
  return Number.isFinite(t) && t > 0 && t <= now && now - t < ttlMs;
}

/**
 * Trả bản đã lưu nếu còn hạn; không thì chạy fn, lưu lại rồi trả. Lỗi đọc/ghi bộ nhớ đệm không làm hỏng lời gọi.
 * keep: chỉ lưu kết quả đạt (ví dụ không có lỗi nguồn).  force: bỏ qua bản đã lưu.
 */
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>, keep: (v: T) => boolean = () => true, force = false): Promise<T> {
  if (!force) {
    try {
      const r = await db().from("kho_ghi_chu").select("du_lieu").eq("pham_vi", "cache").eq("khoa", key).maybeSingle();
      const d = r.data?.du_lieu as any;
      if (!r.error && d && cacheFresh(d.at, ttlMs, Date.now())) return d.v as T;
    } catch {
      /* đọc không được thì tính lại */
    }
  }
  const v = await fn();
  if (keep(v)) {
    try {
      await db().from("kho_ghi_chu").upsert({ pham_vi: "cache", khoa: key, du_lieu: { at: Date.now(), v }, cap_nhat: new Date().toISOString() });
    } catch {
      /* ghi không được thì lần sau tính lại */
    }
  }
  return v;
}

export async function cacheDrop(key: string): Promise<void> {
  try {
    await db().from("kho_ghi_chu").delete().eq("pham_vi", "cache").eq("khoa", key);
  } catch {
    /* bỏ qua */
  }
}
