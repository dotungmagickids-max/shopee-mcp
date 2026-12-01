/**
 * TikTok: ký request TikTok Shop, phân loại đọc/ghi, chia khối và luồng đẩy video vào nháp
 * (Content Posting API). Supabase REST, TikTok và nguồn video đều giả lập ở tầng fetch.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";
process.env.TIKTOK_APP_KEY = "app-key";
process.env.TIKTOK_APP_SECRET = "app-secret";
process.env.TIKTOK_CONTENT_CLIENT_KEY = "ck-test";
process.env.TIKTOK_CONTENT_CLIENT_SECRET = "cs-test";
process.env.TIKTOK_ADS_APP_ID = "ads-app";
process.env.TIKTOK_ADS_SECRET = "ads-secret";
delete process.env.TIKTOK_ADS_AUTH_URL;
delete process.env.TOKEN_ENC_KEY;

const { signRequest, isReadOnly, rawCall } = await import("../src/lib/tiktok/client");
const { chunkPlan, uploadMime, uploadDraft, draftStatus, contentAuthUrl, uploadPhotoDraft, photoMime, photoProxyUrl, verifyPhotoSig, fitPhoto } = await import("../src/lib/tiktok/content");
const photoRoute = await import("../src/app/api/tiktok/anh/route");
const photoFileRoute = await import("../src/app/api/tiktok/anh/[file]/route");
const { adsAuthUrl, exchangeAdsCode, basicReport, gmvMaxReport, listAdsAccounts, relaySignature, verifyRelay, gmvMaxVideos, gmvMaxLinkVideo } = await import("../src/lib/tiktok/ads");
const relayRoute = await import("../src/app/api/tiktok/ads/relay/route");
const { adsProfit, codeFromTitle, labelOf } = await import("../src/lib/tiktok/ads-profit");

const MB = 1024 * 1024;
type Row = Record<string, unknown>;
let users: Row[];
let jobs: Row[];
let adsAccounts: Row[];
let shopAccounts: Row[] = [];
let calls: { url: URL; method: string; headers: Headers; body: unknown }[];
let video: Buffer;
let videoType: string;

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

function match(rows: Row[], q: URLSearchParams) {
  return rows.filter((r) =>
    [...q.entries()].every(([k, v]) => (v.startsWith("eq.") ? String(r[k]) === v.slice(3) : true))
  );
}

async function fakeSupabase(url: URL, init: RequestInit) {
  const table = url.pathname.replace("/rest/v1/", "");
  if (table === "rpc/mk_product_profit") {
    const code = JSON.parse(String(init.body ?? "{}")).p_code;
    return json(code === "ADT25002" ? [{ ma: "ADT25002", sl_ban: 100, gia_von: 6_100_000, doanh_so: 27_900_000, gia_von_loi: false, gia_von_uoc_tinh: false }] : []);
  }
  const rows = ({ tiktok_content_users: users, tiktok_content_jobs: jobs, tiktok_ads_accounts: adsAccounts, tiktok_accounts: shopAccounts } as Record<string, Row[]>)[table] ?? [];
  const method = init.method ?? "GET";
  const one = new Headers(init.headers).get("accept")?.includes("vnd.pgrst.object");
  if (method === "GET") {
    const found = match(rows, url.searchParams);
    return one ? (found[0] ? json(found[0]) : json(null)) : json(found);
  }
  const body = JSON.parse(String(init.body ?? "{}"));
  if (method === "POST") {
    for (const item of Array.isArray(body) ? body : [body]) {
      const i =
        table === "tiktok_content_users"
          ? rows.findIndex((r) => r.open_id === item.open_id)
          : table === "tiktok_ads_accounts"
            ? rows.findIndex((r) => r.advertiser_id === item.advertiser_id)
            : -1;
      if (i >= 0) Object.assign(rows[i], item);
      else rows.push(item);
    }
    return new Response(null, { status: 201 });
  }
  if (method === "PATCH") {
    const found = match(rows, url.searchParams);
    found.forEach((r) => Object.assign(r, body));
    return json(found);
  }
  return new Response(null, { status: 204 });
}

let uploaded = 0;
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.host === "supabase.test") return fakeSupabase(url, init);
  const headers = new Headers(init.headers);
  let body: unknown = init.body;
  if (typeof init.body === "string") body = headers.get("content-type")?.includes("json") ? JSON.parse(init.body) : init.body;
  else if (init.body instanceof URLSearchParams) body = Object.fromEntries(init.body);
  else if (init.body instanceof Uint8Array) body = init.body.byteLength;
  calls.push({ url, method: init.method ?? "GET", headers, body });

  if (url.host === "img.test") {
    if (url.pathname.endsWith(".png")) return new Response(new Uint8Array(500), { headers: { "content-type": "image/png" } });
    return new Response(new Uint8Array(Buffer.alloc(500, 7)), { headers: { "content-type": "image/jpeg" } });
  }
  if (url.host === "cdn.test") return new Response(new Uint8Array(video), { headers: { "content-type": videoType } });
  if (url.host === "open.tiktokapis.com") {
    switch (url.pathname) {
      case "/v2/oauth/token/":
        return json({ access_token: "at-new", expires_in: 7200, refresh_token: "rt-new", refresh_expires_in: 15552000, open_id: "oid-1", scope: "user.info.basic,video.upload", token_type: "Bearer" });
      case "/v2/post/publish/inbox/video/init/":
        uploaded = 0;
        return json({ data: { publish_id: "v_inbox_file~v2.1", upload_url: "https://open-upload.test/video/?upload_id=1" }, error: { code: "ok", message: "" } });
      case "/v2/post/publish/content/init/":
        return json({ data: { publish_id: "p_pub_url~v2.1" }, error: { code: "ok", message: "" } });
      case "/v2/post/publish/status/fetch/":
        return json({ data: { status: "SEND_TO_USER_INBOX", uploaded_bytes: 10 }, error: { code: "ok", message: "" } });
    }
  }
  if (url.host === "open-upload.test") {
    uploaded += Number(headers.get("content-length"));
    const total = Number(headers.get("content-range")!.split("/")[1]);
    return new Response(null, { status: uploaded >= total ? 201 : 206 });
  }
  if (url.host === "business-api.tiktok.com") {
    const ok = (data: unknown) => json({ code: 0, message: "OK", request_id: "r", data });
    switch (url.pathname) {
      case "/open_api/v1.3/oauth2/access_token/":
        return ok({ access_token: "ads-token", advertiser_ids: ["111"], scope: [4] });
      case "/open_api/v1.3/oauth2/advertiser/get/":
        return ok({ list: [{ advertiser_id: "111", advertiser_name: "MK Ads" }] });
      case "/open_api/v1.3/report/integrated/get/":
        return ok({
          list: [
            { dimensions: { campaign_id: "c1", stat_time_day: "2026-11-29 00:00:00" }, metrics: { campaign_name: "Camp 1", spend: "100000", impressions: "5000", clicks: "50", ctr: "1.00", cpc: "2000", conversion: "4", cost_per_conversion: "25000" } },
            { dimensions: { campaign_id: "c0", stat_time_day: "2026-11-29 00:00:00" }, metrics: { campaign_name: "Cũ", spend: "0", impressions: "0", clicks: "0", ctr: "0", cpc: "0", conversion: "0", cost_per_conversion: "0" } },
          ],
          page_info: { page: 1, page_size: 1000, total_number: 2, total_page: 1 },
        });
      case "/open_api/v1.3/gmv_max/report/get/":
        if ((url.searchParams.get("dimensions") ?? "").includes("item_group_id")) {
          return ok({
            list: [
              { dimensions: { item_group_id: "spu1" }, metrics: { cost: "100000", orders: "6", cost_per_order: "0", gross_revenue: "2790000", roi: "27.9" } },
              { dimensions: { item_group_id: "spu2" }, metrics: { cost: "80000", orders: "0", cost_per_order: "0", gross_revenue: "0", roi: "0" } },
            ],
            page_info: { page: 1, page_size: 1000, total_number: 2, total_page: 1 },
          });
        }
        return ok({
          list: [
            { dimensions: { campaign_id: "g1" }, metrics: { campaign_name: "GMV Max áo polo", operation_status: "ENABLE", cost: "200000", orders: "5", cost_per_order: "40000", gross_revenue: "1100000", roi: "5.50" } },
            { dimensions: { campaign_id: "g0" }, metrics: { campaign_name: "Cũ", operation_status: "DISABLE", cost: "0", orders: "0", cost_per_order: "0", gross_revenue: "0", roi: "0" } },
          ],
          page_info: { page: 1, page_size: 1000, total_number: 2, total_page: 1 },
        });
      case "/open_api/v1.3/gmv_max/store/list/":
        return ok({ store_list: [{ store_id: "7500", is_gmv_max_available: true, store_authorized_bc_id: "bc9" }] });
      case "/open_api/v1.3/gmv_max/identity/get/":
        return ok({ identity_list: [{ identity_id: "id1", identity_type: "TTS_TT", store_id: "7500", display_name: "Kênh MK", product_gmv_max_available: true }] });
      case "/open_api/v1.3/gmv_max/video/get/":
        if (url.searchParams.get("keyword") === "7400000000000000009" && !url.searchParams.get("spu_id_list"))
          return ok({
            item_list: [{ item_id: "7400000000000000009", text: "Video mới QD26001", can_change_anchor: true, identity_info: { identity_id: "id1", identity_type: "TTS_TT", store_id: "7500" } }],
            page_info: { page: 1, page_size: 50, total_number: 1, total_page: 1 },
          });
        return ok({
          item_list: [
            { item_id: "7400000000000000001", text: "Áo polo ADT25002", can_change_anchor: true, identity_info: { identity_id: "id1", identity_type: "TTS_TT", store_id: "7500", display_name: "Kênh MK", profile_image: "x" }, video_info: { duration: 14 } },
            { item_id: "7400000000000000002", text: "Video khóa", can_change_anchor: false, identity_info: { identity_id: "id1", identity_type: "TTS_TT", store_id: "7500" } },
            { item_id: "7400000000000000001", text: "Áo polo ADT25002", can_change_anchor: true, identity_info: { identity_id: "id2", identity_type: "BC_AUTH_TT", identity_authorized_bc_id: "bc9" } },
          ],
          page_info: { page: 1, page_size: 50, total_number: 2, total_page: 1 },
        });
      case "/open_api/v1.3/gmv_max/creation/custom_anchor_video_list/create/":
        return ok({ failure_list: [] });
    }
    return json({ code: 40001, message: "no permission" });
  }
  if (url.host === "app.test" && url.pathname === "/api/tiktok/ads/relay") {
    return relayRoute.POST(new Request(url, { method: "POST", headers: init.headers, body: init.body as string }));
  }
  if (url.host === "blocked.test") return new Response("<html><body>Access Denied</body></html>", { status: 403 });
  if (url.host === "open-api.tiktokglobalshop.com") {
    if (url.pathname === "/product/202309/products/spu1") return json({ code: 0, message: "Success", data: { title: "Áo Polo Dài Tay Bé Trai Magickids ADT25002" } });
    if (url.pathname === "/product/202309/products/spu2") return json({ code: 0, message: "Success", data: { title: "Bộ nỉ BD99999" } });
    if (url.pathname === "/finance/202309/statements")
      return json({ code: 0, message: "Success", data: { statements: [{ revenue_amount: "1000000", fee_amount: "-300000" }, { revenue_amount: "-200000", fee_amount: "60000" }] } });
    return json({ code: 0, message: "Success", data: { orders: [] } });
  }
  return new Response("not found", { status: 404 });
}) as typeof fetch;

beforeEach(() => {
  users = [{ open_id: "oid-1", display_name: "Kênh Test", access_token: "at-1", refresh_token: "rt-1", access_expire_at: Date.now() + 3_600_000, refresh_expire_at: Date.now() + 86_400_000, scopes: "video.upload", updated_at: "2026-01-01" }];
  jobs = [];
  adsAccounts = [];
  calls = [];
  video = Buffer.alloc(1000, 7);
  videoType = "video/mp4";
});

describe("TikTok Shop signRequest", () => {
  it("khớp ví dụ chính thức (partner.tiktokshop.com/docv2/page/sign-your-api-request)", () => {
    assert.equal(
      signRequest("/authorization/202309/shops", { app_key: "29a39d", timestamp: "1623812664" }, "", "e59af819cc"),
      "b596b73e0cc6de07ac26f036364178ab16b0a907af13d43f0a0cd2345f582dc8"
    );
  });

  it("nối path + query (bỏ sign, access_token; xếp theo tên) + body, bọc secret, HMAC-SHA256 hex", () => {
    const query = { timestamp: "1700000000", app_key: "app-key", shop_cipher: "C1", sign: "x", access_token: "tok", page_size: "10" };
    const body = '{"order_status":"UNPAID"}';
    const base = "/order/202309/orders/search" + "app_keyapp-key" + "page_size10" + "shop_cipherC1" + "timestamp1700000000" + body;
    const expected = createHmac("sha256", "secret").update("secret" + base + "secret").digest("hex");
    assert.equal(signRequest("/order/202309/orders/search", query, body, "secret"), expected);
    assert.match(expected, /^[0-9a-f]{64}$/);
  });

  it("sign và access_token không ảnh hưởng chữ ký; body thì có", () => {
    const a = signRequest("/p", { app_key: "k", timestamp: "1" }, "", "s");
    assert.equal(signRequest("/p", { timestamp: "1", app_key: "k", sign: "old", access_token: "t" }, "", "s"), a);
    assert.notEqual(signRequest("/p", { app_key: "k", timestamp: "1" }, "{}", "s"), a);
  });

  it("rawCall gắn app_key, timestamp, shop_cipher, sign hợp lệ và header x-tts-access-token", async () => {
    calls = [];
    await rawCall({ path: "/order/202309/orders/search", method: "POST", query: { page_size: 50 }, body: { create_time_ge: 1 }, accessToken: "tok", shopCipher: "C9" });
    const c = calls[0];
    assert.equal(c.headers.get("x-tts-access-token"), "tok");
    const q = Object.fromEntries(c.url.searchParams);
    assert.equal(q.app_key, "app-key");
    assert.equal(q.shop_cipher, "C9");
    assert.equal(q.access_token, undefined);
    assert.equal(q.sign, signRequest(c.url.pathname, q, JSON.stringify({ create_time_ge: 1 }), "app-secret"));
  });
});

describe("isReadOnly", () => {
  it("GET và POST tra cứu là đọc", () => {
    assert.equal(isReadOnly("GET", "/product/202309/products/123"), true);
    assert.equal(isReadOnly("POST", "/order/202309/orders/search"), true);
    assert.equal(isReadOnly("POST", "/product/202309/products/search"), true);
    assert.equal(isReadOnly("POST", "/product/202309/prerequisites/check"), true);
  });
  it("POST/PUT/DELETE thay đổi dữ liệu là ghi", () => {
    assert.equal(isReadOnly("POST", "/product/202309/products/123/prices/update"), false);
    assert.equal(isReadOnly("POST", "/product/202309/products/123/inventory/update"), false);
    assert.equal(isReadOnly("PUT", "/product/202309/products/123"), false);
    assert.equal(isReadOnly("DELETE", "/product/202309/products"), false);
    assert.equal(isReadOnly("POST", "/fulfillment/202309/packages/1/ship"), false);
  });
});

describe("chunkPlan (Media Transfer Guide)", () => {
  it("≤ 64 MB: một khối bằng cả file (dưới 5 MB bắt buộc)", () => {
    assert.deepEqual(chunkPlan(4 * MB), { chunkSize: 4 * MB, count: 1 });
    assert.deepEqual(chunkPlan(64 * MB), { chunkSize: 64 * MB, count: 1 });
  });
  it("> 64 MB: khối 5–64 MB, count = floor(size/chunk), khối cuối ≤ 128 MB, ≤ 1000 khối", () => {
    for (const size of [64 * MB + 1, 200 * MB + 123, 1024 * MB]) {
      const { chunkSize, count } = chunkPlan(size);
      assert.ok(chunkSize >= 5 * MB && chunkSize <= 64 * MB);
      assert.equal(count, Math.floor(size / chunkSize));
      assert.ok(count >= 2 && count <= 1000);
      const last = size - (count - 1) * chunkSize;
      assert.ok(last >= chunkSize && last <= 128 * MB);
    }
  });
});

describe("uploadMime", () => {
  it("chỉ mp4 / quicktime / webm", () => {
    assert.equal(uploadMime("video/mp4; charset=binary"), "video/mp4");
    assert.equal(uploadMime("video/webm"), "video/webm");
    assert.equal(uploadMime("application/octet-stream", "https://x/a.MOV?dl=1"), "video/quicktime");
    assert.equal(uploadMime("video/x-matroska", "https://x/a.mkv"), "video/mp4");
  });
});

describe("Content Posting: đẩy video vào nháp", () => {
  it("link ủy quyền đúng tham số Login Kit Web", () => {
    const u = new URL(contentAuthUrl("https://app.test/api/tiktok/content/callback", "st"));
    assert.equal(u.origin + u.pathname, "https://www.tiktok.com/v2/auth/authorize/");
    assert.equal(u.searchParams.get("client_key"), "ck-test");
    assert.equal(u.searchParams.get("scope"), "user.info.basic,video.upload");
    assert.equal(u.searchParams.get("response_type"), "code");
    assert.equal(u.searchParams.get("state"), "st");
  });

  it("video nhỏ: init FILE_UPLOAD một khối, PUT đủ header, ghi job", async () => {
    const r = await uploadDraft({ videoUrl: "https://cdn.test/v.mp4", note: "QD1" });
    assert.equal(r.publish_id, "v_inbox_file~v2.1");
    const init = calls.find((c) => c.url.pathname === "/v2/post/publish/inbox/video/init/")!;
    assert.equal(init.method, "POST");
    assert.equal(init.headers.get("authorization"), "Bearer at-1");
    assert.deepEqual(init.body, { source_info: { source: "FILE_UPLOAD", video_size: 1000, chunk_size: 1000, total_chunk_count: 1 } });
    const puts = calls.filter((c) => c.url.host === "open-upload.test");
    assert.equal(puts.length, 1);
    assert.equal(puts[0].method, "PUT");
    assert.equal(puts[0].headers.get("content-type"), "video/mp4");
    assert.equal(puts[0].headers.get("content-range"), "bytes 0-999/1000");
    assert.equal(puts[0].headers.get("content-length"), "1000");
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].publish_id, "v_inbox_file~v2.1");
    assert.equal(jobs[0].note, "QD1");
  });

  it("video lớn: chia khối, Content-Range liền mạch, khối cuối gom phần dư", async () => {
    video = Buffer.alloc(70 * MB + 5, 1);
    await uploadDraft({ videoUrl: "https://cdn.test/big.mp4" });
    const puts = calls.filter((c) => c.url.host === "open-upload.test");
    const { chunkSize, count } = chunkPlan(video.length);
    assert.equal(puts.length, count);
    let next = 0;
    for (const p of puts) {
      const [, a, b, total] = p.headers.get("content-range")!.match(/^bytes (\d+)-(\d+)\/(\d+)$/)!.map(Number);
      assert.equal(a, next);
      assert.equal(total, video.length);
      assert.equal(Number(p.headers.get("content-length")), b - a + 1);
      next = b + 1;
    }
    assert.equal(next, video.length);
    assert.ok(Number(puts.at(-1)!.headers.get("content-length")) >= chunkSize);
  });

  it("link trả trang web thì báo lỗi, không gọi TikTok", async () => {
    videoType = "text/html";
    await assert.rejects(uploadDraft({ videoUrl: "https://cdn.test/page" }), /trang web/);
    assert.equal(calls.some((c) => c.url.host === "open.tiktokapis.com"), false);
  });

  it("token hết hạn thì làm mới qua /v2/oauth/token/ rồi mới init", async () => {
    users[0].access_expire_at = Date.now() - 1000;
    await uploadDraft({ videoUrl: "https://cdn.test/v.mp4" });
    const tok = calls.find((c) => c.url.pathname === "/v2/oauth/token/")!;
    assert.equal(tok.headers.get("content-type"), "application/x-www-form-urlencoded");
    assert.deepEqual(tok.body, { client_key: "ck-test", client_secret: "cs-test", grant_type: "refresh_token", refresh_token: "rt-1" });
    const init = calls.find((c) => c.url.pathname === "/v2/post/publish/inbox/video/init/")!;
    assert.equal(init.headers.get("authorization"), "Bearer at-new");
    assert.equal(users[0].refresh_token, "rt-new");
  });

  it("draftStatus gọi status/fetch với publish_id", async () => {
    const s = await draftStatus("v_inbox_file~v2.1");
    assert.equal((s as { status: string }).status, "SEND_TO_USER_INBOX");
    const c = calls.find((x) => x.url.pathname === "/v2/post/publish/status/fetch/")!;
    assert.deepEqual(c.body, { publish_id: "v_inbox_file~v2.1" });
  });

  it("chưa có kênh nào ủy quyền thì báo vào /admin/tiktok", async () => {
    users = [];
    await assert.rejects(uploadDraft({ videoUrl: "https://cdn.test/v.mp4" }), /admin\/tiktok/);
  });
});

describe("Content Posting: đẩy bộ ảnh vào nháp", () => {
  it("photoMime: nhận JPG/WEBP, từ chối PNG và trang web", () => {
    assert.equal(photoMime("image/jpeg"), "image/jpeg");
    assert.equal(photoMime("image/jpg"), "image/jpeg");
    assert.equal(photoMime("image/webp; q=1"), "image/webp");
    assert.equal(photoMime("application/octet-stream", "https://x/a.webp"), "image/webp");
    assert.equal(photoMime("image/png"), null);
    assert.equal(photoMime("text/html"), null);
  });

  it("init PULL_FROM_URL / MEDIA_UPLOAD / PHOTO, ảnh đi qua trạm magickids.vn có chữ ký, ghi job", async () => {
    const r = await uploadPhotoDraft({
      imageUrls: ["https://img.test/1.jpg", "https://img.test/2.jpg"],
      title: "ADT26002",
      description: "Áo dài tay #magickids",
      coverIndex: 1,
      note: "ADT26002",
    });
    assert.equal(r.publish_id, "p_pub_url~v2.1");
    assert.equal(r.images, 2);
    const init = calls.find((c) => c.url.pathname === "/v2/post/publish/content/init/")!;
    assert.equal(init.headers.get("authorization"), "Bearer at-1");
    const body = init.body as { post_info: Record<string, unknown>; source_info: { source: string; photo_cover_index: number; photo_images: string[] }; post_mode: string; media_type: string };
    assert.equal(body.post_mode, "MEDIA_UPLOAD");
    assert.equal(body.media_type, "PHOTO");
    assert.deepEqual(body.post_info, { title: "ADT26002", description: "Áo dài tay #magickids" });
    assert.equal(body.source_info.source, "PULL_FROM_URL");
    assert.equal(body.source_info.photo_cover_index, 1);
    assert.equal(body.source_info.photo_images.length, 2);
    for (const [i, link] of body.source_info.photo_images.entries()) {
      const u = new URL(link);
      assert.ok(link.startsWith("https://www.magickids.vn/api/tiktok/anh/"));
      assert.equal(u.origin + u.pathname, "https://www.magickids.vn/api/tiktok/anh/i.jpg");
      const src = Buffer.from(u.searchParams.get("u")!, "base64url").toString();
      assert.equal(src, `https://img.test/${i + 1}.jpg`);
      assert.ok(verifyPhotoSig(src, u.searchParams.get("s")!));
    }
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].publish_id, "p_pub_url~v2.1");
    assert.equal((jobs[0].detail as { kind: string }).kind, "photo");
  });

  it("ảnh PNG bị chặn trước khi gọi TikTok; cover_index ngoài phạm vi báo lỗi", async () => {
    await assert.rejects(uploadPhotoDraft({ imageUrls: ["https://img.test/a.png"] }), /JPG hoặc WEBP/);
    await assert.rejects(uploadPhotoDraft({ imageUrls: ["https://img.test/1.jpg"], coverIndex: 1 }), /cover_index/);
    assert.equal(calls.filter((c) => c.url.pathname === "/v2/post/publish/content/init/").length, 0);
  });

  it("fitPhoto: ảnh 1500×2362 thu về trong 1080×1920, ảnh nhỏ giữ nguyên", async () => {
    const sharp = (await import("sharp")).default;
    const big = await sharp({ create: { width: 1500, height: 2362, channels: 3, background: "#c33" } }).jpeg().toBuffer();
    const r = await fitPhoto({ type: "image/jpeg", buf: big });
    const m = await sharp(r.buf).metadata();
    assert.ok(m.width! <= 1080 && m.height! <= 1920);
    assert.equal(m.width, 1080);
    const small = await sharp({ create: { width: 800, height: 1000, channels: 3, background: "#33c" } }).jpeg().toBuffer();
    assert.equal((await fitPhoto({ type: "image/jpeg", buf: small })).buf, small);
    const wide = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "#3c3" } }).jpeg().toBuffer();
    const mw = await sharp((await fitPhoto({ type: "image/jpeg", buf: wide })).buf).metadata();
    assert.equal(mw.width, 1920);
  });

  it("trạm /api/tiktok/anh: chữ ký đúng trả ảnh, sai chữ ký hoặc link http bị chặn", async () => {
    const ok = await photoRoute.GET(new Request(photoProxyUrl("https://img.test/1.jpg")));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("content-type"), "image/jpeg");
    assert.equal((await ok.arrayBuffer()).byteLength, 500);
    const u = new URL(photoProxyUrl("https://img.test/1.jpg"));
    u.searchParams.set("u", Buffer.from("https://evil.test/x.jpg").toString("base64url"));
    assert.equal((await photoRoute.GET(new Request(u))).status, 403);
    const sub = await photoFileRoute.GET(new Request(photoProxyUrl("https://img.test/1.jpg")), { params: Promise.resolve({ file: "i.jpg" }) });
    assert.equal(sub.status, 200);
    const ver = await photoFileRoute.GET(new Request("https://www.magickids.vn/api/tiktok/anh/tiktok92xXU5KwmbOcuooK6tmv5chEiHeb2MNg.txt"), { params: Promise.resolve({ file: "tiktok92xXU5KwmbOcuooK6tmv5chEiHeb2MNg.txt" }) });
    assert.match(await ver.text(), /^tiktok-developers-site-verification=/);
    const png = await photoRoute.GET(new Request(photoProxyUrl("https://img.test/a.png")));
    assert.equal(png.status, 502);
  });
});

describe("Marketing API (app Magickids Ads, chỉ đọc)", () => {
  it("link ủy quyền tài khoản quảng cáo có app_id, redirect_uri, state", () => {
    const u = new URL(adsAuthUrl("https://app.test/api/tiktok/ads/callback", "st-1"));
    assert.equal(u.origin + u.pathname, "https://business-api.tiktok.com/portal/auth");
    assert.equal(u.searchParams.get("app_id"), "ads-app");
    assert.equal(u.searchParams.get("redirect_uri"), "https://app.test/api/tiktok/ads/callback");
    assert.equal(u.searchParams.get("state"), "st-1");
  });

  it("đổi auth_code lấy token dài hạn (JSON body), lấy tên tài khoản, lưu token", async () => {
    const r = await exchangeAdsCode("code-9");
    assert.deepEqual(r.accounts, [{ advertiser_id: "111", advertiser_name: "MK Ads" }]);
    const tok = calls.find((c) => c.url.pathname === "/open_api/v1.3/oauth2/access_token/")!;
    assert.equal(tok.method, "POST");
    assert.deepEqual(tok.body, { app_id: "ads-app", secret: "ads-secret", auth_code: "code-9" });
    const adv = calls.find((c) => c.url.pathname === "/open_api/v1.3/oauth2/advertiser/get/")!;
    assert.equal(adv.headers.get("access-token"), "ads-token");
    assert.equal(adsAccounts.length, 1);
    assert.equal(adsAccounts[0].access_token, "ads-token");
    assert.equal((await listAdsAccounts())[0].advertiser_name, "MK Ads");
  });

  it("báo cáo thường: tham số mảng mã hóa JSON, Access-Token, spend_real = spend × 1,10", async () => {
    adsAccounts = [{ advertiser_id: "111", advertiser_name: "MK Ads", access_token: "ads-token", updated_at: "x" }];
    const r = await basicReport({ start: "2026-11-01", end: "2026-11-29", byDay: true });
    const c = calls.find((x) => x.url.pathname === "/open_api/v1.3/report/integrated/get/")!;
    assert.equal(c.method, "GET");
    assert.equal(c.headers.get("access-token"), "ads-token");
    assert.equal(c.url.searchParams.get("advertiser_id"), "111");
    assert.equal(c.url.searchParams.get("report_type"), "BASIC");
    assert.equal(c.url.searchParams.get("data_level"), "AUCTION_CAMPAIGN");
    assert.deepEqual(JSON.parse(c.url.searchParams.get("dimensions")!), ["campaign_id", "stat_time_day"]);
    assert.ok(JSON.parse(c.url.searchParams.get("metrics")!).includes("spend"));
    assert.equal(r.rows.length, 1);
    assert.equal(r.hidden_zero_rows, 1);
    assert.equal(r.rows[0].day, "2026-11-29");
    assert.equal(r.rows[0].spend, 100000);
    assert.equal(r.rows[0].spend_real, 110000);
    assert.equal(r.total_spend_real, 110000);
  });

  it("theo ngày quá 30 ngày thì báo lỗi, không gọi TikTok", async () => {
    adsAccounts = [{ advertiser_id: "111", advertiser_name: "MK Ads", access_token: "ads-token", updated_at: "x" }];
    await assert.rejects(basicReport({ start: "2026-10-01", end: "2026-11-29", byDay: true }), /30 ngày/);
    assert.equal(calls.some((x) => x.url.host === "business-api.tiktok.com"), false);
  });

  it("GMV Max: store_ids, cost_real và roi_real tính trên chi phí thật", async () => {
    adsAccounts = [{ advertiser_id: "111", advertiser_name: "MK Ads", access_token: "ads-token", updated_at: "x" }];
    const r = await gmvMaxReport({ storeId: "7500", start: "2026-11-01", end: "2026-11-29" });
    const c = calls.find((x) => x.url.pathname === "/open_api/v1.3/gmv_max/report/get/")!;
    assert.deepEqual(JSON.parse(c.url.searchParams.get("store_ids")!), ["7500"]);
    assert.deepEqual(JSON.parse(c.url.searchParams.get("dimensions")!), ["campaign_id"]);
    const m = JSON.parse(c.url.searchParams.get("metrics")!);
    assert.ok(m.includes("campaign_name") && m.includes("operation_status"));
    assert.equal(r.rows.length, 1);
    assert.equal(r.hidden_zero_rows, 1);
    assert.equal(r.rows[0].name, "GMV Max áo polo");
    assert.equal(r.rows[0].status, "đang bật");
    assert.equal(r.total_cost_real, 220000);
    assert.equal(r.roi_real, 5);
    assert.equal(r.rows[0].roi_real, 5);
    const all = await gmvMaxReport({ storeId: "7500", start: "2026-11-01", end: "2026-11-29", includeZero: true });
    assert.equal(all.rows.length, 2);
  });

  it("chưa ủy quyền tài khoản nào thì chỉ vào /admin/tiktok", async () => {
    await assert.rejects(basicReport({ start: "2026-11-01", end: "2026-11-02" }), /admin\/tiktok/);
  });
});

describe("Trạm chuyển tiếp TikTok Ads (máy chủ ở Mumbai bị TikTok chặn)", () => {
  it("chữ ký HMAC đúng thì nhận, sai hoặc quá 60 giây thì từ chối", () => {
    const ts = String(Date.now());
    assert.equal(verifyRelay("abc", ts, relaySignature("abc", ts)), true);
    assert.equal(verifyRelay("abd", ts, relaySignature("abc", ts)), false);
    const old = String(Date.now() - 120_000);
    assert.equal(verifyRelay("abc", old, relaySignature("abc", old)), false);
  });

  it("chạy trên Vercel thì báo cáo đi qua /api/tiktok/ads/relay, kết quả như gọi thẳng", async () => {
    process.env.VERCEL = "1";
    process.env.APP_URL = "https://app.test";
    try {
      adsAccounts = [{ advertiser_id: "111", advertiser_name: "MK Ads", access_token: "ads-token", updated_at: "x" }];
      const r = await basicReport({ start: "2026-11-23", end: "2026-11-29" });
      assert.equal(r.total_spend_real, 110000);
      assert.ok(calls.some((c) => c.url.host === "app.test" && c.url.pathname === "/api/tiktok/ads/relay"));
      const tk = calls.find((c) => c.url.pathname === "/open_api/v1.3/report/integrated/get/")!;
      assert.equal(tk.headers.get("access-token"), "ads-token");
    } finally {
      delete process.env.VERCEL;
      delete process.env.APP_URL;
    }
  });

  it("trạm từ chối lệnh không ký", async () => {
    const res = await relayRoute.POST(new Request("https://app.test/api/tiktok/ads/relay", { method: "POST", body: "{}" }));
    assert.equal(res.status, 401);
  });

  it("TikTok trả trang HTML 403 thì báo lỗi có nội dung đọc được", async () => {
    process.env.TIKTOK_ADS_RELAY_URL = "https://blocked.test/relay";
    try {
      adsAccounts = [{ advertiser_id: "111", advertiser_name: "MK Ads", access_token: "ads-token", updated_at: "x" }];
      await assert.rejects(basicReport({ start: "2026-11-23", end: "2026-11-29" }), /403/);
    } finally {
      delete process.env.TIKTOK_ADS_RELAY_URL;
    }
  });
});

describe("GMV Max: gắn video với sản phẩm", () => {
  beforeEach(() => {
    adsAccounts = [{ advertiser_id: "111", advertiser_name: "MK Ads", access_token: "ads-token", updated_at: "x" }];
  });

  it("liệt kê video: lấy shop + BC, identity, rồi video gắn được với SPU", async () => {
    const r = await gmvMaxVideos({ spuId: "1729000000000000001" });
    assert.equal(r.store_id, "7500");
    assert.equal(r.videos.length, 2);
    assert.equal(r.videos[0].can_link, true);
    assert.equal(r.videos[0].already_this_product, false);
    const v = calls.find((c) => c.url.pathname === "/open_api/v1.3/gmv_max/video/get/")!;
    assert.equal(v.url.searchParams.get("store_authorized_bc_id"), "bc9");
    assert.equal(v.url.searchParams.get("custom_posts_eligible"), "true");
    assert.deepEqual(JSON.parse(v.url.searchParams.get("spu_id_list")!), ["1729000000000000001"]);
    assert.deepEqual(JSON.parse(v.url.searchParams.get("identity_list")!), [{ identity_id: "id1", identity_type: "TTS_TT", store_id: "7500" }]);
  });

  it("gắn video: POST đúng body, identity bỏ trường hiển thị", async () => {
    const r = await gmvMaxLinkVideo({ itemId: "7400000000000000001", spuId: "1729000000000000001" });
    assert.match(r.result, /Đã gắn/);
    const c = calls.find((x) => x.url.pathname === "/open_api/v1.3/gmv_max/creation/custom_anchor_video_list/create/")!;
    assert.equal(c.method, "POST");
    assert.deepEqual(c.body, {
      advertiser_id: "111",
      store_id: "7500",
      store_authorized_bc_id: "bc9",
      custom_anchor_video_list: [{ item_id: "7400000000000000001", identity_info: { identity_id: "id1", identity_type: "TTS_TT", store_id: "7500" }, spu_id_list: ["1729000000000000001"] }],
    });
  });

  it("video không cho đổi liên kết thì báo lỗi, không gửi lệnh gắn", async () => {
    await assert.rejects(gmvMaxLinkVideo({ itemId: "7400000000000000002", spuId: "1729000000000000001" }), /can_change_anchor/);
    assert.equal(calls.some((x) => x.url.pathname.endsWith("/custom_anchor_video_list/create/")), false);
  });

  it("video mới không có trong danh sách lọc theo SPU thì tìm lại theo mã video rồi gắn", async () => {
    const r = await gmvMaxLinkVideo({ itemId: "7400000000000000009", spuId: "1729000000000000001" });
    assert.match(r.result, /Đã gắn/);
    const gets = calls.filter((c) => c.url.pathname === "/open_api/v1.3/gmv_max/video/get/");
    assert.equal(gets.length, 2);
    assert.equal(gets[1].url.searchParams.get("spu_id_list"), null);
    const c = calls.find((x) => x.url.pathname.endsWith("/custom_anchor_video_list/create/"))!;
    assert.equal((c.body as { custom_anchor_video_list: { item_id: string }[] }).custom_anchor_video_list[0].item_id, "7400000000000000009");
  });

  it("video không có trong danh sách thì báo lỗi", async () => {
    await assert.rejects(gmvMaxLinkVideo({ itemId: "7499999999999999999", spuId: "1729000000000000001" }), /Không thấy video/);
  });
});

describe("Đối chiếu lợi nhuận QC TikTok theo mã", () => {
  it("đọc mã hàng từ tên sản phẩm", () => {
    assert.equal(codeFromTitle("Áo Polo Dài Tay Bé Trai Magickids ADT25002 – Phong Cách"), "ADT25002");
    assert.equal(codeFromTitle("set bd24066 bé trai"), "BD24066");
    assert.equal(codeFromTitle("Không có mã"), null);
  });

  it("gắn nhãn theo luật 7% và số đơn", () => {
    const o = { maxCostRatio: 0.07, minOrders: 5 };
    assert.equal(labelOf({ orders: 6, cost_real: 100, gmv: 2000, profit: 500 }, o), "tách riêng để scale");
    assert.equal(labelOf({ orders: 6, cost_real: 300, gmv: 2000, profit: 100 }, o), "giữ ở camp tổng");
    assert.equal(labelOf({ orders: 0, cost_real: 50, gmv: 0, profit: null }, o), "nên bỏ");
    assert.equal(labelOf({ orders: 8, cost_real: 100, gmv: 2000, profit: -10 }, o), "nên bỏ");
    assert.equal(labelOf({ orders: 2, cost_real: 50, gmv: 2000, profit: 10 }, o), "chưa đủ số");
  });

  it("bảng: lọc sản phẩm theo chiến dịch có chi, giá vốn từ mk_product_profit, nhãn đúng", async () => {
    adsAccounts = [{ advertiser_id: "111", advertiser_name: "MK Ads", access_token: "ads-token", updated_at: "x" }];
    shopAccounts = [{ open_id: "s1", user_type: 0, seller_name: "MK", shops: [{ id: "7500", name: "MK", region: "VN", cipher: "cip" }], access_token: "shop-token", refresh_token: "r", access_expire_at: Date.now() + 3_600_000, updated_at: "x" }];
    const r = await adsProfit({ start: "2026-11-23", end: "2026-11-29", storeId: "7500" });
    shopAccounts = [];
    const prod = calls.find((c) => c.url.pathname === "/open_api/v1.3/gmv_max/report/get/" && (c.url.searchParams.get("dimensions") ?? "").includes("item_group_id"))!;
    assert.deepEqual(JSON.parse(prod.url.searchParams.get("filtering")!), { campaign_ids: ["g1"] });
    const a = r.rows.find((x) => x.ma === "ADT25002")!;
    // phí sàn theo sao kê, cộng theo dấu: (300.000 − 60.000) / (1.000.000 − 200.000) = 30%
    assert.equal(r.phi_san.ti_le, "30.0%");
    // chi thật 110.000; GMV 2.790.000 → tiền về 1.953.000; giá bán TB 279.000 → 10 cái × 61.000 = 610.000
    assert.equal(a.chi_qc_that, 110000);
    assert.equal(a.so_cai_uoc, 10);
    assert.equal(a.gia_von, 610000);
    assert.equal(a.lai_sau_qc, 1953000 - 610000 - 110000);
    assert.equal(a.de_xuat, "tách riêng để scale");
    const b = r.rows.find((x) => x.ma === "BD99999")!;
    assert.equal(b.de_xuat, "nên bỏ");
    assert.match(r.phi_san.nguon, /sao kê/);
  });
});
