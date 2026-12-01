import { fetchPhoto, verifyPhotoSig } from "@/lib/tiktok/content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Trạm ảnh cho TikTok Photo Mode: TikTok chỉ kéo ảnh từ tên miền đã xác minh (magickids.vn),
 * nên tiktok_photo_draft gửi link dạng /api/tiktok/anh?u=<link gốc base64url>&s=<chữ ký>.
 * Chỉ phục vụ link có chữ ký đúng, chỉ trả JPEG/WEBP.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  let src = "";
  try {
    src = Buffer.from(q.get("u") ?? "", "base64url").toString("utf8");
  } catch {
    src = "";
  }
  if (!/^https:\/\//.test(src) || !verifyPhotoSig(src, q.get("s") ?? "")) return new Response("forbidden", { status: 403 });
  try {
    const { type, buf } = await fetchPhoto(src);
    return new Response(new Uint8Array(buf), {
      headers: { "content-type": type, "content-length": String(buf.length), "cache-control": "public, max-age=86400" },
    });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : String(err), { status: 502 });
  }
}
