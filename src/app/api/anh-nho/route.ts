/**
 * Ảnh thu nhỏ cho Bàn chăm khách (chị Vân báo 11/12: mở thẻ khách tải đoạn chat chậm).
 * Ảnh trong hội thoại Pancake là ảnh gốc 270–420 KB mỗi tấm; trang chỉ hiện ô 84–110 px.
 * Máy chủ tải ảnh gốc, thu về `w` px (mặc định 240), nén WebP, rồi để CDN của Vercel giữ một năm:
 * mỗi ảnh chỉ thu nhỏ một lần. Bấm vào ảnh trên trang vẫn mở ảnh gốc.
 *
 * Chỉ nhận ảnh từ máy chủ ảnh của Pancake và Facebook (không làm cổng tải hộ địa chỉ bất kỳ).
 */
export const runtime = "nodejs";

const HOST_DUOC = [/^content\.pancake\.vn$/i, /^scontent[\w.-]*\.fbcdn\.net$/i, /^[\w-]+\.xx\.fbcdn\.net$/i];
const TOI_DA_BYTE = 15 * 1024 * 1024;

function loi(status: number, msg: string) {
  return new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams;
  let goc: URL;
  try {
    goc = new URL(sp.get("u") ?? "");
  } catch {
    return loi(400, "Thiếu địa chỉ ảnh");
  }
  if (goc.protocol !== "https:" || !HOST_DUOC.some((h) => h.test(goc.hostname))) return loi(400, "Chỉ nhận ảnh Pancake / Facebook");
  const w = Math.min(Math.max(Number(sp.get("w")) || 240, 64), 800);

  let res: Response;
  try {
    res = await fetch(goc, { signal: AbortSignal.timeout(10_000), redirect: "follow" });
  } catch {
    return loi(502, "Không tải được ảnh gốc");
  }
  const kieu = res.headers.get("content-type") ?? "";
  if (!res.ok || !kieu.startsWith("image/")) return loi(502, "Ảnh gốc lỗi");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > TOI_DA_BYTE) return loi(413, "Ảnh quá lớn");

  try {
    const sharp = (await import("sharp")).default;
    const out = await sharp(buf).rotate().resize({ width: w, height: w, fit: "inside", withoutEnlargement: true }).webp({ quality: 70 }).toBuffer();
    return new Response(new Uint8Array(out), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=86400, s-maxage=31536000, immutable" },
    });
  } catch {
    // Không đọc được (gif động, định dạng lạ): trả ảnh gốc, vẫn cho CDN giữ.
    return new Response(new Uint8Array(buf), { headers: { "Content-Type": kieu, "Cache-Control": "public, max-age=86400, s-maxage=31536000" } });
  }
}
