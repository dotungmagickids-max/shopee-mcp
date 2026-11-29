import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "../supabase";
import { decryptToken, encryptToken } from "../token-crypto";

/**
 * TikTok API for Business / Marketing API v1.3 (app "Magickids Ads" trên business-api.tiktok.com).
 * Chỉ ĐỌC: quyền Ad account management + Reporting. Không tạo/sửa quảng cáo.
 * Biến môi trường (chỉ máy chủ):
 *   TIKTOK_ADS_APP_ID, TIKTOK_ADS_SECRET   App ID / Secret (My Apps → Magickids Ads)
 *   TIKTOK_ADS_AUTH_URL                     (tùy chọn) "Advertiser authorization URL" chép từ trang app
 *
 * Token dài hạn (long-term) không hết hạn; chỉ mất khi chủ tài khoản gỡ ủy quyền.
 */

const API = "https://business-api.tiktok.com/open_api/v1.3";

export class AdsConfigError extends Error {}

export function adsConfigured(): boolean {
  return !!process.env.TIKTOK_ADS_APP_ID && !!process.env.TIKTOK_ADS_SECRET;
}

function cfg() {
  const appId = process.env.TIKTOK_ADS_APP_ID?.trim();
  const secret = process.env.TIKTOK_ADS_SECRET?.trim();
  if (!appId || !secret) throw new AdsConfigError("Chưa cấu hình TIKTOK_ADS_APP_ID / TIKTOK_ADS_SECRET.");
  return { appId, secret };
}

/** Link ủy quyền tài khoản quảng cáo; state chống giả mạo. */
export function adsAuthUrl(redirectUri: string, state: string): string {
  const custom = process.env.TIKTOK_ADS_AUTH_URL?.trim();
  const url = new URL(custom || "https://business-api.tiktok.com/portal/auth");
  if (!custom) {
    url.searchParams.set("app_id", cfg().appId);
    url.searchParams.set("redirect_uri", redirectUri);
  }
  url.searchParams.set("state", state);
  return url.toString();
}

export class AdsApiError extends Error {
  constructor(
    readonly path: string,
    readonly status: number,
    readonly body: Record<string, unknown>
  ) {
    super(`TikTok Ads ${path} lỗi (HTTP ${status}): ${body.code ?? ""} ${body.message ?? ""}`.trim());
  }
}

/** GET có mảng/đối tượng thì mã hóa JSON (theo ví dụ trong tài liệu). */
function query(params: Record<string, unknown>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    q.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  return q.toString();
}

export interface RelayRequest {
  path: string;
  query: string;
  token?: string;
  body?: unknown;
}

/** Gọi thẳng TikTok; trả mã HTTP và nội dung thô. */
export async function rawAdsFetch(r: RelayRequest): Promise<{ status: number; text: string }> {
  if (!/^\/[a-z0-9_/]+\/$/.test(r.path)) throw new Error("Đường dẫn TikTok Ads không hợp lệ.");
  const isPost = r.body !== undefined;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (r.token) headers["access-token"] = r.token;
  const res = await fetch(`${API}${r.path}${r.query ? `?${r.query}` : ""}`, {
    method: isPost ? "POST" : "GET",
    headers,
    ...(isPost ? { body: JSON.stringify(r.body) } : {}),
  });
  return { status: res.status, text: await res.text() };
}

/**
 * Máy chủ chạy ở Mumbai (vercel.json regions = bom1), mà TikTok chặn Ấn Độ: API báo cáo trả 403.
 * Khi đó chuyển lệnh qua /api/tiktok/ads/relay (chạy ở Singapore), ký HMAC bằng TIKTOK_ADS_SECRET.
 */
export function relaySignature(payload: string, ts: string): string {
  return createHmac("sha256", cfg().secret).update(`${ts}.${payload}`).digest("hex");
}

export function verifyRelay(payload: string, ts: string, sig: string): boolean {
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 60_000) return false;
  const want = Buffer.from(relaySignature(payload, ts));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

