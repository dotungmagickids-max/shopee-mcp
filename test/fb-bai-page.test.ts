/** mk_fb_bai_page: dò chỉ số Meta còn trả, page chưa gán quyền báo riêng, không lộ token. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { pagePostStats } from "../src/lib/facebook/meta";

const realFetch = globalThis.fetch;
const calls: string[] = [];

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  process.env.META_SYSTEM_TOKEN = "EAAsystemtoken1234567890";
  delete process.env.META_APP_SECRET;
  calls.length = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    calls.push(u.pathname + "?" + u.searchParams.get("metric"));
    const path = u.pathname.replace(/^\/v[\d.]+\//, "");
    if (path === "111") return reply({ name: "Magic Kids", access_token: "EAApagetoken1234567890" });
    if (path === "222") return reply({ name: "Khác" });
    if (path === "111/published_posts")
      return reply({
        data: [
          { id: "111_1", created_time: "2026-12-07T03:00:00+0000", status_type: "added_photos", message: "Áo nỉ", reactions: { summary: { total_count: 12 } }, comments: { summary: { total_count: 3 } }, shares: { count: 2 } },
          { id: "111_2", created_time: "2026-12-06T03:00:00+0000", status_type: "added_video", reactions: { summary: { total_count: 0 } }, comments: { summary: { total_count: 0 } } },
        ],
      });
    if (path.endsWith("/insights")) {
      const m = u.searchParams.get("metric") ?? "";
      const ok = ["post_media_view", "post_clicks"];
      if (!m.split(",").every((x) => ok.includes(x)))
        return reply({ error: { message: `(#100) The value must be a valid insights metric EAAleaked1234567890`, code: 100 } }, 400);
      return reply({ data: m.split(",").map((name) => ({ name, values: [{ value: name === "post_media_view" ? 540 : 7 }] })) });
    }
    return reply({ error: { message: "not found", code: 803 } }, 404);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("pagePostStats", () => {
  it("chỉ hỏi các chỉ số Meta còn trả, kèm cảm xúc/bình luận/chia sẻ", async () => {
    const r = await pagePostStats("111", 7);
    assert.equal(r.doc_duoc, true);
    assert.equal(r.page_name, "Magic Kids");
    assert.deepEqual(r.chi_so_meta_con_tra, ["post_media_view", "post_clicks"]);
    assert.ok(r.chi_so_bi_tu_choi.post_impressions_unique);
    assert.ok(!JSON.stringify(r).includes("EAAleaked"), "không lộ token trong lỗi");
    assert.equal(r.bai.length, 2);
    assert.deepEqual(r.bai[0], {
      id: "111_1", created_time: "2026-12-07T03:00:00+0000", kind: "added_photos", permalink: null, message: "Áo nỉ",
      reactions: 12, comments: 3, shares: 2, insights: { post_media_view: 540, post_clicks: 7 },
    });
    assert.equal(r.bai[1].shares, null);
  });

  it("page chưa gán cho token hệ thống thì báo lỗi, không đọc bài", async () => {
    const r = await pagePostStats("222", 7);
    assert.equal(r.doc_duoc, false);
    assert.match(r.loi ?? "", /chưa được gán quyền/);
    assert.ok(!calls.some((c) => c.startsWith("/v") && c.includes("222/published_posts")));
  });
});
