import { allRows, db } from "./supabase";
import type { DoiHen, HangVe, LoCat, MocSoLuong, PhieuDat } from "./san-xuat";

export interface SoSanXuat {
  los: LoCat[];
  hangVe: HangVe[];
  phieu: PhieuDat[];
}

/** Đọc toàn bộ sổ hàng xưởng (chỉ đọc). Phép tính nằm ở `san-xuat.ts`. */
export async function docSoSanXuat(): Promise<SoSanXuat> {
  type Lo = LoCat & { doi_hen: (DoiHen & { id: number })[] };
  const docLo = (cotSx: string) =>
    allRows<Lo>(() =>
      db()
        .from("sx_lo_cat")
        .select(
          `id, ma_hang, lo, phieu_dat_id, ngay_cat, hen_tra, gia, trang_thai, ghi_chu, ${cotSx}` +
            "dong:sx_lo_cat_dong(mau, size, so_cat), doi_hen:sx_doi_hen(id, hen_cu, hen_moi, ly_do, nguon, ghi_luc)"
        )
        .order("id")
    );
  const docPhieu = (cot: string) =>
    allRows<PhieuDat>(() =>
      db()
        .from("sx_phieu_dat")
        .select(
          `id, ma_hang, dot, ngay_dat, gia, ngay_du_kien_cat, trang_thai, ghi_chu, ${cot}dong:sx_phieu_dat_dong(mau, size, so_luong)`
        )
        .order("id")
    );
  const [los, hangVe, phieu, moc] = await Promise.all([
    // Cột ngày chốt và thông tin sản xuất có từ migration 0026; database chưa chạy 0026 thì đọc như cũ.
    docLo("ngay_chot, xuong, ngay_vai_ve, thong_tin_sx, ten_xuong, size_chua_xac_minh, ").catch((err: unknown) => {
      const m = err instanceof Error ? err.message : String(err);
      // Database chưa có cột của M1/M3 (30/11) thì đọc như trước đó; chưa có cả cột 0026 thì đọc bản gốc.
      if (/ten_xuong|size_chua_xac_minh/.test(m)) return docLo("ngay_chot, xuong, ngay_vai_ve, thong_tin_sx, ");
      if (/ngay_chot|xuong|ngay_vai_ve|thong_tin_sx/.test(m)) return docLo("");
      throw err;
    }),
    allRows<HangVe>(() =>
      db()
        .from("sx_hang_ve")
        .select(
          "id, lo_id, ngay, so_phieu_xuong, nguoi_ky, so_phieu_pancake, khong_nhap_pancake, ghi_chu, nguon, " +
            "dong:sx_hang_ve_dong(mau, size, xuong_giao, kho_dem)"
        )
        .order("id")
    ),
    // ngay_muon_nhan có từ migration 0081 (04/12/2026); database chưa chạy 0081 thì đọc như trước.
    docPhieu("so_pdh, ngay_muon_nhan, ").catch((err: unknown) => {
      const m = err instanceof Error ? err.message : String(err);
      if (/ngay_muon_nhan/.test(m)) return docPhieu("so_pdh, ").catch(() => docPhieu(""));
      if (/so_pdh/.test(m)) return docPhieu("");
      throw err;
    }),
    // Mốc số lượng (M1, 30/11). Database chưa có bảng thì coi như chưa có mốc nào.
    allRows<MocSoLuong & { phieu_dat_id: number }>(() =>
      db()
        .from("sx_so_luong_moc_hien_tai")
        .select("phieu_dat_id, lo_id, moc, mau, size, so, loai_so, nguoi_duyet, duyet_luc")
        .order("id")
    ).catch((err: unknown) => {
      if (/sx_so_luong_moc|schema cache|does not exist/i.test(err instanceof Error ? err.message : String(err))) return [];
      throw err;
    }),
  ]);
  for (const p of phieu) p.moc = moc.filter((m) => m.phieu_dat_id === p.id).map(({ phieu_dat_id: _p, ...m }) => m);
  for (const l of los) l.doi_hen = [...(l.doi_hen ?? [])].sort((a, b) => a.id - b.id);
  return { los, hangVe, phieu };
}
