/**
 * Đối soát đơn tới điểm kết thúc (anh Tùng 08/12/2026).
 * Mỗi đơn đã đóng (có video đóng hàng) phải đi tới một trong các điểm kết thúc:
 *   đã thanh toán (tiền rút về tài khoản) · hoàn đã về kho · hủy đã lấy lại hàng.
 * Sau giao thành công (anh 08/12): chưa thu tiền → đã thu tiền (tiền vào ví Shopee) → đã thanh toán (rút về tài khoản).
 * Tiến trình lấy thẳng từ sàn/hãng (anh chốt 08/12: không dựa Pancake). Đợt 1: Shopee
 * (bảng orders + order_escrow do Autopilot đồng bộ từ Shopee API). Chỉ đọc.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { cached } from "./kho-store";
import { allRows, db } from "./supabase";

export type ChangDon =
  | "chua_dong" // đơn đã thanh toán/xác nhận, kho chưa đóng (chưa có video)
  | "chua_co_so" // video có, Shopee chưa có số đơn (chờ đồng bộ)
  | "cho_lay" // đã đóng, hãng chưa lấy
  | "dang_giao"
  | "da_giao_chua_thu" // giao thành công, tiền chưa vào ví Shopee
  | "da_thu_tien" // tiền đã vào ví Shopee, chưa rút về tài khoản
  | "dang_hoan"
  | "huy_chua_lay" // đơn hủy sau khi đóng, chưa lấy lại hàng
  | "da_thanh_toan" // kết thúc: tiền đã rút về tài khoản
  | "hoan_ve_kho" // kết thúc
  | "hoan_don_so" // kết thúc: hoàn của đơn đặt trước mốc dọn sổ, kho chưa quét (xem donSo)
  | "huy_don_so" // kết thúc: hủy sau đóng của đơn đặt trước mốc dọn sổ, chưa bấm lấy lại
  | "huy_lay_lai" // kết thúc
  | "huy_truoc_dong" // kết thúc: hủy khi hàng chưa ra khỏi kho (chỉ để tính tỉ lệ hủy)
  | "hoan_tien"; // kết thúc: sàn hoàn tiền cho khách, không trả hàng về

// anh Tùng 08/12/2026: "đơn đã về ví thì cho là hoàn thành cũng được" → "Đã thu, chưa về tài khoản" (tiền đã vào ví sàn / hãng đang giữ) cũng là kết thúc.
export const KET_THUC: ReadonlySet<ChangDon> = new Set(["da_thu_tien", "da_thanh_toan", "hoan_ve_kho", "huy_lay_lai", "huy_truoc_dong", "hoan_tien", "hoan_don_so", "huy_don_so"]);

/**
 * Dọn sổ (anh Tùng 08/12/2026: "em clear các đơn hoàn hủy trước 25/11 đi"). Kho mới quét kiện hoàn trên phần mềm từ khoảng 25/11,
 * nên đơn ĐẶT trước mốc này còn "đang hoàn" / "hủy chưa lấy lại" chỉ là chưa ghi nhận: coi như đã xong.
 * Đánh dấu chặng riêng (không ghi là kho đã quét về) để vẫn phân biệt được. Không ghi gì vào sổ; đổi mốc bằng KHO_DON_SO_TRUOC=YYYY-MM-DD.
 */
/**
 * Gộp số đối soát 3 kênh (Shopee, Facebook / Viettel, TikTok) từ ngày tu, có bản lưu nén 5 phút, đã dọn sổ.
 * Dùng chung cho trang kho (GET ?doisoat=1) và nguồn đọc "doi_soat" của các phòng AI.
 */
export async function doiSoatGop(tu: string, moi = false): Promise<{ rows: Array<DongDoiSoat & { kenh: string }>; loi: string[]; vtp: { nhapLuc: number | null; soVd: number }; donSoTruoc: number; [k: string]: unknown }> {
  const goi = await cached(`doisoat2:${tu}`, 5 * 60_000, async () => {
    const [sp, vt, tk] = await Promise.all([doiSoatShopee(tu), doiSoatViettel(tu), doiSoatTiktok(tu).catch((e) => ({ rows: [] as DongDoiSoat[], loi: ["TikTok: " + (e instanceof Error ? e.message : String(e))] }))]);
    let rows = [...sp.rows.map((x) => ({ ...x, kenh: "Shopee" })), ...vt.rows.map((x) => ({ ...x, kenh: "Facebook" })), ...tk.rows.map((x) => ({ ...x, kenh: "TikTok" }))];
    const noiLoi: string[] = [];
    try {
      const so = await soHoanHuy();
      const { pancakeGet } = await import("./kho");
      const n = await noiMaPancake(rows, so.veKho, so.layLai, pancakeGet);
      rows = n.rows;
      noiLoi.push(...n.loi.slice(0, 5));
    } catch (e) {
      noiLoi.push(`nối mã Pancake: ${e instanceof Error ? e.message : String(e)}`);
    }
    const kq = { ...sp, loi: [...sp.loi, ...tk.loi, ...noiLoi], rows, vtp: { nhapLuc: vt.nhapLuc, soVd: vt.soVd } };
    return { z: gzipSync(JSON.stringify(kq)).toString("base64") }; // bản lưu nén (anh 08/12: lưu có tốn không)
  }, () => true, moi);
  const kq = JSON.parse(gunzipSync(Buffer.from(goi.z, "base64")).toString("utf8"));
  const moc = mocDonSo();
  return { ...kq, rows: donSo(kq.rows ?? [], moc), donSoTruoc: moc }; // dọn sổ hoàn / hủy đơn đặt trước mốc (anh 08/12)
}

const TEN_CHANG: Record<ChangDon, string> = {
  chua_dong: "Chưa đóng", chua_co_so: "Chưa có số sàn / hãng", cho_lay: "Đã đóng, hãng chưa lấy", dang_giao: "Đang giao", da_giao_chua_thu: "Giao xong, chưa thu tiền",
  da_thu_tien: "Đã thu, chưa về tài khoản", dang_hoan: "Đang hoàn", huy_chua_lay: "Hủy sau đóng, chưa lấy lại", da_thanh_toan: "Đã về tài khoản", hoan_ve_kho: "Hoàn đã về kho",
  huy_lay_lai: "Hủy, đã lấy lại", huy_truoc_dong: "Hủy trước khi đóng", hoan_tien: "Hoàn tiền, không trả hàng", hoan_don_so: "Hoàn, đã dọn sổ", huy_don_so: "Hủy, đã dọn sổ",
};
const thangVn = (ms: number | null) => (ms == null ? "?" : new Date(ms + 7 * 3600_000).toISOString().slice(0, 7));
const gioVn = (ms: number | null) => (ms == null ? null : new Date(ms + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " "));

/**
 * Bản tóm tắt cho phòng AI: số đơn theo tháng đặt × chặng, và danh sách đơn CHƯA kết thúc (lọc tháng / chặng / kênh).
 * Không có tên, SĐT, địa chỉ khách (nguồn số không có các trường này).
 */
