import { shops } from "./autopilot/config";
import { normSku } from "./autopilot/pancake";
import { chunk } from "./autopilot/shopee-call";
import { altSkus, blockReason, carrierGroup, exchangeKind, getJson, shopeeWaiting, type XuatOrder } from "./kho";
import { chiMucDaDong, vnDay } from "./kho-doc";
import { dayGet, videoList, type DayDoc, type VideoRow } from "./kho-store";
import { allRows, db } from "./supabase";

/**
 * Màn "Chuẩn bị đơn", bản CHỈ ĐỌC (anh Tùng giao 24/12/2026): máy lọc đơn đi được, đơn bị giữ kèm lý do,
 * theo phiếu quy-trinh/van-hanh-chuan-bi-don.md. Không ghi Shopee, Pancake, Viettel Post.
 * Chỗ ghi duy nhất là bản chụp của từng lượt trong kho_ghi_chu (dữ liệu của phần mềm), để so với đơn Thu Hà làm thật.
 * Không trả tên, SĐT, địa chỉ khách.
 */

export interface CbdDon {
  id: string;
  kenh: "Shopee" | "TikTok" | "Facebook" | "Đơn ngoài";
  shop: string;
  hang: string;
  trangThai: string;
  han: number | null;
  tao: number | null;
  doi: boolean;
  ghiChu: string;
  items: Array<{ sku: string; sl: number }>;
  lyDo: string;
}

export type CbdNhom = "hoaToc" | "shopee" | "tiktok" | "fbTuDay" | "choChi" | "giu";
export interface CbdLuot {
  at: number;
  nhom: Record<CbdNhom, CbdDon[]>;
  /** Đơn FB + đơn ngoài đi được hoặc chờ chị kiểm, chia theo trạng thái (tin gửi chị Hiền ghi "Mới x + Đã xác nhận y"). */
  fb: { moi: number; daXacNhan: number };
  daSoat: string[];
  homTruoc: { ngay: string; tong: number; chuaDong: Array<{ ma: string; lyDo: string; xuLy: string }> } | null;
  loi: string[];
}

export type TonCho = Map<string, { co: number; cho: number }>;

/** Ghi chú sale có thể kèm SĐT khách: chỉ giữ 3 số cuối. */
export const cheSdt = (s: string): string => s.replace(/(?:\+?84|0)(?:[ .-]?\d){6,8}[ .-]?\d(?!\d)/g, (m) => `***${m.replace(/\D/g, "").slice(-3)}`);

const toMs = (v: unknown): number | null => {
  const s = String(v ?? "");
  if (!s) return null;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(t) ? t : null;
};

/** Đơn sàn đồng bộ về Pancake mang mã của sàn; đơn sale tự tạo (kể cả ghi nguồn Shopee/TikTok) mang mã số Pancake. */
export function laDonSan(o: any): boolean {
  const nguon = String(o?.order_sources_name ?? "");
  if (/tik\s*tok/i.test(nguon)) return String(o?.id ?? "") !== String(o?.system_id ?? "") && String(o?.id ?? "").length > 10;
  return /shopee/i.test(nguon) && !/^\d+$/.test(String(o?.id ?? ""));
}

/** Hỏa tốc trên Pancake: partner_name ghi "SPX Express" nên phải đọc trường dịch vụ (lỗi 05/12/2026). */
export function hoaTocPancake(o: any): boolean {
  const p = o?.partner?.service_partner;
  return (
    /instant/i.test(String(o?.additional_info?.service_partner ?? "")) ||
    /instant/i.test(typeof p === "string" ? p : String(p?.orders?.[0]?.base_info?.service_type ?? "")) ||
    carrierGroup(o?.partner?.partner_name) === "Hỏa tốc"
  );
}

