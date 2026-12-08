/**
 * Đối soát đơn tới điểm kết thúc (anh Tùng 08/12/2026).
 * Mỗi đơn đã đóng (có video đóng hàng) phải đi tới một trong các điểm kết thúc:
 *   đã nhận tiền · hoàn đã về kho · hủy đã lấy lại hàng.
 * Tiến trình lấy thẳng từ sàn/hãng (anh chốt 08/12: không dựa Pancake). Đợt 1: Shopee
 * (bảng orders + order_escrow do Autopilot đồng bộ từ Shopee API). Chỉ đọc.
 */
import { allRows, db } from "./supabase";

export type ChangDon =
  | "chua_dong" // đơn đã thanh toán/xác nhận, kho chưa đóng (chưa có video)
  | "chua_co_so" // video có, Shopee chưa có số đơn (chờ đồng bộ)
  | "cho_lay" // đã đóng, hãng chưa lấy
  | "dang_giao"
  | "cho_tien" // đã giao, chờ khách xác nhận / tiền về
  | "dang_hoan"
  | "huy_chua_lay" // đơn hủy sau khi đóng, chưa lấy lại hàng
  | "da_nhan_tien" // kết thúc
  | "hoan_ve_kho" // kết thúc
  | "huy_lay_lai"; // kết thúc

export const KET_THUC: ReadonlySet<ChangDon> = new Set(["da_nhan_tien", "hoan_ve_kho", "huy_lay_lai"]);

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
  tien_ve: number | null; // escrow
  hoan_tien: number | null; // tiền đã hoàn cho khách (hoàn một phần)
  ngay_tu_dong: number; // số ngày từ lúc đóng (chưa đóng: từ lúc đặt)
  ngay_tu_lay: number | null;
}

const NGAY = 86400_000;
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
    if (st === "UNPAID" || st === "CANCELLED" || st === "IN_CANCEL" || !st) continue;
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
    let chang: ChangDon;
    if (dongLuc == null && !lay && (st === "READY_TO_SHIP" || st === "PROCESSED" || st === "RETRY_SHIP")) chang = "chua_dong";
    else if (st === "COMPLETED" && t && num(t.escrow_amount) != null) chang = "da_nhan_tien";
    else if (st === "COMPLETED") chang = "cho_tien";
    else if (veKho.has(ma)) chang = st === "CANCELLED" || st === "IN_CANCEL" ? "huy_lay_lai" : "hoan_ve_kho";
    else if (st === "CANCELLED" || st === "IN_CANCEL") chang = layLai.has(ma) ? "huy_lay_lai" : "huy_chua_lay";
    else if (st === "TO_RETURN") chang = "dang_hoan";
    else if (st === "TO_CONFIRM_RECEIVE") chang = "cho_tien";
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
      khong_video: dongLuc == null && chang !== "chua_dong",
      lay_luc: lay,
      gia_tri: num(d?.total_amount),
      tien_ve: num(t?.escrow_amount),
      hoan_tien: num(t?.refund_amount),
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

function chunk<T>(a: T[], n: number): T[][] {
  const o: T[][] = [];
  for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n));
  return o;
}

/** Đọc số Shopee: mọi đơn đặt từ ngày `tu` (YYYY-MM-DD, giờ VN) và mọi đơn có video đóng từ ngày đó. */
export async function doiSoatShopee(tu: string): Promise<{ at: number; tu: string; rows: DongDoiSoat[]; khongCoSo: number }> {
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
  const tien: TienVe[] = [];
  for (const b of chunk([...new Set(don.map((d) => d.order_sn))], 200)) {
    const e = await db().from("order_escrow").select("order_sn, escrow_amount, refund_amount").in("order_sn", b);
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
  const rows = tinhDoiSoat(shopee, don, tien, veKho, layLai, Date.now(), tuMs);
  return { at: Date.now(), tu, rows, khongCoSo: rows.filter((r) => r.chang === "chua_co_so").length };
}
