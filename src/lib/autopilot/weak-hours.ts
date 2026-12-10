/**
 * Luật giờ yếu (anh chốt 11/12/2026: "Khóa cứng camp lỗ"; luật đầy đủ ở docs Magic OS SHOPEE-LUAT-GIO-YEU.md).
 *
 * - Giờ yếu không cố định: mỗi tuần (từ thứ Hai) tính lại từ 28 ngày gần nhất, riêng từng loại ngày.
 *   Giờ có ROAS < 80% ROAS cả ngày là giờ yếu. Khởi đầu khi thiếu số: 17h–23h (tới 0h).
 * - Ngày trước sale, ngày sale, ngày trước lễ: không áp luật.
 * - Trong giờ yếu: chiến dịch có ROAS giờ yếu (28 ngày) < hòa vốn thì khóa cứng (ngân sách về sát số đã tiêu,
 *   tối thiểu 100k), giữ tới 0h; chiến dịch khác chỉ được nối tối đa 20%.
 */
import { allRows, db } from "../supabase";
import { isSaleDay, saleTier, type ShopSettings } from "./settings";
import { addDays, vnDate, weekdayOfDate } from "./time";

export type DayType = "thuong" | "sau_sale" | "le" | "truoc_sale" | "sale" | "truoc_le";

export const DAY_TYPE_VI: Record<DayType, string> = {
  thuong: "ngày thường",
  sau_sale: "ngày sau sale",
  le: "ngày lễ",
  truoc_sale: "ngày trước sale",
  sale: "ngày sale",
  truoc_le: "ngày trước lễ",
};

/** Loại ngày áp luật (các loại còn lại không khóa, tăng bình thường để chạy qua 0h). */
export const APPLY_TYPES: DayType[] = ["thuong", "sau_sale", "le"];

/** Khởi đầu khi chưa đủ số: 17h–23h (tới 0h) ngày thường. */
export const DEFAULT_WEAK = [17, 18, 19, 20, 21, 22, 23];

/**
 * Ngày lễ mặc định: chỉ ngày nghỉ lễ cả nước được nghỉ làm (anh nói rõ 11/12/2026).
 * Ngày trùng ngày sale lớn (1/1) thì tính là sale. Đặt riêng shop ở autopilot_settings.holiday_dates.
 */
export const LE_MAC_DINH = [
  "2027-01-01",
  "2027-02-04", "2027-02-05", "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09", "2027-02-10", // Tết Đinh Mùi: mùng 1 = 06/02/2027
  "2027-04-16", // Giỗ Tổ 10/3 âm
  "2027-04-30", "2027-05-01",
  "2027-09-02",
];

/** Ngày không nghỉ làm (Noel, 8/3, 1/6, 20/10): KHÔNG tính là lễ, chờ anh quyết. Muốn tính thì thêm vào holiday_dates cùng các ngày trên. */
export const LE_TUY_CHON = ["2026-12-24", "2026-12-25", "2027-03-08", "2027-06-01", "2027-10-20", "2027-12-24", "2027-12-25"];

export function holidays(s: ShopSettings): string[] {
  return s.holiday_dates?.length ? s.holiday_dates : LE_MAC_DINH;
}

export function dayType(s: ShopSettings, date: string): DayType {
  const tier = saleTier(s, date);
  if (tier === "lon") return "sale";
  if (tier === "truoc") return "truoc_sale";
  const le = holidays(s);
  if (le.includes(date)) return "le";
  if (le.includes(addDays(date, 1))) return "truoc_le";
  if (isSaleDay(s, addDays(date, -1))) return "sau_sale";
  return "thuong";
}

/** Thứ Hai của tuần chứa ngày. */
export function mondayOf(date: string): string {
  const wd = weekdayOfDate(date); // 0 = CN
  return addDays(date, -((wd + 6) % 7));
}

interface Agg {
  e: number;
  g: number;
}

export interface TypeWeak {
  hours: number[];
  days: number; // số ngày loại này trong cửa sổ
  day_roas: number | null;
  hour_roas: (number | null)[]; // 24 giờ
  source: "so_lieu" | "theo_ngay_thuong" | "mac_dinh";
}

export interface WeakData {
  week_start: string;
  from: string; // ngày đầu cửa sổ
  to: string; // ngày cuối cửa sổ
  types: Partial<Record<DayType, TypeWeak>>;
  /** Chi/GMV trong giờ yếu 28 ngày theo loại ngày, từng chiến dịch: types → campaign_id → {e, g}. */
  camps: Partial<Record<DayType, Record<string, Agg>>>;
}

