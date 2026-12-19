import { normSku } from "./autopilot/pancake";
import { allRows, db } from "./supabase";

/**
 * Sổ kho Magickids (bàn giao 29/11/2026; bảng ở migration 0045, hàm ghi phiên ở 0046).
 * Tồn thực của một mã = số mốc (kho_ma.so_moc) + tổng kho_so.so_luong có luc sau kho_ma.moc_luc, không tính dòng cách ly.
 * Cách ly là hàng lỗi vẫn nằm trong kho: nằm trong tồn thực, trừ ra khi tính khả dụng.
 * Không có thông tin khách, không có tiền.
 */

export const SO_LOAI = ["xuat_dong", "nhap_xuong", "nhap_hoan", "lay_lai_huy", "kiem_ke", "dieu_chinh", "cach_ly"] as const;
export const SO_NGUON = ["quet", "kiem_dem", "tam_tinh_video", "xac_nhan_tay", "dieu_chinh_tay"] as const;
/** Máy kho chỉ được ghi các loại này qua "soghi" (xuất đi qua phiên đóng; kiểm kê, điều chỉnh cần người phụ trách). */
export const MAY_DUOC_GHI = ["nhap_hoan", "lay_lai_huy", "cach_ly"] as const;

export interface MaQuet {
  sku: string;
  so_luong: number;
}

const ID = /^[\w.:+@-]{3,200}$/;
const MA = /^[A-Z0-9_-]{4,60}$/;
const str = (x: unknown, n: number) => (x == null || x === "" ? null : String(x).trim().slice(0, n) || null);

/** Gộp danh sách mã quét: chuẩn hóa mã, cộng dòng trùng, bỏ số lượng không hợp lệ, sắp theo mã (để so sánh hai phiên). */
export function gomMaQuet(v: unknown): MaQuet[] {
  const m = new Map<string, number>();
  for (const x of Array.isArray(v) ? v.slice(0, 300) : []) {
    const sku = normSku(String((x as any)?.sku ?? ""));
    const q = Math.round(Number((x as any)?.so_luong ?? (x as any)?.quantity));
    if (!MA.test(sku) || !Number.isFinite(q) || q <= 0 || q > 999) continue;
    m.set(sku, (m.get(sku) ?? 0) + q);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sku, so_luong]) => ({ sku, so_luong }));
}

/** Phần chênh khi đóng lại đơn: số cái theo từng mã của phiên mới trừ phiên cũ (khác 0). Giống hàm kho_ghi_phien. */
export function chenhPhien(cu: MaQuet[], moi: MaQuet[]): MaQuet[] {
  const m = new Map<string, number>();
  for (const x of moi) m.set(x.sku, (m.get(x.sku) ?? 0) + x.so_luong);
  for (const x of cu) m.set(x.sku, (m.get(x.sku) ?? 0) - x.so_luong);
  return [...m.entries()].filter(([, d]) => d !== 0).sort((a, b) => a[0].localeCompare(b[0])).map(([sku, so_luong]) => ({ sku, so_luong }));
}

export interface PhienDong {
  ma_don: string;
  phien: number;
  luc: string;
  ma_quet: MaQuet[];
  soat: string | null;
  video: string | null;
  may: string | null;
  nguoi: string | null;
}

/** Kiểm phiên đóng máy kho gửi lên. Trả chuỗi lỗi nếu không hợp lệ. */
export function cleanPhien(v: any, now = Date.now()): PhienDong | string {
  const ma_don = normSku(String(v?.ma_don ?? ""));
  if (!MA.test(ma_don)) return "ma_don không hợp lệ";
  const phien = Number(v?.phien);
  if (!Number.isInteger(phien) || phien < 1 || phien > 1000) return "phien phải là số nguyên từ 1";
  const t = typeof v?.luc === "number" ? v.luc : Date.parse(String(v?.luc ?? ""));
  if (!Number.isFinite(t) || t < Date.parse("2026-11-01T00:00:00Z") || t > now + 10 * 60_000) return "luc không hợp lệ";
  if (!Array.isArray(v?.ma_quet)) return "thiếu ma_quet";
  return {
    ma_don,
    phien,
    luc: new Date(t).toISOString(),
    ma_quet: gomMaQuet(v.ma_quet),
    soat: str(v?.soat, 120),
    video: str(v?.video, 160),
    may: str(v?.may, 40),
    nguoi: str(v?.nguoi, 60),
  };
}

export interface SoDong {
  id: string;
  luc: string;
  sku: string;
  so_luong: number;
  loai: (typeof SO_LOAI)[number];
  nguon: (typeof SO_NGUON)[number];
  chung_tu: string | null;
  video: string | null;
  may: string | null;
  nguoi: string | null;
  ghi_chu: string | null;
}

/**
 * Kiểm một dòng sổ máy kho gửi lên (nhập hoàn, lấy lại đơn hủy, cách ly). id là khóa nghiệp vụ do máy dựng,
 * ví dụ "hoan:<mã kiện>:<mã>" hay "laylai:<mã đơn>:<mã>", để gửi lại không thành dòng mới.
 */
export function cleanSoDong(v: any, now = Date.now()): SoDong | string {
  const id = String(v?.id ?? "").trim();
  if (!ID.test(id)) return "id không hợp lệ";
  const loai = String(v?.loai ?? "");
  if (!(MAY_DUOC_GHI as readonly string[]).includes(loai)) return "loai máy kho không được ghi: " + loai.slice(0, 30);
  const nguon = String(v?.nguon ?? "quet");
  if (!(["quet", "xac_nhan_tay"] as string[]).includes(nguon)) return "nguon không hợp lệ";
  const sku = normSku(String(v?.sku ?? ""));
  if (!MA.test(sku)) return "sku không hợp lệ";
  const q = Math.round(Number(v?.so_luong));
  if (!Number.isFinite(q) || q === 0 || Math.abs(q) > 999) return "so_luong không hợp lệ";
  if ((loai === "nhap_hoan" || loai === "lay_lai_huy") && q < 0) return "nhập hoàn, lấy lại phải là số dương";
  const t = typeof v?.luc === "number" ? v.luc : Date.parse(String(v?.luc ?? ""));
  if (!Number.isFinite(t) || t < Date.parse("2026-11-01T00:00:00Z") || t > now + 10 * 60_000) return "luc không hợp lệ";
  return {
    id,
    luc: new Date(t).toISOString(),
    sku,
    so_luong: q,
    loai: loai as SoDong["loai"],
    nguon: nguon as SoDong["nguon"],
    chung_tu: str(v?.chung_tu, 80),
    video: str(v?.video, 160),
    may: str(v?.may, 40),
    nguoi: str(v?.nguoi, 60),
    ghi_chu: str(v?.ghi_chu, 300),
  };
}