export function tomTatDoiSoat(rows: Array<DongDoiSoat & { kenh?: string }>, o: { thang?: string; chang?: string[]; kenh?: string; toiDa: number }) {
  const theoThang: Record<string, { don: number; ket_thuc: number; con_do: number; chang: Record<string, number>; phi_hoan: Record<string, { don: number; tien: number }> }> = {};
  for (const r of rows) {
    const m = thangVn(r.tao_luc);
    const t = (theoThang[m] ??= { don: 0, ket_thuc: 0, con_do: 0, chang: {}, phi_hoan: {} });
    if (r.phi_hoan) {
      const k = (t.phi_hoan[r.kenh ?? "?"] ??= { don: 0, tien: 0 });
      k.don++;
      k.tien += r.phi_hoan;
    }
    t.don++;
    if (KET_THUC.has(r.chang)) t.ket_thuc++;
    else t.con_do++;
    t.chang[TEN_CHANG[r.chang] ?? r.chang] = (t.chang[TEN_CHANG[r.chang] ?? r.chang] ?? 0) + 1;
  }
  // có chọn chặng thì liệt kê đúng chặng đó (kể cả chặng đã tính kết thúc như "đã thu"); không chọn thì chỉ đơn chưa kết thúc
  const loc = rows.filter((r) => (o.chang?.length ? o.chang.includes(r.chang) : !KET_THUC.has(r.chang)) && (!o.thang || thangVn(r.tao_luc) === o.thang) && (!o.kenh || r.kenh === o.kenh));
  loc.sort((a, b) => (a.tao_luc ?? 0) - (b.tao_luc ?? 0));
  return {
    theo_thang_dat: theoThang,
    don_chua_ket_thuc: {
      tong: loc.length,
      hien: Math.min(loc.length, o.toiDa),
      ds: loc.slice(0, o.toiDa).map((r) => ({
        ma_don: r.ma_don, kenh: r.kenh ?? null, chang: r.chang, chang_ten: TEN_CHANG[r.chang] ?? r.chang, trang_thai: r.trang_thai, ly_do: r.ly_do ?? null,
        dat_luc: gioVn(r.tao_luc), dong_luc: gioVn(r.dong_luc), lay_luc: gioVn(r.lay_luc), thu_luc: gioVn(r.thu_luc), ngay_tu_dong: r.ngay_tu_dong, ngay_tu_lay: r.ngay_tu_lay,
        gia_tri: r.gia_tri, tien_ve: r.tien_ve, phi_vc: r.phi_vc ?? null, phi_hoan: r.phi_hoan ?? null, khong_video: r.khong_video,
      })),
    },
  };
}

export function mocDonSo(env = process.env.KHO_DON_SO_TRUOC): number {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(env ?? "").trim()) ? String(env).trim() : "2026-11-25";
  return Date.parse(`${d}T00:00:00+07:00`);
}
export function donSo<T extends { chang: ChangDon; tao_luc: number | null }>(rows: T[], truocMs: number): T[] {
  return rows.map((r) => {
    if (r.tao_luc == null || r.tao_luc >= truocMs) return r;
    if (r.chang === "dang_hoan") return { ...r, chang: "hoan_don_so" as ChangDon };
    if (r.chang === "huy_chua_lay") return { ...r, chang: "huy_don_so" as ChangDon };
    return r;
  });
}

export interface VideoDong {
  ma_don: string;
  bat_dau: string; // ISO
}
export interface DonShopee {
  order_sn: string;
  shop_id: number;
  create_time?: number | null; // giây unix
  order_status: string | null;
  total_amount: number | null;
  pickup_done_time: number | null; // giây unix
}
export interface TienVe {
  order_sn: string;
  escrow_amount: number | null;
  refund_amount: number | null;
  raw?: any; // order_income của escrow (phí từng khoản)
}

/** Ví Shopee: tiền từng đơn vào ví lúc nào (ESCROW_VERIFIED_ADD) và các lần rút về tài khoản theo shop. */
export interface ViShopee {
  thu: Map<string, { luc: number; tien: number }>; // order_sn → ms, số tiền
  rut: Map<number, number[]>; // shop_id → các lần rút (ms, tăng dần)
}

export interface DongDoiSoat {
  ma_don: string;
  shop_id: number | null;
  trang_thai: string | null; // trạng thái Shopee
  chang: ChangDon;
  dong_luc: number | null; // ms, null = chưa có video đóng
  tao_luc: number | null; // ms, lúc đặt đơn
  khong_video: boolean; // đơn đã đi (hãng lấy/giao/xong) mà kho không có video đóng
  lay_luc: number | null; // ms, hãng đã lấy
  gia_tri: number | null; // tiền đơn
  tien_ve: number | null; // tiền về (escrow / tiền vào ví)
  thu_luc: number | null; // ms, tiền vào ví Shopee
  tt_luc: number | null; // ms, lần rút về tài khoản
  hoan_tien: number | null; // tiền đã hoàn cho khách (hoàn một phần)
  phi_vc?: number | null; // phí vận chuyển shop chịu
  phi_hoan?: number | null; // phí chuyển hoàn shop chịu
  ngay_tu_dong: number; // số ngày từ lúc đóng (chưa đóng: từ lúc đặt)
  ngay_tu_lay: number | null;
  kenh?: string; // Shopee / Facebook (Viettel)
  ly_do?: string; // lý do hãng ghi
}

const NGAY = 86400_000;
const PHI_HOAN_SHOPEE = 2700; // phí hoàn Shopee 2.700đ/đơn (CLAUDE.md) khi chưa có số escrow
const so0 = (v: unknown) => Number(v ?? 0) || 0;
/** Phí vận chuyển, phí hoàn của đơn Shopee từ escrow (cùng cách tính với Autopilot fees.ts). */
export function phiShopee(raw: any, chang: ChangDon): { phi_vc: number | null; phi_hoan: number | null } {
  const hoan = chang === "dang_hoan" || chang === "hoan_ve_kho";
  if (!raw && chang === "hoan_tien") return { phi_vc: null, phi_hoan: 0 };
  if (!raw) return { phi_vc: null, phi_hoan: hoan ? PHI_HOAN_SHOPEE : null };
  const vc = Math.max(0, so0(raw.actual_shipping_fee) - so0(raw.shopee_shipping_rebate) - so0(raw.buyer_paid_shipping_fee) - so0(raw.shipping_fee_discount_from_3pl));
  const ph = so0(raw.reverse_shipping_fee) + so0(raw.final_return_to_seller_shipping_fee);
  return { phi_vc: vc, phi_hoan: ph || (hoan ? PHI_HOAN_SHOPEE : 0) };
}
const num = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));

/**
 * Xếp chặng cho mọi đơn: đơn có video đóng, và đơn Shopee đặt từ tuMs chưa có video (chưa đóng, hoặc đã đi mà không quay).
 * Bỏ đơn chưa thanh toán và đơn hủy khi chưa đóng (hàng chưa ra khỏi kho).
 * veKho: mã đơn đã có kiện hoàn quét về kho; layLai: đơn hủy kho đã ghi lấy lại.
 */
