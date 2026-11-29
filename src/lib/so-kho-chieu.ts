import { normSku } from "./autopilot/pancake";
import { pancakeStock } from "./kho";
import { allRows, db } from "./supabase";

/**
 * So chiếu sổ kho với Pancake (anh Tùng 30/11/2026): tìm điểm mù vận hành làm kho lệch. Chỉ đọc Pancake.
 * Cách so: giữa hai thời điểm A, B, mỗi mã phân loại có
 *   sổ đổi     = tổng dòng sổ kho có lúc trong (A, B] (xuất đóng, nhập xưởng, nhập hoàn, lấy lại đơn hủy, điều chỉnh;
 *                không tính kiểm kê và cách ly vì Pancake không biết hai loại này),
 *   Pancake đổi = tồn Pancake lúc B trừ tồn Pancake lúc A,
 *   chênh       = sổ đổi − Pancake đổi.
 * Chênh khác 0 nghĩa là có một khâu ghi bên này mà không ghi bên kia (hoặc ghi lệch giờ): đó là chỗ cần soi.
 * Số Pancake lúc A, B lấy từ các lần chụp tồn Pancake lưu trong kho_ghi_chu (phạm vi "pancake-chup"),
 * chụp mỗi lần chạy tác vụ sổ kho ban đêm (23:30, 05:30) hoặc khi bấm nút. A = "moc": dùng mốc đầu kỳ 29/11
 * cho các mã có mốc là ảnh chụp Pancake (mã đã kiểm chuẩn không có số Pancake lúc mốc nên không so được).
 * Không có thông tin khách, không có tiền.
 */

export const PHAM_VI_CHUP = "pancake-chup";
const KHOA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
export const LOAI_KHONG_SO = ["kiem_ke", "cach_ly"];

export interface Chup {
  khoa: string;
  at: number;
  ton: Record<string, number>;
}

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

/** Khóa lần chụp theo giờ Việt Nam, đến phút: "2026-11-30T23:30". */
export function khoaChup(at: number): string {
  return new Date(at + 7 * 3600_000).toISOString().slice(0, 16);
}

/** Bảng tồn gọn để lưu: chỉ mã có tồn khác 0 (mã không có trong bảng coi là 0). */
export function gonTon(stock: Array<[string, number, ...unknown[]]>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of stock) {
    const sku = normSku(String(r?.[0] ?? ""));
    const q = Math.round(Number(r?.[1]));
    if (sku && Number.isFinite(q) && q !== 0) out[sku] = q;
  }
  return out;
}

/** Chụp tồn Pancake bây giờ (đọc thẳng Pancake, không dùng bản lưu) và lưu lại. */
export async function chupPancake(): Promise<{ khoa: string; at: number; so_ma: number }> {
  const s = await pancakeStock();
  const ton = gonTon(s.stock as any);
  const khoa = khoaChup(s.at);
  fail("kho_ghi_chu", (await db().from("kho_ghi_chu").upsert({ pham_vi: PHAM_VI_CHUP, khoa, du_lieu: { at: s.at, ton }, cap_nhat: new Date().toISOString() }, { onConflict: "pham_vi,khoa" })).error);
  return { khoa, at: s.at, so_ma: Object.keys(ton).length };
}

/** Danh sách các lần chụp (mới nhất trước), không kèm số. */
export async function dsChup(ngay = 45): Promise<Array<{ khoa: string; at: number }>> {
  const since = new Date(Date.now() - ngay * 86400_000).toISOString();
  const rows = await allRows<{ khoa: string; at: number | null }>(() =>
    db().from("kho_ghi_chu").select("khoa, at:du_lieu->at").eq("pham_vi", PHAM_VI_CHUP).gte("cap_nhat", since).order("khoa", { ascending: false }),
  );
  return rows.filter((r) => KHOA.test(r.khoa)).map((r) => ({ khoa: r.khoa, at: Number(r.at) || 0 }));
}

