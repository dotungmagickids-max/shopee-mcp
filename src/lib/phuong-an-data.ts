import { db } from "./supabase";
import { soCatTheoO, tinhPhuongAn, type BanCat, type CauHinhCat, type DongDat, type KetQuaPhuongAn } from "./phuong-an-cat";

/**
 * Phương án cắt (Sprint 2): đọc số đặt gốc, cấu hình xưởng, các phương án; kiểm và lưu phương án.
 * Bảng `sx_phuong_an`, `sx_ky_thuat`, hàm `mk_sx_pa_*` ở migration 0064 (repo sao lưu). Không có giá, không có tiền.
 */

/** Xưởng duy nhất hiện tại; thông số bàn cắt lưu theo xưởng ở sx_cau_hinh. */
export const XUONG = "xuong_anh_dung";

const KHOA: Record<keyof CauHinhCat, string> = {
  lechMauPct: "lech_mau_pct",
  lechSizePct: "lech_size_pct",
  lechSizeCai: "lech_size_cai",
  soLopToiDa: "so_lop_toi_da",
  soLopToiThieu: "so_lop_toi_thieu",
  banDai: "ban_cat_dai",
  chuaDau: "ban_cat_chua_dau",
  soAoToiDa: "so_ao_toi_da_so_do",
};

/** Cấu hình: giá trị của xưởng đè giá trị chung; khóa chưa có hoặc trống = null (chưa xác minh, không kiểm). */
export function cauHinhTu(rows: { pham_vi: string; khoa: string; gia_tri: number | string | null }[], xuong = XUONG): CauHinhCat {
  const lay = (k: string) => {
    const r = rows.find((x) => x.pham_vi === xuong && x.khoa === k) ?? rows.find((x) => x.pham_vi === "chung" && x.khoa === k);
    return r?.gia_tri == null ? null : Number(r.gia_tri);
  };
  return Object.fromEntries(Object.entries(KHOA).map(([k, v]) => [k, lay(v)])) as unknown as CauHinhCat;
}

export interface BanNhap {
  mau: string;
  ten: string;
  tyLe: Record<string, number>;
  soLop: number;
  daiChinh: number | null;
  daiPhoi: number | null;
}

class Sai extends Error {}
const so = (v: unknown, ten: string, min: number, max: number, nguyen = true): number => {
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (nguyen && !Number.isInteger(n))) throw new Sai(`${ten} không hợp lệ`);
  return n;
};
const soTrong = (v: unknown, ten: string): number | null => (v === undefined || v === null || v === "" ? null : so(v, ten, 0, 100, false));
const chu = (v: unknown, ten: string, max: number): string => {
  if (typeof v !== "string") throw new Sai(`${ten} không hợp lệ`);
  const s = v.replace(/\s+/g, " ").trim();
  if (!s || s.length > max || /[\u0000-\u001f]/.test(s)) throw new Sai(`${ten} không hợp lệ`);
  return s;
};

/** Kiểm các bàn gửi từ trang /xuong. */
export function docBan(v: unknown): { ok: true; ban: BanNhap[] } | { ok: false; error: string } {
  try {
    if (!Array.isArray(v) || v.length === 0 || v.length > 40) throw new Sai("Phương án phải có từ 1 đến 40 bàn");
    const ban = v.map((x, i) => {
      const b = (x ?? {}) as Record<string, unknown>;
      const tl = (b.tyLe ?? {}) as Record<string, unknown>;
      if (typeof tl !== "object" || Array.isArray(tl) || Object.keys(tl).length > 12) throw new Sai(`Bàn ${i + 1}: tỉ lệ size không hợp lệ`);
      const tyLe: Record<string, number> = {};
      for (const [s, n] of Object.entries(tl)) {
        const size = chu(s, `Bàn ${i + 1}: size`, 10);
        if (n === "" || n === null || n === undefined) continue;
        tyLe[size] = so(n, `Bàn ${i + 1}: tỉ lệ size ${size}`, 0, 50);
      }
      if (!Object.values(tyLe).some((n) => n > 0)) throw new Sai(`Bàn ${i + 1}: chưa có tỉ lệ size nào`);
      return {
        mau: chu(b.mau, `Bàn ${i + 1}: màu`, 40),
        ten: chu(b.ten ?? String.fromCharCode(65 + i), `Bàn ${i + 1}: tên bàn`, 10),
        tyLe,
        soLop: so(b.soLop, `Bàn ${i + 1}: số lớp`, 1, 500),
        daiChinh: soTrong(b.daiChinh, `Bàn ${i + 1}: dài sơ đồ vải chính`),
        daiPhoi: soTrong(b.daiPhoi, `Bàn ${i + 1}: dài sơ đồ vải phối`),
      };
    });
    return { ok: true, ban };
  } catch (e) {
    if (e instanceof Sai) return { ok: false, error: e.message };
    throw e;
  }
}

/** Số đặt gốc của phiếu: mốc dat_goc nếu đã xác minh, không thì số đặt đang ghi (kèm cờ). */
export async function docDatGoc(phieuId: number): Promise<{ dong: DongDat[]; nguon: "dat_goc" | "so_dat_dang_ghi" }> {
  const moc = await db().from("sx_so_luong_moc_hien_tai").select("mau, size, so, loai_so").eq("phieu_dat_id", phieuId).eq("moc", "dat_goc");
  if (moc.error) throw new Error(moc.error.message);
  const ds = (moc.data ?? []) as { mau: string; size: string; so: number | null; loai_so: string }[];
  if (ds.length && ds.every((x) => x.so != null)) return { dong: ds.map((x) => ({ mau: x.mau, size: x.size, so: x.so as number })), nguon: "dat_goc" };
  const p = await db().from("sx_phieu_dat_dong").select("mau, size, so_luong").eq("phieu_id", phieuId);
  if (p.error) throw new Error(p.error.message);
  return { dong: (p.data ?? []).map((x) => ({ mau: x.mau as string, size: x.size as string, so: x.so_luong as number })), nguon: "so_dat_dang_ghi" };
}

export async function docCauHinh(): Promise<CauHinhCat> {
  const r = await db().from("sx_cau_hinh").select("pham_vi, khoa, gia_tri");
  if (r.error) throw new Error(r.error.message);
  return cauHinhTu((r.data ?? []) as { pham_vi: string; khoa: string; gia_tri: number | null }[]);
}

/** Kiểm một phương án (không lưu). */
export async function kiemPhuongAn(phieuId: number, ban: BanNhap[]): Promise<{ kq: KetQuaPhuongAn; nguonDat: string }> {
  const [dat, ch] = await Promise.all([docDatGoc(phieuId), docCauHinh()]);
  return { kq: tinhPhuongAn(dat.dong, ban as BanCat[], ch), nguonDat: dat.nguon };
}

export { soCatTheoO };