export interface Moc {
  so_moc: number | null;
  moc_luc: string | null;
}

/**
 * Tồn của một mã từ mốc và các dòng sổ. Mã chưa có mốc thì tồn là null ("chưa xác định"), không hiện 0.
 * Dòng có luc trước hoặc bằng mốc không tính (biến động trước lúc kiểm đã nằm trong số kiểm).
 * Tồn âm giữ nguyên, không đưa về 0.
 */
export function tinhTon(moc: Moc | undefined, dong: Array<{ luc: string; so_luong: number; loai: string }>): { ton: number | null; cach_ly: number } {
  if (!moc || moc.so_moc == null || !moc.moc_luc) return { ton: null, cach_ly: 0 };
  const from = Date.parse(moc.moc_luc);
  let ton = moc.so_moc;
  let cach_ly = 0;
  for (const d of dong) {
    if (Date.parse(d.luc) <= from) continue;
    if (d.loai === "cach_ly") cach_ly += d.so_luong;
    else ton += d.so_luong;
  }
  return { ton, cach_ly };
}

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

/** Ghi phiên đóng và dòng sổ xuất trong một giao dịch (hàm kho_ghi_phien). */
export async function ghiPhien(p: PhienDong): Promise<{ ket_qua: string; phien: number; so_dong: number }> {
  const { data, error } = await db().rpc("kho_ghi_phien", {
    p_ma_don: p.ma_don,
    p_phien: p.phien,
    p_luc: p.luc,
    p_ma_quet: p.ma_quet,
    p_soat: p.soat,
    p_video: p.video,
    p_may: p.may,
    p_nguoi: p.nguoi,
  });
  fail("kho_ghi_phien", error);
  return data as { ket_qua: string; phien: number; so_dong: number };
}

/** Ghi các dòng sổ máy kho gửi (bỏ qua dòng đã có cùng id). */
export async function ghiSo(rows: unknown): Promise<{ saved: number; skipped: number; errors: string[] }> {
  const list = Array.isArray(rows) ? rows.slice(0, 500) : [];
  const good = new Map<string, SoDong>();
  const errors: string[] = [];
  for (const v of list) {
    const r = cleanSoDong(v);
    if (typeof r === "string") errors.push(r);
    else good.set(r.id, r);
  }
  if (good.size) fail("kho_so", (await db().from("kho_so").upsert([...good.values()], { onConflict: "id", ignoreDuplicates: true })).error);
  return { saved: good.size, skipped: list.length - good.size, errors: errors.slice(0, 20) };
}

/* ---------- Nhập hàng quét mã (anh Tùng 30/11/2026): hàng về không qua phiếu xưởng hay kiện hoàn (hàng mượn trả về,
   hàng về không phiếu, hàng tìm thấy…). Kho quét mã + số, chọn lý do; sổ kho cộng ngay (loại điều chỉnh, có tên người, lý do).
   Mã chưa dán tem quét lần đầu thì KHÔNG đi đường này: trang kho ghi vào sổ đếm của Cân kho (số chốt theo đếm, anh duyệt). ---------- */
export const LY_DO_NHAP_QUET: Record<string, string> = {
  muon: "Hàng mượn trả về",
  "khong-phieu": "Hàng về không có phiếu",
  "tim-thay": "Hàng tìm thấy / để lạc",
  khac: "Khác",
  huy: "Hủy lượt quét nhầm",
};

export function cleanNhapQuet(v: any, nguoi: string, now = Date.now()): SoDong | string {
  const id = String(v?.id ?? "").trim();
  if (!/^[\w.-]{6,80}$/.test(id)) return "id không hợp lệ";
  const lyDo = String(v?.ly_do ?? "");
  if (!LY_DO_NHAP_QUET[lyDo]) return "lý do không hợp lệ";
  const sku = normSku(String(v?.sku ?? ""));
  if (!MA.test(sku)) return "mã không hợp lệ";
  const q = Math.round(Number(v?.so_luong));
  if (!Number.isFinite(q) || q === 0 || Math.abs(q) > 9999) return "số lượng không hợp lệ";
  if ((lyDo === "huy") !== q < 0) return lyDo === "huy" ? "hủy lượt phải là số âm" : "nhập phải là số dương";
  const t = typeof v?.luc === "number" ? v.luc : Date.parse(String(v?.luc ?? ""));
  if (!Number.isFinite(t) || t < Date.parse("2026-11-01T00:00:00Z") || t > now + 10 * 60_000) return "giờ không hợp lệ";
  const note = str(v?.ghi_chu, 200);
  return {
    id: `quet:${id}`,
    luc: new Date(t).toISOString(),
    sku,
    so_luong: q,
    loai: "dieu_chinh",
    nguon: "xac_nhan_tay",
    chung_tu: `nhap-quet:${lyDo}`,
    video: null,
    may: str(v?.may, 40),
    nguoi: str(nguoi, 60),
    ghi_chu: LY_DO_NHAP_QUET[lyDo] + (note ? `: ${note}` : ""),
  };
}

