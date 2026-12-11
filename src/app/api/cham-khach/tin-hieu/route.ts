import { db } from "@/lib/supabase";
import { after } from "next/server";
import { keoTin } from "@/lib/cham-khach-keo";
import { lamMoiTon } from "@/lib/cham-khach-ton";
import { deAiMay, docCauHinh, soanCacThe } from "@/lib/cham-khach-soan";

/**
 * Tín hiệu "có việc" cho phiên CSKH (chị Vân báo 11/12: soạn câu chậm; phiên chỉ thức theo lịch 1–3 phút).
 * Phiên CSKH chạy một vòng chờ trên máy anh, hỏi địa chỉ này vài giây một lần và thức ngay khi có việc,
 * thay vì chờ lịch. Mỗi lần hỏi cũng kéo tin Pancake mới (có giới hạn tần suất sẵn trong keoTin), nên tin khách
 * vẫn vào bàn khi không ai mở trang.
 *
 * Chỉ trả SỐ ĐẾM, không trả tên, nội dung hay mã khách, nên không cần đăng nhập.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    await keoTin(Date.now(), 14_000);
  } catch {
    /* kéo lỗi vẫn trả số đếm hiện có */
  }
  const [qd, soan] = await Promise.all([
    db().from("cham_khach_quyet_dinh").select("id", { count: "exact", head: true }).is("xu_ly_luc", null),
    db().from("cham_khach_the").select("du_lieu").eq("trang_thai", "cho").eq("du_lieu->>cho_soan", "true").limit(200),
  ]);
  // Chỉ đếm thẻ AI trên máy cần soạn (bỏ thẻ máy chủ đang / sắp soạn bằng API), để vòng chờ không bị đánh thức hụt.
  const apiBat = (await docCauHinh()).cauHinh.bat;
  const canSoan = soan.error ? null : (soan.data ?? []).filter((t) => deAiMay(t.du_lieu as Record<string, any>, apiBat)).length;
  // Tồn kho POS cho Bàn: làm mới sau khi đã trả lời (10 phút một lần), không làm chậm tín hiệu.
  after(() => lamMoiTon().then(() => undefined));
  // Máy chủ tự soạn câu bằng API cho thẻ mới (chỉ khi đã bật trong cham_khach_kv soan_api).
  after(() => soanCacThe().then(() => undefined));
  const body = {
    quyet_dinh: qd.error ? null : qd.count ?? 0,
    can_soan: canSoan,
    luc: new Date().toISOString(),
  };
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
