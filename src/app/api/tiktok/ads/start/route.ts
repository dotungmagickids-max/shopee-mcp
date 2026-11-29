import { adminFromRequest } from "@/lib/autopilot/admin-auth";
import { appUrl } from "@/lib/env";
import { db } from "@/lib/supabase";
import { adsAuthUrl } from "@/lib/tiktok/ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Nút trên /admin/tiktok: ủy quyền tài khoản quảng cáo TikTok cho app "Magickids Ads" (chỉ đọc báo cáo). */
export async function POST(request: Request) {
  if (!adminFromRequest(request)) return new Response("unauthorized", { status: 401 });
  const { data, error } = await db().from("tiktok_auth_requests").insert({}).select("id").single();
  if (error) return new Response(`Không tạo được yêu cầu ủy quyền: ${error.message}`, { status: 500 });
  try {
    return Response.redirect(adsAuthUrl(`${appUrl(request)}/api/tiktok/ads/callback`, data.id), 303);
  } catch (err) {
    return new Response(err instanceof Error ? err.message : String(err), { status: 500 });
  }
}