/** Ghi các lượt Nhập hàng quét mã vào sổ kho; chỉ nhận mã có trong danh mục Pancake. id trùng thì bỏ qua. */
export async function ghiNhapQuet(rows: unknown, nguoi: string, validSku: (sku: string) => boolean): Promise<{ saved: number; skipped: number; errors: string[] }> {
  const list = Array.isArray(rows) ? rows.slice(0, 200) : [];
  const good = new Map<string, SoDong>();
  const errors: string[] = [];
  for (const v of list) {
    const r = cleanNhapQuet(v, nguoi);
    if (typeof r === "string") errors.push(r);
    else if (!validSku(r.sku)) errors.push(`mã ${r.sku} không có trong danh mục Pancake`);
    else good.set(r.id, r);
  }
  if (good.size) fail("kho_so", (await db().from("kho_so").upsert([...good.values()], { onConflict: "id", ignoreDuplicates: true })).error);
  return { saved: good.size, skipped: list.length - good.size, errors: errors.slice(0, 20) };
}

/** Các lượt Nhập hàng quét mã trong ngày (giờ VN), mới nhất trước. */
export async function dsNhapQuet(ngay: string): Promise<{ rows: any[] }> {
  const tu = new Date(`${ngay}T00:00:00+07:00`).toISOString(), den = new Date(`${ngay}T23:59:59.999+07:00`).toISOString();
  const rows = await allRows<any>(() =>
    db().from("kho_so").select("id, luc, sku, so_luong, chung_tu, nguoi, may, ghi_chu").like("chung_tu", "nhap-quet:%").gte("luc", tu).lte("luc", den).order("luc", { ascending: false }),
  );
  return { rows };
}

/** Tồn theo sổ kho. Có sku: kèm toàn bộ dòng sổ của mã đó (để xem số tồn được tạo nên từ đâu). */
export async function docTon(sku?: string): Promise<any> {
  if (sku) {
    const s = normSku(sku);
    const [ma, dong] = await Promise.all([
      db().from("kho_ma").select("*").eq("sku", s).maybeSingle(),
      allRows<any>(() => db().from("kho_so").select("id, luc, so_luong, loai, nguon, chung_tu, video, may, nguoi, ghi_chu").eq("sku", s).order("luc").order("id")),
    ]);
    fail("kho_ma", ma.error);
    return { sku: s, ma: ma.data ?? null, ...tinhTon(ma.data ?? undefined, dong), dong };
  }
  const [mas, dong] = await Promise.all([
    allRows<any>(() => db().from("kho_ma").select("sku, so_moc, moc_luc, moc_nguon, kiem, dot_kiem, tem").order("sku")),
    allRows<any>(() => db().from("kho_so").select("sku, luc, so_luong, loai").order("luc").order("id")),
  ]);
  const by = new Map<string, any[]>();
  for (const d of dong) (by.get(d.sku) ?? by.set(d.sku, []).get(d.sku)!).push(d);
  // Mã bắt đầu bằng TEST là dữ liệu thử (đơn giả TESTDON…), không hiện trong danh sách tồn.
  const skus = new Set([...mas.map((m) => m.sku), ...by.keys()].filter((s) => !s.startsWith("TEST")));
  const maBy = new Map(mas.map((m) => [m.sku, m]));
  const rows = [...skus].sort().map((s) => {
    const m = maBy.get(s);
    return { sku: s, kiem: m?.kiem ?? "chua_kiem", tem: m?.tem ?? "chua_tem", moc_nguon: m?.moc_nguon ?? null, moc_luc: m?.moc_luc ?? null, ...tinhTon(m, by.get(s) ?? []) };
  });
  return { at: Date.now(), rows };
}

/* ---------- Tạm tính xuất kho ban đêm (bàn giao Sổ kho, tuần 1 bước 5) ----------
 * Khi phần mềm đóng hàng chưa gửi phiên đóng, lấy sổ video: đơn có video đóng hàng soát "Đủ n/n" thì trừ tồn
 * theo sản phẩm trên đơn (tra Pancake, chỉ đọc), cộng các lần lấy lệch (trừ mã thực lấy, không trừ mã gốc).
 * Đơn đã có phiên đóng thật thì bỏ qua. Dòng tạm tính có id cố định 'tam:<đơn>:<mã>' nên chạy lại không trừ hai lần.
 * Khi phiên quét thật về, hàm kho_ghi_phien đảo các dòng này rồi ghi dòng thật.
 */

/** Sản phẩm trên đơn sau khi áp các lần lấy lệch: mỗi lần lệch trừ 1 cái mã gốc (thay) và cộng 1 cái mã thực lấy (sku). */
export function apLayLech(items: MaQuet[], lech: Array<{ sku: string; thay: string }>): MaQuet[] {
  const m = new Map<string, number>();
  for (const x of items) m.set(x.sku, (m.get(x.sku) ?? 0) + x.so_luong);
  for (const e of lech) {
    const thay = normSku(e.thay);
    const sku = normSku(e.sku);
    if (!sku) continue;
    if (thay && (m.get(thay) ?? 0) > 0) m.set(thay, (m.get(thay) ?? 0) - 1);
    m.set(sku, (m.get(sku) ?? 0) + 1);
  }
  return [...m.entries()].filter(([, q]) => q > 0).sort((a, b) => a[0].localeCompare(b[0])).map(([sku, so_luong]) => ({ sku, so_luong }));
}

/** Dòng sổ tạm tính của một đơn. */
export function dongTamTinh(don: string, luc: string, items: MaQuet[], video: string | null, may: string | null): SoDong[] {
  return items.map((x) => ({
    id: `tam:${don}:${x.sku}`,
    luc,
    sku: x.sku,
    so_luong: -x.so_luong,
    loai: "xuat_dong" as const,
    nguon: "tam_tinh_video" as const,
    chung_tu: don,
    video,
    may,
    nguoi: null,
    ghi_chu: "tạm tính theo video đóng hàng, chờ phiên quét thật",
  }));
}

