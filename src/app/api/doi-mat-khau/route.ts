import { xuLyDoiMatKhau } from "@/lib/dang-nhap";
import { laApp } from "@/lib/tai-khoan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Trang quay đóng hàng (/kho) có máy mở từ file trên máy (origin "null") nên mở CORS như /api/dang-nhap.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * Người dùng tự đổi mật khẩu. Thân JSON: { app: "kho" | "xuong" | "mau", ten_dang_nhap, mat_khau_cu, mat_khau_moi }.
 * Mật khẩu mới tối thiểu 8 ký tự và khác mật khẩu cũ. Đúng → { ok: true, ve, ten, han, can_doi_mk: false } (vé mới).
 * Vé cấp trước khi đổi vẫn dùng tới hết hạn. Sai mật khẩu cũ → 401 và tính vào lần sai như khi đăng nhập.
 */
export async function POST(request: Request) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Thân yêu cầu không phải JSON" }, 400);
  }
  if (!laApp(body?.app)) return json({ error: "app phải là kho, xuong, mau hoặc cskh" }, 400);
  const kq = await xuLyDoiMatKhau(request, body.app, body);
  if (kq.status !== 200) return json({ error: kq.error }, kq.status);
  return json({ ok: true, ve: kq.ve, ten: kq.ten, han: kq.han, can_doi_mk: false, vai: kq.vai ?? null });
}
