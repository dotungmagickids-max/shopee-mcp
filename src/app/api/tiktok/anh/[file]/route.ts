export const runtime = "nodejs";
export const dynamic = "force-static";

/**
 * File xác minh URL prefix https://www.magickids.vn/api/tiktok/anh/ cho app TikTok "Magickids Content"
 * (developers.tiktok.com → URL properties, môi trường Sandbox "Magickids Test"), để TikTok kéo ảnh qua trạm
 * /api/tiktok/anh khi đẩy bộ ảnh vào nháp. Nội dung là mã xác minh công khai, không phải khóa bí mật.
 * Thêm file khác (vd. Production) thì thêm vào FILES.
 */
const FILES: Record<string, string> = {
  "tiktok92xXU5KwmbOcuooK6tmv5chEiHeb2MNg.txt": "tiktok-developers-site-verification=92xXU5KwmbOcuooK6tmv5chEiHeb2MNg",
};

export function generateStaticParams() {
  return Object.keys(FILES).map((file) => ({ file }));
}

export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  const { file } = await ctx.params;
  const body = FILES[file];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