/** Đơn có video đóng hàng soát "Đủ n/n". */
export const soatDu = (soat: string | null | undefined) => /^Đủ\s+\d+\/\d+/.test(String(soat ?? ""));

/**
 * Video nào được tạm tính. Bàn giao ghi chỉ "Đủ"; nhưng 23–28/11 chỉ khoảng 55–60% video là "Đủ", phần còn lại "Thiếu"
 * vì sản phẩm chưa có tem nên không quét được, dù đơn vẫn đóng và đi. caThieu = true: tính cả "Thiếu" (trừ theo đơn).
 * Không bao giờ tính "Đơn đã hủy", "Không soát".
 */
export function soatTamTinh(soat: string | null | undefined, caThieu: boolean): boolean {
  const s = String(soat ?? "");
  if (soatDu(s)) return true;
  return caThieu && /^Thiếu\s+\d+\/\d+/.test(s);
}

/** Khoảng giờ UTC của một ngày giờ Việt Nam (YYYY-MM-DD). */
export function ngayVN(ngay: string): { from: string; to: string } {
  const t = Date.parse(`${ngay}T00:00:00+07:00`);
  return { from: new Date(t).toISOString(), to: new Date(t + 86400_000).toISOString() };
}

/**
 * Chạy tạm tính cho các ngày (giờ VN). lookup: tra sản phẩm của đơn theo mã (Pancake), trả null nếu không tra được hoặc đơn đã hủy.
 * toiDa: số đơn tối đa tra mỗi lần chạy (chạy lại để làm tiếp phần còn lại).
 */
export async function tamTinh(
  ngays: string[],
  lookup: (ma: string) => Promise<MaQuet[] | null>,
  lech: Array<{ don: string; code: string; sku: string; thay: string }>,
  toiDa = 250,
  caThieu = false,
): Promise<{ ngay: string[]; donDu: number; daCo: number; ghi: number; dong: number; khongTra: string[]; conLai: number }> {
  const videos: any[] = [];
  for (const n of ngays) {
    const { from, to } = ngayVN(n);
    videos.push(...(await allRows<any>(() => db().from("kho_video").select("file, ma, ma_don, bat_dau, soat, may").eq("che_do", "DH").eq("da_xoa", false).gte("bat_dau", from).lt("bat_dau", to).order("bat_dau").order("file"))));
  }
  // Mỗi đơn lấy video "Đủ" sớm nhất.
  const don = new Map<string, any>();
  for (const v of videos) {
    if (!soatTamTinh(v.soat, caThieu)) continue;
    const k = normSku(v.ma_don || v.ma);
    if (k && !don.has(k)) don.set(k, v);
  }
  const keys = [...don.keys()];
  const daCo = new Set<string>();
  for (let i = 0; i < keys.length; i += 200) {
    const part = keys.slice(i, i + 200);
    const [ph, tam] = await Promise.all([
      db().from("kho_phien_dong").select("ma_don").in("ma_don", part),
      db().from("kho_so").select("chung_tu").eq("nguon", "tam_tinh_video").in("chung_tu", part),
    ]);
    fail("kho_phien_dong", ph.error);
    fail("kho_so", tam.error);
    for (const r of ph.data ?? []) daCo.add(r.ma_don);
    for (const r of tam.data ?? []) daCo.add(r.chung_tu);
  }
  const todo = keys.filter((k) => !daCo.has(k));
  const lam = todo.slice(0, toiDa);
  const khongTra: string[] = [];
  const rows: SoDong[] = [];
  const lechBy = new Map<string, Array<{ sku: string; thay: string }>>();
  for (const e of lech) for (const k of [normSku(e.don), normSku(e.code)]) if (k) (lechBy.get(k) ?? lechBy.set(k, []).get(k)!).push(e);
  let i = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (i < lam.length) {
        const k = lam[i++];
        const v = don.get(k);
        let items: MaQuet[] | null = null;
        try {
          items = await lookup(normSku(v.ma) || k);
        } catch {
          items = null;
        }
        if (!items || !items.length) {
          khongTra.push(k);
          continue;
        }
        const seen = new Set<string>();
        const l = [...(lechBy.get(k) ?? []), ...(lechBy.get(normSku(v.ma)) ?? [])].filter((e: any) => (seen.has(e.id ?? JSON.stringify(e)) ? false : (seen.add(e.id ?? JSON.stringify(e)), true)));
        rows.push(...dongTamTinh(k, new Date(v.bat_dau).toISOString(), apLayLech(items, l), v.file ?? null, v.may ?? null));
      }
    }),
  );
  for (let j = 0; j < rows.length; j += 500) fail("kho_so", (await db().from("kho_so").upsert(rows.slice(j, j + 500), { onConflict: "id", ignoreDuplicates: true })).error);
  return { ngay: ngays, donDu: keys.length, daCo: daCo.size, ghi: lam.length - khongTra.length, dong: rows.length, khongTra: khongTra.slice(0, 50), conLai: todo.length - lam.length };
}

/* ---------- Cộng hàng nhập vào sổ kho (anh Tùng bảo làm 30/11/2026) ----------
 * Nhập xưởng: phiếu hàng về trong phần mềm Xưởng (sx_hang_ve) có ngày về từ 30/11, cộng theo số kho đếm; id 'xuong:<phiếu>:<mã>'.
 * Nhập hoàn: lượt "Nhập kho" ở mục Nhập hàng hoàn (sổ nhap-hoan) sau mốc; lượt hủy là số âm; id 'hoan:<lượt>'.
 *   Lượt "Không nhập" (hỏng, mất) không cộng vào tồn.
 * Mã chưa có mốc (tồn 29/11 bằng 0 nên không nằm trong ảnh chụp) được thêm mốc 0 lúc 21:41 29/11, để có số tồn.
 * Mã không có trong danh mục Pancake thì không ghi, báo ra để sửa (thường do tên màu khác).
 */

