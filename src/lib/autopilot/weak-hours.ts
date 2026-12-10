/**
 * Luật giờ yếu (anh chốt 11/12/2026: "Khóa cứng camp lỗ"; luật đầy đủ ở docs Magic OS SHOPEE-LUAT-GIO-YEU.md).
 *
 * - Khung giờ yếu CỐ ĐỊNH 17h–24h (anh chốt 11/12/2026 "Khung 17–24h cố định", cài đặt weak_fixed_from / weak_fixed_to).
 *   Mỗi tuần (từ thứ Hai) máy vẫn tính từ 28 ngày gần nhất, riêng từng loại ngày: giờ có ROAS < 90% ROAS cả ngày,
 *   nhưng chỉ để BÁO và ĐỀ XUẤT thêm/bớt giờ; đổi khung phải anh duyệt (sửa cài đặt).
 * - Ngày trước sale, ngày sale, ngày trước lễ: không áp luật.
 * - Trong giờ yếu: chiến dịch có ROAS giờ yếu (28 ngày) < hòa vốn thì khóa cứng (ngân sách về sát số đã tiêu,
 *   tối thiểu 100k), giữ tới 0h; chiến dịch khác chỉ được nối tối đa 20%.
 */
import { allRows, db } from "../supabase";
import { isSaleDay, saleTier, weakTestCampaigns, type ShopSettings } from "./settings";
import { ruleTarget, type Econ } from "./profit";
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
  o?: number; // số đơn
}

/** 4 nhóm chiến dịch trong giờ yếu (anh chốt 11/12/2026 "Theo 4 nhóm này"). */
export type WeakGroup = "xay" | "lo" | "lai" | "ngon";
export const GROUP_VI: Record<WeakGroup, string> = { xay: "Đang xây", lo: "Lỗ", lai: "Lãi", ngon: "Ngon" };
const RANK: Record<WeakGroup, number> = { xay: 0, lo: 1, lai: 2, ngon: 3 };

export interface CampGroup {
  nhom: WeakGroup; // nhóm áp dụng tuần này (đã tính quy tắc xuống nhóm chậm)
  tho: WeakGroup; // nhóm theo số tuần này
  duoi: number; // số tuần liền nhóm theo số thấp hơn nhóm đang áp dụng
  e: number; // chi giờ yếu 28 ngày (ngày áp luật)
  g: number;
  o: number;
  roas: number | null;
  san: number | null; // sàn: hòa vốn (xả kho: mức lỗ cho phép)
  muc_tieu: number | null;
  ly_do: string;
}

/** Xếp nhóm theo số tuần này (chưa tính quy tắc xuống nhóm chậm). */
export function rawGroup(
  a: { e: number; g: number; o: number },
  c: { roas_target: number | null; econ: Econ | null; start_time: number | null },
  p: ShopSettings["params"],
  asOf: string
): Pick<CampGroup, "tho" | "roas" | "san" | "muc_tieu" | "ly_do"> {
  const roas = a.e > 0 ? Math.round((a.g / a.e) * 100) / 100 : null;
  const muc_tieu = ruleTarget(c, !!p.use_profit_roas);
  // Xả kho: giá vốn coi như đã chi, sàn là mức lỗ cho phép (mục tiêu nhóm xả), không so hòa vốn.
  const san = c.econ?.class === "xa_kho" ? muc_tieu : c.econ?.breakeven ?? null;
  const base = { roas, san, muc_tieu };
  const age = c.start_time ? (Date.parse(`${asOf}T00:00:00+07:00`) / 1000 - c.start_time) / 86400 : null;
  if (age != null && age < p.weak_camp_min_age_days) return { ...base, tho: "xay", ly_do: `mới chạy ${Math.max(0, Math.floor(age))} ngày (< ${p.weak_camp_min_age_days})` };
  if (a.o < p.weak_camp_min_orders) return { ...base, tho: "xay", ly_do: `giờ yếu mới ${a.o} đơn (< ${p.weak_camp_min_orders})` };
  if (a.e < p.weak_camp_min_expense) return { ...base, tho: "xay", ly_do: `giờ yếu mới chi ${Math.round(a.e / 1000)}k (< ${Math.round(p.weak_camp_min_expense / 1000)}k)` };
  if (!san || !muc_tieu || roas == null) return { ...base, tho: "xay", ly_do: "thiếu hòa vốn / mục tiêu (chưa có số kinh tế)" };
  if (roas < san) return { ...base, tho: "lo", ly_do: `ROAS giờ yếu ${roas.toFixed(1)} < sàn ${san.toFixed(1)}` };
  if (roas < muc_tieu) return { ...base, tho: "lai", ly_do: `ROAS giờ yếu ${roas.toFixed(1)}: trên sàn ${san.toFixed(1)}, dưới mục tiêu ${muc_tieu.toFixed(1)}` };
  return { ...base, tho: "ngon", ly_do: `ROAS giờ yếu ${roas.toFixed(1)} ≥ mục tiêu ${muc_tieu.toFixed(1)}` };
}