export function tinhDoiSoat(
  videos: VideoDong[],
  don: DonShopee[],
  tien: TienVe[],
  veKho: Set<string>,
  layLai: Set<string>,
  now = Date.now(),
  tuMs = 0,
  vi: ViShopee = { thu: new Map(), rut: new Map() },
  traHang: Map<string, { can_tra: boolean | null }> = new Map(), // yêu cầu trả hàng / hoàn tiền Shopee còn hiệu lực
): DongDoiSoat[] {
  const dong = new Map<string, number>();
  for (const v of videos) {
    const ma = String(v.ma_don || "").toUpperCase();
    const t = Date.parse(v.bat_dau);
    if (!ma || !Number.isFinite(t)) continue;
    if (!dong.has(ma) || t < dong.get(ma)!) dong.set(ma, t); // đóng lại nhiều lần: lấy lần đầu
  }
  const byDon = new Map(don.map((d) => [d.order_sn.toUpperCase(), d]));
  const byTien = new Map(tien.map((t) => [t.order_sn.toUpperCase(), t]));
  const keys = new Set(dong.keys());
  for (const d of don) {
    const ma = d.order_sn.toUpperCase();
    if (keys.has(ma)) continue;
    const st = d.order_status ?? "";
    if (st === "UNPAID" || !st) continue;
    if (tuMs && (d.create_time ?? 0) * 1000 < tuMs) continue;
    keys.add(ma);
  }
  const out: DongDoiSoat[] = [];
  for (const ma of keys) {
    const dongLuc = dong.get(ma) ?? null;
    const d = byDon.get(ma) ?? null;
    const t = byTien.get(ma) ?? null;
    const st = d?.order_status ?? null;
    const lay = d?.pickup_done_time ? d.pickup_done_time * 1000 : null;
    const taoLuc = d?.create_time ? d.create_time * 1000 : null;
    const thu = vi.thu.get(ma) ?? null;
    let ttLuc: number | null = null;
    if (thu && d) ttLuc = (vi.rut.get(d.shop_id) ?? []).find((x) => x >= thu.luc) ?? null;
    let chang: ChangDon;
    if (dongLuc == null && !lay && (st === "READY_TO_SHIP" || st === "PROCESSED" || st === "RETRY_SHIP")) chang = "chua_dong";
    else if ((st === "CANCELLED" || st === "IN_CANCEL") && dongLuc == null && !lay && !veKho.has(ma)) chang = "huy_truoc_dong";
    else if (traHang.has(ma)) chang = traHang.get(ma)!.can_tra === false ? "hoan_tien" : veKho.has(ma) ? "hoan_ve_kho" : "dang_hoan"; // anh 08/12: đếm đủ đơn trả hàng sau khi đã giao
    else if (thu && ttLuc) chang = "da_thanh_toan";
    else if (thu || (st === "COMPLETED" && t && num(t.escrow_amount) != null)) chang = "da_thu_tien";
    else if (st === "COMPLETED") chang = "da_giao_chua_thu";
    else if (veKho.has(ma)) chang = st === "CANCELLED" || st === "IN_CANCEL" ? "huy_lay_lai" : "hoan_ve_kho";
    else if (st === "CANCELLED" || st === "IN_CANCEL") chang = layLai.has(ma) ? "huy_lay_lai" : "huy_chua_lay";
    else if (st === "TO_RETURN") chang = "dang_hoan";
    else if (st === "TO_CONFIRM_RECEIVE") chang = "da_giao_chua_thu";
    else if (st === "SHIPPED" || lay) chang = "dang_giao";
    else if (!d) chang = "chua_co_so";
    else chang = "cho_lay";
    out.push({
      ma_don: ma,
      shop_id: d?.shop_id ?? null,
      trang_thai: st,
      chang,
      dong_luc: dongLuc,
      tao_luc: taoLuc,
      khong_video: dongLuc == null && chang !== "chua_dong" && chang !== "huy_truoc_dong",
      lay_luc: lay,
      gia_tri: num(d?.total_amount),
      tien_ve: thu ? thu.tien : num(t?.escrow_amount),
      thu_luc: thu?.luc ?? null,
      tt_luc: ttLuc,
      hoan_tien: num(t?.refund_amount),
      ...phiShopee(t?.raw, chang),
      ngay_tu_dong: Math.max(0, Math.floor((now - (dongLuc ?? taoLuc ?? now)) / NGAY)),
      ngay_tu_lay: lay ? Math.max(0, Math.floor((now - lay) / NGAY)) : null,
    });
  }
  return out.sort((a, b) => (a.dong_luc ?? a.tao_luc ?? 0) - (b.dong_luc ?? b.tao_luc ?? 0));
}

/** Mã đơn của kiện hoàn đã quét về kho (sổ hàng hoàn), và đơn hủy kho đã ghi lấy lại. */
export function maTuSoHoan(marks: Record<string, Record<string, unknown>>): Set<string> {
  const s = new Set<string>();
  for (const m of Object.values(marks)) {
    if (!m || !m.state) continue;
    if (m.code) s.add(String(m.code).toUpperCase());
    if (Array.isArray(m.codes)) for (const c of m.codes) s.add(String(c).toUpperCase());
  }
  return s;
}

/** Đọc ví Shopee một shop từ fromSec tới toSec (mỗi lần tối đa 15 ngày). Không lưu tên người mua. */
export async function docViShopee(shopId: number, fromSec: number, toSec: number, call: (shopId: number, ep: string, p: Record<string, unknown>) => Promise<any>): Promise<{ thu: [string, { luc: number; tien: number }][]; rut: number[] }> {
  const thu: [string, { luc: number; tien: number }][] = [];
  const rut: number[] = [];
  for (let a = fromSec; a < toSec; a += 14 * 86400) {
    const b = Math.min(toSec, a + 14 * 86400);
    for (const loai of ["ESCROW_VERIFIED_ADD", "WITHDRAWAL_CREATED"]) {
      for (let page = 0; page < 60; page++) {
        const res = await call(shopId, "payment.get_wallet_transaction_list", { page_no: page, page_size: 100, create_time_from: a, create_time_to: b, transaction_type: loai });
        const list: any[] = res?.response?.transaction_list ?? [];
        for (const x of list) {
          if (x?.status && x.status !== "COMPLETED") continue;
          const luc = Number(x?.create_time) * 1000;
          if (!Number.isFinite(luc)) continue;
          if (loai === "ESCROW_VERIFIED_ADD" && x?.order_sn) thu.push([String(x.order_sn).toUpperCase(), { luc, tien: Number(x.amount) || 0 }]);
          if (loai === "WITHDRAWAL_CREATED") rut.push(luc);
        }
        if (!res?.response?.more || !list.length) break;
      }
    }
  }
  return { thu, rut: rut.sort((x, y) => x - y) };
}

function chunk<T>(a: T[], n: number): T[][] {
  const o: T[][] = [];
  for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n));
  return o;
}

/** Đọc số Shopee: mọi đơn đặt từ ngày `tu` (YYYY-MM-DD, giờ VN) và mọi đơn có video đóng từ ngày đó. */
const DO_DANG = new Set(["UNPAID", "READY_TO_SHIP", "PROCESSED", "RETRY_SHIP", "SHIPPED", "TO_CONFIRM_RECEIVE", "IN_CANCEL"]);
/** Đơn Shopee còn trạng thái dở, đặt quá `ngay` ngày: cần hỏi lại Shopee. Tối đa `toiDa` đơn mỗi lần (mỗi 50 đơn 1 lần gọi). */
export function donCanLamMoi(don: DonShopee[], now: number, ngay = 3, toiDa = 200): Array<[number, string[]]> {
  const moc = Math.floor((now - ngay * NGAY) / 1000);
  const theoShop = new Map<number, string[]>();
  let n = 0;
  for (const d of [...don].sort((a, b) => (a.create_time ?? 0) - (b.create_time ?? 0))) {
    if (n >= toiDa) break;
    if (!DO_DANG.has(d.order_status ?? "") || (d.create_time ?? 0) > moc) continue;
    const l = theoShop.get(d.shop_id) ?? [];
    l.push(d.order_sn);
    theoShop.set(d.shop_id, l);
    n++;
  }
  return [...theoShop];
}

