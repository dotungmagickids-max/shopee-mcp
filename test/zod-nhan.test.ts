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

import { deTinhShape, nhanThamSoDangChu } from "../src/lib/zod-nhan";

test("deTinhShape: mảng, số, true/false dạng chữ (lỗi mk_kho_ghi_doi 04/12)", () => {
  const shape = deTinhShape({
    ma_don: z.string().min(4),
    doi: z.array(z.object({ tu: z.string(), sang: z.string(), so_luong: z.number().int().default(1) })),
    xem: z.boolean().default(false),
    so: z.number().int().optional(),
  }) as Record<string, z.ZodType>;
  const sh = z.object(shape);
  const r = sh.parse({ ma_don: "261126AVT1J5UK", doi: '[{"tu":"A1","sang":"B1"}]', xem: "true", so: "3" });
  assert.deepEqual(r, { ma_don: "261126AVT1J5UK", doi: [{ tu: "A1", sang: "B1", so_luong: 1 }], xem: true, so: 3 });
  // chuỗi số mà kiểu gốc là chuỗi thì giữ nguyên chuỗi
  assert.equal(sh.parse({ ma_don: "12345", doi: [] }).ma_don, "12345");
  assert.throws(() => sh.parse({ ma_don: "261126AVT1J5UK", doi: "khong phai json" }));
  const j = z.toJSONSchema(sh, { io: "input" }) as any;
  assert.equal(j.properties.doi.type, "array");
  assert.deepEqual(j.required, ["ma_don", "doi"]);
});

test("nhanThamSoDangChu bọc inputSchema của mọi công cụ đăng ký", () => {
  const seen: any[] = [];
  const server = nhanThamSoDangChu({ registerTool: (name: string, def: any, _cb?: unknown) => seen.push([name, def]) });
  server.registerTool("x", { inputSchema: { n: z.number() } }, () => null);
  server.registerTool("y", { description: "không có tham số" }, () => null);
  assert.equal((z.object(seen[0][1].inputSchema) as any).parse({ n: "7" }).n, 7);
  assert.equal(seen[1][1].inputSchema, undefined);
});
