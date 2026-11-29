import { rawAdsFetch, verifyRelay, type RelayRequest } from "@/lib/tiktok/ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// TikTok chặn Ấn Độ; các hàm khác chạy ở Mumbai (bom1). Riêng trạm này chạy ở Singapore.
export const preferredRegion = "sin1";

/** Chuyển tiếp lệnh gọi TikTok API for Business từ máy chủ Magickids (chỉ chấp nhận lệnh ký HMAC, hạn 60 giây). */
export async function POST(request: Request) {
  const payload = await request.text();
  const ok = verifyRelay(payload, request.headers.get("x-relay-ts") ?? "", request.headers.get("x-relay-sig") ?? "");
  if (!ok) return new Response("unauthorized", { status: 401 });
  try {
    const r = JSON.parse(payload) as RelayRequest;
    return Response.json({ ...(await rawAdsFetch(r)), region: process.env.VERCEL_REGION ?? null });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : String(err), { status: 400 });
  }
}