/** Giờ yếu của một loại ngày từ số theo giờ cả shop. Thiếu ngày thì trả null (dùng giờ của loại khác). */
export function weakFromHourly(rows: { hour: number; e: number; g: number }[], days: number, ratioPct: number, minDays: number): Omit<TypeWeak, "source"> | null {
  const agg = Array.from({ length: 24 }, () => ({ e: 0, g: 0 }));
  for (const r of rows) {
    agg[r.hour].e += r.e;
    agg[r.hour].g += r.g;
  }
  const E = agg.reduce((t, a) => t + a.e, 0);
  const G = agg.reduce((t, a) => t + a.g, 0);
  const hour_roas = agg.map((a) => (a.e > 0 ? Math.round((a.g / a.e) * 100) / 100 : null));
  if (days < minDays || E <= 0) return null;
  const day = G / E;
  // Giờ chi quá ít (< 1% chi cả ngày) không đủ số để kết luận: không tính là yếu.
  const hours = agg.map((a, h) => (a.e >= E * 0.01 && a.g / a.e < (day * ratioPct) / 100 ? h : -1)).filter((h) => h >= 0);
  return { hours, days, day_roas: Math.round(day * 100) / 100, hour_roas };
}

/** Tính giờ yếu (và số giờ yếu từng chiến dịch) từ 28 ngày trước `asOf` (không gồm `asOf`). */
export async function computeWeak(s: ShopSettings, asOf = vnDate()): Promise<WeakData> {
  const p = s.params;
  const from = addDays(asOf, -p.weak_days);
  const to = addDays(asOf, -1);
  const shopRows = await allRows(() =>
    db()
      .from("ads_shop_hourly")
      .select("date, hour, expense, broad_gmv")
      .eq("shop_id", s.shop_id)
      .gte("date", from)
      .lte("date", to)
      .order("date")
      .order("hour")
  );
  const typeOf = new Map<string, DayType>();
  const t = (d: string) => {
    if (!typeOf.has(d)) typeOf.set(d, dayType(s, d));
    return typeOf.get(d)!;
  };
  const byType = new Map<DayType, { rows: { hour: number; e: number; g: number }[]; dates: Set<string> }>();
  for (const r of shopRows) {
    const k = t(String(r.date));
    if (!byType.has(k)) byType.set(k, { rows: [], dates: new Set() });
    const b = byType.get(k)!;
    b.rows.push({ hour: Number(r.hour), e: Number(r.expense ?? 0), g: Number(r.broad_gmv ?? 0) });
    b.dates.add(String(r.date));
  }
  const types: Partial<Record<DayType, TypeWeak>> = {};
  const calc = (k: DayType) => {
    const b = byType.get(k);
    return weakFromHourly(b?.rows ?? [], b?.dates.size ?? 0, p.weak_hour_ratio_pct, p.weak_min_days);
  };
  const thuong = calc("thuong");
  types.thuong = thuong ? { ...thuong, source: "so_lieu" } : { hours: DEFAULT_WEAK, days: byType.get("thuong")?.dates.size ?? 0, day_roas: null, hour_roas: [], source: "mac_dinh" };
  for (const k of ["sau_sale", "le"] as DayType[]) {
    const w = calc(k);
    types[k] = w
      ? { ...w, source: "so_lieu" }
      : { hours: types.thuong.hours, days: byType.get(k)?.dates.size ?? 0, day_roas: null, hour_roas: [], source: "theo_ngay_thuong" };
  }

  // Chi/GMV giờ yếu của từng chiến dịch: ngày loại k (thiếu ngày loại k thì dùng ngày thường) × giờ yếu loại k.
  const campRows = await allRows(() =>
    db()
      .from("ads_campaign_hourly")
      .select("campaign_id, date, hour, expense, broad_gmv")
      .eq("shop_id", s.shop_id)
      .gte("date", from)
      .lte("date", to)
      .gt("expense", 0)
      .order("campaign_id")
      .order("date")
      .order("hour")
  );
  const camps: WeakData["camps"] = {};
  for (const k of APPLY_TYPES) {
    const w = types[k]!;
    const dayKind: DayType = w.source === "theo_ngay_thuong" ? "thuong" : k;
    const hours = new Set(w.hours);
    const m: Record<string, Agg> = {};
    for (const r of campRows) {
      if (t(String(r.date)) !== dayKind || !hours.has(Number(r.hour))) continue;
      const id = String(r.campaign_id);
      const a = (m[id] ??= { e: 0, g: 0 });
      a.e += Number(r.expense ?? 0);
      a.g += Number(r.broad_gmv ?? 0);
    }
    camps[k] = m;
  }
  return { week_start: mondayOf(asOf), from, to, types, camps };
}

/**
 * Giờ yếu của tuần này: đọc bảng autopilot_weak_hours; tuần mới chưa có thì tính và lưu (lần chạy luật đầu tiên
 * của thứ Hai). Bảng chưa có (chưa chạy migration 0053) thì trả null: luật giờ yếu không chạy.
 */
export async function weekWeak(s: ShopSettings, today = vnDate()): Promise<WeakData | null> {
  const week = mondayOf(today);
  const { data, error } = await db()
    .from("autopilot_weak_hours")
    .select("data")
    .eq("shop_id", s.shop_id)
    .eq("week_start", week)
    .maybeSingle();
  if (error) return null;
  if (data?.data) return data.data as WeakData;
  // Tính từ 28 ngày trước thứ Hai, để cả tuần dùng chung một bộ giờ.
  const w = await computeWeak(s, week);
  const { error: e2 } = await db().from("autopilot_weak_hours").upsert({ shop_id: s.shop_id, week_start: week, data: w });
  if (e2) return null;
  return w;
}

