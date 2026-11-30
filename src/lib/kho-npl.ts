/**
 * Kho nguyên phụ liệu tại xưởng (vải theo cây + NPL). Bảng và hàm `mk_sx_kho_*`, `mk_sx_kiem_ke_*` ở migration 0072 (repo sao lưu).
 * File này chỉ kiểm và chuẩn hóa đầu vào từ trang /xuong; số tồn, chặn xuất quá tồn, chốt kiểm kê đều làm trong database.
 */

export const LOAI_PHIEU_GHI = ["nhap_mua", "nhap_tra", "nhap_dau_ky", "xuat_cat", "xuat_gia_cong", "xuat_khac"] as const;
export type LoaiPhieu = (typeof LOAI_PHIEU_GHI)[number];
export const DON_VI_NPL = ["cai", "cuon", "bo", "goi", "kg", "m", "hop", "khac"] as const;
export const CHU_SO_HUU = ["xuong", "tuan_ngoc"] as const;

class Sai extends Error {}
type Kq<T> = { ok: true; v: T } | { ok: false; error: string };
const bat = <T>(f: () => T): Kq<T> => {
  try {
    return { ok: true, v: f() };
  } catch (e) {
    if (e instanceof Sai) return { ok: false, error: e.message };
    throw e;
  }
};

const MA = /^[A-Z0-9][A-Z0-9-]{1,19}$/;
const chu = (v: unknown, ten: string, max: number): string => {
  if (typeof v !== "string") throw new Sai(`Thiếu ${ten}`);
  const s = v.replace(/\s+/g, " ").trim();
  if (!s || s.length > max || /[\u0000-\u001f]/.test(s)) throw new Sai(`${ten} không hợp lệ`);
  return s;
};
const ma = (v: unknown, ten: string): string => {
  const s = typeof v === "string" ? v.replace(/\s/g, "").toUpperCase() : "";
  if (!MA.test(s)) throw new Sai(`${ten} không hợp lệ`);
  return s;
};
/** Số không âm (dấu phẩy thập phân được), làm tròn 3 chữ số. Bắt buộc > 0 thì nơi gọi tự kiểm. */
const so = (v: unknown, ten: string): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.replace(",", ".")) : typeof v === "number" ? v : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new Sai(`${ten} không hợp lệ`);
  return Math.round(n * 1000) / 1000;
};
const chuSoHuu = (v: unknown): string | undefined => {
  if (v == null || v === "") return undefined;
  if (!CHU_SO_HUU.includes(v as never)) throw new Sai("Chủ sở hữu phải là xưởng hoặc Tuấn Ngọc");
  return v as string;
};
const mang = (v: unknown, ten: string, max = 200): unknown[] => {
  if (!Array.isArray(v) || v.length === 0) throw new Sai(`${ten}: chưa có dòng nào`);
  if (v.length > max) throw new Sai(`${ten}: tối đa ${max} dòng`);
  return v;
};

/** Dòng phiếu kho: mỗi dòng một cây vải (kg) hoặc một mã NPL (số lượng). */
export function docDongKho(v: unknown): Kq<Array<{ ma_cay?: string; ma_npl?: string; so_luong: number; chu_so_huu?: string }>> {
  return bat(() =>
    mang(v, "Phiếu").map((x, i) => {
      const d = (x ?? {}) as Record<string, unknown>;
      const coCay = typeof d.ma_cay === "string" && d.ma_cay.trim() !== "";
      const coNpl = typeof d.ma_npl === "string" && d.ma_npl.trim() !== "";
      if (coCay === coNpl) throw new Sai(`Dòng ${i + 1}: ghi mã cây vải hoặc mã NPL (một trong hai)`);
      const sl = so(d.so_luong, `Dòng ${i + 1}: số lượng`);
      if (sl <= 0) throw new Sai(`Dòng ${i + 1}: số lượng phải lớn hơn 0`);
      const csh = chuSoHuu(d.chu_so_huu);
      return coCay
        ? { ma_cay: chu(d.ma_cay, `Dòng ${i + 1}: mã cây`, 30), so_luong: sl, ...(csh ? { chu_so_huu: csh } : {}) }
        : { ma_npl: ma(d.ma_npl, `Dòng ${i + 1}: mã NPL`), so_luong: sl, ...(csh ? { chu_so_huu: csh } : {}) };
    })
  );
}