function monPancake(o: any): Array<{ sku: string; sl: number }> {
  const m = new Map<string, number>();
  for (const it of o?.items ?? []) {
    const q = Number(it?.quantity) || 1;
    const parts: any[] = Array.isArray(it?.components) ? it.components : [];
    const list: Array<[any, number]> = parts.length && parts.every((c) => c?.variation_info) ? parts.map((c) => [c.variation_info, (Number(c?.quantity) || 1) * q]) : [[it?.variation_info, q]];
    for (const [info, sl] of list) {
      const sku = normSku(info?.display_id);
      m.set(sku, (m.get(sku) ?? 0) + sl);
    }
  }
  return [...m].map(([sku, sl]) => ({ sku, sl }));
}

const maPancake = (o: any): string => (laDonSan(o) ? String(o.id) : String(o?.system_id ?? o?.id ?? ""));

export interface CbdInput {
  now: number;
  /** Đơn Pancake trạng thái Mới (0) và Đã xác nhận (1). */
  pancake: any[];
  /** Đơn chờ gửi đọc từ Shopee API, cả 2 shop. */
  shopee: XuatOrder[];
  ton: TonCho | null;
  /** Mã đã đưa lên Soát đơn các ngày gần đây. */
  soat: Set<string>;
  homTruoc?: { day: DayDoc; video: VideoRow[] } | null;
  loi?: string[];
}

