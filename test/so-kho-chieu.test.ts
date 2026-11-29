import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gonTon, khoaChup, lechHienTai, soChieu } from "../src/lib/so-kho-chieu";

// Số giả, mã giả.
describe("so chiếu sổ kho với Pancake", () => {
  it("khóa lần chụp theo giờ Việt Nam, đến phút", () => {
    assert.equal(khoaChup(Date.parse("2026-11-30T16:30:45Z")), "2026-11-30T23:30");
  });

  it("bảng tồn gọn: chuẩn hóa mã, bỏ số 0 và số hỏng, giữ số âm", () => {
    assert.deepEqual(gonTon([["aa11111do120", 5], ["AA11111DO130", 0], ["AA11111DO140", -2], ["AA11111DO150", NaN as any]]), { AA11111DO120: 5, AA11111DO140: -2 });
  });

  it("chênh = sổ đổi − Pancake đổi; bỏ kiểm kê, cách ly, mã TEST; chỉ trả mã lệch", () => {
    const pkA = (s: string) => ({ A1: 10, B1: 4, C1: 7 } as Record<string, number>)[s] ?? 0;
    const pkB = { A1: 7, B1: 4, C1: 5, D1: 3 };
    const dong = [
      { sku: "A1", so_luong: -3, loai: "xuat_dong" },   // khớp: sổ −3, Pancake −3
      { sku: "B1", so_luong: -2, loai: "xuat_dong" },   // sổ trừ, Pancake không trừ → chênh −2
      { sku: "B1", so_luong: 5, loai: "kiem_ke" },      // không tính
      { sku: "C1", so_luong: 1, loai: "nhap_hoan" },    // sổ +1, Pancake −2 → chênh +3
      { sku: "C1", so_luong: -1, loai: "cach_ly" },     // không tính
      { sku: "TEST1", so_luong: -1, loai: "xuat_dong" },
    ];
    const ma = new Map([["B1", { kiem: "da_chuan_hoa", ton: 9 }]]);
    const r = soChieu(pkA, pkB, dong, ma, ["A1", "B1", "C1"]);
    assert.equal(r.so_ma, 4);
    assert.deepEqual(r.rows.map((x) => [x.sku, x.so_doi, x.pk_doi, x.chenh]), [["C1", 1, -2, 3], ["D1", 0, 3, -3], ["B1", -2, 0, -2]].sort((a, b) => Math.abs(b[3] as number) - Math.abs(a[3] as number) || String(a[0]).localeCompare(String(b[0]))));
    const b1 = r.rows.find((x) => x.sku === "B1")!;
    assert.equal(b1.kiem, "da_chuan_hoa");
    assert.equal(b1.so_nay, 9);
    assert.equal(b1.xuat, -2);
  });

  it("mã có tồn lúc trước, về 0 lúc sau mà sổ không đổi vẫn bị bắt; mã không có số lúc trước thì bỏ qua", () => {
    const pkA = (s: string) => (s === "K1" ? null : s === "E1" ? 6 : 0);
    const r = soChieu(pkA, {}, [{ sku: "K1", so_luong: -1, loai: "xuat_dong" }], new Map(), ["E1", "K1"]);
    assert.deepEqual(r.rows.map((x) => [x.sku, x.chenh]), [["E1", 6]]);
    assert.equal(r.khong_so, 1);
  });

  it("lệch hiện tại chỉ xét mã đã kiểm chuẩn có tồn sổ", () => {
    const ma = new Map([
      ["A1", { kiem: "da_chuan_hoa", ton: 5 }],
      ["B1", { kiem: "da_chuan_hoa", ton: 3 }],
      ["C1", { kiem: "chua_kiem", ton: 9 }],
      ["D1", { kiem: "da_chuan_hoa", ton: null }],
    ]);
    assert.deepEqual(lechHienTai(ma, { A1: 5, B1: 1, C1: 2 }), [{ sku: "B1", so: 3, pk: 1, chenh: 2 }]);
  });
});
