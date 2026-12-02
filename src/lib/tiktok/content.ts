import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "../supabase";
import { decryptToken, encryptToken } from "../token-crypto";

/**
 * TikTok Content Posting API (app "Magickids Content", developers.tiktok.com).
 * Chỉ dùng "Upload to TikTok": video vào hộp nháp của kênh, người dùng mở app TikTok
 * để gắn sản phẩm và đăng. Biến môi trường (chỉ máy chủ):
 *   TIKTOK_CONTENT_CLIENT_KEY, TIKTOK_CONTENT_CLIENT_SECRET
 */

const OPEN = "https://open.tiktokapis.com";
export const CONTENT_SCOPES = "user.info.basic,video.upload";

export class ContentConfigError extends Error {}

export function contentConfigured(): boolean {
  return !!process.env.TIKTOK_CONTENT_CLIENT_KEY && !!process.env.TIKTOK_CONTENT_CLIENT_SECRET;
}

function cfg() {
  const key = process.env.TIKTOK_CONTENT_CLIENT_KEY;
  const secret = process.env.TIKTOK_CONTENT_CLIENT_SECRET;
  if (!key || !secret) throw new ContentConfigError("Chưa cấu hình TIKTOK_CONTENT_CLIENT_KEY / TIKTOK_CONTENT_CLIENT_SECRET.");
  return { key, secret };
}

export function contentAuthUrl(redirectUri: string, state: string): string {
  const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
  url.searchParams.set("client_key", cfg().key);
  url.searchParams.set("scope", CONTENT_SCOPES);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

interface TokenResp {
  access_token: string;
  expires_in: number;
  open_id: string;
  refresh_token: string;
  refresh_expires_in: number;
  scope?: string;
}

async function tokenCall(params: Record<string, string>): Promise<TokenResp> {
  const { key, secret } = cfg();
  const res = await fetch(`${OPEN}/v2/oauth/token/`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: key, client_secret: secret, ...params }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<TokenResp> & { error?: string; error_description?: string };
  if (!res.ok || !data.access_token) throw new Error(`TikTok token lỗi: ${data.error ?? res.status} ${data.error_description ?? ""}`.trim());
  return data as TokenResp;
}

async function store(t: TokenResp, extra: Record<string, unknown> = {}) {
  const now = Date.now();
  const { error } = await db()
    .from("tiktok_content_users")
    .upsert({
      open_id: t.open_id,
      access_token: encryptToken(t.access_token),
      refresh_token: encryptToken(t.refresh_token),
      access_expire_at: now + Number(t.expires_in) * 1000 - 60_000,
      refresh_expire_at: now + Number(t.refresh_expires_in) * 1000,
      ...(t.scope ? { scopes: t.scope } : {}),
      updated_at: new Date().toISOString(),
      ...extra,
    });
  if (error) throw new Error(`Không lưu được token kênh TikTok: ${error.message}`);
}

async function api(path: string, accessToken: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`${OPEN}${path}`, {
    method: init.method ?? "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json; charset=UTF-8" },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as { data?: Record<string, unknown>; error?: { code?: string; message?: string } };
  if (!res.ok || (data.error?.code && data.error.code !== "ok")) {
    throw new Error(`TikTok ${path} lỗi (HTTP ${res.status}): ${data.error?.code ?? ""} ${data.error?.message ?? ""}`.trim());
  }
  return data.data ?? {};
}

export async function exchangeContentCode(code: string, redirectUri: string): Promise<{ open_id: string; name: string }> {
  const t = await tokenCall({ code, grant_type: "authorization_code", redirect_uri: redirectUri });
  let name = t.open_id;
  let avatar: string | null = null;
  try {
    const info = (await api("/v2/user/info/?fields=open_id,display_name,avatar_url", t.access_token, { method: "GET" })) as {
      user?: { display_name?: string; avatar_url?: string };
    };
    name = info.user?.display_name || name;
    avatar = info.user?.avatar_url ?? null;
  } catch {
    // Không lấy được tên thì vẫn lưu token.
  }
  await store(t, { display_name: name, avatar_url: avatar });
  return { open_id: t.open_id, name };
}

export interface ContentUser {
  open_id: string;
  display_name: string | null;
  access_expire_at: number;
  refresh_expire_at: number | null;
  scopes: string | null;
}

export async function listContentUsers(): Promise<ContentUser[]> {
  const { data, error } = await db()
    .from("tiktok_content_users")
    .select("open_id, display_name, access_expire_at, refresh_expire_at, scopes")
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as ContentUser[];
}

async function tokenFor(openId: string): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const { data, error } = await db()
      .from("tiktok_content_users")
      .select("access_token, refresh_token, access_expire_at")
      .eq("open_id", openId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new ContentConfigError(`Kênh TikTok ${openId} chưa ủy quyền.`);
    if (Number(data.access_expire_at) > Date.now()) return decryptToken(data.access_token);
    const now = new Date();
    const { data: locked } = await db()
      .from("tiktok_content_users")
      .update({ refresh_lock_until: new Date(now.getTime() + 30_000).toISOString() })
      .eq("open_id", openId)
      .or(`refresh_lock_until.is.null,refresh_lock_until.lt.${now.toISOString()}`)
      .select("open_id");
    if (!locked?.length) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    try {
      const t = await tokenCall({ grant_type: "refresh_token", refresh_token: decryptToken(data.refresh_token) });
      await store({ ...t, open_id: openId }, { refresh_lock_until: null });
      return t.access_token;
    } finally {
      await db().from("tiktok_content_users").update({ refresh_lock_until: null }).eq("open_id", openId).then(undefined, () => undefined);
    }
  }
  throw new Error("Hết thời gian chờ làm mới token kênh TikTok.");
}

