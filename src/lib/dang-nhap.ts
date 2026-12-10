import { timingSafeEqual } from "node:crypto";
import { db } from "./supabase";
import {
  bamMatKhau,
  chuanTenDangNhap,
  conKhoa,
  ipNguoiGoi,
  khoaIp,
  khoaTen,
  kiemMatKhauTaiKhoan,
  loiKhoa,
  MK_MOI_TOI_THIEU,
  MK_TOI_DA,
  SAI_TEN_TOI_DA,
  SAI_TOI_DA,
  sauLanSai,
  laVaiMau,
  maApp,
  taoVeV2,
  tatMaChung,
  tenVeMau,
  type App,
  type DemSai,
  type TaiKhoanRow,
} from "./tai-khoan";
import { vaiCuaMa } from "./mau";
import { kiemMatKhau, taoVe } from "./xuong";

/**
 * Đăng nhập và đổi mật khẩu trang kho / xưởng / Mẫu và media (anh Tùng đổi thiết kế 30/11/2026): tên đăng nhập + mật khẩu.
 * Mọi người bắt đầu bằng cùng một mật khẩu tạm (doi_mk_luc null), rồi tự đổi.
 * Bỏ trống tên đăng nhập và gõ mã chung cũ vào ô mật khẩu thì vẫn vào được, cho tới khi bật TAT_MA_CHUNG_*.
 * Chặn dò: 5 lần sai mỗi IP mỗi app, và 10 lần sai mỗi tên đăng nhập (từ mọi IP), trong 15 phút → khóa 15 phút.
 * Phần lưu trữ truyền vào được (`Kho`) để test không cần database.
 */

export interface Kho {
  /** Tài khoản theo (app, tên đăng nhập đã chuẩn hóa); null khi không có. */
  taiKhoan(app: App, tenDangNhap: string): Promise<TaiKhoanRow | null>;
  /** Ghi mật khẩu mới (băm) và doi_mk_luc = bây giờ. */
  doiMatKhau(app: App, tenDangNhap: string, mkHash: string): Promise<void>;
  docSai(khoa: string): Promise<DemSai | null>;
  ghiSai(khoa: string, app: App, d: DemSai): Promise<void>;
  xoaSai(khoa: string): Promise<void>;
}

export type KetQua =
  | { status: 200; ve: string; han: number | null; ten: string | null; can_doi_mk: boolean; vai?: string | null }
  | { status: 400 | 401 | 403 | 429 | 502 | 503; error: string };

/** Sai tên đăng nhập hay sai mật khẩu đều trả đúng câu này. */
export const LOI_SAI = "Tên đăng nhập hoặc mật khẩu không đúng.";

/** Mã chung cũ: kho = KHO_API_KEY (trả lại chính mã làm vé), xưởng = mật khẩu chung hoặc XUONG_API_KEY (trả vé v1). */
function maChung(app: App, matKhau: string, now: number): { ve: string; han: number | null } | null {
  if (app === "cskh") return null; // Bàn chăm khách: chỉ tài khoản riêng, không có mã chung
  if (tatMaChung(app)) return null;
  if (app === "mau") return vaiCuaMa(matKhau) ? { ve: matKhau, han: null } : null;
  if (app === "xuong") return kiemMatKhau(matKhau) === "ok" ? taoVe(now) : null;
  const ma = process.env.KHO_API_KEY?.trim() ?? "";
  const a = Buffer.from(matKhau);
  const b = Buffer.from(ma);
  return ma && a.length === b.length && timingSafeEqual(a, b) ? { ve: ma, han: null } : null;
}

const daBat = (app: App) => {
  const kho = process.env.KHO_API_KEY?.trim();
  if (app === "kho") return !!kho;
  if (app === "cskh") return !!maApp("cskh");
  if (app === "mau") {
    const q = process.env.MAU_QUAN_LY_KEY?.trim();
    return !!q && q !== kho && q !== process.env.XUONG_API_KEY?.trim();
  }
  const x = process.env.XUONG_API_KEY?.trim();
  return !!x && x !== kho;
};
const TEN_TRANG: Record<App, string> = { kho: "Trang kho", xuong: "Trang xưởng", mau: "Trang Mẫu và media", cskh: "Bàn chăm khách" };
const chuaBat = (app: App): KetQua => ({ status: 503, error: `${TEN_TRANG[app]} chưa bật` });

/** Vé cho một tài khoản. App "mau": tài khoản chưa có vai thì không cấp vé (null). */
function veCho(app: App, row: TaiKhoanRow, now: number): { ve: string; han: number; vai: string | null } | null {
  if (app !== "mau") return { ...taoVeV2(app, row.ten, now)!, vai: null };
  if (!laVaiMau(row.vai)) return null;
  return { ...taoVeV2(app, tenVeMau(row.vai, row.ten), now)!, vai: row.vai };
}
const CHUA_CO_VAI: KetQua = { status: 403, error: "Tài khoản này chưa được phân vai trên trang Mẫu và media. Nhờ Magickids cấp vai." };
const chuoi = (x: unknown) => (typeof x === "string" ? x.trim() : "");

