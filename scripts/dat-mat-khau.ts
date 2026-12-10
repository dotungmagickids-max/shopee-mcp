/**
 * Tạo câu lệnh SQL cấp tài khoản (hoặc đặt lại mật khẩu tạm) cho trang kho / xưởng / Mẫu và media (bảng tai_khoan_app, migration 0047 + 0048 + 0052).
 *
 *   Đưa danh sách JSON vào STDIN, nhận SQL ở STDOUT:
 *     npx tsx scripts/dat-mat-khau.ts < tai-khoan.json > dat-mat-khau.sql
 *   tai-khoan.json: [{ "app": "kho", "ten": "Tên hiển thị", "ten_dang_nhap": "tendangnhap", "mat_khau": "<mật khẩu tạm>" }, …]
 *   App "mau" bắt buộc thêm "vai": "quan_ly" | "lam" | "xem" (quản lý: chọn, bỏ, duyệt, thấy giá nhập; làm: thêm, sửa hồ sơ; xem: chỉ xem).
 *   (thêm "bat": false để khóa người đó). Mọi người có thể dùng chung một mật khẩu tạm; người dùng tự đổi sau khi đăng nhập.
 *   Rồi chạy dat-mat-khau.sql trên Supabase (SQL không có begin/commit: công cụ chạy tự bọc giao dịch).
 *
 * Mỗi dòng: upsert theo (app, ten), đặt ten_dang_nhap, mk_hash và doi_mk_luc = null (bắt đổi lại mật khẩu tạm).
 * SQL chỉ có chuỗi băm scrypt, KHÔNG có mật khẩu. File JSON chứa mật khẩu thật: để NGOÀI repo (repo công khai) và xóa sau khi chạy.
 */
import { bamMatKhau, chuanTenDangNhap, laApp, laVaiMau, MK_TOI_DA, MK_TOI_THIEU } from "../src/lib/tai-khoan";

export interface Dong {
  app: string;
  ten: string;
  ten_dang_nhap: string;
  mat_khau: string;
  bat?: boolean;
  vai?: string | null;
}

const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Kiểm danh sách; trả lỗi (tiếng Việt, không chứa mật khẩu) hoặc danh sách đã chuẩn hóa. */
export function kiemDanhSach(v: unknown): { ok: true; rows: Dong[] } | { ok: false; loi: string[] } {
  if (!Array.isArray(v) || !v.length) return { ok: false, loi: ["Cần một mảng JSON [{ app, ten, ten_dang_nhap, mat_khau }]"] };
  const loi: string[] = [];
  const rows: Dong[] = [];
  const tenDaCo = new Map<string, number>();
  const tdnDaCo = new Map<string, number>();
  v.forEach((x: any, i) => {
    const so = `Dòng ${i + 1}`;
    const ten = typeof x?.ten === "string" ? x.ten.replace(/\s+/g, " ").trim() : "";
    const tdn = chuanTenDangNhap(x?.ten_dang_nhap);
    const mk = typeof x?.mat_khau === "string" ? x.mat_khau.trim() : "";
    if (!laApp(x?.app)) return void loi.push(`${so}: app phải là "kho", "xuong" hoặc "mau"`);
    if (x.app === "mau" && !laVaiMau(x?.vai)) return void loi.push(`${so}: app "mau" cần "vai" là "quan_ly", "lam" hoặc "xem"`);
    if (!ten || ten.length > 60) return void loi.push(`${so}: tên phải có 1 đến 60 ký tự`);
    if (!tdn) return void loi.push(`${so} (${ten}): tên đăng nhập phải có 1 đến 40 ký tự, không có khoảng trắng`);
    if (mk.length < MK_TOI_THIEU || mk.length > MK_TOI_DA) return void loi.push(`${so} (${ten}): mật khẩu phải có ít nhất ${MK_TOI_THIEU} ký tự`);
    const kTen = `${x.app}|${ten}`;
    const kTdn = `${x.app}|${tdn}`;
    if (tenDaCo.has(kTen)) return void loi.push(`${so} (${ten}): trùng tên với dòng ${tenDaCo.get(kTen)! + 1} cùng app`);
    if (tdnDaCo.has(kTdn)) return void loi.push(`${so} (${ten}): trùng tên đăng nhập với dòng ${tdnDaCo.get(kTdn)! + 1} cùng app`);
    tenDaCo.set(kTen, i);
    tdnDaCo.set(kTdn, i);
    rows.push({ app: x.app, ten, ten_dang_nhap: tdn, mat_khau: mk, bat: x?.bat !== false, vai: x.app === "mau" ? x.vai : null });
  });
  return loi.length ? { ok: false, loi } : { ok: true, rows };
}

export async function taoSql(rows: Dong[]): Promise<string> {
  const out = ["-- Cấp tài khoản / đặt lại mật khẩu tạm (scripts/dat-mat-khau.ts). Chỉ có chuỗi băm, không có mật khẩu."];
  for (const r of rows) {
    const h = await bamMatKhau(r.mat_khau);
    out.push(
      `insert into tai_khoan_app (app, ten, ten_dang_nhap, mk_hash, bat, doi_mk_luc${r.vai ? ", vai" : ""}) values (${sql(r.app)}, ${sql(r.ten)}, ${sql(r.ten_dang_nhap)}, ${sql(h)}, ${r.bat !== false}, null${r.vai ? `, ${sql(r.vai)}` : ""})` +
        ` on conflict (app, ten) do update set ten_dang_nhap = excluded.ten_dang_nhap, mk_hash = excluded.mk_hash, bat = excluded.bat, doi_mk_luc = null${r.vai ? ", vai = excluded.vai" : ""}, cap_nhat = now();`,
    );
  }
  return out.join("\n") + "\n";
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  let v: unknown;
  try {
    v = JSON.parse(Buffer.concat(chunks).toString("utf8").replace(/^﻿/, ""));
  } catch {
    console.error("STDIN không phải JSON hợp lệ.");
    process.exit(1);
  }
  const k = kiemDanhSach(v);
  if (!k.ok) {
    for (const l of k.loi) console.error(l);
    process.exit(1);
  }
  process.stdout.write(await taoSql(k.rows));
  console.error(`Đã tạo câu lệnh cho ${k.rows.length} người: ${k.rows.map((r) => `${r.ten} (${r.app})`).join(", ")}.`);
}

if (process.argv[1] && /dat-mat-khau\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) void main();
