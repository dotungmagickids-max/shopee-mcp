import { db } from "../supabase";
import { gmvMaxReport, listAdsAccounts, TIKTOK_COST_FACTOR } from "./ads";
import { listAccounts, tiktokCall } from "./client";

/**
 * Đối chiếu lợi nhuận quảng cáo TikTok (GMV Max) theo mã hàng — như tool QC Shopee.
 * Luật anh chốt 30/11/2026: chỉ chạy ít mã thật sự có lãi; chi phí QC / doanh thu mục tiêu ~7%;
 * 1 chiến dịch tổng, mã tốt tách ra chạy riêng để scale (anh tự tách trong Ads Manager).
 *
 * Nguồn:
 *  - Chi QC, đơn, GMV theo sản phẩm (SPU): /gmv_max/report/get/ mọi tài khoản QC đã ủy quyền. Chi thật = chi × 1,10.
 *  - Phí sàn: tỉ lệ fee / revenue trên sao kê TikTok Shop (/finance/202309/statements) trong kỳ.
 *  - Giá vốn và giá bán trung bình mỗi cái: mk_product_profit (bảng lãi theo mẫu, các kênh) theo mã hàng.
 * Chưa trừ đơn hủy / hoàn (GMV do TikTok ghi nhận).
 */

const CODE_RE = /\b([A-Z]{1,4}\d{5})\b/;
export const DEFAULT_FEE_RATE = 0.25;

export function codeFromTitle(title?: string): string | null {
  const m = (title ?? "").toUpperCase().match(CODE_RE);
  return m ? m[1] : null;
}

const vnUnix = (date: string, endOfDay = false) => Math.floor(Date.parse(`${date}T${endOfDay ? "23:59:59" : "00:00:00"}+07:00`) / 1000);

/** Tỉ lệ phí sàn thật trong kỳ = tổng phí / tổng doanh thu trên sao kê; không có sao kê thì dùng mặc định. */
export async function shopFeeRate(start: string, end: string): Promise<{ rate: number; source: string }> {
  let revenue = 0;
  let fee = 0;
  let token: string | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await tiktokCall({
      method: "GET",
      path: "/finance/202309/statements",
      query: {
        statement_time_ge: vnUnix(start),
        statement_time_lt: vnUnix(end, true) + 1,
        sort_field: "statement_time",
        page_size: 100,
        ...(token ? { page_token: token } : {}),
      },
    });
    const data = (r.result.data ?? {}) as { statements?: { revenue_amount?: string; fee_amount?: string }[]; next_page_token?: string };
    for (const s of data.statements ?? []) {
      revenue += Number(s.revenue_amount ?? 0) || 0;
      // Phí ghi âm; dòng hoàn tiền có phí dương (trả lại) và doanh thu âm: cộng theo dấu.
      fee -= Number(s.fee_amount ?? 0) || 0;
    }
    token = data.next_page_token || undefined;
    if (!token) break;
  }
  if (revenue <= 0) return { rate: DEFAULT_FEE_RATE, source: `mặc định ${DEFAULT_FEE_RATE * 100}% (chưa có sao kê trong kỳ)` };
  return { rate: +(fee / revenue).toFixed(4), source: `sao kê TikTok Shop: phí ${Math.round(fee)} / doanh thu ${Math.round(revenue)}` };
}

interface ProfitRow {
  ma: string;
  sl_ban: number;
  gia_von: number;
  doanh_so: number;
  gia_von_loi?: boolean;
  gia_von_uoc_tinh?: boolean;
}

async function unitEconomics(code: string, from: string, to: string): Promise<{ unit_cost: number | null; avg_price: number | null; flag?: string }> {
  const { data, error } = await db().rpc("mk_product_profit", { p_agent: "tiktok_ads", p_from: from, p_to: to, p_code: code, p_limit: 10 });
  if (error) return { unit_cost: null, avg_price: null, flag: error.message };
  const row = ((data ?? []) as ProfitRow[]).find((r) => r.ma?.toUpperCase() === code);
  if (!row || !row.sl_ban) return { unit_cost: null, avg_price: null, flag: "chưa có giá vốn" };
  return {
    unit_cost: Math.round(row.gia_von / row.sl_ban),
    avg_price: Math.round(row.doanh_so / row.sl_ban),
    flag: row.gia_von_loi ? "giá vốn lỗi" : row.gia_von_uoc_tinh ? "giá vốn ước tính" : undefined,
  };
}

export type ProfitLabel = "tách riêng để scale" | "giữ ở camp tổng" | "nên bỏ" | "chưa đủ số";

export function labelOf(r: { orders: number; cost_real: number; gmv: number; profit: number | null }, opts: { maxCostRatio: number; minOrders: number }): ProfitLabel {
  if (r.cost_real > 0 && r.orders === 0) return "nên bỏ";
  if (r.profit != null && r.profit < 0) return "nên bỏ";
  if (r.gmv <= 0) return "chưa đủ số";
  const ratio = r.cost_real / r.gmv;
  if (r.orders >= opts.minOrders && ratio <= opts.maxCostRatio && (r.profit ?? 0) > 0) return "tách riêng để scale";
  if (r.orders < opts.minOrders) return "chưa đủ số";
  return "giữ ở camp tổng";
}

const monthStart = (d: string) => `${d.slice(0, 8)}01`;