/** Giờ mốc đầu kỳ sổ kho: 21:41 ngày 29/11/2026 (giờ VN). */
export const MOC_DAU_KY = "2026-11-29T14:41:00.000Z";
/** Phiếu hàng về xưởng tính từ ngày này (ngày về trước đó đã nằm trong mốc). */
export const NGAY_NHAP_XUONG_TU = "2026-11-30";

const boDau = (v: string) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "D")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** Mã phân loại từ mã hàng + màu + size của phiếu xưởng, ví dụ QD26001 + "Xanh than" + 150 → QD26001XANHTHAN150. */
export const skuXuong = (maHang: string, mau: string, size: string | number) => normSku(boDau(maHang) + boDau(mau) + boDau(String(size)));

export function dongNhapXuong(
  phieu: { id: number | string; ngay: string; ghi_luc?: string | null; dong: Array<{ mau: string; size: string | number; kho_dem: number | null }> },
  maHang: string,
): SoDong[] {
  const luc = phieu.ghi_luc && Date.parse(phieu.ghi_luc) > Date.parse(`${phieu.ngay}T00:00:00+07:00`) ? new Date(phieu.ghi_luc).toISOString() : new Date(`${phieu.ngay}T12:00:00+07:00`).toISOString();
  const m = new Map<string, number>();
  for (const d of phieu.dong ?? []) {
    const q = Math.round(Number(d.kho_dem));
    if (!Number.isFinite(q) || q <= 0) continue;
    const sku = skuXuong(maHang, d.mau, d.size);
    m.set(sku, (m.get(sku) ?? 0) + q);
  }
  return [...m.entries()].map(([sku, q]) => ({
    id: `xuong:${phieu.id}:${sku}`,
    luc,
    sku,
    so_luong: q,
    loai: "nhap_xuong" as const,
    nguon: "kiem_dem" as const,
    chung_tu: `hang-ve:${phieu.id}`,
    video: null,
    may: null,
    nguoi: null,
    ghi_chu: `phiếu hàng về xưởng #${phieu.id} ngày ${phieu.ngay}`,
  }));
}

export function dongNhapHoan(entries: Array<{ id: string; sku: string; qty: number; kind: string; at: number; code?: string; may?: string }>, moc = MOC_DAU_KY): SoDong[] {
  const from = Date.parse(moc);
  const out: SoDong[] = [];
  for (const e of entries ?? []) {
    if (!e || e.kind !== "nhap" || !(Number(e.at) > from)) continue;
    const q = Math.round(Number(e.qty));
    const sku = normSku(String(e.sku ?? ""));
    if (!q || !sku || !e.id) continue;
    out.push({
      id: `hoan:${e.id}`,
      luc: new Date(Number(e.at)).toISOString(),
      sku,
      so_luong: q,
      loai: "nhap_hoan",
      nguon: "quet",
      chung_tu: e.code ? String(e.code).slice(0, 80) : null,
      video: null,
      may: e.may ? String(e.may).slice(0, 40) : null,
      nguoi: null,
      ghi_chu: q < 0 ? "hủy lượt nhập hàng hoàn" : "nhập hàng hoàn",
    });
  }
  return out;
}

/** Thêm mốc 0 (lúc mốc đầu kỳ) cho các mã chưa có trong kho_ma. */
async function themMoc0(skus: string[]): Promise<number> {
  const uniq = [...new Set(skus)].filter((s) => !s.startsWith("TEST"));
  if (!uniq.length) return 0;
  const co = new Set<string>();
  for (let i = 0; i < uniq.length; i += 300) {
    const r = await db().from("kho_ma").select("sku").in("sku", uniq.slice(i, i + 300));
    fail("kho_ma", r.error);
    for (const x of r.data ?? []) co.add(x.sku);
  }
  const moi = uniq.filter((s) => !co.has(s)).map((sku) => ({ sku, so_moc: 0, moc_luc: MOC_DAU_KY, moc_nguon: "anh_chup_pancake", kiem: "chua_kiem" }));
  if (moi.length) fail("kho_ma", (await db().from("kho_ma").upsert(moi, { onConflict: "sku", ignoreDuplicates: true })).error);
  return moi.length;
}

/**
 * Phần chênh cần ghi để sổ khớp số kho đếm của từng phiếu hàng về (phiếu sửa số, bỏ dòng, hủy phiếu đều ghi được).
 * daCo: các dòng sổ đã có của phiếu theo mã { sku → [tổng, số dòng] }. id dòng mới: lần đầu 'xuong:<phiếu>:<mã>', sau đó thêm ':<thứ tự>'.
 */
export function chenhNhapXuong(phieuId: number | string, muc: SoDong[], daCo: Map<string, [number, number]>, luc: string): SoDong[] {
  const out: SoDong[] = [];
  const want = new Map(muc.map((r) => [r.sku, r]));
  const skus = new Set([...want.keys(), ...daCo.keys()]);
  for (const sku of [...skus].sort()) {
    const w = want.get(sku);
    const [tong, n] = daCo.get(sku) ?? [0, 0];
    const d = (w?.so_luong ?? 0) - tong;
    if (!d) continue;
    const base = w ?? { ...(muc[0] ?? ({} as SoDong)), sku, luc, chung_tu: `hang-ve:${phieuId}`, ghi_chu: null };
    out.push({
      ...(base as SoDong),
      id: n ? `xuong:${phieuId}:${sku}:${n}` : `xuong:${phieuId}:${sku}`,
      sku,
      so_luong: d,
      loai: "nhap_xuong",
      nguon: "kiem_dem",
      chung_tu: `hang-ve:${phieuId}`,
      luc: n ? luc : base.luc ?? luc,
      ghi_chu: n ? `phiếu hàng về xưởng #${phieuId} sửa số: ${d > 0 ? "+" : ""}${d}` : (base.ghi_chu ?? `phiếu hàng về xưởng #${phieuId}`),
      video: null,
      may: null,
      nguoi: null,
    });
  }
  return out;
}

