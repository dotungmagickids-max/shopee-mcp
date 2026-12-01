import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ApiKeyContext } from "../api-keys";
import { db } from "../supabase";
import { isReadOnly, listAccounts, tiktokCall, tiktokConfigured, type HttpMethod } from "./client";
import { adsProfit } from "./ads-profit";
import { adsConfigured, basicReport, gmvMaxLinkVideo, gmvMaxReport, gmvMaxVideos, listAdsAccounts } from "./ads";
import { contentConfigured, draftStatus, listContentUsers, uploadDraft, uploadPhotoDraft } from "./content";

const text = (v: unknown): CallToolResult => ({
  content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }],
});
const fail = (msg: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: msg }] });

const target = {
  shop: z.string().optional().describe("Shop id, code or name; omit when only one TikTok shop is authorized"),
  creator: z
    .boolean()
    .default(false)
    .describe("true = call as the authorized TikTok creator account (affiliate_creator APIs) instead of the shop"),
};
const request = {
  path: z.string().describe("API path incl. version, e.g. /order/202309/orders/search or /product/202309/products/{id}"),
  query: z.record(z.string(), z.any()).optional().describe("Query params (app_key, timestamp, sign, shop_cipher are added automatically)"),
  body: z.any().optional().describe("JSON body for POST/PUT/DELETE"),
};

