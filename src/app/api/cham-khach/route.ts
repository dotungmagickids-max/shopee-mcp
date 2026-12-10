import { docTrang, ghiQuyetDinh } from "@/lib/cham-khach";
import { tenTuVe } from "@/lib/tai-khoan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Trang /cham-khach nằm cùng máy chủ nên không mở CORS.
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

type LoiDb = { code?: string | null; message?: string | null };
function traLoi(viec: string, err: unknown): Response {
  const e = (err ?? {}) as LoiDb;
  const m = e.message ?? (err instanceof Error ? err.message : "");
  if (e.code === "42P01" || e.code === "PGRST205" || /schema cache|relation .* does not exist/i.test(m)) return json({ error: "Máy chủ chưa bật Bàn chăm khách", chuaBat: true }, 501);
  console.error(`[cham-khach] ${viec} lỗi:`, m);
  return json({ error: "Máy chủ chưa xử lý được, thử lại sau ít phút" }, 502);
}

const CHUA_DANG_NHAP = "Phiên đăng nhập hết hạn. Đăng nhập lại.";

/**
 * Bàn chăm khách. Header bắt buộc: x-mk-key = vé đăng nhập app "cskh" (POST /api/dang-nhap { app: "cskh", ten_dang_nhap, mat_khau }).
 *   GET  /api/cham-khach  → { ten, cards[], updated, stock, catalog, combos }
 *   POST /api/cham-khach  → thân { card_id, rev, action: send | skip | redraft, text?, products?, upsell?, note? }
 *                           ghi quyết định kèm tên người đăng nhập. Trang KHÔNG gửi tin cho khách: AI đọc quyết định rồi gửi.
 */
export async function GET(request: Request) {
  const ten = tenTuVe(request, "cskh");
  if (!ten) return json({ error: CHUA_DANG_NHAP }, 401);
  try {
    return json({ ten, ...(await docTrang()) });
  } catch (err) {
    return traLoi("đọc", err);
  }
}

export async function POST(request: Request) {
  const ten = tenTuVe(request, "cskh");
  if (!ten) return json({ error: CHUA_DANG_NHAP }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Thân yêu cầu không phải JSON" }, 400);
  }
  try {
    const kq = await ghiQuyetDinh(body, ten);
    if ("error" in kq) return json({ error: kq.error }, kq.status);
    return json(kq);
  } catch (err) {
    return traLoi("ghi quyết định", err);
  }
}
