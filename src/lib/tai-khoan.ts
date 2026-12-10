import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";

/**
 * Mật khẩu riêng từng người cho trang kho (/kho, /quan-ly-kho) và trang xưởng (/xuong).
 * Anh Tùng chốt 30/11/2026: mỗi người một tên đăng nhập + mật khẩu để biết ai đang dùng. Mọi người bắt đầu bằng cùng một
 * mật khẩu tạm (tối thiểu 6 ký tự), rồi tự đổi (mật khẩu mới tối thiểu 8 ký tự).
 * Hàm thuần (trừ đọc biến môi trường), không gọi database: route đăng nhập, script đặt mật khẩu và test dùng chung.
 *
 * Mật khẩu chỉ lưu dạng băm scrypt (bảng tai_khoan_app, migration 0047). Đăng nhập đúng thì máy chủ trả "vé" v2 có tên người:
 *   v2.<app>.<base64url(tên)>.<hạn ms>.<chữ ký hex>
 * Chữ ký HMAC bằng mã API của chính app đó (KHO_API_KEY / XUONG_API_KEY / MAU_QUAN_LY_KEY) + "|v2": vé app này không mở được app khác.
 * Vé app "mau" (anh chốt 10/12/2026: /mau đăng nhập bằng tài khoản thay mã truy cập) ghi "<vai>:<tên>" ở phần tên.
 */

export type App = "kho" | "xuong" | "mau" | "cskh";
export const APPS: readonly App[] = ["kho", "xuong", "mau", "cskh"];
export const laApp = (x: unknown): x is App => x === "kho" || x === "xuong" || x === "mau" || x === "cskh";

/** Vai trên trang Mẫu và media (/mau). Tài khoản app "mau" phải có vai; vé mau mang vai cùng tên người. */
export type VaiMau = "quan_ly" | "lam" | "xem";
export const laVaiMau = (x: unknown): x is VaiMau => x === "quan_ly" || x === "lam" || x === "xem";

/** Mật khẩu riêng tối thiểu 6 ký tự (anh chốt 30/11/2026: tạm thời như thế để nhận biết nhân viên). */
export const MK_TOI_THIEU = 6;
export const MK_TOI_DA = 200;
/** Vé còn hạn 60 ngày; hết hạn thì nhập lại mật khẩu. */
export const HAN_VE_V2_MS = 60 * 86_400_000;

// ---------- băm mật khẩu ----------

const N = 16384;
const R = 8;
const P = 1;
const DAI = 32;

function scrypt(mk: string, salt: Buffer, n: number, r: number, p: number, dai: number): Promise<Buffer> {
  return new Promise((ok, no) => scryptCb(mk, salt, dai, { N: n, r, p, maxmem: 128 * n * r * 2 }, (err, key) => (err ? no(err) : ok(key))));
}