/** TikTok Shop tools (app "Magickids Gateway"). Every call writes audit_log with endpoint "tiktok:<METHOD> <path>". */
export function registerTikTokTools(server: McpServer, ctx: ApiKeyContext): void {
  async function run(method: HttpMethod, a: { path: string; query?: Record<string, unknown>; body?: unknown; shop?: string; creator?: boolean }, access: "read" | "write") {
    if (!tiktokConfigured()) return fail("TikTok Shop chưa cấu hình trên máy chủ (TIKTOK_APP_KEY / TIKTOK_APP_SECRET).");
    const started = Date.now();
    let ok = false;
    let errorMessage: string | null = null;
    try {
      const r = await tiktokCall({ method, path: a.path, query: a.query as never, body: a.body, shop: a.shop, creator: a.creator });
      ok = true;
      return text(r);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
      return fail(errorMessage);
    } finally {
      await db()
        .from("audit_log")
        .insert({
          api_key_id: ctx.id,
          shop_id: null,
          endpoint: `tiktok:${method} ${a.path}`,
          access,
          ok,
          error: errorMessage?.slice(0, 2000) ?? null,
          duration_ms: Date.now() - started,
        })
        .then(undefined, () => undefined);
    }
  }

  server.registerTool(
    "tiktok_shops",
    {
      title: "TikTok Shop: authorized shops and accounts",
      description:
        "Lists TikTok Shop sellers (with shops) and creator accounts authorized for the Magickids Gateway app, plus the TikTok " +
        "channels authorized for video drafts (Magickids Content app, used by tiktok_video_draft), with token expiry.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      if (!tiktokConfigured() && !contentConfigured()) return fail("TikTok chưa cấu hình trên máy chủ.");
      try {
        const accounts = tiktokConfigured() ? await listAccounts() : [];
        const channels = contentConfigured() ? await listContentUsers() : [];
        return text({
          shops: accounts.map((a) => ({
            type: a.user_type === 1 ? "creator" : "seller",
            name: a.seller_name,
            region: a.region,
            shops: (a.shops ?? []).map((s) => ({ id: s.id, name: s.name, code: s.code, region: s.region })),
            scopes: a.scopes,
            access_token_expires: new Date(Number(a.access_expire_at)).toISOString(),
            refresh_token_expires: a.refresh_expire_at ? new Date(Number(a.refresh_expire_at)).toISOString() : null,
          })),
          video_draft_channels: channels.map((c) => ({
            name: c.display_name ?? c.open_id,
            open_id: c.open_id,
            scopes: c.scopes,
            access_token_expires: new Date(Number(c.access_expire_at)).toISOString(),
            refresh_token_expires: c.refresh_expire_at ? new Date(Number(c.refresh_expire_at)).toISOString() : null,
          })),
        });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    }
  );

  server.registerTool(
    "tiktok_orders",
    {
      title: "TikTok Shop: search orders",
      description: "Orders created in a time window (Order Search API 202309). Times are unix seconds. Returns one page; pass next_page_token for more.",
      inputSchema: {
        create_time_ge: z.number().int().describe("Unix seconds, inclusive"),
        create_time_lt: z.number().int().describe("Unix seconds, exclusive"),
        order_status: z.string().optional().describe("e.g. AWAITING_SHIPMENT, IN_TRANSIT, DELIVERED, COMPLETED, CANCELLED"),
        page_size: z.number().int().min(1).max(100).default(50),
        next_page_token: z.string().optional(),
        shop: target.shop,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) =>
      run(
        "POST",
        {
          path: "/order/202309/orders/search",
          query: { page_size: a.page_size, ...(a.next_page_token ? { page_token: a.next_page_token } : {}) },
          body: { create_time_ge: a.create_time_ge, create_time_lt: a.create_time_lt, ...(a.order_status ? { order_status: a.order_status } : {}) },
          shop: a.shop,
        },
        "read"
      )
  );

  server.registerTool(
    "tiktok_products",
    {
      title: "TikTok Shop: search products",
      description: "Products of the shop (Search Products API 202502), one page at a time.",
      inputSchema: {
        status: z.string().optional().describe("ALL, DRAFT, PENDING, FAILED, ACTIVATE, SELLER_DEACTIVATED, PLATFORM_DEACTIVATED, FREEZE, DELETED"),
        page_size: z.number().int().min(1).max(100).default(50),
        next_page_token: z.string().optional(),
        shop: target.shop,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) =>
      run(
        "POST",
        {
          path: "/product/202502/products/search",
          query: { page_size: a.page_size, ...(a.next_page_token ? { page_token: a.next_page_token } : {}) },
          body: a.status ? { status: a.status } : {},
          shop: a.shop,
        },
        "read"
      )
  );

  server.registerTool(
    "tiktok_read",
    {
      title: "TikTok Shop: call a read API",
      description:
        "Calls any TikTok Shop Open API that only reads data: GET, or POST search/query endpoints. " +
        "Docs: partner.tiktokshop.com/docv2 (API Reference). Use for finance, returns, promotions, analytics, logistics, affiliate data.",
      inputSchema: { method: z.enum(["GET", "POST"]).default("GET"), ...request, ...target },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) => {
      if (!isReadOnly(a.method, a.path)) return fail(`${a.method} ${a.path} thay đổi dữ liệu; dùng tiktok_write (cần quyền ghi và anh duyệt).`);
      return run(a.method, a, "read");
    }
  );

  const contentRun = (fn: () => Promise<unknown>) => async (): Promise<CallToolResult> => {
    if (!contentConfigured()) return fail("App Magickids Content chưa cấu hình trên máy chủ (TIKTOK_CONTENT_CLIENT_KEY / SECRET).");
    try {
      return text(await fn());
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  };

  server.registerTool(
    "tiktok_video_status",
    {
      title: "TikTok channel: draft upload status",
      description: "Status of a video pushed to the TikTok channel's drafts (publish_id from tiktok_video_draft).",
      inputSchema: { publish_id: z.string(), channel: z.string().optional().describe("Channel name or open_id; omit if only one") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) => contentRun(() => draftStatus(a.publish_id, a.channel))()
  );

  const adsRun = (endpoint: string, fn: () => Promise<unknown>, access: "read" | "write" = "read") => async (): Promise<CallToolResult> => {
    if (!adsConfigured()) return fail("App Magickids Ads chưa cấu hình trên máy chủ (TIKTOK_ADS_APP_ID / TIKTOK_ADS_SECRET).");
    const started = Date.now();
    let ok = false;
    let errorMessage: string | null = null;
    try {
      const r = await fn();
      ok = true;
      return text(r);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
      return fail(errorMessage);
    } finally {
      await db()
        .from("audit_log")
        .insert({ api_key_id: ctx.id, shop_id: null, endpoint: `tiktok_ads:${endpoint}`, access, ok, error: errorMessage?.slice(0, 2000) ?? null, duration_ms: Date.now() - started })
        .then(undefined, () => undefined);
    }
  };
  const dateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD, ad account time zone");

  server.registerTool(
    "tiktok_ads_accounts",
    {
      title: "TikTok Ads: authorized ad accounts",
      description: "Lists TikTok ad accounts (advertisers) authorized for the Magickids Ads app (Marketing API, read-only).",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => adsRun("accounts", () => listAdsAccounts())()
  );

  server.registerTool(
    "tiktok_ads_report",
    {
      title: "TikTok Ads: campaign report (non-GMV-Max)",
      description:
        "Basic auction ads report by campaign (Marketing API /report/integrated/get/): spend, impressions, clicks, CTR, CPC, " +
        "conversions. spend_real = spend × 1.10 (Magickids real cost). Max 365 days, or 30 days with by_day. " +
        "GMV Max campaigns are NOT included: use tiktok_ads_gmv_max.",
      inputSchema: {
        start_date: dateArg,
        end_date: dateArg,
        by_day: z.boolean().default(false),
        account: z.string().optional().describe("Advertiser id or name; omit if only one"),
        page: z.number().int().min(1).default(1),
        include_zero: z.boolean().default(false).describe("Also list campaigns with no spend/impressions (hidden by default)"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) =>
      adsRun("report", () => basicReport({ start: a.start_date, end: a.end_date, byDay: a.by_day, account: a.account, page: a.page, includeZero: a.include_zero }))()
  );

  server.registerTool(
    "tiktok_ads_gmv_max",
    {
      title: "TikTok Ads: GMV Max report",
      description:
        "Product GMV Max report (/gmv_max/report/get/) by campaign (with name and on/off status) or by product (SPU, with name): cost, orders, gross revenue, ROI, " +
        "plus cost_real = cost × 1.10 and roi_real = GMV / cost_real. store_id = TikTok Shop id (see tiktok_shops). " +
        "Max 365 days, or 30 days with by_day.",
      inputSchema: {
        store_id: z.string().describe("TikTok Shop id"),
        start_date: dateArg,
        end_date: dateArg,
        by: z.enum(["campaign", "product"]).default("campaign"),
        by_day: z.boolean().default(false),
        account: z.string().optional().describe("Advertiser id or name; omit if only one"),
        page: z.number().int().min(1).default(1),
        include_zero: z.boolean().default(false).describe("Also list campaigns/products with no cost, orders or GMV (hidden by default)"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) =>
      adsRun("gmv_max", () =>
        gmvMaxReport({
          storeId: a.store_id,
          start: a.start_date,
          end: a.end_date,
          by: a.by,
          byDay: a.by_day,
          account: a.account,
          page: a.page,
          includeZero: a.include_zero,
        })
      )()
  );

  server.registerTool(
    "tiktok_ads_profit",
    {
      title: "TikTok Ads: profit by product code (GMV Max)",
      description:
        "Magickids profit table for TikTok GMV Max by product code (like the Shopee ads tool): real ad cost (×1.10), ad orders, GMV, " +
        "cost/revenue vs the 7% target, shop fee rate from TikTok Shop statements, cost of goods from mk_product_profit, profit after ads, " +
        "and a suggestion per product: 'tách riêng để scale' / 'giữ ở camp tổng' / 'nên bỏ' / 'chưa đủ số'. All authorized ad accounts. " +
        "Owner rule (30/11/2026): run only a few truly profitable products; owner creates/splits campaigns himself.",
      inputSchema: {
        start_date: dateArg,
        end_date: dateArg,
        store_id: z.string().optional().describe("TikTok Shop id; omit for the authorized shop"),
        max_cost_ratio: z.number().min(0.01).max(1).default(0.07).describe("Target ad cost / revenue (default 7%)"),
        min_orders: z.number().int().min(1).default(5).describe("Min ad orders to suggest splitting out"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) =>
      adsRun("profit", () =>
        adsProfit({ start: a.start_date, end: a.end_date, storeId: a.store_id, maxCostRatio: a.max_cost_ratio, minOrders: a.min_orders })
      )()
  );

  server.registerTool(
    "tiktok_ads_gmv_videos",
    {
      title: "TikTok Ads: videos usable in GMV Max",
      description:
        "Lists TikTok posts usable in Product GMV Max for the shop (Marketing API /gmv_max/video/get/). With spu_id, only videos that " +
        "can be linked to that product (customized post); can_link=false means it cannot. keyword = caption text or post id. " +
        "spu_id = TikTok Shop product id (see tiktok_products).",
      inputSchema: {
        spu_id: z.string().optional().describe("TikTok Shop product (SPU) id"),
        keyword: z.string().optional().describe("Caption text or TikTok post id (19+ digits)"),
        store_id: z.string().optional().describe("TikTok Shop id; omit to use the first GMV Max store of the ad account"),
        account: z.string().optional().describe("Advertiser id or name; omit if only one"),
        page: z.number().int().min(1).default(1),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (a) => adsRun("gmv_videos", () => gmvMaxVideos({ spuId: a.spu_id, keyword: a.keyword, storeId: a.store_id, account: a.account, page: a.page }))()
  );

  if (ctx.access !== "read_write") return;

  server.registerTool(
    "tiktok_ads_gmv_link",
    {
      title: "TikTok Ads: link a video to a product for GMV Max",
      description:
        "Links one TikTok post to one TikTok Shop product at shop level (customized post, /gmv_max/creation/custom_anchor_video_list/create/). " +
        "If that product is in an active Product GMV Max campaign with auto-selected creatives, the video joins it and can get ad spend. " +
        "Changes the live ad account: ALWAYS show the owner the video (caption) and product and get approval first.",
      inputSchema: {
        item_id: z.string().describe("TikTok post id from tiktok_ads_gmv_videos"),
        spu_id: z.string().describe("TikTok Shop product (SPU) id"),
        store_id: z.string().optional(),
        account: z.string().optional().describe("Advertiser id or name; omit if only one"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (a) => adsRun("gmv_link", () => gmvMaxLinkVideo({ itemId: a.item_id, spuId: a.spu_id, storeId: a.store_id, account: a.account }), "write")()
  );

  server.registerTool(
    "tiktok_video_draft",
    {
      title: "TikTok channel: push video to drafts",
      description:
        "Downloads a video from a public direct URL (MP4/MOV/WEBM, 3s–10min) and uploads it to the authorized TikTok " +
        "channel's inbox as a DRAFT (Content Posting API, Upload to TikTok). Nothing goes public: the owner opens the " +
        "TikTok app notification, adds the product link and posts. Tell the owner which video and channel first.",
      inputSchema: {
        video_url: z.string().describe("Public direct link to the video file"),
        channel: z.string().optional().describe("Channel name or open_id; omit if only one"),
        note: z.string().max(500).optional().describe("Internal note, e.g. product code"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (a) => contentRun(() => uploadDraft({ videoUrl: a.video_url, channel: a.channel, note: a.note, createdBy: `mcp:${ctx.label ?? ctx.id}` }))()
  );

  server.registerTool(
    "tiktok_photo_draft",
    {
      title: "TikTok channel: push photo carousel to drafts",
      description:
        "Uploads a photo post (1–35 JPG/WEBP images from public direct URLs, e.g. Drive uc?export=download links) to the " +
        "authorized TikTok channel's inbox as a DRAFT (Content Posting API, Photo Mode, MEDIA_UPLOAD). Nothing goes public: " +
        "the owner opens the TikTok app notification, adds the product link and posts. Images are served to TikTok through " +
        "www.magickids.vn/api/tiktok/anh (verified URL prefix). Check status with tiktok_video_status. Tell the owner which images and channel first.",
      inputSchema: {
        image_urls: z.array(z.string()).min(1).max(35).describe("Public direct links to JPG/WEBP images, in display order"),
        title: z.string().max(90).optional().describe("Post title (≤ 90 chars)"),
        description: z.string().max(4000).optional().describe("Caption with hashtags (≤ 4000 chars)"),
        cover_index: z.number().int().min(0).optional().describe("Index of the cover image, default 0"),
        channel: z.string().optional().describe("Channel name or open_id; omit if only one"),
        note: z.string().max(500).optional().describe("Internal note, e.g. product code"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (a) =>
      contentRun(() =>
        uploadPhotoDraft({
          imageUrls: a.image_urls,
          title: a.title,
          description: a.description,
          coverIndex: a.cover_index,
          channel: a.channel,
          note: a.note,
          createdBy: `mcp:${ctx.label ?? ctx.id}`,
        })
      )()
  );


  server.registerTool(
    "tiktok_write",
    {
      title: "TikTok Shop: call a write API",
      description:
        "Calls a TikTok Shop Open API that changes data (edit product/price/stock, promotions, ship orders, " +
        "affiliate, delete). ALWAYS show the owner exactly what will change and get approval before calling.",
      inputSchema: { method: z.enum(["POST", "PUT", "DELETE"]), ...request, ...target },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async (a) => run(a.method, a, "write")
  );
}
