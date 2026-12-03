import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { banGhi, dung, so, tuDo } from "../src/lib/zod-nhan";

const sh = z.object({
  shop_id: so().int().optional(),
  page_size: so().int().min(1).max(100).default(50),
  by_day: dung().default(false),
  params: banGhi().default({}),
  body: tuDo().optional(),
});

test("nhận số, true/false, object dạng chữ (phiên có mô tả công cụ rỗng)", () => {
  const r = sh.parse({ shop_id: "92907330", page_size: "20", by_day: "false", params: '{"item_id_list":[1]}', body: '{"a":1}' });
  assert.deepEqual(r, { shop_id: 92907330, page_size: 20, by_day: false, params: { item_id_list: [1] }, body: { a: 1 } });
});

test("dạng chuẩn vẫn như cũ, thiếu thì lấy mặc định", () => {
  assert.deepEqual(sh.parse({ shop_id: 1, by_day: true, params: { a: 1 } }), { shop_id: 1, page_size: 50, by_day: true, params: { a: 1 } });
  assert.deepEqual(sh.parse({}), { page_size: 50, by_day: false, params: {} });
});

test("giá trị sai vẫn bị từ chối", () => {
  assert.throws(() => sh.parse({ shop_id: "abc" }));
  assert.throws(() => sh.parse({ params: "khong phai json" }));
  assert.throws(() => sh.parse({ by_day: "co" }));
});

test("mô tả gửi client giữ kiểu integer/boolean/object", () => {
  const j = z.toJSONSchema(sh, { io: "input" }) as any;
  assert.equal(j.properties.shop_id.type, "integer");
  assert.equal(j.properties.by_day.type, "boolean");
  assert.equal(j.properties.params.type, "object");
});