/** Video đóng bằng số đơn Pancake (5–7 chữ số) hoặc mã vận đơn hãng khác Viettel (SPXVN…, GHN…): không phải mã đơn sàn. */
export const maCanTraPancake = (ma: string) => /^\d{5,7}$/.test(ma) || (/^[A-Z]{2,6}\d{6,}[A-Z0-9]*$/.test(ma) && !/^PKE/.test(ma));

/** Trạng thái đơn Pancake → chặng đối soát (đơn đổi hàng, đơn đi hãng khác Viettel). */
export function changPancake(o: any, veKho: Set<string>, layLai: Set<string>, ma: string): ChangDon {
  const st = Number(o?.status);
  const co = (s: Set<string>) => s.has(ma) || s.has(String(o?.partner?.extend_code ?? "").toUpperCase());
  if (st === 3 || st === 16) return o?.partner?.paid_at || Number(o?.cod ?? 0) === 0 ? "da_thanh_toan" : "da_thu_tien";
  if (st === 4 || st === 5 || st === 15) return co(veKho) ? "hoan_ve_kho" : "dang_hoan";
  if (st === 6 || st === 7) return co(layLai) ? "huy_lay_lai" : "huy_chua_lay";
  if (st === 2) return "dang_giao";
  return "cho_lay";
}

/**
 * Việc #818 mục 3: dòng "Chưa có số" mà video đóng bằng số đơn Pancake hoặc mã vận đơn hãng khác.
 * Tra Pancake (chỉ đọc): đơn đi Viettel có trong file Viettel thì gộp vào dòng Viettel đó (bỏ dòng trùng);
 * còn lại lấy chặng theo trạng thái Pancake. Tối đa `toiDa` lần tra mỗi lượt.
 */