/**
 * Đồng bộ sổ kho với các phiếu hàng về xưởng đã được kho xác nhận (có người ký nhận) ngày về từ 30/11.
 * Gọi ngay sau mỗi lần lưu phiếu hàng về (trang Xưởng, công cụ mk_sx_arrival_save) và trong tác vụ đêm. Chạy lại không cộng hai lần.
 */
export async function dongBoNhapXuong(validSku: (sku: string) => boolean): Promise<{ phieu: number; dong: number; khongKhop: string[] }> {
  const phieu = await allRows<any>(() =>
    db().from("sx_hang_ve").select("id, lo_id, ngay, ghi_luc, nguoi_ky, dong:sx_hang_ve_dong(mau, size, kho_dem)").gte("ngay", NGAY_NHAP_XUONG_TU).order("id"),
  );
  const loIds = [...new Set(phieu.map((p) => p.lo_id).filter((x) => x != null))];
  const maBy = new Map<number, string>();
  for (let i = 0; i < loIds.length; i += 200) {
    const r = await db().from("sx_lo_cat").select("id, ma_hang").in("id", loIds.slice(i, i + 200));
    fail("sx_lo_cat", r.error);
    for (const x of r.data ?? []) maBy.set(x.id, x.ma_hang);
  }
  const co = await allRows<{ chung_tu: string; sku: string; so_luong: number }>(() =>
    db().from("kho_so").select("chung_tu, sku, so_luong").eq("loai", "nhap_xuong").like("chung_tu", "hang-ve:%").order("id"),
  );
  const daCo = new Map<string, Map<string, [number, number]>>();
  for (const r of co) {
    const m = daCo.get(r.chung_tu) ?? daCo.set(r.chung_tu, new Map()).get(r.chung_tu)!;
    const [t, n] = m.get(r.sku) ?? [0, 0];
    m.set(r.sku, [t + r.so_luong, n + 1]);
  }
  const khongKhop = new Set<string>();
  const ghi: SoDong[] = [];
  const now = new Date().toISOString();
  const thay = new Set<string>();
  for (const p of phieu) {
    const ma = maBy.get(p.lo_id);
    const xacNhan = !!(p.nguoi_ky && String(p.nguoi_ky).trim());
    const muc = ma && xacNhan ? dongNhapXuong(p, ma).filter((r) => (validSku(r.sku) ? true : (khongKhop.add(r.sku), false))) : [];
    const ct = `hang-ve:${p.id}`;
    thay.add(ct);
    ghi.push(...chenhNhapXuong(p.id, muc, daCo.get(ct) ?? new Map(), now));
  }
  // Phiếu đã cộng mà nay không còn (bị xóa, hoặc đổi ngày về trước 30/11): ghi đảo.
  for (const [ct, m] of daCo) if (!thay.has(ct)) ghi.push(...chenhNhapXuong(ct.slice(8), [], m, now));
  await themMoc0(ghi.filter((r) => r.so_luong > 0).map((r) => r.sku));
  for (let j = 0; j < ghi.length; j += 500) fail("kho_so", (await db().from("kho_so").upsert(ghi.slice(j, j + 500), { onConflict: "id", ignoreDuplicates: true })).error);
  return { phieu: phieu.length, dong: ghi.length, khongKhop: [...khongKhop].slice(0, 50) };
}

/** Ghi các lượt nhập hàng hoàn vào sổ kho (gọi ngay khi kho bấm Nhập kho, và trong tác vụ đêm). */
export async function ghiNhapHoan(
  validSku: (sku: string) => boolean,
  entries: Array<{ id: string; sku: string; qty: number; kind: string; at: number; code?: string; may?: string }>,
): Promise<{ dong: number; khongKhop: string[] }> {
  const khongKhop = new Set<string>();
  const ghi = dongNhapHoan(entries).filter((r) => (validSku(r.sku) ? true : (khongKhop.add(r.sku), false)));
  await themMoc0(ghi.filter((r) => r.so_luong > 0).map((r) => r.sku));
  for (let j = 0; j < ghi.length; j += 500) fail("kho_so", (await db().from("kho_so").upsert(ghi.slice(j, j + 500), { onConflict: "id", ignoreDuplicates: true })).error);
  return { dong: ghi.length, khongKhop: [...khongKhop].slice(0, 50) };
}

/** Tác vụ đêm: đồng bộ nhập xưởng và nhập hoàn. */
export async function nhapTuDong(
  validSku: (sku: string) => boolean,
  nhapHoan: Array<{ id: string; sku: string; qty: number; kind: string; at: number; code?: string; may?: string }>,
): Promise<{ xuong: { phieu: number; dong: number }; hoan: { dong: number }; khongKhop: string[] }> {
  const x = await dongBoNhapXuong(validSku);
  const h = await ghiNhapHoan(validSku, nhapHoan);
  return { xuong: { phieu: x.phieu, dong: x.dong }, hoan: { dong: h.dong }, khongKhop: [...new Set([...x.khongKhop, ...h.khongKhop])] };
}

/* ---------- Chốt kiểm một mẫu (kiểm cuốn chiếu, bàn giao Sổ kho) ----------
 * Kho đếm ở tab Tổng kiểm kho (sổ kiem-ke:<đợt>), xong một mẫu thì chốt: số đếm thành mốc mới của từng phân loại,
 * giờ mốc = lúc đếm xong (lượt đếm cuối của mẫu), phân loại thành "đã chuẩn hóa". Phân loại có mốc cũ mà lần này không đếm thấy = 0.
 * Phần chênh so với số sổ ngay trước lúc đếm được ghi một dòng kiem_ke trong kho_so (chỉ để xem lịch sử: dòng nằm đúng giờ mốc
 * nên không cộng lại vào tồn). Chạy lại sau khi đếm thêm thì mốc cập nhật theo số mới.
 */
export interface ChotDong {
  sku: string;
  dem: number;
  /** Tồn theo sổ ngay trước lúc đếm; null = chưa có mốc. */
  truoc: number | null;
  chenh: number | null;
}

