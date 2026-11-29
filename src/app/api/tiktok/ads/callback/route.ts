import { db } from "@/lib/supabase";
import { exchangeAdsCode } from "@/lib/tiktok/ads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TTL_MS = 15 * 60 * 1000;

/** TikTok for Business chuyển về đây sau khi chủ tài khoản quảng cáo đồng ý: đổi auth_code lấy token dài hạn. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (msg: string) => Response.redirect(`${url.origin}/admin/tiktok?msg=${encodeURIComponent(msg)}`, 303);
  const code = url.searchParams.get("auth_code") ?? url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !/^[0-9a-f-]{36}$/i.test(state)) return back("Ủy quyền quảng cáo lỗi: thiếu auth_code hoặc mã yêu cầu.");

  const { data: pending } = await db()
    .from("tiktok_auth_requests")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", state)
    .is("consumed_at", null)
    .gt("created_at", new Date(Date.now() - TTL_MS).toISOString())
    .select("id")
    .maybeSingle();
  if (!pending) return back("Link ủy quyền đã hết hạn hoặc đã dùng. Bấm lại.");

  try {
    const r = await exchangeAdsCode(code);
    const names = r.accounts.map((a) => a.advertiser_name ?? a.advertiser_id).join(", ");
    return back(`Đã ủy quyền ${r.accounts.length} tài khoản quảng cáo TikTok: ${names || "(không có)"}.`);
  } catch (err) {
    return back(`Ủy quyền quảng cáo lỗi: ${err instanceof Error ? err.message : String(err)}`);
  }
}
