import { db } from "./supabase";
import { soCatTheoO, tinhPhuongAn, type BanCat, type CauHinhCat, type DongDat, type KetQuaPhuongAn } from "./phuong-an-cat";
import { tinhNhuCauVai, type CauHinhVai, type KetQuaNhuCau, type Vai, type VaiTheoMau } from "./nhu-cau-vai";
import { KHOA_NGUONG, THONG_SO_CAT, banTuGoiY, goiYPhuongAn, phamViMa, phamViPhieu, phamViVai, type DongCauHinhDu, type TepThongTin } from "./goi-y-cat";

/**
 * Phương án cắt (Sprint 2): đọc số đặt gốc, cấu hình xưởng, các phương án; kiểm và lưu phương án.
 * Bảng `sx_phuong_an`, `sx_ky_thuat`, hàm `mk_sx_pa_*` ở migration 0064 (repo sao lưu). Không có giá, không có tiền.
 */

/**
 * Thông số bàn cắt lưu theo xưởng ở sx_cau_hinh (pham_vi = mã xưởng); hiện chỉ có một xưởng nên lấy phạm vi
 * khác "chung" đầu tiên. Có thêm xưởng thì truyền mã xưởng vào `xuong`.
 */
const layCauHinh = (rows: { pham_vi: string; khoa: string; gia_tri: number | string | null }[], k: string, xuong?: string) => {
  const r =
    rows.find((x) => (xuong ? x.pham_vi === xuong : x.pham_vi !== "chung") && x.khoa === k) ??
    rows.find((x) => x.pham_vi === "chung" && x.khoa === k);
  return r?.gia_tri == null ? null : Number(r.gia_tri);
};

const KHOA: Record<keyof CauHinhCat, string> = {
  lechMauPct: "lech_mau_pct",
  lechSizePct: "lech_size_pct",
  lechSizeCai: "lech_size_cai",
  soLopToiDa: "so_lop_toi_da",
  soLopToiThieu: "so_lop_toi_thieu",
  banDai: "ban_cat_dai",
  chuaDau: "ban_cat_chua_dau",
  chuaCuoi: "ban_cat_chua_cuoi",
  soAoToiDa: "so_ao_toi_da_so_do",
};

