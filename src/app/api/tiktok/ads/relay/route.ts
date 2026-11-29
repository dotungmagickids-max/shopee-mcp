// Trạm chuyển tiếp TikTok API for Business. TikTok chặn IP Ấn Độ, mà hàm thường (Node) chạy ở bom1 (Mumbai);
// gói Hobby không cho hàm Node chạy vùng khác, nên trạm này dùng Edge Runtime và chọn Singapore.
// Không import ads.ts (dùng node:crypto, supabase) để giữ được Edge.
export const runtime = "edge";
export const preferredRegion = ["sin1", "hkg1"];
export const dynamic = "force-dynamic";

const API = "https://business-api.tiktok.com/open_api/v1.3";

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function POST(request: Request) {
  const secret = process.env.TIKTOK_ADS_SECRET?.trim();
  if (!secret) return new Response("not configured", { status: 500 });
  const payload = await request.text();
  const ts = request.headers.get("x-relay-ts") ?? "";
  const sig = request.headers.get("x-relay-sig") ?? "";
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 60_000 || !same(await sign(secret, `${ts}.${payload}`), sig)) {
    return new Response("unauthorized", { status: 401 });
  }
  let r: { path: string; query?: string; token?: string; body?: unknown };
  try {
    r = JSON.parse(payload);
  } catch {
    return new Response("bad request", { status: 400 });
  }
  if (!/^\/[a-z0-9_/]+\/$/.test(r.path ?? "")) return new Response("bad path", { status: 400 });
  const isPost = r.body !== undefined;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (r.token) headers["access-token"] = r.token;
  const res = await fetch(`${API}${r.path}${r.query ? `?${r.query}` : ""}`, {
    method: isPost ? "POST" : "GET",
    headers,
    ...(isPost ? { body: JSON.stringify(r.body) } : {}),
  });
  return Response.json({ status: res.status, text: await res.text(), region: process.env.VERCEL_REGION ?? null });
}
