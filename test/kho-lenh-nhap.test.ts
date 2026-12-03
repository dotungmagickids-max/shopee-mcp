import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lapLenhNhap, type BienThe } from "../src/lib/kho-lenh-nhap";
import type { PhieuVe } from "../src/lib/kho-xuong-ve";

// Mã giả, số giả.
const goc: PhieuVe = {
  id: 77,
  ngay: "2026-12-03",
  ma_hang: "AB12345",
  lo: "L1",
  so_phieu_xuong: null,
  nguoi_ky: "Kho A",
  so_phieu_pancake: null,
  trang_thai: "da_chot",
  dong: [
    { mau: "Đỏ", size: "150", sku: "AB12345DO150", xuong_giao: 10, kho_dem: 9 },
    { mau: "Đỏ", size: "160", sku: "AB12345DO160", xuong_giao: 5, kho_dem: 5 },
    { mau: "Xanh", size: "150", sku: "AB12345XANH150", xuong_giao: 3, kho_dem: null },
  ],
};
const bt = new Map<string, BienThe>([
  ["AB12345DO150", { variation_id: "v1", gia_nhap: 60000, kho_id: "k1" }],
  ["AB12345DO160", { variation_id: "v2", gia_nhap: 61000, kho_id: "k1" }],
]);
const du = new Map([["AB12345DO150", 9], ["AB12345DO160", 5]]);

describe("lệnh nhập cả 2 bên", () => {
  it("đã chốt, sổ kho đủ, chưa có phiếu Pancake: soạn phiếu theo số kho đếm, có dấu chống trùng", () => {
    const k = lapLenhNhap(goc, du, bt, null);
    assert.equal(k.so_kho.trang_thai, "da_cong_du");
    assert.equal(k.tong_kho_dem, 14);
    assert.equal(k.pancake.trang_thai, "can_tao");
    const l = k.pancake.lenh_pos_purchase_write as any;
    assert.deepEqual(l.purchase.items.map((x: any) => [x.variation_id, x.quantity, x.imported_price]), [["v1", 9, 60000], ["v2", 5, 61000]]);
    assert.equal(l.purchase.warehouse_id, "k1");
    assert.match(l.purchase.note, /\[hang-ve:77\]$/);
    assert.match(l.purchase.note, /Đỏ 150:9, 160:5/);
    assert.equal(k.pancake.tong_tien_nhap, 9 * 60000 + 5 * 61000);
  });

  it("đã có số phiếu Pancake hoặc Pancake có phiếu mang dấu: không soạn phiếu mới", () => {
    assert.equal(lapLenhNhap({ ...goc, so_phieu_pancake: "24846" }, du, bt, null).pancake.trang_thai, "da_nhap");
    const t = lapLenhNhap(goc, du, bt, { display_id: "24850", ngay: "2026-12-03", ghi_chu: "… [hang-ve:77]" });
    assert.equal(t.pancake.trang_thai, "nghi_trung");
    assert.equal((t.pancake as any).lenh_pos_purchase_write, undefined);
  });

  it("chưa ký nhận: sổ kho chưa cộng, Pancake chờ chốt", () => {
    const k = lapLenhNhap({ ...goc, nguoi_ky: null, trang_thai: "cho_kiem" }, new Map(), bt, null);
    assert.equal(k.so_kho.trang_thai, "chua_chot");
    assert.equal(k.pancake.trang_thai, "cho_chot");
  });

  it("sổ kho lệch số kho đếm thì báo; thiếu mã hoặc giá trên Pancake thì không soạn phiếu", () => {
    assert.equal(lapLenhNhap(goc, new Map([["AB12345DO150", 9]]), bt, null).so_kho.trang_thai, "dang_lech");
    const thieu = lapLenhNhap(goc, du, new Map([["AB12345DO150", bt.get("AB12345DO150")!]]), null);
    assert.equal(thieu.pancake.trang_thai, "thieu_thong_tin");
    assert.deepEqual((thieu.pancake as any).thieu_ma_tren_pancake, ["AB12345DO160"]);
    const khongGia = lapLenhNhap(goc, du, new Map([...bt, ["AB12345DO160", { variation_id: "v2", gia_nhap: null, kho_id: "k1" }]]), null);
    assert.deepEqual((khongGia.pancake as any).thieu_gia_nhap, ["AB12345DO160"]);
  });
});