export async function noiMaPancake(
  rows: Array<DongDoiSoat & { kenh: string }>,
  veKho: Set<string>,
  layLai: Set<string>,
  get: (path: string, params: Record<string, string | number>) => Promise<any>,
  toiDa = 80,
): Promise<{ rows: Array<DongDoiSoat & { kenh: string }>; loi: string[] }> {
  const theoMa = new Map(rows.map((r) => [r.ma_don.toUpperCase(), r]));
  const can = rows.filter((r) => r.chang === "chua_co_so" && maCanTraPancake(r.ma_don.toUpperCase())).slice(0, toiDa);
  const bo = new Set<DongDoiSoat>();
  const loi: string[] = [];
  // tra song song từng nhóm 8 (trang kho giới hạn 60 giây)
  const tra = async (ma: string): Promise<any> => {
    try {
      return /^\d+$/.test(ma) ? (await get(`orders/${ma}`, {}))?.data : ((await get("orders", { search: ma, page_size: 5, page_number: 1 }))?.data ?? [])[0];
    } catch (e) {
      loi.push(`Pancake ${ma}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  };
  const ketQua = new Map<DongDoiSoat, any>();
  for (const nhom of chunk(can, 8)) {
    const kq = await Promise.all(nhom.map((r) => tra(r.ma_don.toUpperCase())));
    nhom.forEach((r, i) => ketQua.set(r, kq[i]));
  }
  for (const r of can) {
    const ma = r.ma_don.toUpperCase();
    const o = ketQua.get(r);
    if (!o) continue;
    const vds = [o.partner?.order_number_vtp, o.partner?.extend_code].map((x) => String(x ?? "").toUpperCase()).filter(Boolean);
    const vt = vds.map((v) => theoMa.get(v)).find((x) => x && x.kenh === "Facebook" && x !== r);
    if (vt) {
      if (vt.dong_luc == null && r.dong_luc != null) {
        vt.dong_luc = r.dong_luc;
        vt.khong_video = false;
      }
      bo.add(r);
      continue;
    }
    r.chang = changPancake(o, veKho, layLai, ma);
    r.trang_thai = `Pancake: ${String(o.status_name ?? o.status ?? "")}${o.partner?.partner_name ? " · " + String(o.partner.partner_name) : ""}`;
    r.gia_tri = Number(o.cod ?? 0) || null;
    r.phi_vc = Number(o.partner_fee ?? 0) || null;
    r.tao_luc = o.inserted_at ? Date.parse(String(o.inserted_at) + "Z") : r.tao_luc;
  }
  return { rows: rows.filter((r) => !bo.has(r)), loi };
}

export async function doiSoatShopee(tu: string): Promise<{ at: number; tu: string; rows: DongDoiSoat[]; khongCoSo: number; loi: string[] }> {
  const since = new Date(`${tu}T00:00:00+07:00`).toISOString();
  const tuMs = Date.parse(since);
  const cot = "order_sn, shop_id, create_time, order_status, total_amount, pickup_done_time";
  const [vids, moi] = await Promise.all([
    allRows<{ ma_don: string | null; bat_dau: string; kenh: string | null }>(() =>
      db().from("kho_video").select("ma_don, bat_dau, kenh").eq("da_xoa", false).eq("che_do", "DH").gte("bat_dau", since).order("bat_dau").order("file"),
    ),
    allRows<DonShopee>(() => db().from("orders").select(cot).gte("create_time", Math.floor(tuMs / 1000)).order("order_sn")),
  ]);
  const shopee = vids.filter((v) => v.ma_don && /shopee/i.test(v.kenh ?? "")).map((v) => ({ ma_don: String(v.ma_don), bat_dau: v.bat_dau }));
  const don: DonShopee[] = [...moi];
  const coSan = new Set(moi.map((d) => d.order_sn.toUpperCase()));
  // đơn đóng từ ngày tu nhưng đặt trước ngày tu
  const thieu = [...new Set(shopee.map((v) => v.ma_don.toUpperCase()))].filter((m) => !coSan.has(m));
  for (const b of chunk(thieu, 200)) {
    const o = await db().from("orders").select(cot).in("order_sn", b);
    if (o.error) throw new Error(`orders: ${o.error.message}`);
    don.push(...((o.data ?? []) as DonShopee[]));
  }
  // Đơn còn trạng thái dở quá 3 ngày: bảng orders có thể không được cập nhật (lỗi đồng bộ 12–16/11, việc #818).
  // Hỏi lại Shopee chi tiết (chỉ đọc), ghi đè bảng orders, rồi đọc lại.
  const loiLamMoi: string[] = [];
  try {
    const cu = donCanLamMoi(don, Date.now());
    if (cu.length) {
      const { fetchOrderDetails } = await import("./autopilot/collect");
      for (const [sid, sns] of cu) await fetchOrderDetails(sid, sns);
      const ma = cu.flatMap(([, sns]) => sns);
      const moiLai = new Map<string, DonShopee>();
      for (const b of chunk(ma, 200)) {
        const o = await db().from("orders").select(cot).in("order_sn", b);
        if (o.error) throw new Error(`orders: ${o.error.message}`);
        for (const d of (o.data ?? []) as DonShopee[]) moiLai.set(d.order_sn, d);
      }
      for (let i = 0; i < don.length; i++) don[i] = moiLai.get(don[i].order_sn) ?? don[i];
    }
  } catch (e) {
    loiLamMoi.push(`làm mới đơn Shopee cũ: ${e instanceof Error ? e.message : String(e)}`);
  }
  const tien: TienVe[] = [];
  for (const b of chunk([...new Set(don.map((d) => d.order_sn))], 200)) {
    const e = await db().from("order_escrow").select("order_sn, escrow_amount, refund_amount, raw").in("order_sn", b);
    if (e.error) throw new Error(`order_escrow: ${e.error.message}`);
    tien.push(...((e.data ?? []) as TienVe[]));
  }
  const since90 = new Date(Date.now() - 90 * NGAY).toISOString();
  const [hoan, huy] = await Promise.all([
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "hoan").gte("cap_nhat", since90).order("khoa")),
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "huy-sau-dong").gte("cap_nhat", since90).order("khoa")),
  ]);
  const veKho = maTuSoHoan(Object.fromEntries(hoan.map((r) => [r.khoa, r.du_lieu ?? {}])));
  const layLai = new Set(huy.filter((r) => (r.du_lieu ?? {}).state === "lay-lai").map((r) => r.khoa.toUpperCase()));
  // yêu cầu trả hàng / hoàn tiền Shopee (Autopilot đồng bộ 45 ngày vào shopee_returns)
  const traHang = new Map<string, { can_tra: boolean | null }>();
  for (const b of chunk([...new Set(don.map((d) => d.order_sn))], 200)) {
    const q = await db().from("shopee_returns").select("order_sn, status, needs_logistics").in("order_sn", b).in("status", ["ACCEPTED", "REQUESTED", "PROCESSING", "JUDGING", "SELLER_DISPUTE"]);
    if (q.error) throw new Error(`shopee_returns: ${q.error.message}`);
    for (const x of q.data ?? []) traHang.set(String(x.order_sn).toUpperCase(), { can_tra: x.needs_logistics ?? null });
  }
  // ví Shopee của từng shop (tiền vào ví, lần rút về tài khoản)
  const vi: ViShopee = { thu: new Map(), rut: new Map() };
  const viLoi: string[] = [];
  const shopIds = [...new Set(don.map((x) => x.shop_id))];
  const { callShopee } = await import("./autopilot/shopee-call");
  for (const sid of shopIds) {
    try {
      const v = await docViShopee(sid, Math.floor(tuMs / 1000), Math.floor(Date.now() / 1000), callShopee);
      for (const [k, x] of v.thu) vi.thu.set(k, x);
      vi.rut.set(sid, v.rut);
    } catch (e) {
      viLoi.push(`ví shop ${sid}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const rows = tinhDoiSoat(shopee, don, tien, veKho, layLai, Date.now(), tuMs, vi, traHang);
  return { at: Date.now(), tu, rows, khongCoSo: rows.filter((r) => r.chang === "chua_co_so").length, loi: [...viLoi, ...loiLamMoi] };
}

// ---------------------------------------------------------------------------
// Viettel Post (đơn Facebook/Pancake đi Viettel). Anh Tùng 08/12/2026: KHÔNG nối API Viettel;
// kho/phòng tải file "danh sách vận đơn" trên viettelpost.vn rồi nhập vào phần mềm.
// Trang kho đọc file ngay trên trình duyệt, CHỈ gửi các cột dưới đây (không tên, SĐT, địa chỉ khách).
// ---------------------------------------------------------------------------

export interface VtpVanDon {
  ma: string; // mã vận đơn PKE…
  tao: number | null; // ms, ngày tạo
  tt: string; // trạng thái Viettel (Giao thành công, Đang giao hàng, Đã trả, Shop hủy lấy…)
  ly_do: string;
  cod: number; // tiền thu hộ
  cuoc: number; // tổng phí
  cuoc_hoan?: number | null; // cột phí hoàn riêng nếu file Viettel có (không có thì null)
  dsoat: string; // Trạng thái đối soát COD: Chưa đối soát COD / Đã nhận COD / Không có COD
  luc: number | null; // ms, ngày chuyển trạng thái
}
export interface VtpLuu extends VtpVanDon {
  giao_luc?: number | null; // lần đầu thấy Giao thành công (ngày chuyển trạng thái)
  nhan_luc?: number | null; // lần đầu thấy Đã nhận COD (lúc nhập file)
  nhap_luc?: number;
}

/** "08/12/2026 07:38:55" (giờ VN) → ms. */
export function ngayVn(s: unknown): number | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s ?? "").trim());
  if (!m) return null;
  return Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0) - 7, +(m[5] ?? 0), +(m[6] ?? 0));
}

