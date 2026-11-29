/** Nhu cầu vải: cách tính giống bảng "Nhu cầu vải" của Google Sheet thử nghiệm. Số liệu trong test là số giả. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tinhNhuCauVai, type BanVai, type Vai, type VaiTheoMau } from "../src/lib/nhu-cau-vai";

const VTM: VaiTheoMau[] = [
  { mauAo: "Màu X", vaiChinh: "V-A", vaiPhoi: "V-B", gChinh: 250, gPhoi: 20 },
  { mauAo: "Màu Y", vaiChinh: "V-B", vaiPhoi: "V-A", gChinh: 170, gPhoi: 100 },
];
const VAI: Vai[] = [
  { maVai: "V-A", khoCm: null, dinhLuong: null, kgCayTb: 30, giaKg: 70000, tonKg: null },
  { maVai: "V-B", khoCm: null, dinhLuong: null, kgCayTb: 32, giaKg: 60000, tonKg: null },
];
const CH = { duPhongPct: 3, haoPhiDauBan: null };
const b = (mau: string, slBan: number, soLop = 1, daiChinh: number | null = null, daiPhoi: number | null = null): BanVai => ({ mau, slBan, soLop, daiChinh, daiPhoi });
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);

describe("tinhNhuCauVai", () => {
  it("ước tính theo g/áo, cộng gộp vải chính + phối theo mã vải, dự phòng 3%, làm tròn lên nguyên cây", () => {
    const kq = tinhNhuCauVai([b("Màu X", 500), b("Màu X", 300), b("Màu Y", 300), b("Màu Y", 200)], VTM, VAI, CH);
    const [a, bb] = kq.dong;
    // V-A: 800 × 0,25 + 500 × 0,1 = 250 kg → × 1,03 = 257,5 → 9 cây × 30 = 270, dư 20
    assert.deepEqual([a.maVai, a.cach, r1(a.kgDung), r1(a.kgCan), a.soCay, r1(a.kgNguyenCay), r1(a.du), a.tien], ["V-A", "uoc_tinh", 250, 257.5, 9, 270, 20, 18900000]);
    // V-B: 800 × 0,02 + 500 × 0,17 = 101 kg → 104,03 → 4 cây × 32 = 128, dư 27
    assert.deepEqual([bb.maVai, r1(bb.kgDung), r1(bb.kgCan), bb.soCay, r1(bb.kgNguyenCay), r1(bb.du), bb.tien], ["V-B", 101, 104.03, 4, 128, 27, 7680000]);
    assert.equal(a.dung, "Màu X (chính), Màu Y (phối)");
    assert.equal(kq.tongTien, 26580000);
    assert.deepEqual(kq.chuaXacMinh, ["hao phí đầu bàn mỗi lớp"]);
  });

  it("vừa đủ số cây thì không mua thêm cây", () => {
    const kq = tinhNhuCauVai([b("Màu X", 400), b("Màu Y", 100)], VTM, VAI, CH);
    assert.deepEqual(kq.dong.map((d) => [d.maVai, r1(d.kgDung), d.soCay, r1(d.kgNguyenCay), r1(d.du)]), [
      ["V-A", 110, 4, 120, 10],
      ["V-B", 25, 1, 32, 7],
    ]);
  });

  it("có sơ đồ cho mọi bàn và vải có khổ, định lượng thì tính theo sơ đồ; tồn kho trừ trước khi mua", () => {
    const vai = [{ ...VAI[0], khoCm: 180, dinhLuong: 200, tonKg: 30 }, VAI[1]];
    const kq = tinhNhuCauVai([b("Màu X", 480, 60, 5, 1), b("Màu Y", 275, 55, 4, 2)], VTM, vai, { duPhongPct: 3, haoPhiDauBan: 0.05 });
    const a = kq.dong[0];
    // mét = (5 + 0,05) × 60 + (2 + 0,05) × 55 = 303 + 112,75 = 415,75; kg = 415,75 × 1,8 × 0,2 = 149,67
    assert.deepEqual([a.cach, r1(a.met), r1(a.kgSoDo), r1(a.kgCanMua)], ["so_do", 415.75, 149.67, r1(149.67 * 1.03 - 30)]);
    assert.equal(kq.dong[1].cach, "uoc_tinh", "V-B thiếu khổ, định lượng: vẫn ước tính");
  });

  it("thiếu dữ liệu: không coi là 0, ghi rõ chưa đủ", () => {
    const kq = tinhNhuCauVai([b("Màu Z", 100), b("Màu X", 50)], [{ mauAo: "Màu X", vaiChinh: "V-X", vaiPhoi: null, gChinh: null, gPhoi: null }], [], { duPhongPct: null, haoPhiDauBan: null });
    assert.deepEqual(kq.thieuKhaiBao, ["Màu Z"]);
    const d = kq.dong[0];
    assert.deepEqual([d.cach, d.kgDung, d.soCay, d.du, d.tien, kq.tongTien], ["chua_du", null, null, null, null, null]);
    assert.ok(d.ghiChu.includes("mã vải chưa có trong danh mục"));
  });
});
