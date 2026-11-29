import { timingSafeEqual } from "node:crypto";
import { db } from "./supabase";
import { conKhoa, ipNguoiGoi, khoaIp, kiemTaiKhoan, loiKhoa, sauLanSai, taoVeV2, tatMaChung, type App, type DemSai, type TaiKhoanRow } from "./tai-khoan";
import { kiemMatKhau, taoVe } from "./xuong";

/**
 * Đăng nhập trang kho / xưởng: mật khẩu riêng (bảng tai_khoan_app) trước, rồi mã chung cũ nếu chưa tắt.
 * Phần lưu trữ truyền vào được (`Kho`) để test không cần database.
 */

export interface Kho {
  taiKhoan(app: App): Promise<TaiKhoanRow[]>;
  docSai(khoa: string): Promise<DemSai | null>;
  ghiSai(khoa: string, app: App, d: DemSai): Promise<void>;
  xoaSai(khoa: string): Promise<void>;
}

export type KetQua =
  | { status: 200; ve: string; han: number | null; ten: string | null }
  | { status: 400 | 401 | 429 | 503; error: string };

/** Mã chung cũ: kho = KHO_API_KEY (trả lại chính mã làm vé), xưởng = mật khẩu chung hoặc XUONG_API_KEY (trả vé v1). */
function maChung(app: App, matKhau: string, now: number): { ve: string; han: number | null } | null {
  if (tatMaChung(app)) return null;
  if (app === "xuong") return kiemMatKhau(matKhau) === "ok" ? taoVe(now) : null;
  const ma = process.env.KHO_API_KEY?.trim() ?? "";
  const a = Buffer.from(matKhau);
  const b = Buffer.from(ma);
  return ma && a.length === b.length && timingSafeEqual(a, b) ? { ve: ma, han: null } : null;
}

const daBat = (app: App) => {
  const kho = process.env.KHO_API_KEY?.trim();
  if (app === "kho") return !!kho;
  const x = process.env.XUONG_API_KEY?.trim();
  return !!x && x !== kho;
};

export async function dangNhap(app: App, matKhau: unknown, ip: string, kho: Kho, now: number = Date.now()): Promise<KetQua> {
  if (!daBat(app)) return { status: 503, error: app === "kho" ? "Trang kho chưa bật" : "Trang xưởng chưa bật" };
  if (typeof matKhau !== "string" || !matKhau.trim() || matKhau.length > 200) return { status: 400, error: "Chưa nhập mật khẩu" };
  const mk = matKhau.trim();
  const khoa = khoaIp(ip, app);
  // Bảng chưa tạo (chưa chạy migration 0047) thì bỏ qua phần đếm sai và mật khẩu riêng, mã chung vẫn dùng được.
  const sai = await kho.docSai(khoa).catch(() => null);
  const con = conKhoa(sai, now);
  if (con) return { status: 429, error: loiKhoa(con) };

  const ten = await kiemTaiKhoan(app, mk, await kho.taiKhoan(app).catch(() => []));
  if (ten) {
    const v = taoVeV2(app, ten, now)!;
    if (sai) await kho.xoaSai(khoa).catch(() => {});
    return { status: 200, ve: v.ve, han: v.han, ten };
  }
  const cu = maChung(app, mk, now);
  if (cu) {
    if (sai) await kho.xoaSai(khoa).catch(() => {});
    return { status: 200, ve: cu.ve, han: cu.han, ten: null };
  }
  const d = sauLanSai(sai, now);
  await kho.ghiSai(khoa, app, d).catch(() => {});
  if (d.khoa_den) return { status: 429, error: loiKhoa(d.khoa_den - now) };
  return { status: 401, error: `Mật khẩu không đúng (sai ${d.so_lan}/5 lần, sai 5 lần sẽ khóa 15 phút)` };
}

const ms = (x: unknown) => (x ? Date.parse(String(x)) : NaN);

/** Lưu trữ thật trên Supabase. */
export const khoSupabase: Kho = {
  async taiKhoan(app) {
    const { data, error } = await db().from("tai_khoan_app").select("app, ten, mk_hash, bat").eq("app", app).eq("bat", true).limit(200);
    if (error) throw new Error(error.message);
    return (data ?? []) as TaiKhoanRow[];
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

/** Dùng chung cho các route đăng nhập. Sai mật khẩu trả chậm 1 giây để làm chậm việc dò. */
export async function xuLyDangNhap(request: Request, app: App, matKhau: unknown): Promise<KetQua> {
  const kq = await dangNhap(app, matKhau, ipNguoiGoi(request), khoSupabase);
  if (kq.status === 401 || kq.status === 429) await new Promise((r) => setTimeout(r, 1000));
  if (kq.status === 200 || kq.status === 401 || kq.status === 429) console.log(`[dang-nhap] ${app} ${kq.status}${kq.status === 200 ? ` ${kq.ten ?? "(mã chung)"}` : ""}`);
  return kq;
}