/** Đếm sai theo IP và theo tên đăng nhập. Bảng chưa có (lỗi database) thì bỏ qua phần đếm, không chặn người dùng. */
class DemSaiCa {
  private ip: DemSai | null = null;
  private ten: DemSai | null = null;
  constructor(
    private kho: Kho,
    private app: App,
    private khoaIp: string,
    private khoaTen: string | null,
  ) {}
  async doc(now: number): Promise<number> {
    [this.ip, this.ten] = await Promise.all([
      this.kho.docSai(this.khoaIp).catch(() => null),
      this.khoaTen ? this.kho.docSai(this.khoaTen).catch(() => null) : Promise.resolve(null),
    ]);
    return Math.max(conKhoa(this.ip, now), conKhoa(this.ten, now));
  }
  /** Ghi một lần sai; trả số ms bị khóa (0 khi chưa khóa) và số lần sai theo IP. */
  async sai(now: number): Promise<{ khoa: number; lan: number }> {
    const ip = sauLanSai(this.ip, now, SAI_TOI_DA);
    const ten = this.khoaTen ? sauLanSai(this.ten, now, SAI_TEN_TOI_DA) : null;
    await Promise.all([
      this.kho.ghiSai(this.khoaIp, this.app, ip).catch(() => {}),
      ten && this.khoaTen ? this.kho.ghiSai(this.khoaTen, this.app, ten).catch(() => {}) : null,
    ]);
    return { khoa: Math.max(conKhoa(ip, now), conKhoa(ten, now)), lan: ip.so_lan };
  }
  async dung(): Promise<void> {
    await Promise.all([
      this.ip ? this.kho.xoaSai(this.khoaIp).catch(() => {}) : null,
      this.ten && this.khoaTen ? this.kho.xoaSai(this.khoaTen).catch(() => {}) : null,
    ]);
  }
}

async function loiSai(dem: DemSaiCa, now: number): Promise<KetQua> {
  const { khoa, lan } = await dem.sai(now);
  if (khoa) return { status: 429, error: loiKhoa(khoa) };
  return { status: 401, error: `${LOI_SAI} (sai ${lan}/${SAI_TOI_DA} lần, sai ${SAI_TOI_DA} lần sẽ khóa 15 phút)` };
}

export async function dangNhap(app: App, tenDangNhap: unknown, matKhau: unknown, ip: string, kho: Kho, now: number = Date.now()): Promise<KetQua> {
  if (!daBat(app)) return chuaBat(app);
  const mk = chuoi(matKhau);
  if (!mk || mk.length > MK_TOI_DA) return { status: 400, error: "Chưa nhập mật khẩu" };
  const coTen = chuoi(tenDangNhap) !== "";
  const tdn = chuanTenDangNhap(tenDangNhap);
  const dem = new DemSaiCa(kho, app, khoaIp(ip, app), tdn ? khoaTen(tdn, app) : null);
  const khoa = await dem.doc(now);
  if (khoa) return { status: 429, error: loiKhoa(khoa) };

  if (coTen) {
    const row = tdn ? await kho.taiKhoan(app, tdn).catch(() => null) : null;
    if (await kiemMatKhauTaiKhoan(mk, row)) {
      await dem.dung();
      const v = veCho(app, row!, now);
      if (!v) return CHUA_CO_VAI;
      return { status: 200, ve: v.ve, han: v.han, ten: row!.ten.trim(), can_doi_mk: !row!.doi_mk_luc, vai: v.vai };
    }
    return loiSai(dem, now);
  }
  // Bỏ trống tên đăng nhập: mã chung cũ gõ vào ô mật khẩu (thời gian chuyển).
  const cu = maChung(app, mk, now);
  if (cu) {
    await dem.dung();
    return { status: 200, ve: cu.ve, han: cu.han, ten: null, can_doi_mk: false };
  }
  return loiSai(dem, now);
}