/** Cấu hình: giá trị của xưởng đè giá trị chung; khóa chưa có hoặc trống = null (chưa xác minh, không kiểm). */
export function cauHinhTu(rows: { pham_vi: string; khoa: string; gia_tri: number | string | null }[], xuong?: string): CauHinhCat {
  return Object.fromEntries(Object.entries(KHOA).map(([k, v]) => [k, layCauHinh(rows, v, xuong)])) as unknown as CauHinhCat;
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

type DongCauHinh = { pham_vi: string; khoa: string; gia_tri: number | string | null };
async function docDongCauHinh(): Promise<DongCauHinh[]> {
  const r = await db().from("sx_cau_hinh").select("pham_vi, khoa, gia_tri");
  if (r.error) throw new Error(r.error.message);
  return (r.data ?? []) as DongCauHinh[];
}
export async function docCauHinh(): Promise<CauHinhCat> {
  return cauHinhTu(await docDongCauHinh());
}
export function cauHinhVaiTu(rows: DongCauHinh[], xuong?: string): CauHinhVai {
  return { duPhongPct: layCauHinh(rows, "du_phong_vai_pct", xuong), haoPhiDauBan: layCauHinh(rows, "hao_phi_dau_ban_m", xuong) };
}

const soHoacNull = (v: unknown) => (v == null || v === "" ? null : Number(v));
/** Danh mục vải và vải theo màu áo của một mã; bảng chưa có (trước M6) thì trả rỗng. */
async function docVaiCuaMa(ma: string): Promise<{ vai: Vai[]; vaiTheoMau: VaiTheoMau[] }> {
  const [v, kt] = await Promise.all([
    db().from("sx_vai").select("ma_vai, kho_cm, dinh_luong, kg_cay_tb, gia_kg, ton_kg"),
    db().from("sx_ky_thuat").select("vai_theo_mau").eq("ma_hang", ma).maybeSingle(),
  ]);
  const vai: Vai[] = v.error
    ? []
    : (v.data ?? []).map((x) => ({
        maVai: x.ma_vai as string, khoCm: soHoacNull(x.kho_cm), dinhLuong: soHoacNull(x.dinh_luong),
        kgCayTb: soHoacNull(x.kg_cay_tb), giaKg: soHoacNull(x.gia_kg), tonKg: soHoacNull(x.ton_kg),
      }));
  const vtm = (kt.error || !kt.data ? [] : (kt.data.vai_theo_mau as Record<string, unknown>[]) ?? []).map((x) => ({
    mauAo: String(x.mau_ao ?? ""), vaiChinh: (x.vai_chinh as string) || null, vaiPhoi: (x.vai_phoi as string) || null,
    gChinh: soHoacNull(x.g_chinh), gPhoi: soHoacNull(x.g_phoi),
  }));
  return { vai, vaiTheoMau: vtm };
}

/** Kiểm một phương án (không lưu): số cắt, lệch, ngưỡng và nhu cầu vải (theo sơ đồ hoặc ước tính). */
export async function kiemPhuongAn(phieuId: number, ban: BanNhap[]): Promise<{ kq: KetQuaPhuongAn & { vai: KetQuaNhuCau }; nguonDat: string }> {
  const ph = await db().from("sx_phieu_dat").select("ma_hang").eq("id", phieuId).maybeSingle();
  if (ph.error) throw new Error(ph.error.message);
  const [dat, rows, vaiMa] = await Promise.all([docDatGoc(phieuId), docDongCauHinh(), docVaiCuaMa((ph.data?.ma_hang as string) ?? "")]);
  const kq = tinhPhuongAn(dat.dong, ban as BanCat[], cauHinhTu(rows));
  const vai = tinhNhuCauVai(
    kq.ban.map((b, i) => ({ mau: b.mau, slBan: b.slBan, soLop: b.soLop, daiChinh: ban[i].daiChinh, daiPhoi: ban[i].daiPhoi })),
    vaiMa.vaiTheoMau, vaiMa.vai, cauHinhVaiTu(rows)
  );
  return { kq: { ...kq, vai }, nguonDat: dat.nguon };
}

export { soCatTheoO };

// ---------- Gợi ý phương án cắt và thông số 3 cấp (migration 0076 ở repo sao lưu) ----------

/** Đọc mọi thứ máy cần để gợi ý phương án cho một phiếu đặt rồi chạy máy tính. */
export async function goiYChoPhieu(phieuId: number, maxSoDo?: number) {
  const ph = await db().from("sx_phieu_dat").select("ma_hang").eq("id", phieuId).maybeSingle();
  if (ph.error) throw new Error(ph.error.message);
  if (!ph.data) return null;
  const ma = ph.data.ma_hang as string;
  const khoa: string[] = [...THONG_SO_CAT.map((t) => t.khoa), ...KHOA_NGUONG];
  const [dat, ch, kt, vai, tep] = await Promise.all([
    docDatGoc(phieuId),
    db().from("sx_cau_hinh").select("pham_vi, khoa, gia_tri, trang_thai, nguon, nguoi_ghi, sua_luc").in("khoa", khoa),
    db().from("sx_ky_thuat").select("vai_theo_mau").eq("ma_hang", ma).maybeSingle(),
    db().from("sx_vai").select("ma_vai, kho_cm"),
    db().rpc("mk_sx_tep_list", { p_agent: "trang_xuong", p_ma_hang: ma }),
  ]);
  if (ch.error) throw new Error(ch.error.message);
  const kq = goiYPhuongAn({
    phieuId, ma, dat: dat.dong, maxSoDo,
    cauHinh: (ch.data ?? []) as DongCauHinhDu[],
    vaiTheoMau: (kt.error || !kt.data ? [] : ((kt.data.vai_theo_mau as Record<string, unknown>[]) ?? [])).map((x) => ({ mauAo: String(x.mau_ao ?? ""), vaiChinh: (x.vai_chinh as string) || null })),
    vai: (vai.error ? [] : vai.data ?? []).map((x) => ({ maVai: x.ma_vai as string, khoCm: soHoacNull(x.kho_cm) })),
    tep: (tep.error ? [] : (tep.data as TepThongTin[]) ?? []),
  });
  const xuong = ((ch.data ?? []) as DongCauHinhDu[]).find((r) => r.pham_vi.startsWith("xuong_"))?.pham_vi ?? null;
  const kieu = ["it_ban", "can_bang", "sat_don"] as const;
  const ban = Object.fromEntries(
    kieu.map((k) => [k, banTuGoiY(kq.nhom.flatMap((g) => {
      const p = g.phuongAn.find((x) => x.kieu === k);
      return p ? [{ maus: g.maus, phuongAn: p, lopMax: g.lopMax, tronMau: g.dauVao.tronMau }] : [];
    }))])
  );
  return { ...kq, ma, xuong, nguonDat: dat.nguon, ban };
}

/** Phạm vi ghi thông số theo cấp người chọn trên trang. */
export function phamViTuCap(cap: unknown, ctx: { phieuId: number; ma: string; maVai: unknown; xuong: string | null }): string | null {
  if (cap === "phieu") return phamViPhieu(ctx.phieuId);
  if (cap === "ma") return phamViMa(ctx.ma);
  if (cap === "xuong") return ctx.xuong;
  if (cap === "vai" && typeof ctx.maVai === "string" && ctx.maVai.trim() && ctx.maVai.trim().length <= 60 && !/[\u0000-\u001f]/.test(ctx.maVai)) return phamViVai(ctx.maVai);
  return null;
}
