/**
 * Tạo câu lệnh SQL đặt (hoặc đặt lại) mật khẩu riêng cho người dùng trang kho / xưởng (bảng tai_khoan_app, migration 0047).
 *
 *   Đưa danh sách JSON vào STDIN, nhận SQL ở STDOUT:
 *     npx tsx scripts/dat-mat-khau.ts < mat-khau.json > dat-mat-khau.sql
 *   mat-khau.json: [{ "app": "kho", "ten": "Tên người", "mat_khau": "..." }, { "app": "xuong", "ten": "...", "mat_khau": "...", "bat": true }]
 *   Rồi dán dat-mat-khau.sql vào Supabase → SQL Editor và chạy.
 *
 * SQL chỉ có chuỗi băm scrypt, KHÔNG có mật khẩu. File JSON chứa mật khẩu thật: để NGOÀI repo (repo công khai) và xóa sau khi chạy.
 * Mật khẩu tối thiểu 6 ký tự; hai người cùng app không được trùng mật khẩu (không biết ai đăng nhập).
 */
import { bamMatKhau, laApp, MK_TOI_DA, MK_TOI_THIEU } from "../src/lib/tai-khoan";

export interface Dong {
  app: string;
  ten: string;
  mat_khau: string;
  bat?: boolean;
}

const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** Kiểm danh sách; trả lỗi (tiếng Việt, không chứa mật khẩu) hoặc danh sách đã chuẩn hóa. */
export function kiemDanhSach(v: unknown): { ok: true; rows: Dong[] } | { ok: false; loi: string[] } {
  if (!Array.isArray(v) || !v.length) return { ok: false, loi: ["Cần một mảng JSON [{ app, ten, mat_khau }]"] };
  const loi: string[] = [];
  const rows: Dong[] = [];
  const daCo = new Map<string, number>();
  v.forEach((x: any, i) => {
    const so = `Dòng ${i + 1}`;
    const ten = typeof x?.ten === "string" ? x.ten.replace(/\s+/g, " ").trim() : "";
    const mk = typeof x?.mat_khau === "string" ? x.mat_khau.trim() : "";
    if (!laApp(x?.app)) return void loi.push(`${so}: app phải là "kho" hoặc "xuong"`);
    if (!ten || ten.length > 60) return void loi.push(`${so}: tên phải có 1 đến 60 ký tự`);
    if (mk.length < MK_TOI_THIEU || mk.length > MK_TOI_DA) return void loi.push(`${so} (${ten}): mật khẩu phải có ít nhất ${MK_TOI_THIEU} ký tự`);
    const k = `${x.app}|${mk}`;
    if (daCo.has(k)) return void loi.push(`${so} (${ten}): trùng mật khẩu với dòng ${daCo.get(k)! + 1} cùng app`);
    daCo.set(k, i);
    rows.push({ app: x.app, ten, mat_khau: mk, bat: x?.bat !== false });
  });
  return loi.length ? { ok: false, loi } : { ok: true, rows };
}

export async function taoSql(rows: Dong[]): Promise<string> {
  const out = ["-- Đặt mật khẩu riêng (scripts/dat-mat-khau.ts). Chỉ có chuỗi băm, không có mật khẩu.", "begin;"];
  for (const r of rows) {
    const h = await bamMatKhau(r.mat_khau);
    out.push(
      `insert into tai_khoan_app (app, ten, mk_hash, bat) values (${sql(r.app)}, ${sql(r.ten)}, ${sql(h)}, ${r.bat !== false})` +
        ` on conflict (app, ten) do update set mk_hash = excluded.mk_hash, bat = excluded.bat, cap_nhat = now();`,
    );
  }
  out.push("commit;");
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