export async function adsProfit(opts: { start: string; end: string; storeId?: string; maxCostRatio?: number; minOrders?: number }) {
  const maxCostRatio = opts.maxCostRatio ?? 0.07;
  const minOrders = opts.minOrders ?? 5;
  const storeId = opts.storeId ?? (await listAccounts()).flatMap((a) => a.shops ?? [])[0]?.id;
  if (!storeId) throw new Error("Chưa có shop TikTok nào ủy quyền.");

  // 1) Chi QC / đơn / GMV theo sản phẩm, gộp mọi tài khoản QC.
  const bySpu = new Map<string, { name?: string; cost: number; orders: number; gmv: number; accounts: Set<string> }>();
  const skipped: string[] = [];
  for (const acc of await listAdsAccounts()) {
    try {
      const r = await gmvMaxReport({ storeId, start: opts.start, end: opts.end, by: "product", account: acc.advertiser_id });
      for (const row of r.rows as { item_group_id?: string; name?: string; cost: number; orders: number; gross_revenue: number }[]) {
        const spu = String(row.item_group_id ?? "");
        if (!spu) continue;
        const cur = bySpu.get(spu) ?? { name: row.name, cost: 0, orders: 0, gmv: 0, accounts: new Set<string>() };
        cur.cost += row.cost;
        cur.orders += row.orders;
        cur.gmv += row.gross_revenue;
        cur.name ??= row.name;
        cur.accounts.add(acc.advertiser_name ?? acc.advertiser_id);
        bySpu.set(spu, cur);
      }
    } catch (err) {
      skipped.push(`${acc.advertiser_name ?? acc.advertiser_id}: ${(err instanceof Error ? err.message : String(err)).slice(0, 120)}`);
    }
  }

  // 2) Phí sàn thật trong kỳ.
  const fee = await shopFeeRate(opts.start, opts.end).catch((e) => ({ rate: DEFAULT_FEE_RATE, source: `mặc định (lỗi sao kê: ${String(e).slice(0, 80)})` }));

  // 2b) Tên sản phẩm (để đọc mã hàng) lấy từ TikTok Shop.
  await Promise.all(
    [...bySpu.entries()]
      .filter(([, v]) => !v.name)
      .map(async ([spu, v]) => {
        try {
          const r = await tiktokCall({ method: "GET", path: `/product/202309/products/${spu}` });
          v.name = ((r.result.data ?? {}) as { title?: string }).title;
        } catch {
          // để trống: hiện "không đọc được mã"
        }
      })
  );

  // 3) Giá vốn theo mã.
  const codes = [...new Set([...bySpu.values()].map((v) => codeFromTitle(v.name)).filter((c): c is string => !!c))];
  const econ = new Map<string, Awaited<ReturnType<typeof unitEconomics>>>();
  // Lần lượt từng mã: gọi song song làm mk_product_profit quá thời gian (statement timeout).
  for (const c of codes) econ.set(c, await unitEconomics(c, monthStart(opts.start), opts.end));

  const rows = [...bySpu.entries()].map(([spu, v]) => {
    const code = codeFromTitle(v.name);
    const e = code ? econ.get(code) : undefined;
    const costReal = Math.round(v.cost * TIKTOK_COST_FACTOR);
    // Giá bán TB lấy từ mọi kênh, giá TikTok thường thấp hơn: số cái ít nhất bằng số đơn.
    const units = e?.avg_price ? Math.max(v.orders, Math.round(v.gmv / e.avg_price)) : null;
    const cogs = units != null && e?.unit_cost != null ? units * e.unit_cost : null;
    const netRevenue = Math.round(v.gmv * (1 - fee.rate));
    const profit = cogs != null ? netRevenue - cogs - costReal : null;
    const base = { orders: v.orders, cost_real: costReal, gmv: Math.round(v.gmv), profit };
    return {
      ma: code ?? "(không đọc được mã)",
      spu_id: spu,
      ten: v.name?.slice(0, 80),
      tai_khoan_qc: [...v.accounts].join(", "),
      chi_qc_that: costReal,
      don_qc: v.orders,
      gmv: base.gmv,
      chi_tren_doanh_thu: v.gmv > 0 ? `${((costReal / v.gmv) * 100).toFixed(1)}%` : null,
      tien_ve_sau_phi_san: netRevenue,
      so_cai_uoc: units,
      gia_von: cogs,
      lai_sau_qc: profit,
      ghi_chu: e?.flag,
      de_xuat: labelOf(base, { maxCostRatio, minOrders }),
    };
  });
  rows.sort((a, b) => b.chi_qc_that - a.chi_qc_that);

  const sum = (k: "chi_qc_that" | "gmv" | "tien_ve_sau_phi_san") => rows.reduce((s, r) => s + r[k], 0);
  const profitKnown = rows.filter((r) => r.lai_sau_qc != null);
  return {
    ky: `${opts.start} → ${opts.end}`,
    shop: storeId,
    luat: `Tách riêng: ≥ ${minOrders} đơn QC, chi/doanh thu ≤ ${(maxCostRatio * 100).toFixed(0)}%, có lãi. Nên bỏ: tiêu tiền mà 0 đơn hoặc lỗ.`,
    phi_san: { ti_le: `${(fee.rate * 100).toFixed(1)}%`, nguon: fee.source },
    tong: {
      chi_qc_that: sum("chi_qc_that"),
      gmv: sum("gmv"),
      chi_tren_doanh_thu: sum("gmv") > 0 ? `${((sum("chi_qc_that") / sum("gmv")) * 100).toFixed(1)}%` : null,
      lai_sau_qc_cac_ma_co_gia_von: profitKnown.reduce((s, r) => s + (r.lai_sau_qc ?? 0), 0),
      so_ma: rows.length,
    },
    rows,
    ...(skipped.length ? { tai_khoan_bo_qua: skipped } : {}),
    luu_y:
      "GMV và đơn là số TikTok ghi nhận cho quảng cáo, chưa trừ hủy/hoàn. Số cái = GMV / giá bán trung bình của mã (ước tính). " +
      "Giá vốn lấy từ bảng lãi theo mẫu. Chi thật = chi × 1,10.",
  };
}