/** Lên nhóm ngay; xuống nhóm (Ngon → Lãi → Lỗ) chỉ khi đủ số tuần liền dưới ngưỡng. Đang xây thì theo số tuần này. */
export function applyHysteresis(tho: WeakGroup, prev: Pick<CampGroup, "nhom" | "duoi"> | undefined, demoteWeeks: number): { nhom: WeakGroup; duoi: number } {
  if (!prev || tho === "xay" || prev.nhom === "xay" || RANK[tho] >= RANK[prev.nhom]) return { nhom: tho, duoi: 0 };
  const duoi = (prev.duoi ?? 0) + 1;
  return duoi >= demoteWeeks ? { nhom: tho, duoi: 0 } : { nhom: prev.nhom, duoi };
}

export interface TypeWeak {
  hours: number[];
  days: number; // số ngày loại này trong cửa sổ
  day_roas: number | null;
  hour_roas: (number | null)[]; // 24 giờ
  source: "so_lieu" | "theo_ngay_thuong" | "mac_dinh" | "co_dinh";
  /** Khung máy tính từ số liệu (chỉ để đề xuất khi khung đang áp là cố định); null = thiếu số. */
  de_xuat?: number[] | null;
}

/** Khung cố định theo cài đặt; null khi tắt (weak_fixed_from < 0). */
export function fixedHours(p: { weak_fixed_from: number; weak_fixed_to: number }): number[] | null {
  const a = Math.floor(p.weak_fixed_from);
  const b = Math.min(24, Math.floor(p.weak_fixed_to));
  if (!(a >= 0 && a <= 23 && b > a)) return null;
  return Array.from({ length: b - a }, (_, i) => a + i);
}

export interface WeakData {
  v: 3;
  week_start: string;
  from: string; // ngày đầu cửa sổ
  to: string; // ngày cuối cửa sổ
  types: Partial<Record<DayType, TypeWeak>>;
  /** Chi/GMV trong giờ yếu 28 ngày theo loại ngày, từng chiến dịch: types → campaign_id → {e, g}. */
  camps: Partial<Record<DayType, Record<string, Agg>>>;
  /** Nhóm của từng chiến dịch tuần này (gộp giờ yếu của mọi loại ngày áp luật). */
  groups: Record<string, CampGroup>;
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

/**
 * Tính giờ yếu, số giờ yếu từng chiến dịch và nhóm của nó từ 28 ngày trước `asOf` (không gồm `asOf`).
 * `prev` = nhóm tuần trước (cho quy tắc xuống nhóm chậm).
 */
export async function computeWeak(s: ShopSettings, asOf = vnDate(), prev: Record<string, CampGroup> = {}): Promise<WeakData> {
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
  // Khung cố định: áp khung anh đặt, giữ khung máy tính làm đề xuất.
  const fixed = fixedHours(p);
  if (fixed) {
    for (const k of APPLY_TYPES) {
      const w = types[k]!;
      types[k] = { ...w, de_xuat: w.source === "so_lieu" ? w.hours : null, hours: fixed, source: "co_dinh" };
    }
  }

  // Chi/GMV giờ yếu của từng chiến dịch: ngày loại k (thiếu ngày loại k thì dùng ngày thường) × giờ yếu loại k.
  const campRows = await allRows(() =>
    db()
      .from("ads_campaign_hourly")
      .select("campaign_id, date, hour, expense, broad_gmv, broad_order")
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
      const a = (m[id] ??= { e: 0, g: 0, o: 0 });
      a.e += Number(r.expense ?? 0);
      a.g += Number(r.broad_gmv ?? 0);
      a.o = (a.o ?? 0) + Number(r.broad_order ?? 0);
    }
    camps[k] = m;
  }