/** Kênh để đăng: open_id hoặc tên; bỏ trống khi chỉ có một kênh. */
export async function resolveContentUser(who?: string): Promise<ContentUser> {
  const users = await listContentUsers();
  if (!users.length) throw new ContentConfigError("Chưa có kênh TikTok nào ủy quyền đăng video. Vào /admin/tiktok để ủy quyền.");
  if (!who) {
    if (users.length === 1) return users[0];
    throw new ContentConfigError(`Có ${users.length} kênh, cần chọn: ${users.map((u) => u.display_name ?? u.open_id).join(", ")}.`);
  }
  const hit = users.find((u) => u.open_id === who || (u.display_name ?? "").toLowerCase() === who.toLowerCase());
  if (!hit) throw new ContentConfigError(`Không thấy kênh "${who}".`);
  return hit;
}

const MB = 1024 * 1024;

/**
 * Chia khối theo Media Transfer Guide: video ≤ 64 MB gửi 1 khối (dưới 5 MB bắt buộc 1 khối);
 * lớn hơn thì khối 10 MB (5–64 MB), total_chunk_count = floor(size / chunk_size),
 * khối cuối gom phần dư (≤ 128 MB), tối đa 1000 khối.
 */
export function chunkPlan(size: number): { chunkSize: number; count: number } {
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

/** TikTok chỉ nhận video/mp4, video/quicktime, video/webm. Không rõ loại thì đoán theo đuôi file, mặc định mp4. */
export function uploadMime(contentType: string, url = ""): string {
  const t = contentType.split(";")[0].trim().toLowerCase();
  if (t === "video/mp4" || t === "video/quicktime" || t === "video/webm") return t;
  const ext = url.split("?")[0].split(".").pop()?.toLowerCase();
  if (ext === "mov") return "video/quicktime";
  if (ext === "webm") return "video/webm";
  return "video/mp4";
}

/** Tải video từ URL công khai rồi đẩy vào hộp nháp của kênh. Trả publish_id. */
export async function uploadDraft(opts: { videoUrl: string; channel?: string; note?: string; createdBy?: string }) {
  const user = await resolveContentUser(opts.channel);
  const accessToken = await tokenFor(user.open_id);
  const src = await fetch(opts.videoUrl, { redirect: "follow" });
  if (!src.ok) throw new Error(`Không tải được video (HTTP ${src.status}). Link phải công khai và trỏ thẳng tới file.`);
  const type = src.headers.get("content-type") ?? "";
  if (type.includes("text/html")) throw new Error("Link trả về trang web chứ không phải file video. Dùng link tải trực tiếp.");
  const buf = Buffer.from(await src.arrayBuffer());
  if (buf.length > 1024 * MB) throw new Error("Video quá 1 GB.");
  const { chunkSize, count } = chunkPlan(buf.length);
  const mime = uploadMime(type, opts.videoUrl);

  const init = (await api("/v2/post/publish/inbox/video/init/", accessToken, {
    body: { source_info: { source: "FILE_UPLOAD", video_size: buf.length, chunk_size: chunkSize, total_chunk_count: count } },
  })) as { publish_id?: string; upload_url?: string };
  if (!init.publish_id || !init.upload_url) throw new Error("TikTok không trả publish_id / upload_url.");

  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    const end = i === count - 1 ? buf.length : start + chunkSize;
    const res = await fetch(init.upload_url, {
      method: "PUT",
      headers: {
        "content-type": mime,
        "content-length": String(end - start),
        "content-range": `bytes ${start}-${end - 1}/${buf.length}`,
      },
      body: new Uint8Array(buf.subarray(start, end)),
    });
    if (!res.ok) throw new Error(`Tải khối ${i + 1}/${count} lỗi (HTTP ${res.status}).`);
  }

  await db()
    .from("tiktok_content_jobs")
    .insert({
      open_id: user.open_id,
      publish_id: init.publish_id,
      source_url: opts.videoUrl,
      note: opts.note ?? null,
      status: "uploaded",
      detail: { size: buf.length, chunks: count },
      created_by: opts.createdBy ?? null,
    })
    .then(undefined, () => undefined);

  return { channel: user.display_name ?? user.open_id, publish_id: init.publish_id, size_mb: +(buf.length / MB).toFixed(1) };
}

