import { randomBytes } from "node:crypto";
import { checkKhoKey } from "@/lib/kho";
import { db } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Link ảnh tạm cho các công cụ chỉ nhận link công khai (Pancake upload_media, TikTok, Shopee).
 *   POST /api/anh  (header x-mk-key)  body JSON { b64, ten? }  → { id, url, bytes, het_han }
 *     Ảnh JPG/PNG/WEBP, tối đa 700 KB (máy gửi tự thu nhỏ trước). Lưu 3 ngày rồi tự xoá.
 *   GET  /api/anh?id=<id>  (không cần khoá)  → nội dung ảnh
 * id ngẫu nhiên 128 bit nên người ngoài không đoán được; ảnh chỉ là ảnh sản phẩm.
 */
const PHAM_VI = "anh-tam";
const MAX_BYTES = 700 * 1024;
const GIU_MS = 3 * 24 * 3600_000;

function loaiAnh(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

const DUOI: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export async function POST(request: Request) {
  const auth = checkKhoKey(request);
  if (auth === "unset") return Response.json({ error: "Chưa đặt KHO_API_KEY" }, { status: 503 });
  if (auth === "bad") return Response.json({ error: "unauthorized" }, { status: 401 });
  let body: { b64?: unknown; ten?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body phải là JSON { b64, ten }" }, { status: 400 });
  }
  const raw = typeof body.b64 === "string" ? body.b64.replace(/^data:[^,]*,/, "") : "";
  const buf = Buffer.from(raw, "base64");
  if (!buf.length) return Response.json({ error: "Thiếu b64" }, { status: 400 });
  if (buf.length > MAX_BYTES) return Response.json({ error: `Ảnh ${Math.round(buf.length / 1024)} KB, quá ${MAX_BYTES / 1024} KB: thu nhỏ trước` }, { status: 413 });
  const mime = loaiAnh(buf);
  if (!mime) return Response.json({ error: "Chỉ nhận JPG, PNG, WEBP" }, { status: 415 });
  const ten = typeof body.ten === "string" ? body.ten.replace(/[^\w.+-]/g, "_").slice(0, 80) : "";
  const id = randomBytes(16).toString("hex");
  const now = new Date();
  const ins = await db()
    .from("kho_ghi_chu")
    .insert({ pham_vi: PHAM_VI, khoa: id, du_lieu: { mime, b64: buf.toString("base64"), ten, bytes: buf.length }, cap_nhat: now.toISOString() });
  if (ins.error) return Response.json({ error: `Lưu ảnh lỗi: ${ins.error.message}` }, { status: 500 });
  // Dọn ảnh quá hạn (không chặn kết quả nếu lỗi).
  await db().from("kho_ghi_chu").delete().eq("pham_vi", PHAM_VI).lt("cap_nhat", new Date(now.getTime() - GIU_MS).toISOString());
  const origin = new URL(request.url).origin;
  const file = `${(ten.replace(/\.[^.]*$/, "") || "anh").slice(0, 60)}.${DUOI[mime]}`;
  return Response.json({
    id,
    url: `${origin}/api/anh?id=${id}&f=${encodeURIComponent(file)}`,
    bytes: buf.length,
    het_han: new Date(now.getTime() + GIU_MS).toISOString(),
  });
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f]{32}$/.test(id)) return new Response("not found", { status: 404 });
  const r = await db().from("kho_ghi_chu").select("du_lieu").eq("pham_vi", PHAM_VI).eq("khoa", id).maybeSingle();
  const d = r.data?.du_lieu as { mime?: string; b64?: string } | undefined;
  if (!d?.b64 || !d.mime) return new Response("not found", { status: 404 });
  const buf = Buffer.from(d.b64, "base64");
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": d.mime, "Content-Length": String(buf.length), "Cache-Control": "public, max-age=86400, immutable" },
  });
}