  // Nhóm: gộp giờ yếu của mọi ngày áp luật (mỗi ngày theo giờ yếu của loại ngày đó).
  const total = new Map<string, { e: number; g: number; o: number }>();
  for (const r of campRows) {
    const k = t(String(r.date));
    if (!APPLY_TYPES.includes(k) || !types[k]!.hours.includes(Number(r.hour))) continue;
    const id = String(r.campaign_id);
    const a = total.get(id) ?? { e: 0, g: 0, o: 0 };
    a.e += Number(r.expense ?? 0);
    a.g += Number(r.broad_gmv ?? 0);
    a.o += Number(r.broad_order ?? 0);
    total.set(id, a);
  }
  const { data: campList } = await db()
    .from("ads_campaigns")
    .select("campaign_id, roas_target, econ, start_time")
    .eq("shop_id", s.shop_id)
    .eq("campaign_status", "ongoing");
  const groups: Record<string, CampGroup> = {};
  for (const c of campList ?? []) {
    const id = String(c.campaign_id);
    const a = total.get(id) ?? { e: 0, g: 0, o: 0 };
    const raw = rawGroup(
      a,
      { roas_target: c.roas_target == null ? null : Number(c.roas_target), econ: (c.econ ?? null) as Econ | null, start_time: c.start_time == null ? null : Number(c.start_time) },
      p,
      asOf
    );
    groups[id] = { ...raw, ...applyHysteresis(raw.tho, prev[id], p.weak_demote_weeks), e: Math.round(a.e), g: Math.round(a.g), o: a.o };
  }
  return { v: 3, week_start: mondayOf(asOf), from, to, types, camps, groups };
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
  // Bản lưu cũ (khác phiên bản) hoặc khung cố định trong cài đặt đã đổi thì tính lại.
  const cu = data?.data as WeakData | undefined;
  const fixed = fixedHours(s.params);
  const khop = !fixed || APPLY_TYPES.every((k) => cu?.types?.[k]?.source === "co_dinh" && cu.types[k]!.hours.join() === fixed.join());
  if (cu?.v === 3 && khop && (fixed || cu.types?.thuong?.source !== "co_dinh")) return cu;
  // Tính từ 28 ngày trước thứ Hai, để cả tuần dùng chung một bộ giờ và một bảng nhóm.
  const w = await computeWeak(s, week, await prevGroups(s.shop_id, week));
  const { error: e2 } = await db().from("autopilot_weak_hours").upsert({ shop_id: s.shop_id, week_start: week, data: w });
  if (e2) return null;
  return w;
}

/** Nhóm của tuần gần nhất trước `week` (cho quy tắc xuống nhóm chậm). */
async function prevGroups(shopId: number, week: string): Promise<Record<string, CampGroup>> {
  const { data } = await db()
    .from("autopilot_weak_hours")
    .select("week_start, data")
    .eq("shop_id", shopId)
    .lt("week_start", week)
    .order("week_start", { ascending: false })
    .limit(1);
  return ((data?.[0]?.data as WeakData | undefined)?.groups ?? {}) as Record<string, CampGroup>;
}