/** Chia đơn của một lượt theo phiếu. Hàm thuần, không gọi mạng. */
export function phanLuot(inp: CbdInput): CbdLuot {
  const nhom: CbdLuot["nhom"] = { hoaToc: [], shopee: [], tiktok: [], fbTuDay: [], choChi: [], giu: [] };
  const daSoat = new Set<string>();
  const theoMa = new Map<string, any>();
  for (const o of inp.pancake) theoMa.set(maPancake(o), o);

  // ung: đơn được tính vào nhu cầu hàng của lượt; dich: nhóm sẽ vào nếu đủ hàng.
  const ung: Array<{ d: CbdDon; dich: CbdNhom; moiFb: boolean }> = [];
  const giu = (d: CbdDon, lyDo: string) => nhom.giu.push({ ...d, lyDo });

  for (const o of inp.shopee) {
    if (o.arranged) continue;
    if (inp.soat.has(normSku(o.id))) {
      daSoat.add(o.id);
      continue;
    }
    const p = theoMa.get(o.id);
    // Mã phân loại trên Pancake chuẩn hơn mã Shopee trả về: có đơn bên Pancake thì lấy món từ đó.
    const items = p ? monPancake(p) : o.items.map((i) => ({ sku: i.sku, sl: i.quantity }));
    const d: CbdDon = { id: o.id, kenh: "Shopee", shop: o.shop, hang: o.group, trangThai: "Chờ lấy hàng", han: o.shipBy, tao: o.created, doi: false, ghiChu: "", items, lyDo: "" };
    const hoaToc = o.group === "Hỏa tốc" || (p && hoaTocPancake(p));
    if (hoaToc) d.hang = "Hỏa tốc";
    ung.push({ d, dich: hoaToc ? "hoaToc" : "shopee", moiFb: false });
  }

  for (const o of inp.pancake) {
    const san = laDonSan(o);
    const nguon = String(o?.order_sources_name ?? "");
    if (san && /shopee/i.test(nguon)) continue; // đơn Shopee lấy từ Shopee API
    const id = maPancake(o);
    const items = monPancake(o);
    if (!id || !items.length) continue;
    const vanDon = normSku(o?.partner?.extend_code);
    if (inp.soat.has(normSku(id)) || (vanDon && inp.soat.has(vanDon))) {
      daSoat.add(id);
      continue;
    }
    const st = Number(o?.status);
    const ghiChu = [o?.note, o?.note_print].map((x) => String(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).map(cheSdt).join(" / ").slice(0, 120);
    const doiKieu = san ? "" : exchangeKind(o).kind;
    const hoaToc = hoaTocPancake(o);
    const d: CbdDon = {
      id,
      kenh: san ? "TikTok" : /shopee|tik\s*tok/i.test(nguon) ? "Đơn ngoài" : "Facebook",
      shop: nguon,
      hang: hoaToc ? "Hỏa tốc" : san ? carrierGroup(o?.partner?.partner_name) : "Viettel Post",
      trangThai: st === 0 ? "Mới" : "Đã xác nhận",
      han: toMs(o?.additional_info?.delivery_deadline),
      tao: toMs(o?.inserted_at),
      doi: doiKieu === "doi" || !!o?.is_exchange_order,
      ghiChu: san ? "" : ghiChu,
      items,
      lyDo: "",
    };
    if (vanDon) {
      giu(d, "Đã có mã vận đơn nhưng chưa lên Soát đơn");
      continue;
    }
    if (san) {
      if (st !== 1) giu(d, "TikTok: Mới, chưa xác nhận");
      else ung.push({ d, dich: hoaToc ? "hoaToc" : "tiktok", moiFb: false });
      continue;
    }
    const chan = cheSdt(blockReason(o));
    if (/^Ghi chú/.test(chan)) giu(d, chan);
    else if (st === 0 && chan) giu(d, chan);
    else if (ghiChu || d.doi || chan) {
      d.lyDo = d.doi ? "Đơn đổi: chọn dịch vụ GGDH khi đẩy" : chan || `Có ghi chú: "${ghiChu}"`;
      ung.push({ d, dich: "choChi", moiFb: st === 0 });
    } else ung.push({ d, dich: hoaToc ? "hoaToc" : "fbTuDay", moiFb: st === 0 });
  }

  // Nhu cầu cộng cả lượt: tồn ít hơn cả lượt cần thì mọi đơn có mã đó để người chia, máy không tự chọn đơn nào đi trước.
  const can = new Map<string, number>();
  for (const { d } of ung) for (const i of d.items) can.set(i.sku, (can.get(i.sku) ?? 0) + i.sl);
  for (const { d, dich, moiFb } of ung) {
    const thieu: string[] = [];
    for (const { sku } of d.items) {
      const t = inp.ton?.get(sku);
      const n = can.get(sku) ?? 0;
      if (!t) thieu.push(`${sku || "món không có mã"}: chưa kiểm được tồn`);
      else if (t.co <= 0) thieu.push(`${sku}: tồn 0`);
      else if (t.co < n) thieu.push(`${sku}: tồn ${t.co}, cả lượt cần ${n}`);
      else if (moiFb && t.cho > 0 && t.co < n + t.cho) thieu.push(`${sku}: tồn ${t.co}, lượt cần ${n}, đơn chờ hàng giữ ${t.cho}`);
    }
    if (thieu.length) giu(d, [d.hang === "Hỏa tốc" ? "HỎA TỐC" : "", thieu.join("; ")].filter(Boolean).join(" · "));
    else if (d.kenh === "Shopee" && dich === "shopee" && !["SPX", "GHN"].includes(d.hang)) nhom.choChi.push({ ...d, lyDo: `Hãng "${d.hang}": kiểm cách gửi trước khi chuẩn bị` });
    else nhom[dich].push(d);
  }

  const xep = (a: CbdDon, b: CbdDon) => (a.han ?? Infinity) - (b.han ?? Infinity) || (a.tao ?? 0) - (b.tao ?? 0);
  for (const k of Object.keys(nhom) as CbdNhom[]) nhom[k].sort((a, b) => xep(a, b) || 0);
  const fbDi = [...nhom.fbTuDay, ...nhom.choChi, ...nhom.hoaToc].filter((d) => d.kenh === "Facebook" || d.kenh === "Đơn ngoài");

  let homTruoc: CbdLuot["homTruoc"] = null;
  if (inp.homTruoc) {
    const { day, video } = inp.homTruoc;
    const idx = chiMucDaDong(video);
    homTruoc = {
      ngay: day.ngay,
      tong: day.codes.length,
      chuaDong: day.codes.filter((ma) => !idx.has(normSku(ma))).map((ma) => ({ ma, lyDo: String(day.notes[ma]?.lyDo ?? ""), xuLy: String(day.notes[ma]?.xuLy ?? "") })),
    };
  }
  return {
    at: inp.now,
    nhom,
    fb: { moi: fbDi.filter((d) => d.trangThai === "Mới").length, daXacNhan: fbDi.filter((d) => d.trangThai !== "Mới").length },
    daSoat: [...daSoat],
    homTruoc,
    loi: inp.loi ?? [],
  };
}

/* ---------- Đọc số thật ---------- */

async function docPancake(loi: string[]): Promise<any[]> {
  const out: any[] = [];
  try {
    for (let page = 1; page <= 10; page++) {
      const b = await getJson("orders", { page_size: 100, page_number: page, "filter_status[]": [0, 1] });
      out.push(...(b?.data ?? []));
      const tong = Number(b?.total_pages ?? 0);
      if (!b?.data?.length || (tong && page >= tong)) return out;
    }
    loi.push("Pancake: quá 1.000 đơn Mới / Đã xác nhận, danh sách có thể thiếu");
  } catch (e) {
    loi.push(`Pancake: ${e instanceof Error ? e.message : String(e)}. Danh sách FB, TikTok, đơn ngoài THIẾU`);
  }
  return out;
}

async function docTonCho(skus: string[], loi: string[]): Promise<TonCho> {
  const ton: TonCho = new Map();
  const hong: string[] = [];
  for (const lo of chunk(skus, 4))
    await Promise.all(
      lo.map(async (sku) => {
        try {
          const b = await getJson("products/variations", { search: sku, page_size: 20, page_number: 1 });
          const v = (b?.data ?? []).find((x: any) => normSku(x?.display_id) === sku);
          if (!v) return;
          const wh: any[] = v.variations_warehouses ?? [];
          ton.set(sku, {
            co: wh.length ? wh.reduce((s, w) => s + Number(w?.actual_remain_quantity ?? 0), 0) : Number(v.remain_quantity ?? 0),
            cho: wh.reduce((s, w) => s + Number(w?.waiting_quantity ?? 0), 0),
          });
        } catch {
          hong.push(sku);
        }
      })
    );
  if (hong.length) loi.push(`Pancake tồn kho: chưa đọc được ${hong.length} mã (${hong.slice(0, 10).join(", ")})`);
  return ton;
}

/** Ngày làm việc liền trước (kho nghỉ chủ nhật). */
export function ngayLamTruoc(ngay: string): string {
  let t = Date.parse(`${ngay}T00:00:00Z`);
  do t -= 86400_000;
  while (new Date(t).getUTCDay() === 0);
  return new Date(t).toISOString().slice(0, 10);
}

export async function chuanBiDon(now = Date.now()): Promise<CbdLuot> {
  const loi: string[] = [];
  if (!shops().length) loi.push("Shopee: chưa cấu hình shop");
  const homNay = vnDay(now);
  const tuNgay = new Date(Date.parse(`${homNay}T00:00:00Z`) - 14 * 86400_000).toISOString().slice(0, 10);
  const truoc = ngayLamTruoc(homNay);
  const [shopee, pancake, soat, day, video] = await Promise.all([
    shopeeWaiting(now, loi),
    docPancake(loi),
    allRows<{ ma: string }>(() => db().from("kho_don").select("ngay, ma").gte("ngay", tuNgay).order("ngay").order("ma")),
    dayGet(truoc),
    videoList(5),
  ]);
  const cho = shopee.filter((o) => !o.arranged);
  const skus = new Set<string>();
  for (const o of cho) for (const i of o.items) if (i.sku) skus.add(i.sku);
  for (const o of pancake) for (const i of monPancake(o)) if (i.sku) skus.add(i.sku);
  const ton = await docTonCho([...skus], loi);
  // Shopee ghi màu khác Pancake: thử cách viết tương đương.
  const doiMa = new Map([...new Set(cho.flatMap((o) => o.items.map((i) => i.sku)))].filter((k) => k && !ton.has(k)).map((k) => [k, altSkus(k)] as const));
  if (doiMa.size) {
    for (const [k, v] of await docTonCho([...new Set([...doiMa.values()].flat())], [])) ton.set(k, v);
    for (const o of cho) for (const i of o.items) i.sku = (doiMa.get(i.sku) ?? []).find((k) => ton.has(k)) ?? i.sku;
  }
  return phanLuot({ now, shopee, pancake, ton, soat: new Set(soat.map((r) => normSku(r.ma))), homTruoc: { day, video: video.rows }, loi });
}

/* ---------- Chụp lượt và so với đơn làm thật ---------- */

export interface CbdChup {
  at: number;
  /** Đơn máy cho đi thẳng. */
  di: string[];
  /** Đơn máy đưa chị Hiền kiểm: đi hay giữ đều không tính là lệch. */
  cho: string[];
  giu: Array<[string, string]>;
  loi: string[];
}

export function tomChup(l: CbdLuot): CbdChup {
  const ma = (k: CbdNhom) => l.nhom[k].map((d) => d.id);
  return { at: l.at, di: [...ma("hoaToc"), ...ma("shopee"), ...ma("tiktok"), ...ma("fbTuDay")], cho: ma("choChi"), giu: l.nhom.giu.map((d) => [d.id, d.lyDo]), loi: l.loi };
}

export interface CbdSo {
  at: number;
  mayDi: number;
  that: number;
  khop: number;
  /** Máy cho đi mà lượt thật không có. */
  mayThua: string[];
  /** Lượt thật có mà máy không cho đi, kèm lý do máy giữ. */
  maySot: Array<{ ma: string; lyDo: string }>;
  choDaDi: number;
  loi: string[];
}

/** So từng bản chụp với các mã được đưa lên Soát đơn từ lúc chụp tới lần chụp sau. */
export function soLuot(chup: CbdChup[], donThat: Array<{ ma: string; luc: number }>): CbdSo[] {
  const ds = [...chup].sort((a, b) => a.at - b.at);
  return ds.map((c, i) => {
    const den = ds[i + 1]?.at ?? Infinity;
    const that = new Set(donThat.filter((d) => d.luc >= c.at && d.luc < den).map((d) => normSku(d.ma)));
    const di = new Set(c.di.map(normSku));
    const cho = new Set(c.cho.map(normSku));
    const giu = new Map(c.giu.map(([m, l]) => [normSku(m), l]));
    return {
      at: c.at,
      mayDi: di.size,
      that: that.size,
      khop: [...di].filter((m) => that.has(m)).length,
      mayThua: [...di].filter((m) => !that.has(m)),
      maySot: [...that].filter((m) => !di.has(m) && !cho.has(m)).map((ma) => ({ ma, lyDo: giu.get(ma) ?? "Máy không thấy đơn này lúc chụp (có thể đơn đến sau)" })),
      choDaDi: [...cho].filter((m) => that.has(m)).length,
      loi: c.loi,
    };
  });
}

const vungChup = (ngay: string) => `chuan-bi:${ngay}`;

/** Lưu bản chụp của lượt vào dữ liệu phần mềm kho. Không ghi hệ thống ngoài. */
export async function chupLuot(now = Date.now()): Promise<{ ngay: string; khoa: string; di: number; cho: number; giu: number; loi: string[] }> {
  const c = tomChup(await chuanBiDon(now));
  const ngay = vnDay(now);
  const khoa = new Date(now + 7 * 3600_000).toISOString().slice(11, 16);
  const { error } = await db().from("kho_ghi_chu").upsert({ pham_vi: vungChup(ngay), khoa, du_lieu: c, cap_nhat: new Date(now).toISOString() });
  if (error) throw new Error(`kho_ghi_chu: ${error.message}`);
  return { ngay, khoa, di: c.di.length, cho: c.cho.length, giu: c.giu.length, loi: c.loi };
}

export async function soVoiThat(ngay: string): Promise<{ ngay: string; luot: CbdSo[] }> {
  const [chup, don] = await Promise.all([
    db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", vungChup(ngay)).order("khoa"),
    allRows<{ ma: string; tao_luc: string }>(() => db().from("kho_don").select("ma, tao_luc").eq("ngay", ngay).order("ma")),
  ]);
  if (chup.error) throw new Error(`kho_ghi_chu: ${chup.error.message}`);
  return { ngay, luot: soLuot((chup.data ?? []).map((r) => r.du_lieu as CbdChup), don.map((d) => ({ ma: d.ma, luc: Date.parse(d.tao_luc) }))) };
}