/** Nhập cây vải mua: mỗi dòng một cây có mã riêng. Không cho trùng mã cây trong cùng lần nhập. */
export function docCayNhap(v: unknown): Kq<Array<{ ma_cay: string; ma_vai: string; kg: number; chu_so_huu?: string }>> {
  return bat(() => {
    const da = new Set<string>();
    return mang(v, "Lần nhập vải").map((x, i) => {
      const d = (x ?? {}) as Record<string, unknown>;
      const c = chu(d.ma_cay, `Dòng ${i + 1}: mã cây`, 30);
      if (da.has(c.toUpperCase())) throw new Sai(`Mã cây ${c} bị trùng`);
      da.add(c.toUpperCase());
      const kg = so(d.kg, `Dòng ${i + 1}: kg`);
      if (kg <= 0) throw new Sai(`Dòng ${i + 1}: kg phải lớn hơn 0`);
      const csh = chuSoHuu(d.chu_so_huu);
      return { ma_cay: c, ma_vai: ma(d.ma_vai, `Dòng ${i + 1}: mã vải`), kg, ...(csh ? { chu_so_huu: csh } : {}) };
    });
  });
}

/** Số đếm kiểm kê: cây vải (kg; cây chưa có trong sổ thì kèm mã vải) hoặc mã NPL. Số đếm được bằng 0 (hết). */
export function docDem(v: unknown): Kq<Array<Record<string, string | number>>> {
  return bat(() =>
    mang(v, "Kiểm kê", 300).map((x, i) => {
      const d = (x ?? {}) as Record<string, unknown>;
      const coCay = typeof d.ma_cay === "string" && d.ma_cay.trim() !== "";
      const coNpl = typeof d.ma_npl === "string" && d.ma_npl.trim() !== "";
      if (coCay === coNpl) throw new Sai(`Dòng ${i + 1}: ghi mã cây vải hoặc mã NPL (một trong hai)`);
      const r: Record<string, string | number> = { so_dem: so(d.so_dem, `Dòng ${i + 1}: số đếm`) };
      if (coCay) {
        r.ma_cay = chu(d.ma_cay, `Dòng ${i + 1}: mã cây`, 30);
        if (typeof d.ma_vai === "string" && d.ma_vai.trim()) r.ma_vai = ma(d.ma_vai, `Dòng ${i + 1}: mã vải`);
      } else r.ma_npl = ma(d.ma_npl, `Dòng ${i + 1}: mã NPL`);
      const csh = chuSoHuu(d.chu_so_huu);
      if (csh) r.chu_so_huu = csh;
      if (typeof d.ghi_chu === "string" && d.ghi_chu.trim()) r.ghi_chu = d.ghi_chu.trim().slice(0, 200);
      return r;
    })
  );
}

/** Mã NPL mới / sửa. */
export function docNpl(v: unknown): Kq<{ ma_npl: string; ten: string | null; don_vi: string | null; quy_cach: string | null; ncc: string | null; gia: number | null }> {
  return bat(() => {
    const d = (v ?? {}) as Record<string, unknown>;
    const dv = d.don_vi == null || d.don_vi === "" ? null : String(d.don_vi);
    if (dv && !DON_VI_NPL.includes(dv as never)) throw new Sai("Đơn vị không hợp lệ");
    const tuy = (x: unknown, ten: string, max: number) => (x == null || x === "" ? null : chu(x, ten, max));
    return {
      ma_npl: ma(d.ma_npl, "Mã NPL"),
      ten: tuy(d.ten, "Tên NPL", 80),
      don_vi: dv,
      quy_cach: tuy(d.quy_cach, "Quy cách", 120),
      ncc: tuy(d.ncc, "Nhà cung cấp", 80),
      gia: d.gia == null || d.gia === "" ? null : so(d.gia, "Giá"),
    };
  });
}