export interface WeakNow {
  type: DayType;
  hours: Set<number>;
  /** Giờ hiện tại là giờ yếu. */
  weak: boolean;
  groups: Record<string, CampGroup>;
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
  return { type, hours, weak: hours.has(hour), groups: w.groups ?? {} };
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
  const next = await computeWeak(s, addDays(today, 1), now?.groups ?? {});
  const lines = APPLY_TYPES.map((k) => {
    const a = now?.types[k];
    const b = next.types[k]!;
    const coDinh = b.source === "co_dinh";
    // Khung cố định: so khung đang áp với khung máy tính từ 28 ngày tới hôm nay. Khung tự tính: so tuần này với tuần tới.
    const ap = new Set(coDinh ? b.hours : a?.hours ?? []);
    const may = coDinh ? b.de_xuat ?? null : b.hours;
    const hb = new Set(may ?? []);
    const them = may ? [...hb].filter((h) => !ap.has(h)) : [];
    const bot = may ? [...ap].filter((h) => !hb.has(h)) : [];
    return {
      loai_ngay: DAY_TYPE_VI[k],
      khung_dang_ap: coDinh ? `${hoursLabel(b.hours)} (cố định, anh đặt)` : a ? hoursLabel(a.hours) : "chưa tính",
      may_de_xuat: may ? `${hoursLabel(may)} (giờ ROAS dưới ${s.params.weak_hour_ratio_pct}% trung bình ngày, ${b.days} ngày số liệu)` : "thiếu số, chưa đề xuất",
      nen_them: them.length ? hoursLabel(them) : "không",
      nen_bot: bot.length ? hoursLabel(bot) : "không",
      roas_tung_gio: b.hour_roas.length ? b.hour_roas : null,
      roas_ca_ngay: b.day_roas,
      ghi_chu: coDinh ? "Máy không tự đổi khung. Đổi khung phải anh duyệt (cài đặt weak_fixed_from / weak_fixed_to)." : "Khung do máy tự tính mỗi thứ Hai.",
    };
  });
  // Nhóm từng chiến dịch tuần này, và nhóm dự báo tuần tới.
  const { data: campRows } = await db()
    .from("ads_campaigns")
    .select("campaign_id, ad_name")
    .eq("shop_id", s.shop_id)
    .eq("campaign_status", "ongoing")
    .eq("autopilot_excluded", false);
  const cur = now?.groups ?? {};
  const chien_dich = (campRows ?? [])
    .map((c) => {
      const g = cur[String(c.campaign_id)];
      const n = next.groups[String(c.campaign_id)];
      return {
        campaign_id: Number(c.campaign_id),
        ten: c.ad_name,
        nhom: g ? GROUP_VI[g.nhom] : "chưa xếp",
        ly_do: g?.ly_do ?? null,
        cho_xuong_nhom: g && g.duoi > 0 ? `số tuần này là ${GROUP_VI[g.tho]}, giữ ${GROUP_VI[g.nhom]} thêm 1 tuần` : null,
        roas_gio_yeu: g?.roas ?? null,
        san: g?.san ?? null,
        muc_tieu: g?.muc_tieu ?? null,
        chi_gio_yeu_28_ngay: g?.e ?? 0,
        don_gio_yeu_28_ngay: g?.o ?? 0,
        du_bao_tuan_toi: n ? GROUP_VI[n.tho] : null,
      };
    })
    .sort((a, b) => b.chi_gio_yeu_28_ngay - a.chi_gio_yeu_28_ngay);
  const dem = { "Đang xây": 0, "Lỗ": 0, "Lãi": 0, Ngon: 0 } as Record<string, number>;
  for (const c of chien_dich) if (c.nhom in dem) dem[c.nhom]++;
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
    so_chien_dich_theo_nhom: dem,
    thieu_so_kinh_te: chien_dich.filter((c) => (c.ly_do ?? "").startsWith("thiếu hòa vốn")).map((c) => c.campaign_id),
    chien_dich,
    chien_dich_chay_thu: [...weakTestCampaigns(s.params)],
    hom_nay: DAY_TYPE_VI[dayType(s, today)],
    ap_luat_hom_nay: APPLY_TYPES.includes(dayType(s, today)),
    gio_yeu: lines,
  };
}