/** Băm dạng `scrypt$N$r$p$salt_b64$hash_b64`, muối ngẫu nhiên 16 byte. */
export async function bamMatKhau(mk: string, salt: Buffer = randomBytes(16)): Promise<string> {
  const h = await scrypt(mk, salt, N, R, P, DAI);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${h.toString("base64")}`;
}

/** Kiểm mật khẩu với chuỗi băm. Chuỗi băm sai dạng thì false (không ném lỗi). */
export async function kiemMatKhauBam(mk: string, bam: string): Promise<boolean> {
  const m = /^scrypt\$(\d{4,7})\$(\d{1,2})\$(\d{1,2})\$([A-Za-z0-9+/=]{8,64})\$([A-Za-z0-9+/=]{16,128})$/.exec(String(bam ?? ""));
  if (!m) return false;
  const [n, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (n > 1 << 20 || (n & (n - 1)) !== 0) return false;
  const can = Buffer.from(m[5], "base64");
  try {
    const h = await scrypt(mk, Buffer.from(m[4], "base64"), n, r, p, can.length);
    return h.length === can.length && timingSafeEqual(h, can);
  } catch {
    return false;
  }
}

/** Một tài khoản đọc theo (app, tên đăng nhập). doi_mk_luc null = còn dùng mật khẩu tạm. */
export interface TaiKhoanRow {
  ten: string;
  mk_hash: string;
  bat?: boolean | null;
  doi_mk_luc?: string | null;
  /** Chỉ app "mau": quan_ly | lam | xem. */
  vai?: string | null;
}

/** Mật khẩu mới khi tự đổi: tối thiểu 8 ký tự (mật khẩu tạm do Magickids đặt chỉ cần 6). */
export const MK_MOI_TOI_THIEU = 8;

/** Tên đăng nhập lưu chữ thường, bỏ khoảng trắng hai đầu; không hợp lệ (rỗng, quá 40 ký tự, có khoảng trắng giữa) → "". */
export function chuanTenDangNhap(x: unknown): string {
  const t = typeof x === "string" ? x.trim().toLowerCase() : "";
  return t && t.length <= 40 && !/\s/.test(t) ? t : "";
}

let bamGia: Promise<string> | null = null;
/** Kiểm mật khẩu với một tài khoản; không có tài khoản thì vẫn băm một lần để thời gian trả lời như nhau. */
export async function kiemMatKhauTaiKhoan(matKhau: string, row: TaiKhoanRow | null | undefined): Promise<boolean> {
  if (!row || row.bat === false || !row.mk_hash) {
    bamGia ??= bamMatKhau("khong-co-tai-khoan");
    await kiemMatKhauBam(matKhau, await bamGia);
    return false;
  }
  return kiemMatKhauBam(matKhau, row.mk_hash);
}

// ---------- vé v2 ----------

const BIEN_MA: Record<App, string> = { kho: "KHO_API_KEY", xuong: "XUONG_API_KEY", mau: "MAU_QUAN_LY_KEY", cskh: "CSKH_API_KEY" };
/**
 * Mã ký vé của app. App "cskh" (Bàn chăm khách, /cham-khach) không có mã truy cập chung: chưa đặt CSKH_API_KEY thì
 * lấy mã dẫn xuất từ TOKEN_ENC_KEY (bí mật chỉ máy chủ có), nên không cần thêm biến môi trường mới.
 */
export const maApp = (app: App): string => {
  const m = process.env[BIEN_MA[app]]?.trim() ?? "";
  if (m || app !== "cskh") return m;
  const goc = process.env.TOKEN_ENC_KEY?.trim() ?? "";
  return goc ? createHash("sha256").update(`cskh-ve|${goc}`).digest("hex") : "";
};
const kyV2 = (app: App, tenB64: string, han: number) =>
  createHmac("sha256", `${maApp(app)}|v2`).update(`${app}|v2|${tenB64}|${han}`).digest("hex");

const giong = (x: string, y: string) => {
  const a = Buffer.from(x);
  const b = Buffer.from(y);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Tạo vé cho một người. null khi app chưa có mã API (chưa bật). */
export function taoVeV2(app: App, ten: string, now: number = Date.now()): { ve: string; han: number } | null {
  if (!maApp(app)) return null;
  const han = now + HAN_VE_V2_MS;
  const t = Buffer.from(ten.trim().slice(0, 60), "utf8").toString("base64url");
  return { ve: `v2.${app}.${t}.${han}.${kyV2(app, t, han)}`, han };
}

/** Vé v2 còn hạn, đúng chữ ký và đúng app → tên người; sai bất cứ điều gì → null. */
export function veV2HopLe(ve: string, app: App, now: number = Date.now()): string | null {
  const m = /^v2\.(kho|xuong|mau|cskh)\.([A-Za-z0-9_-]{1,120})\.(\d{13})\.([0-9a-f]{64})$/.exec(String(ve ?? ""));
  if (!m || m[1] !== app || !maApp(app)) return null;
  const han = Number(m[3]);
  if (han <= now || han > now + HAN_VE_V2_MS) return null;
  if (!giong(m[4], kyV2(app, m[2], han))) return null;
  const ten = Buffer.from(m[2], "base64url").toString("utf8").trim();
  return ten || null;
}

/** Tên người đăng nhập theo vé v2 trong header x-mk-key; null khi dùng mã chung hoặc vé không hợp lệ. */
export function tenTuVe(request: Request, app: App, now: number = Date.now()): string | null {
  return veV2HopLe(request.headers.get("x-mk-key") ?? "", app, now);
}

/** TAT_MA_CHUNG_KHO=1 / TAT_MA_CHUNG_XUONG=1 / TAT_MA_CHUNG_MAU=1: tắt mã truy cập chung cũ, chỉ còn mật khẩu riêng. */
export const tatMaChung = (app: App) => process.env[`TAT_MA_CHUNG_${app.toUpperCase()}`]?.trim() === "1";

/** Phần tên của vé app "mau": "<vai>:<tên>". */
export const tenVeMau = (vai: VaiMau, ten: string) => `${vai}:${ten.trim()}`;
/** Đọc lại vai và tên từ phần tên của vé mau; sai dạng → null. */
export function docTenVeMau(x: string | null): { vai: VaiMau; ten: string } | null {
  const m = /^(quan_ly|lam|xem):(.+)$/s.exec(x ?? "");
  return m && laVaiMau(m[1]) && m[2].trim() ? { vai: m[1], ten: m[2].trim() } : null;
}

// ---------- chặn dò mật khẩu: 5 lần sai mỗi IP mỗi app → khóa 15 phút ----------

export const SAI_TOI_DA = 5;
/** Mỗi tên đăng nhập: 10 lần sai trong 15 phút (từ mọi IP) thì khóa tên đó 15 phút. */
export const SAI_TEN_TOI_DA = 10;
export const KHOA_MS = 15 * 60_000;

export interface DemSai {
  so_lan: number;
  /** Lần sai đầu tiên của đợt đếm (ms). */
  dau_luc: number;
  /** Khóa đến (ms); null khi chưa khóa. */
  khoa_den: number | null;
}

/** Còn bị khóa bao lâu (ms); 0 khi không khóa. */
export function conKhoa(d: DemSai | null | undefined, now: number): number {
  return d?.khoa_den && d.khoa_den > now ? d.khoa_den - now : 0;
}

/**
 * Đếm sau một lần sai. Đợt đếm cũ hơn 15 phút, hoặc khóa đã hết, thì đếm lại từ 1.
 * Đủ `toiDa` lần sai trong đợt (5 theo IP, 10 theo tên đăng nhập) thì khóa 15 phút.
 */
export function sauLanSai(d: DemSai | null | undefined, now: number, toiDa: number = SAI_TOI_DA): DemSai {
  const moi = !d || (d.khoa_den != null && d.khoa_den <= now) || now - d.dau_luc > KHOA_MS;
  const so_lan = moi ? 1 : d.so_lan + 1;
  const dau_luc = moi ? now : d.dau_luc;
  return { so_lan, dau_luc, khoa_den: so_lan >= toiDa ? now + KHOA_MS : null };
}

/** Câu báo khi bị khóa. */
export const loiKhoa = (ms: number) => `Nhập sai quá nhiều lần nên tạm khóa đăng nhập, thử lại sau ${Math.max(1, Math.ceil(ms / 60_000))} phút.`;

/** Khóa đếm sai: băm IP (không lưu IP thô) kèm app. */
export function khoaIp(ip: string, app: App): string {
  return createHash("sha256").update(`${app}|${ip}`).digest("hex").slice(0, 40);
}

/** Khóa đếm sai theo tên đăng nhập (băm). */
export function khoaTen(tenDangNhap: string, app: App): string {
  return createHash("sha256").update(`ten|${app}|${tenDangNhap}`).digest("hex").slice(0, 40);
}

/** IP người gọi từ header của Vercel. */
export function ipNguoiGoi(request: Request): string {
  const f = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return f || request.headers.get("x-real-ip")?.trim() || "khong-ro";
}