const so = (x: unknown) => {
  const n = Number(String(x ?? "").replace(/[,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export function cleanVtpVanDon(rowsIn: unknown, max = 5000): VtpVanDon[] {
  const out = new Map<string, VtpVanDon>();
  for (const r of (Array.isArray(rowsIn) ? rowsIn : []).slice(0, max) as any[]) {
    const ma = String(r?.ma ?? "").trim().toUpperCase();
    if (!/^[A-Z]{2,5}\d{6,20}[A-Z0-9]{0,4}$/.test(ma)) continue;
    const s = (x: unknown, n: number) => String(x ?? "").trim().slice(0, n);
    out.set(ma, {
      ma,
      tao: typeof r?.tao === "number" ? r.tao : ngayVn(r?.tao),
      tt: s(r?.tt, 40),
      ly_do: s(r?.ly_do, 120),
      cod: so(r?.cod),
      cuoc: so(r?.cuoc),
      cuoc_hoan: r?.cuoc_hoan == null || String(r.cuoc_hoan).trim() === "" ? null : so(r.cuoc_hoan),
      dsoat: s(r?.dsoat, 40),
      luc: typeof r?.luc === "number" ? r.luc : ngayVn(r?.luc),
    });
  }
  return [...out.values()];
}

/** Gộp bản mới vào bản đã lưu: giữ mốc lần đầu giao thành công / lần đầu nhận COD. */
export function gopVtp(cu: VtpLuu | undefined, moi: VtpVanDon, now: number): VtpLuu {
  const giao = moi.tt === "Giao thành công";
  return {
    ...moi,
    giao_luc: cu?.giao_luc ?? (giao ? (moi.luc ?? now) : null),
    // chỉ ghi mốc khi THẤY đơn chuyển sang "Đã nhận COD" giữa hai lần nhập (lần trước chưa nhận); đã nhận từ trước thì không biết ngày
    nhan_luc: cu?.nhan_luc ?? (moi.dsoat === "Đã nhận COD" && cu && cu.dsoat !== "Đã nhận COD" ? now : null),
    nhap_luc: now,
  };
}

export async function luuVtpVanDon(rowsIn: unknown, now = Date.now()): Promise<{ saved: number; boQua: number }> {
  const rows = cleanVtpVanDon(rowsIn);
  const n = Array.isArray(rowsIn) ? rowsIn.length : 0;
  for (const b of chunk(rows, 400)) {
    const cur = await db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "vtp-vd").in("khoa", b.map((r) => r.ma));
    if (cur.error) throw new Error(`kho_ghi_chu: ${cur.error.message}`);
    const old = new Map((cur.data ?? []).map((r: any) => [r.khoa, r.du_lieu as VtpLuu]));
    const iso = new Date(now).toISOString();
    const up = b.map((r) => ({ pham_vi: "vtp-vd", khoa: r.ma, du_lieu: gopVtp(old.get(r.ma), r, now), cap_nhat: iso }));
    const w = await db().from("kho_ghi_chu").upsert(up);
    if (w.error) throw new Error(`kho_ghi_chu: ${w.error.message}`);
  }
  return { saved: rows.length, boQua: n - rows.length };
}

const VTP_GIAO = new Set(["Đã lấy hàng", "Đang vận chuyển", "Đang giao hàng", "Chờ phát lại", "Phát tiếp", "Chờ xử lý", "Đã nhận tại bưu cục"]);
const VTP_HOAN = new Set(["Đang chuyển hoàn", "Đã duyệt hoàn", "Duyệt hoàn"]);

/** Xếp chặng đơn Viettel. ma = mã vận đơn; maKhac: các mã khác của đơn (số đơn Pancake) để dò sổ hoàn. */
export function changViettel(
  ma: string,
  v: VtpLuu | null,
  dongLuc: number | null,
  veKho: Set<string>,
  layLai: Set<string>,
  maKhac: string[] = [],
  now = Date.now(),
): DongDoiSoat {
  const co = (s: Set<string>) => s.has(ma) || maKhac.some((m) => s.has(m.toUpperCase()));
  const tt = v?.tt ?? "";
  let chang: ChangDon;
  let thuLuc: number | null = null;
  let ttLuc: number | null = null;
  let tienVe: number | null = null;
  if (!v) chang = dongLuc == null ? "chua_dong" : "chua_co_so";
  else if (tt === "Giao thành công") {
    thuLuc = v.giao_luc ?? v.luc;
    if (v.dsoat === "Không có COD") { chang = "da_thanh_toan"; tienVe = 0; } // khách chuyển khoản trước: không đo tốc độ tiền về
    else if (v.dsoat === "Đã nhận COD") { chang = "da_thanh_toan"; ttLuc = v.nhan_luc ?? null; tienVe = v.cod - v.cuoc; }
    else { chang = "da_thu_tien"; tienVe = v.cod - v.cuoc; } // Viettel đang giữ tiền thu hộ
  } else if (co(veKho)) chang = tt === "Shop hủy lấy" ? "huy_lay_lai" : "hoan_ve_kho";
  else if (tt === "Shop hủy lấy") chang = dongLuc == null ? "huy_truoc_dong" : co(layLai) ? "huy_lay_lai" : "huy_chua_lay";
  else if (VTP_HOAN.has(tt) || tt === "Đã trả") chang = "dang_hoan"; // Đã trả = Viettel đã trả hàng về shop, kho chưa quét
  else if (tt === "Đã tiếp nhận") chang = dongLuc == null ? "chua_dong" : "cho_lay";
  else chang = "dang_giao";
  const lay = v && tt !== "Đã tiếp nhận" && tt !== "Shop hủy lấy" ? (v.tao ?? null) : null;
  return {
    ma_don: ma,
    shop_id: null,
    trang_thai: tt || null,
    chang,
    dong_luc: dongLuc,
    tao_luc: v?.tao ?? null,
    khong_video: dongLuc == null && chang !== "chua_dong" && chang !== "huy_lay_lai" && chang !== "huy_truoc_dong",
    lay_luc: lay,
    gia_tri: v ? v.cod : null,
    tien_ve: tienVe,
    thu_luc: thuLuc,
    tt_luc: ttLuc,
    hoan_tien: null,
    phi_vc: v && lay && chang !== "dang_hoan" && chang !== "hoan_ve_kho" ? v.cuoc : v ? 0 : null, // tổng phí Viettel
    // đơn hoàn: cột phí hoàn riêng nếu file có, không thì tổng phí (gồm cả chiều đi và chiều về)
    phi_hoan: v && (chang === "dang_hoan" || chang === "hoan_ve_kho") ? (v.cuoc_hoan ?? v.cuoc) : v ? 0 : null,
    ngay_tu_dong: Math.max(0, Math.floor((now - (dongLuc ?? v?.tao ?? now)) / NGAY)),
    ngay_tu_lay: lay ? Math.max(0, Math.floor((now - lay) / NGAY)) : null,
    ly_do: v?.ly_do || undefined,
  };
}

/** Đơn Viettel: video đóng kênh Facebook từ ngày `tu` + mọi vận đơn trong file Viettel tạo từ ngày đó. */
export async function doiSoatViettel(tu: string): Promise<{ rows: DongDoiSoat[]; nhapLuc: number | null; soVd: number }> {
  const since = new Date(`${tu}T00:00:00+07:00`).toISOString();
  const tuMs = Date.parse(since);
  const [vids, luu, hoan, huy] = await Promise.all([
    allRows<{ ma: string; ma_don: string | null; bat_dau: string; kenh: string | null }>(() =>
      db().from("kho_video").select("ma, ma_don, bat_dau, kenh").eq("da_xoa", false).eq("che_do", "DH").gte("bat_dau", since).order("bat_dau").order("file"),
    ),
    allRows<{ khoa: string; du_lieu: VtpLuu }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "vtp-vd").order("khoa")),
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "hoan").gte("cap_nhat", new Date(Date.now() - 90 * NGAY).toISOString()).order("khoa")),
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "huy-sau-dong").gte("cap_nhat", new Date(Date.now() - 90 * NGAY).toISOString()).order("khoa")),
  ]);
  const veKho = maTuSoHoan(Object.fromEntries(hoan.map((r) => [r.khoa, r.du_lieu ?? {}])));
  const layLai = new Set(huy.filter((r) => (r.du_lieu ?? {}).state === "lay-lai").map((r) => r.khoa.toUpperCase()));
  const vtp = new Map(luu.map((r) => [r.khoa.toUpperCase(), r.du_lieu]));
  const dong = new Map<string, { luc: number; khac: string[] }>();
  for (const v of vids) {
    const ma = String(v.ma || "").toUpperCase();
    if (!/^PKE/.test(ma) && !/facebook/i.test(v.kenh ?? "")) continue;
    if (!/^[A-Z]{2,5}\d{6,}/.test(ma)) continue;
    const t = Date.parse(v.bat_dau);
    const o = dong.get(ma);
    if (!o || t < o.luc) dong.set(ma, { luc: t, khac: v.ma_don ? [String(v.ma_don)] : [] });
  }
  const keys = new Set(dong.keys());
  for (const [ma, v] of vtp) if ((v.tao ?? 0) >= tuMs) keys.add(ma);
  const now = Date.now();
  const rows = [...keys].map((ma) => changViettel(ma, vtp.get(ma) ?? null, dong.get(ma)?.luc ?? null, veKho, layLai, dong.get(ma)?.khac ?? [], now));
  const nhapLuc = luu.reduce((m, r) => Math.max(m, r.du_lieu?.nhap_luc ?? 0), 0) || null;
  return { rows, nhapLuc, soVd: luu.length };
}