function relayBase(): string | null {
  const forced = process.env.TIKTOK_ADS_RELAY_URL?.trim();
  if (forced) return forced.replace(/\/$/, "");
  // Chạy trên Vercel (mọi hàm ở bom1) thì luôn qua trạm; chạy máy cá nhân / test thì gọi thẳng.
  if (process.env.VERCEL !== "1") return null;
  const base = process.env.APP_URL?.trim() || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  return base ? `${base.replace(/\/$/, "")}/api/tiktok/ads/relay` : null;
}

async function viaRelay(url: string, r: RelayRequest): Promise<{ status: number; text: string }> {
  const payload = JSON.stringify(r);
  const ts = String(Date.now());
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-relay-ts": ts, "x-relay-sig": relaySignature(payload, ts) },
    body: payload,
  });
  if (!res.ok) throw new Error(`Trạm chuyển tiếp TikTok Ads lỗi (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  const out = (await res.json()) as { status: number; text: string; region?: string };
  if (out.status === 403) out.text = `${out.text} [trạm: ${out.region ?? "?"}]`;
  return out;
}

async function call(path: string, opts: { token?: string; params?: Record<string, unknown>; body?: unknown }) {
  const req: RelayRequest = { path, query: opts.params ? query(opts.params) : "", token: opts.token, body: opts.body };
  const relay = relayBase();
  const { status, text } = relay ? await viaRelay(relay, req) : await rawAdsFetch(req);
  let body: { code?: number; message?: string; data?: Record<string, unknown> } = {};
  try {
    body = JSON.parse(text);
  } catch {
    body = { message: text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) };
  }
  if (status < 200 || status >= 300 || body.code !== 0) throw new AdsApiError(path, status, body as Record<string, unknown>);
  return body.data ?? {};
}

export interface AdsAccount {
  advertiser_id: string;
  advertiser_name: string | null;
}

/** Đổi auth_code (sống 1 giờ, dùng 1 lần) lấy token dài hạn, lưu cùng danh sách tài khoản quảng cáo. */
export async function exchangeAdsCode(authCode: string): Promise<{ accounts: AdsAccount[] }> {
  const { appId, secret } = cfg();
  const data = (await call("/oauth2/access_token/", { body: { app_id: appId, secret, auth_code: authCode } })) as {
    access_token?: string;
    advertiser_ids?: string[];
    scope?: number[];
  };
  if (!data.access_token) throw new Error("TikTok không trả access_token.");
  let accounts: AdsAccount[] = (data.advertiser_ids ?? []).map((id) => ({ advertiser_id: String(id), advertiser_name: null }));
  try {
    const list = (await call("/oauth2/advertiser/get/", { token: data.access_token, params: { app_id: appId, secret } })) as {
      list?: { advertiser_id: string; advertiser_name?: string }[];
    };
    if (list.list?.length) accounts = list.list.map((a) => ({ advertiser_id: String(a.advertiser_id), advertiser_name: a.advertiser_name ?? null }));
  } catch {
    // Không lấy được tên thì vẫn lưu id.
  }
  const rows = accounts.map((a) => ({
    advertiser_id: a.advertiser_id,
    advertiser_name: a.advertiser_name,
    access_token: encryptToken(data.access_token!),
    scopes: data.scope ?? null,
    updated_at: new Date().toISOString(),
  }));
  if (rows.length) {
    const { error } = await db().from("tiktok_ads_accounts").upsert(rows);
    if (error) throw new Error(`Không lưu được token quảng cáo TikTok: ${error.message}`);
  }
  return { accounts };
}

export async function listAdsAccounts(): Promise<(AdsAccount & { updated_at: string })[]> {
  const { data, error } = await db().from("tiktok_ads_accounts").select("advertiser_id, advertiser_name, updated_at").order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as (AdsAccount & { updated_at: string })[];
}

/** Tài khoản theo id hoặc tên; bỏ trống khi chỉ có một. */
async function resolveAccount(who?: string): Promise<{ id: string; name: string; token: string }> {
  const { data, error } = await db().from("tiktok_ads_accounts").select("advertiser_id, advertiser_name, access_token");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { advertiser_id: string; advertiser_name: string | null; access_token: string }[];
  if (!rows.length) throw new AdsConfigError("Chưa có tài khoản quảng cáo TikTok nào ủy quyền. Vào /admin/tiktok để ủy quyền.");
  let hit = rows[0];
  if (who) {
    const found = rows.find((r) => r.advertiser_id === who || (r.advertiser_name ?? "").toLowerCase() === who.toLowerCase());
    if (!found) throw new AdsConfigError(`Không thấy tài khoản quảng cáo "${who}".`);
    hit = found;
  } else if (rows.length > 1) {
    throw new AdsConfigError(`Có ${rows.length} tài khoản quảng cáo, cần chọn: ${rows.map((r) => `${r.advertiser_name ?? ""} (${r.advertiser_id})`).join(", ")}.`);
  }
  return { id: hit.advertiser_id, name: hit.advertiser_name ?? hit.advertiser_id, token: decryptToken(hit.access_token) };
}

/** Hệ số chi phí thật TikTok (phí nạp/thuế) theo quy ước Magickids. */
export const TIKTOK_COST_FACTOR = 1.1;

const DAY_MS = 86_400_000;
function checkRange(start: string, end: string, daily: boolean) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(start) || !re.test(end)) throw new Error("Ngày phải dạng YYYY-MM-DD.");
  const days = (Date.parse(end) - Date.parse(start)) / DAY_MS + 1;
  if (days < 1) throw new Error("end_date phải sau hoặc bằng start_date.");
  const max = daily ? 30 : 365;
  if (days > max) throw new Error(`Khoảng ngày tối đa ${max} ngày${daily ? " khi chia theo ngày" : ""}.`);
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Báo cáo quảng cáo thường (BASIC, đấu giá) theo chiến dịch, tùy chọn chia theo ngày. */
export async function basicReport(opts: { start: string; end: string; byDay?: boolean; account?: string; page?: number; includeZero?: boolean }) {
  checkRange(opts.start, opts.end, !!opts.byDay);
  const acc = await resolveAccount(opts.account);
  const data = (await call("/report/integrated/get/", {
    token: acc.token,
    params: {
      advertiser_id: acc.id,
      report_type: "BASIC",
      data_level: "AUCTION_CAMPAIGN",
      dimensions: opts.byDay ? ["campaign_id", "stat_time_day"] : ["campaign_id"],
      metrics: ["campaign_name", "spend", "impressions", "clicks", "ctr", "cpc", "conversion", "cost_per_conversion"],
      start_date: opts.start,
      end_date: opts.end,
      page: opts.page ?? 1,
      page_size: 1000,
    },
  })) as { list?: { dimensions: Record<string, string>; metrics: Record<string, string> }[]; page_info?: Record<string, number> };
  const all = (data.list ?? []).map((r) => ({
    campaign_id: r.dimensions.campaign_id,
    day: r.dimensions.stat_time_day?.slice(0, 10),
    campaign_name: r.metrics.campaign_name,
    spend: num(r.metrics.spend),
    spend_real: Math.round(num(r.metrics.spend) * TIKTOK_COST_FACTOR),
    impressions: num(r.metrics.impressions),
    clicks: num(r.metrics.clicks),
    ctr: num(r.metrics.ctr),
    cpc: num(r.metrics.cpc),
    conversions: num(r.metrics.conversion),
    cost_per_conversion: num(r.metrics.cost_per_conversion),
  }));
  // Chiến dịch cũ không chạy vẫn được trả về với số 0: mặc định ẩn.
  const rows = opts.includeZero ? all : all.filter((r) => r.spend > 0 || r.impressions > 0);
  return {
    account: `${acc.name} (${acc.id})`,
    range: `${opts.start} → ${opts.end}`,
    total_spend: rows.reduce((s, r) => s + r.spend, 0),
    total_spend_real: Math.round(rows.reduce((s, r) => s + r.spend, 0) * TIKTOK_COST_FACTOR),
    rows,
    hidden_zero_rows: all.length - rows.length,
    page_info: data.page_info,
    note: `spend_real = spend × ${TIKTOK_COST_FACTOR} (chi phí thật).`,
  };
}

/** Báo cáo GMV Max (Product GMV Max) theo chiến dịch / sản phẩm (item_group_id = SPU), tùy chọn theo ngày. */
export async function gmvMaxReport(opts: {
  storeId: string;
  start: string;
  end: string;
  by?: "campaign" | "product";
  byDay?: boolean;
  account?: string;
  page?: number;
  includeZero?: boolean;
}) {
  checkRange(opts.start, opts.end, !!opts.byDay);
  const acc = await resolveAccount(opts.account);
  const byProduct = opts.by === "product";
  const idDim = opts.by === "product" ? "item_group_id" : "campaign_id";
  const data = (await call("/gmv_max/report/get/", {
    token: acc.token,
    params: {
      advertiser_id: acc.id,
      store_ids: [opts.storeId],
      start_date: opts.start,
      end_date: opts.end,
      dimensions: opts.byDay ? [idDim, "stat_time_day"] : [idDim],
      // Thuộc tính tên/trạng thái chỉ có khi không chia theo ngày.
      metrics: [
        ...(opts.byDay ? [] : byProduct ? ["product_name"] : ["campaign_name", "operation_status"]),
        "cost",
        "orders",
        "cost_per_order",
        "gross_revenue",
        "roi",
      ],
      page: opts.page ?? 1,
      page_size: 1000,
    },
  })) as { list?: { dimensions: Record<string, string>; metrics: Record<string, string> }[]; page_info?: Record<string, number> };
  const all = (data.list ?? []).map((r) => {
    const cost = num(r.metrics.cost);
    const gmv = num(r.metrics.gross_revenue);
    return {
      [idDim]: r.dimensions[idDim],
      name: (byProduct ? r.metrics.product_name : r.metrics.campaign_name) || undefined,
      status: byProduct ? undefined : r.metrics.operation_status === "ENABLE" ? "đang bật" : r.metrics.operation_status === "DISABLE" ? "đã tắt" : undefined,
      day: r.dimensions.stat_time_day?.slice(0, 10),
      cost,
      cost_real: Math.round(cost * TIKTOK_COST_FACTOR),
      orders: num(r.metrics.orders),
      gross_revenue: gmv,
      roi: num(r.metrics.roi),
      roi_real: cost > 0 ? +(gmv / (cost * TIKTOK_COST_FACTOR)).toFixed(2) : null,
    };
  });
  const rows = opts.includeZero ? all : all.filter((r) => r.cost > 0 || r.gross_revenue > 0 || r.orders > 0);
  const cost = rows.reduce((s, r) => s + r.cost, 0);
  const gmv = rows.reduce((s, r) => s + r.gross_revenue, 0);
  return {
    account: `${acc.name} (${acc.id})`,
    store_id: opts.storeId,
    range: `${opts.start} → ${opts.end}`,
    total_cost: cost,
    total_cost_real: Math.round(cost * TIKTOK_COST_FACTOR),
    total_gross_revenue: gmv,
    roi_real: cost > 0 ? +(gmv / (cost * TIKTOK_COST_FACTOR)).toFixed(2) : null,
    rows,
    hidden_zero_rows: all.length - rows.length,
    page_info: data.page_info,
    note: `cost_real = cost × ${TIKTOK_COST_FACTOR}; roi_real = GMV / cost_real. GMV là doanh thu TikTok ghi nhận, chưa trừ hủy/hoàn.`,
  };
}
