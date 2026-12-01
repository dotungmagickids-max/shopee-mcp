import { xuLyDangNhap } from "@/lib/dang-nhap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Đăng nhập trang /xuong (đường cũ, giữ cho máy đang dùng). Thân JSON: { ten_dang_nhap?, mat_khau }.
 * Có ten_dang_nhap: tài khoản riêng (bảng tai_khoan_app). Bỏ trống: mật khẩu chung XUONG_MAT_KHAU hoặc mã XUONG_API_KEY (tắt bằng TAT_MA_CHUNG_XUONG=1).
 * Đúng → { ok: true, ve, han, ten, can_doi_mk }: trang lưu vé và gửi vé trong header x-mk-key thay cho mã.
 * Sai → 401 sau khoảng 1 giây; bị khóa → 429. Đường mới dùng chung cho kho và xưởng: /api/dang-nhap.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Thân yêu cầu không phải JSON" }, 400);
  }
  const b = body as { ten_dang_nhap?: unknown; mat_khau?: unknown } | null;
  const kq = await xuLyDangNhap(request, "xuong", b?.ten_dang_nhap, b?.mat_khau);
  if (kq.status !== 200) return json({ error: kq.error }, kq.status);
  return json({ ok: true, ve: kq.ve, han: kq.han, ten: kq.ten, can_doi_mk: kq.can_doi_mk, vai_tro: kq.vai_tro });
}