export async function draftStatus(publishId: string, channel?: string) {
  const user = await resolveContentUser(channel);
  const accessToken = await tokenFor(user.open_id);
  return api("/v2/post/publish/status/fetch/", accessToken, { body: { publish_id: publishId } });
}

// ---------------------------------------------------------------------------
// Bộ ảnh (Photo Mode) vào hộp nháp: /v2/post/publish/content/init/, post_mode MEDIA_UPLOAD.
// TikTok chỉ kéo ảnh (PULL_FROM_URL) từ tên miền / tiền tố URL đã xác minh trong app,
// nên ảnh đi qua trạm /api/tiktok/anh trên magickids.vn (link có chữ ký, không thành proxy mở).
// Scope dùng chung video.upload. Ảnh: JPEG hoặc WEBP, ≤ 20 MB, tối đa 35 ảnh.


export const PHOTO_MAX = 35;
const PHOTO_TYPES = ["image/jpeg", "image/jpg", "image/webp"];

function photoKey(): string {
  return process.env.TIKTOK_PHOTO_SIGN_KEY || cfg().secret;
}

export function photoSig(src: string): string {
  return createHmac("sha256", photoKey()).update(`tiktok-anh:${src}`).digest("base64url").slice(0, 32);
}

export function verifyPhotoSig(src: string, sig: string): boolean {
  const a = Buffer.from(photoSig(src));
  const b = Buffer.from(sig ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Gốc tên miền đã xác minh với TikTok (mặc định https://www.magickids.vn — magickids.vn chuyển 308 sang www). */
export function photoBase(): string {
  return (process.env.TIKTOK_PHOTO_BASE_URL || "https://www.magickids.vn").replace(/\/$/, "");
}

export function photoProxyUrl(src: string): string {
  const u = Buffer.from(src).toString("base64url");
  // Phải nằm dưới tiền tố đã xác minh ".../api/tiktok/anh/" (có dấu / cuối), nên dùng đường dẫn con i.jpg.
  return `${photoBase()}/api/tiktok/anh/i.jpg?u=${u}&s=${photoSig(src)}`;
}

/** Loại ảnh TikTok nhận; không rõ thì đoán theo đuôi. null = không nhận (PNG, GIF, HTML…). */
export function photoMime(contentType: string, url = ""): string | null {
  const t = contentType.split(";")[0].trim().toLowerCase();
  if (PHOTO_TYPES.includes(t)) return t === "image/jpg" ? "image/jpeg" : t;
  if (t && t !== "application/octet-stream" && t !== "binary/octet-stream") return null;
  const ext = url.split("?")[0].split(".").pop()?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return "image/jpeg";
}

/** Tải ảnh gốc (dùng cho trạm /api/tiktok/anh và bước kiểm trước khi gửi TikTok). */
export async function fetchPhoto(src: string): Promise<{ type: string; buf: Buffer }> {
  const res = await fetch(src, { redirect: "follow" });
  if (!res.ok) throw new Error(`Không tải được ảnh (HTTP ${res.status}): ${src}`);
  const type = photoMime(res.headers.get("content-type") ?? "", src);
  if (!type) throw new Error(`Ảnh phải là JPG hoặc WEBP (link trả ${res.headers.get("content-type")}): ${src}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 20 * MB) throw new Error(`Ảnh quá 20 MB: ${src}`);
  if (buf.length < 100) throw new Error(`Link không phải file ảnh: ${src}`);
  return fitPhoto({ type, buf });
}

/** TikTok Photo Mode nhận tối đa 1080×1920 (dọc) / 1920×1080 (ngang); lớn hơn báo picture_size_check_failed. */
export const PHOTO_MAX_W = 1080;
export const PHOTO_MAX_H = 1920;

/** Thu nhỏ ảnh vượt khung về vừa khung (giữ tỉ lệ, JPEG q90). Không đọc được ảnh thì trả nguyên. */
export async function fitPhoto(p: { type: string; buf: Buffer }): Promise<{ type: string; buf: Buffer }> {
  try {
    const sharp = (await import("sharp")).default;
    const meta = await sharp(p.buf).metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    const [maxW, maxH] = w > h ? [PHOTO_MAX_H, PHOTO_MAX_W] : [PHOTO_MAX_W, PHOTO_MAX_H];
    if (!w || !h || (w <= maxW && h <= maxH)) return p;
    const out = await sharp(p.buf).rotate().resize({ width: maxW, height: maxH, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
    return { type: "image/jpeg", buf: out };
  } catch {
    return p;
  }
}

/** Đẩy bộ ảnh (1–35 ảnh JPG/WEBP, link công khai) vào hộp nháp kênh. Trả publish_id. */
export async function uploadPhotoDraft(opts: {
  imageUrls: string[];
  title?: string;
  description?: string;
  coverIndex?: number;
  channel?: string;
  note?: string;
  createdBy?: string;
}) {
  const urls = opts.imageUrls.map((u) => u.trim()).filter(Boolean);
  if (!urls.length) throw new Error("Cần ít nhất 1 ảnh.");
  if (urls.length > PHOTO_MAX) throw new Error(`Tối đa ${PHOTO_MAX} ảnh một bộ.`);
  const cover = opts.coverIndex ?? 0;
  if (cover < 0 || cover >= urls.length) throw new Error(`cover_index phải từ 0 đến ${urls.length - 1}.`);
  const user = await resolveContentUser(opts.channel);
  const accessToken = await tokenFor(user.open_id);
  // Kiểm từng ảnh trước để báo lỗi rõ (TikTok chỉ báo chung chung khi kéo ảnh hỏng).
  let total = 0;
  for (const u of urls) total += (await fetchPhoto(u)).buf.length;

  const init = (await api("/v2/post/publish/content/init/", accessToken, {
    body: {
      post_info: {
        ...(opts.title ? { title: opts.title.slice(0, 90) } : {}),
        ...(opts.description ? { description: opts.description.slice(0, 4000) } : {}),
      },
      source_info: { source: "PULL_FROM_URL", photo_cover_index: cover, photo_images: urls.map(photoProxyUrl) },
      post_mode: "MEDIA_UPLOAD",
      media_type: "PHOTO",
    },
  })) as { publish_id?: string };
  if (!init.publish_id) throw new Error("TikTok không trả publish_id.");

  await db()
    .from("tiktok_content_jobs")
    .insert({
      open_id: user.open_id,
      publish_id: init.publish_id,
      source_url: urls[0],
      note: opts.note ?? null,
      status: "uploaded",
      detail: { kind: "photo", images: urls.length, size: total, urls },
      created_by: opts.createdBy ?? null,
    })
    .then(undefined, () => undefined);

  return { channel: user.display_name ?? user.open_id, publish_id: init.publish_id, images: urls.length, size_mb: +(total / MB).toFixed(1) };
}