export interface WeakNow {
  type: DayType;
  hours: Set<number>;
  /** Giờ hiện tại là giờ yếu. */
  weak: boolean;
  camps: Record<string, Agg>;
}

/** Trạng thái giờ yếu lúc này; null khi luật tắt, ngày không áp luật, hoặc chưa có bảng. */
export async function weakNow(s: ShopSettings, today: string, hour: number): Promise<WeakNow | null> {
  if (!s.params.weak_hours_enabled) return null;
  const type = dayType(s, today);
  if (!APPLY_TYPES.includes(type)) return null;
  const w = await weekWeak(s, today);
  const tw = w?.types[type];
  if (!w || !tw) return null;
  const hours = new Set(tw.hours);
  return { type, hours, weak: hours.has(hour), camps: w.camps[type] ?? {} };
}

/** "17,18,19,21" → "17h–19h, 21h" */
export function hoursLabel(hours: number[]): string {
  const s = [...hours].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    parts.push(i === j ? `${s[i]}h` : `${s[i]}h–${s[j] === 23 ? "24" : s[j]}h`);
    i = j;
  }
  return parts.join(", ") || "không có";
}

/**
 * Dòng cho bảng 17h: giờ yếu tuần này, dự báo tuần tới (tính từ 28 ngày tới hôm nay), chỗ lệch,
 * và chiến dịch đang bị khóa trong giờ yếu (ROAS giờ yếu dưới hòa vốn).
 */
export async function weakReport(s: ShopSettings, today = vnDate()) {
  const now = await weekWeak(s, today);
  const next = await computeWeak(s, addDays(today, 1));
  const lines = APPLY_TYPES.map((k) => {
    const a = now?.types[k];
    const b = next.types[k]!;
    const ha = new Set(a?.hours ?? []);
    const hb = new Set(b.hours);
    const them = [...hb].filter((h) => !ha.has(h));
    const bot = [...ha].filter((h) => !hb.has(h));
    return {
      loai_ngay: DAY_TYPE_VI[k],
      tuan_nay: a ? hoursLabel(a.hours) : "chưa tính",
      du_bao_tuan_toi: hoursLabel(b.hours),
      lech: them.length || bot.length ? `${them.length ? `thêm ${hoursLabel(them)}` : ""}${them.length && bot.length ? "; " : ""}${bot.length ? `bỏ ${hoursLabel(bot)}` : ""}` : "không lệch",
      nguon: b.source === "so_lieu" ? `${b.days} ngày số liệu` : b.source === "mac_dinh" ? "mặc định 17h–24h (thiếu số)" : "theo ngày thường (thiếu số)",
    };
  });
  // Chiến dịch đang chạy có ROAS giờ yếu (ngày thường, 28 ngày) dưới hòa vốn: sẽ bị khóa khi luật bật.
  const { data: campRows } = await db()
    .from("ads_campaigns")
    .select("campaign_id, ad_name, econ")
    .eq("shop_id", s.shop_id)
    .eq("campaign_status", "ongoing")
    .eq("autopilot_excluded", false);
  const thuong = now?.camps.thuong ?? {};
  const duoi_hoa_von = (campRows ?? [])
    .map((c) => {
      const a = thuong[String(c.campaign_id)];
      const be = (c.econ as { breakeven?: number } | null)?.breakeven ?? null;
      const roas = a && a.e > 0 ? a.g / a.e : null;
      return { campaign_id: Number(c.campaign_id), ten: c.ad_name, roas_gio_yeu: roas == null ? null : Math.round(roas * 10) / 10, hoa_von: be, chi_gio_yeu_28_ngay: a ? Math.round(a.e) : 0 };
    })
    .filter((c) => c.roas_gio_yeu != null && c.hoa_von && c.chi_gio_yeu_28_ngay >= s.params.weak_camp_min_expense && c.roas_gio_yeu < c.hoa_von)
    .sort((a, b) => b.chi_gio_yeu_28_ngay - a.chi_gio_yeu_28_ngay);
  const { data: locks } = await db()
    .from("autopilot_actions")
    .select("campaign_id, status, after, error, created_at")
    .eq("shop_id", s.shop_id)
    .eq("source", "rule:weak_lock")
    .gte("created_at", new Date(Date.parse(`${today}T00:00:00+07:00`)).toISOString())
    .order("created_at");
  return {
    bat: !!s.params.weak_hours_enabled,
    khoa_hom_nay: (locks ?? []).map((l) => ({ campaign_id: l.campaign_id, trang_thai: l.status, ngan_sach: l.after?.budget ?? null, loi: l.error, luc: l.created_at })),
    duoi_hoa_von_gio_yeu: duoi_hoa_von,
    thu_mot_chien_dich: s.params.weak_lock_campaign || null,
    hom_nay: DAY_TYPE_VI[dayType(s, today)],
    ap_luat_hom_nay: APPLY_TYPES.includes(dayType(s, today)),
    gio_yeu: lines,
  };
}