export async function docChup(khoa: string): Promise<Chup | null> {
  if (!KHOA.test(khoa)) return null;
  const r = await db().from("kho_ghi_chu").select("khoa, du_lieu").eq("pham_vi", PHAM_VI_CHUP).eq("khoa", khoa).maybeSingle();
  fail("kho_ghi_chu", r.error);
  const d = r.data?.du_lieu as any;
  return d ? { khoa, at: Number(d.at) || 0, ton: d.ton ?? {} } : null;
}

export interface DongChieu {
  sku: string;
  kiem: string;
  so_doi: number;
  xuat: number;
  nhap: number;
  khac: number;
  pk_doi: number;
  chenh: number;
  so_nay: number | null;
  pk_nay: number;
}

/**
 * Tính bảng so chiếu. pkA: tồn Pancake lúc A theo mã (null = mã này không có số lúc A, bỏ qua).
 * dong: dòng sổ kho có lúc trong (A, B]. soNay/kiem: tồn sổ hiện tại và trạng thái kiểm theo mã.
 * Chỉ trả mã có chênh khác 0, sắp theo độ lớn chênh.
 */
export function soChieu(
  pkA: (sku: string) => number | null,
  pkB: Record<string, number>,
  dong: Array<{ sku: string; so_luong: number; loai: string }>,
  ma: Map<string, { kiem: string; ton: number | null }>,
  keysA: Iterable<string> = [],
): { rows: DongChieu[]; so_ma: number; khong_so: number } {
  const g = new Map<string, { xuat: number; nhap: number; khac: number }>();
  for (const d of dong) {
    if (LOAI_KHONG_SO.includes(d.loai) || d.sku.startsWith("TEST")) continue;
    const t = g.get(d.sku) ?? { xuat: 0, nhap: 0, khac: 0 };
    if (d.loai === "xuat_dong") t.xuat += d.so_luong;
    else if (d.loai === "nhap_xuong" || d.loai === "nhap_hoan" || d.loai === "lay_lai_huy") t.nhap += d.so_luong;
    else t.khac += d.so_luong;
    g.set(d.sku, t);
  }
  const skus = new Set<string>([...g.keys(), ...Object.keys(pkB), ...keysA]);   /* keysA: mã có tồn lúc A, để bắt mã về 0 lúc B */
  const rows: DongChieu[] = [];
  let soMa = 0;
  let khongSo = 0;
  for (const sku of skus) {
    if (sku.startsWith("TEST")) continue;
    const a = pkA(sku);
    if (a == null) {
      khongSo++;
      continue;
    }
    soMa++;
    const t = g.get(sku) ?? { xuat: 0, nhap: 0, khac: 0 };
    const soDoi = t.xuat + t.nhap + t.khac;
    const pkNay = pkB[sku] ?? 0;
    const pkDoi = pkNay - a;
    const chenh = soDoi - pkDoi;
    if (chenh === 0) continue;
    const m = ma.get(sku);
    rows.push({ sku, kiem: m?.kiem ?? "chua_kiem", so_doi: soDoi, ...t, pk_doi: pkDoi, chenh, so_nay: m?.ton ?? null, pk_nay: pkNay });
  }
  rows.sort((x, y) => Math.abs(y.chenh) - Math.abs(x.chenh) || x.sku.localeCompare(y.sku));
  return { rows, so_ma: soMa, khong_so: khongSo };
}

/** Mã đã kiểm chuẩn mà tồn sổ hiện tại khác tồn Pancake hiện tại (để sau này đồng bộ sang Pancake). */
export function lechHienTai(ma: Map<string, { kiem: string; ton: number | null }>, pkNay: Record<string, number>): Array<{ sku: string; so: number; pk: number; chenh: number }> {
  const out: Array<{ sku: string; so: number; pk: number; chenh: number }> = [];
  for (const [sku, m] of ma) {
    if (m.kiem !== "da_chuan_hoa" || m.ton == null || sku.startsWith("TEST")) continue;
    const pk = pkNay[sku] ?? 0;
    if (m.ton !== pk) out.push({ sku, so: m.ton, pk, chenh: m.ton - pk });
  }
  return out.sort((a, b) => Math.abs(b.chenh) - Math.abs(a.chenh) || a.sku.localeCompare(b.sku));
}