export async function doiMatKhau(
  app: App,
  tenDangNhap: unknown,
  matKhauCu: unknown,
  matKhauMoi: unknown,
  ip: string,
  kho: Kho,
  now: number = Date.now(),
): Promise<KetQua> {
  if (!daBat(app)) return chuaBat(app);
  const tdn = chuanTenDangNhap(tenDangNhap);
  const cu = chuoi(matKhauCu);
  const moi = chuoi(matKhauMoi);
  if (!tdn) return { status: 400, error: "Chưa nhập tên đăng nhập" };
  if (!cu || cu.length > MK_TOI_DA) return { status: 400, error: "Chưa nhập mật khẩu cũ" };
  if (moi.length < MK_MOI_TOI_THIEU || moi.length > MK_TOI_DA) return { status: 400, error: `Mật khẩu mới phải có ít nhất ${MK_MOI_TOI_THIEU} ký tự` };
  if (moi === cu) return { status: 400, error: "Mật khẩu mới phải khác mật khẩu cũ" };
  const dem = new DemSaiCa(kho, app, khoaIp(ip, app), khoaTen(tdn, app));
  const khoa = await dem.doc(now);
  if (khoa) return { status: 429, error: loiKhoa(khoa) };
  const row = await kho.taiKhoan(app, tdn).catch(() => null);
  if (!(await kiemMatKhauTaiKhoan(cu, row))) return loiSai(dem, now);
  try {
    await kho.doiMatKhau(app, tdn, await bamMatKhau(moi));
  } catch (err) {
    console.error("[doi-mat-khau] lỗi ghi:", err instanceof Error ? err.message : err);
    return { status: 502, error: "Chưa lưu được mật khẩu mới, thử lại sau ít phút" };
  }
  await dem.dung();
  const v = veCho(app, row!, now);
  if (!v) return CHUA_CO_VAI;
  return { status: 200, ve: v.ve, han: v.han, ten: row!.ten.trim(), can_doi_mk: false, vai: v.vai };
}

const ms = (x: unknown) => (x ? Date.parse(String(x)) : NaN);

/** Lưu trữ thật trên Supabase (bảng tai_khoan_app, dang_nhap_sai: migration 0047, 0048). */
export const khoSupabase: Kho = {
  async taiKhoan(app, tenDangNhap) {
    const { data, error } = await db()
      .from("tai_khoan_app")
      .select(app === "mau" ? "ten, mk_hash, bat, doi_mk_luc, vai" : "ten, mk_hash, bat, doi_mk_luc")
      .eq("app", app)
      .eq("ten_dang_nhap", tenDangNhap)
      .eq("bat", true)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data ?? null) as TaiKhoanRow | null;
  },
  async doiMatKhau(app, tenDangNhap, mkHash) {
    const luc = new Date().toISOString();
    const { data, error } = await db()
      .from("tai_khoan_app")
      .update({ mk_hash: mkHash, doi_mk_luc: luc, cap_nhat: luc })
      .eq("app", app)
      .eq("ten_dang_nhap", tenDangNhap)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("không có dòng nào được cập nhật");
  },
  async docSai(khoa) {
    const { data, error } = await db().from("dang_nhap_sai").select("so_lan, dau_luc, khoa_den").eq("khoa", khoa).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const k = ms(data.khoa_den);
    return { so_lan: Number(data.so_lan) || 0, dau_luc: ms(data.dau_luc) || 0, khoa_den: Number.isNaN(k) ? null : k };
  },
  async ghiSai(khoa, app, d) {
    const { error } = await db().from("dang_nhap_sai").upsert({
      khoa,
      app,
      so_lan: d.so_lan,
      dau_luc: new Date(d.dau_luc).toISOString(),
      khoa_den: d.khoa_den ? new Date(d.khoa_den).toISOString() : null,
      cap_nhat: new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
  },
  async xoaSai(khoa) {
    const { error } = await db().from("dang_nhap_sai").delete().eq("khoa", khoa);
    if (error) throw new Error(error.message);
  },
};

const cham = (kq: KetQua) => (kq.status === 401 || kq.status === 429 ? new Promise((r) => setTimeout(r, 1000)) : null);

/** Dùng chung cho các route đăng nhập. Sai trả chậm 1 giây để làm chậm việc dò. */
export async function xuLyDangNhap(request: Request, app: App, tenDangNhap: unknown, matKhau: unknown): Promise<KetQua> {
  const kq = await dangNhap(app, tenDangNhap, matKhau, ipNguoiGoi(request), khoSupabase);
  await cham(kq);
  if (kq.status === 200 || kq.status === 401 || kq.status === 429) console.log(`[dang-nhap] ${app} ${kq.status}${kq.status === 200 ? ` ${kq.ten ?? "(mã chung)"}` : ""}`);
  return kq;
}

export async function xuLyDoiMatKhau(request: Request, app: App, body: { ten_dang_nhap?: unknown; mat_khau_cu?: unknown; mat_khau_moi?: unknown }): Promise<KetQua> {
  const kq = await doiMatKhau(app, body?.ten_dang_nhap, body?.mat_khau_cu, body?.mat_khau_moi, ipNguoiGoi(request), khoSupabase);
  await cham(kq);
  if (kq.status === 200) console.log(`[doi-mat-khau] ${app} ${kq.ten}`);
  return kq;
}