export function tinhChotKiem(
  ma: string,
  entries: Array<{ sku: string; qty: number; at: number }>,
  mocs: Map<string, Moc>,
  dongBySku: Map<string, Array<{ luc: string; so_luong: number; loai: string }>>,
): { luc: string | null; dong: ChotDong[] } {
  const m = normSku(ma);
  const dem = new Map<string, number>();
  let last = 0;
  for (const e of entries ?? []) {
    const sku = normSku(String(e?.sku ?? ""));
    if (!sku.startsWith(m)) continue;
    dem.set(sku, (dem.get(sku) ?? 0) + (Math.round(Number(e.qty)) || 0));
    last = Math.max(last, Number(e.at) || 0);
  }
  if (!last) return { luc: null, dong: [] };
  const luc = new Date(last).toISOString();
  const skus = new Set([...dem.keys(), ...[...mocs.keys()].filter((s) => s.startsWith(m))]);
  const dong = [...skus].sort().map((sku) => {
    const d = Math.max(0, dem.get(sku) ?? 0);
    const truoc = tinhTon(mocs.get(sku), (dongBySku.get(sku) ?? []).filter((x) => Date.parse(x.luc) <= last)).ton;
    return { sku, dem: d, truoc, chenh: truoc == null ? null : d - truoc };
  });
  return { luc, dong };
}

/** Xem trước (xem = true) hoặc chốt kiểm một mẫu của một đợt. */
export async function chotKiem(dot: string, ma: string, nguoi: string | null, xem: boolean, entries: Array<{ sku: string; qty: number; at: number }>): Promise<{ ma: string; luc: string | null; dong: ChotDong[]; daChot: boolean }> {
  const m = normSku(ma);
  if (!/^[A-Z]{2,4}\d{5}$/.test(m)) throw new Error("mã hàng phải dạng QD26001");
  const [mas, dongs] = await Promise.all([
    allRows<any>(() => db().from("kho_ma").select("sku, so_moc, moc_luc").like("sku", `${m}%`).order("sku")),
    allRows<any>(() => db().from("kho_so").select("sku, luc, so_luong, loai").like("sku", `${m}%`).order("luc").order("id")),
  ]);
  const mocs = new Map<string, Moc>(mas.map((x) => [x.sku, { so_moc: x.so_moc, moc_luc: x.moc_luc }]));
  const by = new Map<string, any[]>();
  for (const d of dongs) (by.get(d.sku) ?? by.set(d.sku, []).get(d.sku)!).push(d);
  const kq = tinhChotKiem(m, entries, mocs, by);
  if (xem || !kq.luc) return { ma: m, ...kq, daChot: false };
  const ai = (nguoi ?? "").trim().slice(0, 60);
  if (!ai) throw new Error("cần tên người chốt kiểm");
  const t = Date.parse(kq.luc);
  const so: SoDong[] = kq.dong
    .filter((x) => x.chenh)
    .map((x) => ({ id: `kiem:${dot}:${x.sku}:${t}`, luc: kq.luc!, sku: x.sku, so_luong: x.chenh!, loai: "kiem_ke", nguon: "kiem_dem", chung_tu: `kiem:${dot}`, video: null, may: null, nguoi: ai, ghi_chu: `chốt kiểm ${m}: đếm ${x.dem}, sổ trước ${x.truoc}` }));
  if (so.length) fail("kho_so", (await db().from("kho_so").upsert(so, { onConflict: "id", ignoreDuplicates: true })).error);
  const now = new Date().toISOString();
  fail(
    "kho_ma",
    (await db().from("kho_ma").upsert(kq.dong.map((x) => ({ sku: x.sku, so_moc: x.dem, moc_luc: kq.luc, moc_nguon: "kiem_dem", kiem: "da_chuan_hoa", dot_kiem: dot, cap_nhat: now })), { onConflict: "sku" })).error,
  );
  return { ma: m, ...kq, daChot: true };
}

/* ---------- Xin duyệt chốt kiểm (anh Tùng chốt 30/11/2026: anh Dũng, anh Khánh tổ chức kiểm dưới kho, anh Tùng duyệt mới nhập) ----------
 * Kho đếm xong một mẫu thì gửi yêu cầu (kèm bảng chênh lúc gửi). Yêu cầu nằm ở kho_ghi_chu phạm vi 'chot-kiem-cho', khóa '<đợt>:<mã>'.
 * Anh duyệt (nhắn trong phiên Thu Hà hoặc qua Minh Anh) thì gọi chotKiem thật; yêu cầu được đánh dấu đã chốt.
 */
export async function xinChotKiem(dot: string, ma: string, nguoi: string, entries: Array<{ sku: string; qty: number; at: number }>) {
  const ai = String(nguoi ?? "").trim().slice(0, 60);
  if (!ai) throw new Error("cần tên người gửi duyệt");
  const xem = await chotKiem(dot, ma, null, true, entries);
  if (!xem.luc) throw new Error(`đợt ${dot} chưa có lượt đếm nào của ${xem.ma}`);
  const du_lieu = { ma: xem.ma, dot, nguoi: ai, gui_luc: new Date().toISOString(), luc: xem.luc, dong: xem.dong, trang_thai: "cho_duyet" };
  fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert({ pham_vi: "chot-kiem-cho", khoa: `${dot}:${xem.ma}`, du_lieu, cap_nhat: du_lieu.gui_luc })).error);
  return du_lieu;
}

