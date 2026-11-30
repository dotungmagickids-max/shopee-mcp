import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tinhChuaLen } from "../src/lib/hoan-pancake";

// Mã giả.
const tu = Date.parse("2026-11-29T00:00:00+07:00");
const e = (id: string, sku: string, qty: number, at: number, kind: "nhap" | "bo" = "nhap") => ({ id, sku, code: sku, qty, kind, note: "", at, may: "m" });
describe("hàng hoàn chưa lên Pancake", () => {
  it("chỉ tính lượt nhập từ mốc, chưa đánh dấu; bỏ lượt không nhập; lượt hủy trừ đi; mã tổng ≤ 0 bỏ", () => {
    const ds = [
      e("may-a-000001", "AB12345DO150", 2, tu + 1000),
      e("may-a-000002", "AB12345DO150", 1, tu - 1000),
      e("may-a-000003", "AB12345DO160", 3, tu + 2000),
      e("may-a-000004", "AB12345DO160", 1, tu + 3000, "bo"),
      e("may-a-000005", "AB12345DO170", 1, tu + 4000),
      e("may-a-000006", "AB12345DO170", -1, tu + 5000),
      e("may-a-000007", "AB12345DO180", 4, tu + 6000),
    ];
    const kq = tinhChuaLen(ds, new Set(["may-a-000007"]), tu);
    assert.deepEqual(kq.theoSku, { AB12345DO150: 2, AB12345DO160: 3 });
    assert.equal(kq.rows.length, 4);
  });
});
