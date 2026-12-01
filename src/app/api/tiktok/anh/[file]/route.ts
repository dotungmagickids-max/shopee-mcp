import { GET as proxyPhoto } from "../route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Dưới tiền tố đã xác minh https://www.magickids.vn/api/tiktok/anh/ (app TikTok "Magickids Content", Sandbox
 * "Magickids Test" → URL properties):
 * - file xác minh tiktok….txt (mã xác minh công khai, không phải khóa bí mật);
 * - mọi tên khác (vd. i.jpg?u=…&s=…) là trạm ảnh có chữ ký, giống /api/tiktok/anh.
 * TikTok chỉ kéo ảnh có URL bắt đầu đúng tiền tố, nên tiktok_photo_draft gửi link dạng /api/tiktok/anh/i.jpg?u=…
 */
const FILES: Record<string, string> = {
  "tiktok92xXU5KwmbOcuooK6tmv5chEiHeb2MNg.txt": "tiktok-developers-site-verification=92xXU5KwmbOcuooK6tmv5chEiHeb2MNg",
};

export async function GET(req: Request, ctx: { params: Promise<{ file: string }> }) {
  const { file } = await ctx.params;
  const body = FILES[file];
  if (body) return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
  return proxyPhoto(req);
}
