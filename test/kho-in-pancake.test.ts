import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { pancakePrint, setPancakeRetryDelays } from "../src/lib/kho";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.KHO_PANCAKE_LABEL_ID;
});

describe("pancakePrint: file in đơn theo mẫu in Pancake", () => {
  it("giữ thứ tự đơn, báo đơn lỗi, không lộ api_key, gửi label_id khi có", async () => {
    process.env.PANCAKE_API_KEY = "khoa-thu";
    process.env.KHO_PANCAKE_LABEL_ID = "123";
    setPancakeRetryDelays([0]);
    const seen: string[] = [];
    globalThis.fetch = (async (url: string) => {
      seen.push(String(url));
      const id = String(url).match(/orders\/([^/]+)\/print/)![1];
      if (id === "B2") return new Response("not found", { status: 404 });
      if (id === "C3") return new Response("<html>lỗi</html>", { status: 200 });
      return new Response(Buffer.from(`%PDF-1.4 ${id}`), { status: 200 });
    }) as typeof fetch;
    const r = await pancakePrint(["A1", "B2", "C3", "D4"]);
    assert.deepEqual(r.files.map((f) => f.id), ["A1", "D4"]);
    assert.equal(Buffer.from(r.files[0].pdf, "base64").toString("latin1"), "%PDF-1.4 A1");
    assert.deepEqual(r.failed.map((f) => f.id).sort(), ["B2", "C3"]);
    for (const f of r.failed) assert.ok(!f.reason.includes("khoa-thu"));
    assert.ok(seen.every((u) => u.includes("label_id=123")));
  });
});