// ---------------------------------------------------------------------------
// TikTok Shop (anh Tùng 08/12/2026 "làm luôn"). Chỉ đọc: đơn (order search), bảng đối soát hằng ngày
// (finance statements + statement_transactions: tiền từng đơn vào số dư TikTok = đã thu tiền),
// các lần TikTok chuyển về ngân hàng (finance payments PAID = đã về tài khoản).
// ---------------------------------------------------------------------------

export interface DonTiktok {
  id: string;
  status: string;
  tao: number | null; // ms
  lay: number | null; // ms, hãng lấy (collection_time)
  tong: number | null;
  vd: string | null; // mã vận đơn
}

/** Xếp chặng đơn TikTok. thu: order_id → tiền vào số dư TikTok; rut: các lần chuyển về ngân hàng (ms). */
export function changTiktok(
  d: DonTiktok,
  dongLuc: number | null,
  thu: { luc: number; tien: number; vc?: number; hoan?: number } | null,
  rut: number[],
  veKho: Set<string>,
  layLai: Set<string>,
  now = Date.now(),
  hoanTruoc = mocHoanTiktok(),
): DongDoiSoat | null {
  const st = d.status;
  if (st === "UNPAID") return null;
  const co = (s: Set<string>) => s.has(d.id) || (!!d.vd && s.has(d.vd.toUpperCase()));
  const huy = st === "CANCELLED";
  let chang: ChangDon;
  let ttLuc: number | null = null;
  if (huy && dongLuc == null && !d.lay && !co(veKho)) chang = "huy_truoc_dong"; // hủy khi hàng chưa ra khỏi kho
  else if (thu && thu.tien > 0) {
    ttLuc = rut.find((x) => x >= thu.luc) ?? null;
    chang = ttLuc ? "da_thanh_toan" : "da_thu_tien";
  } else if (co(veKho)) chang = huy ? "huy_lay_lai" : "hoan_ve_kho";
  else if (huy) chang = co(layLai) ? "huy_lay_lai" : "huy_chua_lay";
  // Đã giao nhưng tiền đối soát <= 0: khách trả hàng, đã hoàn tiền (chỉ còn phí). Anh Tùng 08/12/2026: hàng hoàn TikTok
  // tới nay gửi nhầm địa chỉ (không về kho) → "em loại nhé": đơn đặt trước mốc tính là kết thúc; từ mốc trở đi phải quét về kho.
  else if ((st === "DELIVERED" || st === "COMPLETED") && thu && thu.tien <= 0) chang = d.tao != null && d.tao < hoanTruoc ? "hoan_tien" : "dang_hoan";
  else if (st === "DELIVERED" || st === "COMPLETED") chang = "da_giao_chua_thu";
  else if (st === "IN_TRANSIT" || d.lay) chang = "dang_giao";
  else if (dongLuc == null) chang = "chua_dong";
  else chang = "cho_lay";
  return {
    ma_don: d.id,
    shop_id: null,
    trang_thai: st,
    chang,
    dong_luc: dongLuc,
    tao_luc: d.tao,
    khong_video: dongLuc == null && !["chua_dong", "huy_lay_lai", "huy_truoc_dong"].includes(chang),
    lay_luc: d.lay,
    gia_tri: d.tong,
    tien_ve: thu && thu.tien > 0 ? thu.tien : null,
    thu_luc: thu && thu.tien > 0 ? thu.luc : null,
    tt_luc: ttLuc,
    hoan_tien: null,
    phi_vc: thu ? (thu.vc ?? 0) : null,
    phi_hoan: thu ? (thu.hoan ?? 0) : null,
    ngay_tu_dong: Math.max(0, Math.floor((now - (dongLuc ?? d.tao ?? now)) / NGAY)),
    ngay_tu_lay: d.lay ? Math.max(0, Math.floor((now - d.lay) / NGAY)) : null,
  };
}

/** Mốc đơn TikTok mà hàng hoàn đã về đúng kho (đơn đặt trước mốc: hàng hoàn gửi nhầm địa chỉ, loại khỏi đối soát). Đổi bằng KHO_TIKTOK_HOAN_DUNG_TU=YYYY-MM-DD. */
export function mocHoanTiktok(env = process.env.KHO_TIKTOK_HOAN_DUNG_TU): number {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(env ?? "").trim()) ? String(env).trim() : "2026-12-09";
  return Date.parse(`${d}T00:00:00+07:00`);
}

const tkNum = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));

export function donTiktokTu(o: any): DonTiktok {
  return {
    id: String(o?.id ?? ""),
    status: String(o?.status ?? ""),
    tao: tkNum(o?.create_time) != null ? Number(o.create_time) * 1000 : null,
    lay: tkNum(o?.collection_time) ? Number(o.collection_time) * 1000 : null,
    tong: tkNum(o?.payment?.total_amount),
    vd: o?.tracking_number ? String(o.tracking_number) : null,
  };
}

