import { after } from "next/server";
import { keoMotHoiThoai } from "@/lib/cham-khach-keo";
import { soanCacThe } from "@/lib/cham-khach-soan";
import { db } from "@/lib/supabase";

/**
 * Nhận webhook Pancake cho Bàn chăm khách (anh Tùng 11/12/2026: "thử làm webhook pancake").
 * Pancake gửi POST khi có tin mới (event messaging) hoặc hội thoại đổi (event conversation). Máy chủ đọc ngay hội thoại đó
 * thành thẻ rồi cho Gemini soạn, thay vì chờ lượt kéo 6 giây + độ trễ danh sách của Pancake (đo 11/12: 14–38 giây).
 *
 * An toàn: chỉ nhận yêu cầu từ IP cố định của Pancake (203.171.22.6, theo tài liệu webhook Pancake), chỉ xử lý page có khóa
 * trong PANCAKE_PAGE_TOKENS, chỉ ĐỌC Pancake (không gửi tin). Luôn trả 200 nhanh (Pancake tạm ngừng webhook khi lỗi >80%).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const IP_PANCAKE = "203.171.22.6";

function ipGoc(req: Request): string {
  const xf = req.headers.get("x-forwarded-for") ?? "";
  return (xf.split(",")[0] || req.headers.get("x-real-ip") || "").trim();
}

async function ghiNhatKy(kq: Record<string, unknown>) {
  const { data: tt } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "trang_thai").maybeSingle();
  const cu = (tt?.du_lieu ?? {}) as Record<string, unknown>;
  const dem = Number(cu.webhook_dem ?? 0) + 1;
  await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...cu, webhook_dem: dem, webhook_cuoi: { ...kq, luc: new Date().toISOString() } }, cap_nhat: new Date().toISOString() });
}

export async function POST(request: Request) {
  if (ipGoc(request) !== IP_PANCAKE) return new Response("ok", { status: 200 });
  let body: any;
  try {
    body = await request.json();
  } catch {
    return new Response("ok", { status: 200 });
  }
  const loai = String(body?.event_type ?? "");
  const pageId = String(body?.page_id ?? "");
  const hoiThoai = body?.data?.conversation ?? (body?.data?.message?.conversation_id ? { id: body.data.message.conversation_id, type: body.data.message.type } : null);
  if ((loai === "messaging" || loai === "conversation") && pageId && hoiThoai?.id && String(hoiThoai.type ?? "INBOX").toUpperCase() === "INBOX") {
    after(async () => {
      try {
        const r = await keoMotHoiThoai(pageId, hoiThoai);
        if (r.viec === "moi" || r.viec === "cap_nhat") await soanCacThe();
        await ghiNhatKy({ loai, viec: r.viec });
      } catch (err) {
        await ghiNhatKy({ loai, loi: (err instanceof Error ? err.message : String(err)).slice(0, 200) }).catch(() => undefined);
      }
    });
  }
  return new Response("ok", { status: 200 });
}

/** Pancake có thể gọi GET để kiểm đường dẫn. */
export async function GET() {
  return new Response("ok", { status: 200 });
}
