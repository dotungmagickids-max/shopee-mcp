/** Lượt kiểm trang Viettel Post ghi vào mục "giao có vấn đề" (action kiemvtp, anh Tùng 04/12/2026). Supabase, Pancake giả ở tầng fetch. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { vtpTrangPush } from "../src/lib/kho";

process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
process.env.PANCAKE_API_KEY = "pk-test";

const docs = new Map<string, any>(); // giao-vtp: khoa → du_lieu
let meta: any = { ngay: "2026-12-03", at: 1, n: 1 };
const metaWrites: any[] = [];
const pancakeSearch: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const method = (init.method ?? "GET").toUpperCase();
  const q = url.searchParams;
  if (url.hostname === "supabase.test") {
    const path = url.pathname.replace("/rest/v1/", "");
    if (path === "kho_ghi_chu" && method === "GET") {
      if (q.get("pham_vi") === "eq.giao-vtp") return json([...docs].map(([khoa, du_lieu]) => ({ khoa, du_lieu })));
      if (q.get("pham_vi") === "eq.giao-vtp-meta") return json(meta ? { du_lieu: meta } : null);
      return json([]);
    }
    if (path === "kho_ghi_chu" && method === "POST") {
      const b = JSON.parse(String(init.body));
      for (const r of Array.isArray(b) ? b : [b]) {
        if (r.pham_vi === "giao-vtp") docs.set(r.khoa, r.du_lieu);
        if (r.pham_vi === "giao-vtp-meta") metaWrites.push(r.du_lieu);
      }
      return new Response(null, { status: 201 });
    }
    return json([]);
  }
  // Pancake: tra đơn theo mã PKE
  const s = q.get("search") ?? "";
  pancakeSearch.push(s);
  if (s === "PKE100100") return json({ data: [{ id: 777, status: 2, order_sources_name: "Facebook", partner: { extend_code: "PKE100100" }, items: [] }] });
  return json({ data: [] });
}) as typeof fetch;

describe("vtpTrangPush (kiemvtp)", () => {
  it("thêm đơn mới, cập nhật đơn cũ, giữ kết quả cũ, không đổi ngày báo cáo mail", async () => {
    docs.clear();
    metaWrites.length = 0;
    pancakeSearch.length = 0;
    docs.set("PKE200200", { status: "Chờ phát lại", reason: "Hẹn ngày", ngay: "2026-12-02", first: 5, id: "888", channel: "Facebook", items: [{ sku: "A1", name: "a", detail: "", quantity: 1 }] });
    docs.set("PKE300300", { status: "Chờ phát lại", reason: "x", ngay: "2026-12-03", first: 6 }); // không có trong lượt này: giữ nguyên

    const r = await vtpTrangPush(
      [
        { ma: "pke100100", status: "Lấy không thành công", reason: "Shop chưa chuẩn bị hàng" },
        { ma: "PKE200200", status: "Giao không thành công", reason: "Khách hẹn lại" },
        { ma: "khong-phai-ma", status: "x", reason: "y" },
      ],
      1_000
    );
    assert.deepEqual(r, { saved: 2, moi: 1, matched: 2, notFound: [] });

    const moi = docs.get("PKE100100");
    assert.equal(moi.status, "Lấy không thành công");
    assert.equal(moi.ngay, "2026-12-03"); // gắn ngày báo cáo mới nhất → hiện là đang mở
    assert.equal(moi.id, "777"); // số đơn Pancake tự tra
    assert.equal(moi.kiem, 1_000);
    assert.equal(moi.nguon, "trang");
    assert.equal(moi.first, 1_000);

    const cu = docs.get("PKE200200");
    assert.equal(cu.status, "Giao không thành công");
    assert.equal(cu.reason, "Khách hẹn lại");
    assert.equal(cu.ngay, "2026-12-03");
    assert.equal(cu.first, 5); // giữ ngày thấy đầu
    assert.equal(cu.id, "888");
    assert.equal(cu.items.length, 1);
    assert.equal(cu.nguon, undefined); // đơn từ mail giữ nguồn mail
    assert.equal(cu.kiem, 1_000);

    assert.equal(docs.get("PKE300300").status, "Chờ phát lại");
    assert.deepEqual(metaWrites, []); // không đổi ngày báo cáo mail
    assert.deepEqual(pancakeSearch, ["PKE100100"]); // đơn đã có số Pancake thì không tra lại
  });

  it("chưa có báo cáo mail nào thì lấy ngày hôm nay và ghi ngày đó", async () => {
    docs.clear();
    metaWrites.length = 0;
    meta = null;
    const r = await vtpTrangPush([{ ma: "PKE900900", status: "Chờ phát lại", reason: "" }], Date.parse("2026-12-04T01:00:00Z"));
    assert.equal(r.moi, 1);
    assert.deepEqual(r.notFound, ["PKE900900"]);
    assert.equal(docs.get("PKE900900").ngay, "2026-12-04");
    assert.equal(metaWrites[0].ngay, "2026-12-04");
    meta = { ngay: "2026-12-03", at: 1, n: 1 };
  });
});