export async function dsChoChot(): Promise<Array<Record<string, any>>> {
  const since = new Date(Date.now() - 60 * 86400_000).toISOString();
  const rows = await allRows<{ khoa: string; du_lieu: Record<string, any> }>(() => db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", "chot-kiem-cho").gte("cap_nhat", since).order("khoa"));
  return rows.map((r) => ({ khoa: r.khoa, ...r.du_lieu }));
}

/** Chốt theo yêu cầu đã được anh duyệt. Ghi tên người duyệt vào yêu cầu. */
export async function duyetChotKiem(dot: string, ma: string, nguoiDuyet: string, entries: Array<{ sku: string; qty: number; at: number }>) {
  const khoa = `${dot}:${normSku(ma)}`;
  const cur = await db().from("kho_ghi_chu").select("du_lieu").eq("pham_vi", "chot-kiem-cho").eq("khoa", khoa).maybeSingle();
  fail("kho_ghi_chu", cur.error);
  if (!cur.data) throw new Error(`chưa có yêu cầu chốt kiểm ${khoa}`);
  const r = await chotKiem(dot, ma, `${(cur.data.du_lieu as any)?.nguoi ?? "kho"} (duyệt: ${nguoiDuyet})`, false, entries);
  const du_lieu = { ...(cur.data.du_lieu as any), trang_thai: "da_chot", duyet: String(nguoiDuyet).slice(0, 60), chot_luc: new Date().toISOString(), dong_chot: r.dong };
  fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert({ pham_vi: "chot-kiem-cho", khoa, du_lieu, cap_nhat: du_lieu.chot_luc })).error);
  return r;
}

/** Các dòng sổ kho của một ngày giờ Việt Nam (xem xuất, nhập trong ngày). Bỏ mã thử TEST. */
export async function docSoNgay(ngay: string): Promise<{ ngay: string; rows: any[] }> {
  const { from, to } = ngayVN(ngay);
  const rows = await allRows<any>(() =>
    db().from("kho_so").select("id, luc, sku, so_luong, loai, nguon, chung_tu, may, nguoi, ghi_chu").gte("luc", from).lt("luc", to).order("luc").order("id"),
  );
  return { ngay, rows: rows.filter((r) => !String(r.sku).startsWith("TEST")) };
}

/* ---------- Cân sổ kho từng phân loại (anh Tùng duyệt 15/12/2026 09:35 "Cho làm": Thu Hà tự ghi cân sổ kho) ----------
 * Khác chốt kiểm cả mẫu (chotKiem: phân loại chưa đếm tính 0), ở đây chỉ đụng đúng các phân loại được đưa vào.
 * Mỗi phân loại: số mới thành mốc (so_moc, moc_luc = bây giờ, moc_nguon "kiem_dem") và một dòng sổ kiem_ke ghi phần chênh để tra lại.
 * Dòng sổ có luc = mốc nên không bị cộng hai lần (tinhTon bỏ dòng luc <= mốc). xem = true: chỉ tính chênh, không ghi.
 */
export async function canSoKho(
  rows: Array<{ sku: string; so_moi: number }>,
  opt: { duyet: string; nguoi: string; ly_do: string; xem: boolean; validSku?: (sku: string) => boolean },
): Promise<{ luc: string; daGhi: boolean; dong: Array<{ sku: string; truoc: number | null; so_moi: number; chenh: number }> }> {
  const map = new Map<string, number>();
  for (const r of rows) {
    const sku = normSku(String(r?.sku ?? ""));
    const so = Math.round(Number(r?.so_moi));
    if (!MA.test(sku)) throw new Error(`sku không hợp lệ: ${String(r?.sku ?? "").slice(0, 40)}`);
    if (!Number.isFinite(so) || so < 0 || so > 99999) throw new Error(`so_moi không hợp lệ ở ${sku}`);
    map.set(sku, so);
  }
  if (!map.size) throw new Error("chưa có phân loại nào");
  const skus = [...map.keys()];
  const [mas, dongs] = await Promise.all([
    allRows<any>(() => db().from("kho_ma").select("sku, so_moc, moc_luc").in("sku", skus)),
    allRows<any>(() => db().from("kho_so").select("sku, luc, so_luong, loai").in("sku", skus).order("luc").order("id")),
  ]);
  const mocBy = new Map<string, Moc>(mas.map((x) => [x.sku, { so_moc: x.so_moc, moc_luc: x.moc_luc }]));
  // Mã mới chưa từng có dòng sổ (vd QD25011XANH130, 19/12) vẫn cân được nếu có trong danh mục Pancake.
  const la = skus.filter((s) => !mocBy.has(s) && !dongs.some((d) => d.sku === s) && !opt.validSku?.(s));
  if (la.length) throw new Error(`sổ kho chưa có phân loại: ${la.join(", ")} (kiểm lại mã bằng mk_kho_ton)`);
  const dong = skus.map((sku) => {
    const truoc = tinhTon(mocBy.get(sku), dongs.filter((d) => d.sku === sku)).ton;
    const so_moi = map.get(sku)!;
    return { sku, truoc, so_moi, chenh: so_moi - (truoc ?? 0) };
  });
  const luc = new Date().toISOString();
  if (opt.xem) return { luc, daGhi: false, dong };
  const duyet = opt.duyet.trim().slice(0, 80);
  if (!duyet) throw new Error("cần ghi người duyệt (anh Tùng, kèm mốc duyệt)");
  const ai = (opt.nguoi.trim() || "may-ai").slice(0, 60);
  const t = Date.parse(luc);
  const so: SoDong[] = dong
    .filter((x) => x.chenh)
    .map((x) => ({ id: `can:${x.sku}:${t}`, luc, sku: x.sku, so_luong: x.chenh, loai: "kiem_ke", nguon: "kiem_dem", chung_tu: `can-kho:${duyet}`.slice(0, 80), video: null, may: null, nguoi: ai, ghi_chu: `cân sổ kho: sổ trước ${x.truoc ?? "chưa xác định"}, số mới ${x.so_moi}. ${opt.ly_do}`.slice(0, 300) }));
  if (so.length) fail("kho_so", (await db().from("kho_so").upsert(so, { onConflict: "id", ignoreDuplicates: true })).error);
  fail("kho_ma", (await db().from("kho_ma").upsert(dong.map((x) => ({ sku: x.sku, so_moc: x.so_moi, moc_luc: luc, moc_nguon: "kiem_dem", cap_nhat: luc })), { onConflict: "sku" })).error);
  return { luc, daGhi: true, dong };
}