/** Đơn TikTok đặt từ ngày `tu` + đơn có video đóng từ ngày đó; tiền về theo bảng đối soát và lần chuyển ngân hàng. */
export async function doiSoatTiktok(tu: string): Promise<{ rows: DongDoiSoat[]; loi: string[] }> {
  const { tiktokCall, tiktokConfigured } = await import("./tiktok/client");
  if (!tiktokConfigured()) return { rows: [], loi: ["TikTok chưa cấu hình trên máy chủ"] };
  const since = new Date(`${tu}T00:00:00+07:00`).toISOString();
  const tuS = Math.floor(Date.parse(since) / 1000), nowS = Math.floor(Date.now() / 1000);
  const goi = async (path: string, method: "GET" | "POST", query: Record<string, unknown>, body?: unknown) => {
    const r = await tiktokCall({ path, method, query: query as any, body });
    const x = r.result as any;
    if (x?.code !== 0) throw new Error(`${path}: ${x?.message ?? "lỗi"}`);
    return x.data ?? {};
  };
  const loi: string[] = [];
  // 1. đơn đặt từ ngày tu
  const don = new Map<string, DonTiktok>();
  let tok = "";
  for (let p = 0; p < 50; p++) {
    const d = await goi("/order/202309/orders/search", "POST", { page_size: 100, ...(tok ? { page_token: tok } : {}) }, { create_time_ge: tuS, create_time_lt: nowS + 60 });
    for (const o of d.orders ?? []) { const x = donTiktokTu(o); if (x.id) don.set(x.id, x); }
    tok = d.next_page_token ?? "";
    if (!tok || !(d.orders ?? []).length) break;
  }
  // 2. video đóng kênh TikTok từ ngày tu (ma_don = mã đơn TikTok); đơn đặt trước ngày tu thì tra thêm
  const vids = await allRows<{ ma_don: string | null; bat_dau: string; kenh: string | null }>(() =>
    db().from("kho_video").select("ma_don, bat_dau, kenh").eq("da_xoa", false).eq("che_do", "DH").gte("bat_dau", since).order("bat_dau").order("file"),
  );
  const dong = new Map<string, number>();
  for (const v of vids) {
    if (!v.ma_don || !/tiktok/i.test(v.kenh ?? "")) continue;
    const t = Date.parse(v.bat_dau);
    if (!dong.has(v.ma_don) || t < dong.get(v.ma_don)!) dong.set(v.ma_don, t);
  }
  const thieu = [...dong.keys()].filter((id) => !don.has(id));
  for (const b of chunk(thieu, 50)) {
    try {
      const d = await goi("/order/202309/orders", "GET", { ids: b.join(",") });
      for (const o of d.orders ?? []) { const x = donTiktokTu(o); if (x.id) don.set(x.id, x); }
    } catch (e) { loi.push(e instanceof Error ? e.message : String(e)); }
  }
  // 3. bảng đối soát hằng ngày → tiền từng đơn vào số dư TikTok
  const thu = new Map<string, { luc: number; tien: number; vc: number; hoan: number }>();
  try {
    let st = "";
    const ds: any[] = [];
    for (let p = 0; p < 20; p++) {
      const d = await goi("/finance/202309/statements", "GET", { statement_time_ge: tuS, statement_time_lt: nowS + 86400, sort_field: "statement_time", page_size: 100, ...(st ? { page_token: st } : {}) });
      ds.push(...(d.statements ?? []));
      st = d.next_page_token ?? "";
      if (!st) break;
    }
    for (const s of ds) {
      const luc = (Number(s.payment_time) || Number(s.statement_time)) * 1000;
      let pt = "";
      for (let p = 0; p < 30; p++) {
        const d = await goi(`/finance/202309/statements/${s.id}/statement_transactions`, "GET", { sort_field: "order_create_time", page_size: 100, ...(pt ? { page_token: pt } : {}) });
        for (const t of d.statement_transactions ?? []) {
          if (!t.order_id) continue;
          const id = String(t.order_id), o = thu.get(id);
          const am = (x: unknown) => Math.max(0, -(Number(x) || 0)); // khoản trừ của shop (số âm)
          thu.set(id, { luc: o ? Math.min(o.luc, luc) : luc, tien: (o?.tien ?? 0) + (Number(t.settlement_amount) || 0), vc: (o?.vc ?? 0) + am(t.shipping_cost_amount), hoan: (o?.hoan ?? 0) + am(t.return_shipping_fee_amount) + am(t.actual_return_shipping_fee_amount) });
        }
        pt = d.next_page_token ?? "";
        if (!pt) break;
      }
    }
  } catch (e) { loi.push("đối soát TikTok: " + (e instanceof Error ? e.message : String(e))); }
  // 4. các lần TikTok chuyển tiền về ngân hàng
  const rut: number[] = [];
  try {
    const d = await goi("/finance/202309/payments", "GET", { create_time_ge: tuS, create_time_lt: nowS + 60, sort_field: "create_time", page_size: 100 });
    for (const p of d.payments ?? []) if (p.status === "PAID" && p.paid_time) rut.push(Number(p.paid_time) * 1000);
    rut.sort((a, b) => a - b);
  } catch (e) { loi.push("chuyển tiền TikTok: " + (e instanceof Error ? e.message : String(e))); }
  // 5. sổ hoàn, sổ hủy
  const since90 = new Date(Date.now() - 90 * NGAY).toISOString();
  const [hoan, huy] = await Promise.all([
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "hoan").gte("cap_nhat", since90).order("khoa")),
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "huy-sau-dong").gte("cap_nhat", since90).order("khoa")),
  ]);
  const veKho = maTuSoHoan(Object.fromEntries(hoan.map((r) => [r.khoa, r.du_lieu ?? {}])));
  const layLai = new Set(huy.filter((r) => (r.du_lieu ?? {}).state === "lay-lai").map((r) => r.khoa.toUpperCase()));
  const now = Date.now();
  const rows: DongDoiSoat[] = [];
  for (const d of don.values()) {
    const x = changTiktok(d, dong.get(d.id) ?? null, thu.get(d.id) ?? null, rut, veKho, layLai, now);
    if (x) rows.push(x);
  }
  for (const [id, luc] of dong) if (!don.has(id)) rows.push({ ma_don: id, shop_id: null, trang_thai: null, chang: "chua_co_so", dong_luc: luc, tao_luc: null, khong_video: false, lay_luc: null, gia_tri: null, tien_ve: null, thu_luc: null, tt_luc: null, hoan_tien: null, ngay_tu_dong: Math.floor((now - luc) / NGAY), ngay_tu_lay: null });
  return { rows, loi };
}

/**
 * Ai được xem / nhập số Đối soát đơn (anh Tùng 08/12/2026: chỉ tài khoản anh và anh Dũng).
 * ten = tên trong vé đăng nhập riêng; null = mã truy cập chung → KHÔNG được xem (sửa 08/12/2026: máy kho, chị Hiền dùng mã chung,
 * nên mã chung xem được thì ai cũng xem được). Mã chung chỉ được gửi file Viettel lên (xem duocNhapVtp).
 * Đổi danh sách bằng biến KHO_DOI_SOAT_NGUOI="anh Tùng,Dũng".
 */
export function duocXemDoiSoat(ten: string | null, ds = process.env.KHO_DOI_SOAT_NGUOI): boolean {
  if (ten == null) return false;
  const chuan = (x: string) => x.normalize("NFC").trim().toLowerCase();
  const list = (ds?.trim() ? ds.split(",") : ["anh Tùng", "Dũng"]).map(chuan).filter(Boolean);
  return list.includes(chuan(ten));
}

/** Sửa một lần (08/12/2026): xóa mốc "nhận COD" ghi nhầm khi nhập lại file trong khoảng [tuMs, denMs]. */
export async function xoaNhanLucSai(tuMs: number, denMs: number): Promise<{ sua: number }> {
  const all = await allRows<{ khoa: string; du_lieu: VtpLuu }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "vtp-vd").order("khoa"));
  const sai = all.filter((r) => r.du_lieu?.nhan_luc != null && r.du_lieu.nhan_luc >= tuMs && r.du_lieu.nhan_luc <= denMs);
  const iso = new Date().toISOString();
  for (const b of chunk(sai, 400)) {
    const w = await db().from("kho_ghi_chu").upsert(b.map((r) => ({ pham_vi: "vtp-vd", khoa: r.khoa, du_lieu: { ...r.du_lieu, nhan_luc: null }, cap_nhat: iso })));
    if (w.error) throw new Error(`kho_ghi_chu: ${w.error.message}`);
  }
  return { sua: sai.length };
}

/** Sổ hàng hoàn về kho và đơn hủy đã lấy lại (90 ngày). */
async function soHoanHuy(): Promise<{ veKho: Set<string>; layLai: Set<string> }> {
  const since90 = new Date(Date.now() - 90 * NGAY).toISOString();
  const [hoan, huy] = await Promise.all([
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "hoan").gte("cap_nhat", since90).order("khoa")),
    allRows<{ khoa: string; du_lieu: Record<string, unknown> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "huy-sau-dong").gte("cap_nhat", since90).order("khoa")),
  ]);
  return {
    veKho: maTuSoHoan(Object.fromEntries(hoan.map((r) => [r.khoa, r.du_lieu ?? {}]))),
    layLai: new Set(huy.filter((r) => (r.du_lieu ?? {}).state === "lay-lai").map((r) => r.khoa.toUpperCase())),
  };
}
