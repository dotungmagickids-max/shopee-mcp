import { docLuu, docTongKet, docTrang, ghiChamLai, ghiQuyetDinh } from "@/lib/cham-khach";
import { keoTin } from "@/lib/cham-khach-keo";
import { after } from "next/server";
import { guiNgay, nhanGuiNgay } from "@/lib/cham-khach-gui";
import { soanCacThe } from "@/lib/cham-khach-soan";
import { tenTuVe } from "@/lib/tai-khoan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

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
  const sp = new URL(request.url).searchParams;
  try {
    // ?phan=tong_ket&days=1|7|30&mau=1 → trang Tổng kết; ?phan=luu → lịch chăm lại + hội thoại đã lưu.
    if (sp.get("phan") === "tong_ket") {
      const days = Math.min(90, Math.max(1, Number(sp.get("days")) || 7));
      return json({ ten, ...(await docTongKet(days, sp.get("mau") === "1")) });
    }
    if (sp.get("phan") === "luu") return json({ ten, ...(await docLuu()) });
    // ?phan=keo: máy chủ kéo tin khách mới từ Pancake thành thẻ (chỉ đọc Pancake, không dùng AI); trang gọi nền mỗi 15 giây.
    if (sp.get("phan") === "keo") {
      const keo = await keoTin();
      after(() => soanCacThe().then(() => undefined));
      return json({ ten, keo });
    }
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
    // action "followup": ghi kết quả cuộc chat và lịch chăm lại (chỉ đổi lịch, không gửi gì cho khách).
    if ((body as { action?: unknown })?.action === "followup") {
      const k = await ghiChamLai(body, ten);
      if ("error" in k) return json({ error: k.error }, k.status);
      return json(k);
    }
    const kq = await ghiQuyetDinh(body, ten);
    if ("error" in kq) return json({ error: kq.error }, kq.status);
    // Gửi / Sửa rồi gửi: máy chủ gửi ngay qua Pancake (anh Tùng chọn 11/12). Không gửi được thì để AI gửi như cũ.
    if ((kq.hanh_dong === "send" || kq.hanh_dong === "edit_send") && Number.isFinite(kq.qd_id)) {
      const anh = Array.isArray(kq.noi_dung.images) ? (kq.noi_dung.images as unknown[]).map(String) : [];
      const ly = await nhanGuiNgay(kq.qd_id, kq.the);
      if (ly) return json({ ok: true, hanh_dong: kq.hanh_dong, gui: "de_ai", ly_do: ly });
      // Gửi nền: Pancake có lúc mất cả phút khi gửi nhiều ảnh, không bắt trang chờ. Kết quả hiện trên thẻ (Đã gửi / lỗi).
      after(() => guiNgay(kq.qd_id, kq.the, String(kq.noi_dung.text ?? ""), anh).then(() => undefined));
      return json({ ok: true, hanh_dong: kq.hanh_dong, gui: "dang_gui" });
    }
    return json({ ok: true, hanh_dong: kq.hanh_dong });
  } catch (err) {
    return traLoi("ghi quyết định", err);
  }
}
