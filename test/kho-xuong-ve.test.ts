import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tinhKiemVe, type PhieuVe } from "../src/lib/kho-xuong-ve";

// Mã giả, số giả.
const phieu: PhieuVe = {
  id: 9,
  ngay: "2026-11-30",
  ma_hang: "AB12345",
  lo: "L1",
  so_phieu_xuong: null,
  nguoi_ky: null,
  so_phieu_pancake: null,
  trang_thai: "cho_kiem",
  dong: [
    { mau: "Xanh than", size: "140", sku: "AB12345XANHTHAN140", xuong_giao: 10, kho_dem: null },
    { mau: "Đỏ", size: "150", sku: "AB12345DO150", xuong_giao: 5, kho_dem: null },
    { mau: "Đỏ", size: "160", sku: "AB12345DO160", xuong_giao: 3, kho_dem: null },
  ],
};

describe("kiểm hàng xưởng về", () => {
  it("cộng lượt quét theo dòng, lượt hủy trừ đi, dòng không quét đếm 0, tính lệch với số xưởng giao", () => {
    const kq = tinhKiemVe(phieu, [
      { sku: "ab12345xanhthan140", qty: 1 },
      { sku: "AB12345XANHTHAN140", qty: 8 },
      { sku: "AB12345DO150", qty: 6 },
      { sku: "AB12345DO150", qty: -1 },
    ]);
    assert.deepEqual(kq.dong.map((d) => [d.sku, d.dem, d.lech]), [["AB12345XANHTHAN140", 9, -1], ["AB12345DO150", 5, 0], ["AB12345DO160", 0, -3]]);
    assert.equal(kq.tong_giao, 18);
    assert.equal(kq.tong_dem, 14);
    assert.deepEqual(kq.ngoai, []);
  });

  it("mã ngoài phiếu nằm riêng; gán vào dòng thì được cộng; đổi mã vạch sang mã phân loại", () => {
    const luot = [{ sku: "AB12345XANHDAM140", qty: 2 }, { sku: "1111-01", qty: 3 }];
    const doi = (s: string) => (s === "1111-01" ? "AB12345DO160" : s);
    const a = tinhKiemVe(phieu, luot, {}, doi);
    assert.deepEqual(a.ngoai, [{ sku: "AB12345XANHDAM140", qty: 2 }]);
    assert.equal(a.dong.find((d) => d.size === "160")!.dem, 3);
    const b = tinhKiemVe(phieu, luot, { AB12345XANHDAM140: "Xanh than|140" }, doi);
    assert.deepEqual(b.ngoai, []);
    assert.equal(b.dong[0].dem, 2);
  });

  it("mã ngoài phiếu quét rồi hủy hết thì không còn trong danh sách ngoài phiếu", () => {
    assert.deepEqual(tinhKiemVe(phieu, [{ sku: "ZZ99999X1", qty: 1 }, { sku: "ZZ99999X1", qty: -1 }]).ngoai, []);
  });
});

import { lamSachPhieuKho } from "../src/lib/phieu-kho-sach";
describe("làm sạch phiếu xưởng gửi kho (AI đọc ảnh)", () => {
  it("mã viết hoa liền, lô dạng L1, size chỉ số, bỏ ô trống, gộp dòng trùng", () => {
    const p = lamSachPhieuKho({
      ngay: "2026-11-27",
      so_phieu: "",
      ghi_chu: "",
      dong: [
        { ma_hang: "ab 26001", lo: "Lô 1", mau: "Đỏ", size: "SIZE 160", so: "14" },
        { ma_hang: "AB26001", lo: "L1", mau: "đỏ", size: "160", so: "1" },
        { ma_hang: "AB26001", lo: "LÔ 2", mau: "Xanh than", size: "130", so: "1.1" },
        { ma_hang: "CD26001", lo: "", mau: "Đen", size: "150", so: "" },
        { ma_hang: "", lo: "", mau: "Đen", size: "150", so: "5" },
      ],
    });
    assert.deepEqual(p.dong, [
      { ma: "AB26001", lo: "L1", mau: "Đỏ", size: "160", so: 15 },
      { ma: "AB26001", lo: "L2", mau: "Xanh than", size: "130", so: 11 },
    ]);
    assert.equal(p.ngay, "2026-11-27");
  });
});
