import { test } from "node:test";
import assert from "node:assert/strict";
import { maTuSoHoan, tinhDoiSoat, type DonShopee } from "../src/lib/doi-soat-don";

const NOW = Date.parse("2026-12-08T10:00:00+07:00");
const ngay = (d: number) => new Date(NOW - d * 86400_000).toISOString();
const d = (sn: string, st: string, lay?: number, tien = 100000): DonShopee => ({ order_sn: sn, shop_id: 1, order_status: st, total_amount: tien, pickup_done_time: lay ? Math.floor((NOW - lay * 86400_000) / 1000) : null });

test("xếp chặng theo trạng thái Shopee, sổ hoàn và sổ hủy", () => {
  const vids = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].map((m, i) => ({ ma_don: m.toLowerCase(), bat_dau: ngay(i + 1) }));
  const don = [d("A", "READY_TO_SHIP"), d("B", "SHIPPED", 1), d("C", "TO_CONFIRM_RECEIVE", 2), d("D", "COMPLETED", 3), d("E", "COMPLETED", 4), d("F", "TO_RETURN", 4), d("G", "TO_RETURN", 5), d("H", "CANCELLED"), d("I", "CANCELLED")];
  const tien = [{ order_sn: "D", escrow_amount: 85000, refund_amount: 0 }];
  const r = tinhDoiSoat(vids, don, tien, new Set(["G"]), new Set(["I"]), NOW);
  const c = Object.fromEntries(r.map((x) => [x.ma_don, x.chang]));
  assert.deepEqual(c, { A: "cho_lay", B: "dang_giao", C: "cho_tien", D: "da_nhan_tien", E: "cho_tien", F: "dang_hoan", G: "hoan_ve_kho", H: "huy_chua_lay", I: "huy_lay_lai", J: "chua_co_so" });
  const dd = r.find((x) => x.ma_don === "D")!;
  assert.equal(dd.tien_ve, 85000);
  assert.equal(dd.ngay_tu_dong, 4);
  assert.equal(dd.ngay_tu_lay, 3);
});

test("đóng lại nhiều lần thì tính lần đóng đầu", () => {
  const r = tinhDoiSoat([{ ma_don: "X", bat_dau: ngay(1) }, { ma_don: "X", bat_dau: ngay(3) }], [d("X", "READY_TO_SHIP")], [], new Set(), new Set(), NOW);
  assert.equal(r.length, 1);
  assert.equal(r[0].ngay_tu_dong, 3);
});

test("mã kiện hoàn đã về lấy từ sổ hoàn (chỉ kiện có tình trạng)", () => {
  const s = maTuSoHoan({ "R:1": { state: "dung", code: "abc" }, "Q:2": { state: "khongvideo", code: "XYZ", codes: ["SPX1"] }, "R:3": { code: "CHUA" } });
  assert.deepEqual([...s].sort(), ["ABC", "SPX1", "XYZ"]);
});

test("gồm cả đơn chưa đóng và đơn đã đi mà không có video; bỏ đơn chưa thanh toán, hủy khi chưa đóng, đặt trước ngày tính", () => {
  const tao = (d: number) => Math.floor((NOW - d * 86400_000) / 1000);
  const don: DonShopee[] = [
    { ...d("M1", "READY_TO_SHIP"), create_time: tao(1) },
    { ...d("M2", "SHIPPED", 1), create_time: tao(3) },
    { ...d("M3", "UNPAID"), create_time: tao(1) },
    { ...d("M4", "CANCELLED"), create_time: tao(1) },
    { ...d("M5", "READY_TO_SHIP"), create_time: tao(20) },
  ];
  const r = tinhDoiSoat([], don, [], new Set(), new Set(), NOW, NOW - 10 * 86400_000);
  const c = Object.fromEntries(r.map((x) => [x.ma_don, [x.chang, x.khong_video, x.ngay_tu_dong]]));
  assert.deepEqual(c, { M1: ["chua_dong", false, 1], M2: ["dang_giao", true, 3] });
});