/**
 * Đọc đủ dữ liệu và so: tu = "moc" hoặc khóa lần chụp; den = "nay" (đọc Pancake bây giờ, có lưu một lần chụp) hoặc khóa lần chụp.
 * docTon: hàm đọc tồn sổ kho hiện tại (truyền vào để khỏi vòng phụ thuộc).
 */
export async function soChieuDoc(tu: string, den: string, docTon: () => Promise<{ rows: any[] }>, pancakeNay: () => Promise<{ at: number; stock: any[] }>) {
  const ton = await docTon();
  const ma = new Map<string, { kiem: string; ton: number | null }>(ton.rows.map((r: any) => [r.sku, { kiem: r.kiem, ton: r.ton ?? null }]));
  let B: Chup | null;
  if (den === "nay") {
    // Đọc tồn Pancake hiện tại (bản lưu tối đa 10 phút), không lưu thành một lần chụp.
    const s = await pancakeNay();
    B = { khoa: "nay", at: s.at, ton: gonTon(s.stock) };
  } else B = await docChup(den);
  if (!B) throw new Error("không có lần chụp Pancake " + den);

  let atA: number;
  let pkA: (sku: string) => number | null;
  let keysA: string[];
  if (tu === "moc") {
    const mas = await allRows<{ sku: string; so_moc: number | null; moc_luc: string | null; moc_nguon: string | null }>(() =>
      db().from("kho_ma").select("sku, so_moc, moc_luc, moc_nguon"),
    );
    const mocBy = new Map(mas.map((m) => [m.sku, m]));
    const lucs = mas.filter((m) => m.moc_nguon === "anh_chup_pancake" && m.moc_luc).map((m) => Date.parse(m.moc_luc!));
    atA = lucs.length ? Math.min(...lucs) : 0;
    // Mã có mốc là ảnh chụp Pancake: số Pancake lúc mốc = số mốc. Mã không có trong bảng mốc: lúc mốc Pancake bằng 0
    // (ảnh chụp chỉ ghi mã còn tồn). Mã đã kiểm chuẩn: không biết Pancake lúc mốc.
    pkA = (sku) => {
      const m = mocBy.get(sku);
      if (!m) return 0;
      if (m.moc_nguon === "anh_chup_pancake" && m.moc_luc && Date.parse(m.moc_luc) === atA) return m.so_moc ?? 0;
      return null;
    };
    keysA = mas.map((m) => m.sku);
  } else {
    const A = await docChup(tu);
    if (!A) throw new Error("không có lần chụp Pancake " + tu);
    atA = A.at;
    pkA = (sku) => A.ton[sku] ?? 0;
    keysA = Object.keys(A.ton);
  }
  if (!(B.at > atA)) throw new Error("thời điểm sau phải muộn hơn thời điểm trước");

  const dong = await allRows<{ sku: string; so_luong: number; loai: string }>(() =>
    db().from("kho_so").select("sku, so_luong, loai").gt("luc", new Date(atA).toISOString()).lte("luc", new Date(B!.at).toISOString()).order("luc").order("id"),
  );
  const kq = soChieu(pkA, B.ton, dong, ma, keysA);
  // Lệch hiện tại (sổ bây giờ so với Pancake bây giờ) chỉ có nghĩa khi thời điểm sau là "bây giờ".
  return { tu: { khoa: tu, at: atA }, den: { khoa: B.khoa, at: B.at }, ...kq, lech_nay: den === "nay" ? lechHienTai(ma, B.ton) : null, chups: await dsChup() };
}
