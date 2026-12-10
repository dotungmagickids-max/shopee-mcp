import { xuLyDangNhap } from "@/lib/dang-nhap";
import { laApp } from "@/lib/tai-khoan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Trang quay đóng hàng (/kho) có máy mở từ file trên máy (origin "null") nên mở CORS như /api/kho/don.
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
 * Đăng nhập bằng tên đăng nhập + mật khẩu. Thân JSON: { app: "kho" | "xuong" | "mau", ten_dang_nhap, mat_khau }.
 * Đúng → { ok: true, ve, ten, han, can_doi_mk }: trang lưu vé và gửi trong header x-mk-key như mã truy cập cũ.
 *   can_doi_mk = true khi người này còn dùng mật khẩu tạm (nên đổi bằng POST /api/doi-mat-khau).
 *   Bỏ trống ten_dang_nhap và gõ mã chung cũ vào mat_khau: vẫn vào được (ten null) khi chưa đặt TAT_MA_CHUNG_KHO / TAT_MA_CHUNG_XUONG.
 * Sai tên hay sai mật khẩu đều 401 cùng một câu (chậm 1 giây). Sai 5 lần mỗi IP mỗi app, hoặc 10 lần mỗi tên đăng nhập → 429, khóa 15 phút.
 */
export async function POST(request: Request) {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Thân yêu cầu không phải JSON" }, 400);
  }
  if (!laApp(body?.app)) return json({ error: "app phải là kho, xuong, mau hoặc cskh" }, 400);
  const kq = await xuLyDangNhap(request, body.app, body?.ten_dang_nhap, body?.mat_khau);
  if (kq.status !== 200) return json({ error: kq.error }, kq.status);
  return json({ ok: true, ve: kq.ve, ten: kq.ten, han: kq.han, can_doi_mk: kq.can_doi_mk, vai: kq.vai ?? null });
}
