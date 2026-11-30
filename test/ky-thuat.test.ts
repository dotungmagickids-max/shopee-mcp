/** Hồ sơ kỹ thuật: kiểm đầu vào từ trang /xuong (số liệu giả). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { docKyThuat } from "../src/lib/ky-thuat";

describe("docKyThuat", () => {
  it("chuẩn hóa mã hàng, mã vải; bỏ dòng trống; định mức có dấu phẩy", () => {
    const r = docKyThuat({
      ma_hang: " ma26001 ", ten: " Áo  mẫu ", thu_muc_drive: "https://drive.example/x",
      vai_theo_mau: [{ mau_ao: "Đỏ", vai_chinh: "v-a", vai_phoi: "", g_chinh: "250,5" }, {}, { mau_ao: "Trắng", vai_chinh: "V-B", vai_phoi: "V-A", phoi_o: "Cổ", g_chinh: 200, g_phoi: 20 }],
      ghi_chu: "Nhảy size 10 cm",
    });
    assert.ok(r.ok);
    assert.equal(r.v.ma_hang, "MA26001");
    assert.equal(r.v.ten, "Áo mẫu");
    assert.deepEqual(r.v.vai_theo_mau, [
      { mau_ao: "Đỏ", vai_chinh: "V-A", vai_phoi: null, phoi_o: null, g_chinh: 250.5, g_phoi: null },
      { mau_ao: "Trắng", vai_chinh: "V-B", vai_phoi: "V-A", phoi_o: "Cổ", g_chinh: 200, g_phoi: 20 },
    ]);
  });
  it("chặn: mã hàng sai, link không phải https, màu áo trùng, dòng có vải mà thiếu màu, định mức âm", () => {
    for (const b of [
      { ma_hang: "X1" },
      { ma_hang: "MA26001", thu_muc_drive: "javascript:alert(1)" },
      { ma_hang: "MA26001", vai_theo_mau: [{ mau_ao: "Đỏ" }, { mau_ao: "đỏ" }] },
      { ma_hang: "MA26001", vai_theo_mau: [{ vai_chinh: "V-A" }] },
      { ma_hang: "MA26001", vai_theo_mau: [{ mau_ao: "Đỏ", g_chinh: -1 }] },
    ]) assert.equal(docKyThuat(b).ok, false, JSON.stringify(b));
  });
});
