/** Kho nguyên phụ liệu: kiểm đầu vào từ trang /xuong (số liệu giả). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { docCayNhap, docDem, docDongKho, docNpl } from "../src/lib/kho-npl";

describe("docDongKho", () => {
  it("nhận dòng cây vải hoặc NPL, chuẩn hóa mã NPL, số có dấu phẩy", () => {
    const r = docDongKho([{ ma_cay: " C-01 ", so_luong: "12,5" }, { ma_npl: " npl-cuc ", so_luong: 100, chu_so_huu: "tuan_ngoc" }]);
    assert.ok(r.ok);
    assert.deepEqual(r.v, [{ ma_cay: "C-01", so_luong: 12.5 }, { ma_npl: "NPL-CUC", so_luong: 100, chu_so_huu: "tuan_ngoc" }]);
  });
  it("chặn: không dòng, vừa cây vừa NPL, số 0 hoặc âm, chủ sở hữu lạ", () => {
    for (const v of [[], null, [{ ma_cay: "C1", ma_npl: "N1", so_luong: 1 }], [{ so_luong: 1 }], [{ ma_cay: "C1", so_luong: 0 }],
      [{ ma_cay: "C1", so_luong: -2 }], [{ ma_npl: "N1", so_luong: 1, chu_so_huu: "magickids" }]]) {
      assert.equal(docDongKho(v).ok, false, JSON.stringify(v));
    }
  });
});

describe("docCayNhap", () => {
  it("mỗi cây một mã, không trùng mã trong cùng lần nhập, kg > 0", () => {
    const r = docCayNhap([{ ma_cay: "A1", ma_vai: "v-a", kg: 30 }, { ma_cay: "A2", ma_vai: "V-A", kg: "31,2" }]);
    assert.ok(r.ok);
    assert.deepEqual(r.v.map((x) => [x.ma_cay, x.ma_vai, x.kg]), [["A1", "V-A", 30], ["A2", "V-A", 31.2]]);
    assert.equal(docCayNhap([{ ma_cay: "A1", ma_vai: "V-A", kg: 1 }, { ma_cay: "a1", ma_vai: "V-A", kg: 2 }]).ok, false);
    assert.equal(docCayNhap([{ ma_cay: "A1", ma_vai: "V-A", kg: 0 }]).ok, false);
  });
});

describe("docDem", () => {
  it("số đếm được bằng 0; cây chưa có trong sổ kèm mã vải; NPL theo mã", () => {
    const r = docDem([{ ma_cay: "A1", so_dem: 0 }, { ma_cay: "MOI-1", ma_vai: "v-a", so_dem: "12,4" }, { ma_npl: "n-1", so_dem: 990 }]);
    assert.ok(r.ok);
    assert.deepEqual(r.v, [{ so_dem: 0, ma_cay: "A1" }, { so_dem: 12.4, ma_cay: "MOI-1", ma_vai: "V-A" }, { so_dem: 990, ma_npl: "N-1" }]);
    assert.equal(docDem([{ ma_npl: "N-1", so_dem: -1 }]).ok, false);
  });
});

describe("docNpl", () => {
  it("mã, đơn vị trong danh sách, giá không âm", () => {
    const r = docNpl({ ma_npl: "cuc-11", ten: " Cúc  nhựa ", don_vi: "cai", gia: "200" });
    assert.ok(r.ok);
    assert.deepEqual(r.v, { ma_npl: "CUC-11", ten: "Cúc nhựa", don_vi: "cai", quy_cach: null, ncc: null, gia: 200 });
    assert.equal(docNpl({ ma_npl: "CUC-11", don_vi: "thung" }).ok, false);
    assert.equal(docNpl({ ma_npl: "c" }).ok, false);
  });
});
