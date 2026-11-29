import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanNhapQuet } from "../src/lib/so-kho";

// Mã giả, người giả.
const luc = Date.parse("2026-11-30T03:00:00Z");
describe("Nhập hàng quét mã", () => {
  it("lượt nhập hợp lệ thành dòng sổ điều chỉnh có lý do và người", () => {
    const r = cleanNhapQuet({ id: "nq-abc123", sku: "ab12345do150", so_luong: 3, ly_do: "muon", ghi_chu: "trả mẫu chụp", luc, may: "dt" }, "Nhân viên A", luc);
    assert.deepEqual(r, {
      id: "quet:nq-abc123",
      luc: new Date(luc).toISOString(),
      sku: "AB12345DO150",
      so_luong: 3,
      loai: "dieu_chinh",
      nguon: "xac_nhan_tay",
      chung_tu: "nhap-quet:muon",
      video: null,
      may: "dt",
      nguoi: "Nhân viên A",
      ghi_chu: "Hàng mượn trả về: trả mẫu chụp",
    });
  });
  it("hủy lượt phải là số âm, nhập phải là số dương; lý do lạ, mã hỏng bị từ chối", () => {
    assert.equal(typeof cleanNhapQuet({ id: "nq-abc124", sku: "AB12345DO150", so_luong: -3, ly_do: "huy", luc }, "A", luc), "object");
    assert.equal(cleanNhapQuet({ id: "nq-abc125", sku: "AB12345DO150", so_luong: -3, ly_do: "muon", luc }, "A", luc), "nhập phải là số dương");
    assert.equal(cleanNhapQuet({ id: "nq-abc126", sku: "AB12345DO150", so_luong: 3, ly_do: "huy", luc }, "A", luc), "hủy lượt phải là số âm");
    assert.equal(cleanNhapQuet({ id: "nq-abc127", sku: "AB12345DO150", so_luong: 3, ly_do: "la", luc }, "A", luc), "lý do không hợp lệ");
    assert.equal(cleanNhapQuet({ id: "nq-abc128", sku: "a", so_luong: 3, ly_do: "khac", luc }, "A", luc), "mã không hợp lệ");
    assert.equal(cleanNhapQuet({ id: "x", sku: "AB12345DO150", so_luong: 3, ly_do: "khac", luc }, "A", luc), "id không hợp lệ");
  });
});
