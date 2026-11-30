/** Tối ưu phương án cắt (số liệu giả). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { kiemPhuongAn, toiUuPhuongAnCat, uocDaiSoDoM, type DauVaoCat } from "../src/lib/toi-uu-cat";

const SZ = ["S1", "S2", "S3", "S4", "S5"];
const RAP = { dienTichM2: { S1: 1.0, S2: 1.1, S3: 1.2, S4: 1.3, S5: 1.4 }, khoDungCm: 150, hieuSuat: 0.85 };
const MOT_MAU: DauVaoCat = {
  sizes: SZ,
  mau: [{ ten: "Do", dat: { S1: 30, S2: 100, S3: 60, S4: 130, S5: 60 } }],
  ...RAP,
  daiBanCm: 670,
  chuaDauCm: 5,
  lopMin: 20,
  lopMax: 80,
};
const daiToiDa = (670 - 10) / 100;

describe("toiUuPhuongAnCat", () => {
  it("một màu: ra phương án đạt ngưỡng, sơ đồ vừa bàn, số lớp trong giới hạn", () => {
    const kq = toiUuPhuongAnCat(MOT_MAU);
    assert.equal(kq.phuongAn.length, 3);
    const sat = kq.phuongAn.find((p) => p.kieu === "sat_don")!;
    assert.ok(sat.datNguong, JSON.stringify(sat.vuotNguong));
    for (const s of sat.soDo) {
      assert.ok(s.daiM! <= daiToiDa + 1e-9, `dài ${s.daiM}`);
      for (const l of Object.values(s.lop)) assert.ok(l >= 20, `lớp ${l}`);
    }
    // số cắt = Σ tỉ lệ × số lớp
    const tinh = Object.fromEntries(SZ.map((z) => [z, sat.soDo.reduce((t, s) => t + s.tyLe[z] * (s.lop.Do ?? 0), 0)]));
    assert.deepEqual(sat.cat.Do, tinh);
    assert.ok(sat.metVai && sat.metVai.Do > 0);
    assert.ok(kq.thoiGianMs < 4000);
  });

  it("cùng đầu vào luôn ra cùng kết quả", () => {
    const a = toiUuPhuongAnCat(MOT_MAU).phuongAn.map((p) => [p.kieu, p.soDo, p.cat]);
    const b = toiUuPhuongAnCat(MOT_MAU).phuongAn.map((p) => [p.kieu, p.soDo, p.cat]);
    assert.deepEqual(a, b);
  });

  it("loại tỉ lệ có dài sơ đồ vượt bàn", () => {
    const dai7 = uocDaiSoDoM({ S1: 2, S2: 2, S3: 1, S4: 2, S5: 1 }, RAP)!;
    assert.ok(dai7 > daiToiDa);
    for (const p of toiUuPhuongAnCat(MOT_MAU).phuongAn)
      for (const s of p.soDo) assert.ok(uocDaiSoDoM(s.tyLe, RAP)! <= daiToiDa + 1e-9);
  });

  it("size không được dư thì không cắt vượt số đặt", () => {
    const kq = toiUuPhuongAnCat({ ...MOT_MAU, uuTien: { S4: "khong_du", S2: "khong_du" } });
    for (const p of kq.phuongAn) {
      assert.ok(p.cat.Do.S4 <= 130, `S4 ${p.cat.Do.S4}`);
      assert.ok(p.cat.Do.S2 <= 100, `S2 ${p.cat.Do.S2}`);
    }
  });

  it("trải chung màu: các màu dùng chung sơ đồ, lượt trải theo tổng lớp", () => {
    const kq = toiUuPhuongAnCat({
      ...MOT_MAU,
      tronMau: true,
      mau: [MOT_MAU.mau[0], { ten: "Xanh", dat: { S1: 20, S2: 60, S3: 40, S4: 80, S5: 40 } }],
    });
    for (const p of kq.phuongAn) {
      for (const s of p.soDo) {
        const tong = Object.values(s.lop).reduce((a, b) => a + b, 0);
        assert.equal(s.luotTrai, Math.ceil(tong / 80));
      }
      assert.ok(p.cat.Xanh && p.cat.Do);
    }
    assert.ok(kq.phuongAn.find((p) => p.kieu === "sat_don")!.datNguong);
  });

  it("số lớp tối đa theo độ dày vải; một sơ đồ trải nhiều bàn khi vượt tối đa", () => {
    const { lopMax: _b, ...khongMax } = MOT_MAU;
    const mau = [MOT_MAU.mau[0], { ten: "Xanh", dat: { S1: 40, S2: 120, S3: 80, S4: 160, S5: 80 } }];
    for (const [doDay, toiDa] of [["day", 70], ["mong", 110]] as const) {
      const kq = toiUuPhuongAnCat({ ...khongMax, mau, tronMau: true, doDayVai: doDay });
      assert.ok(!kq.giaDinh.some((g) => g.startsWith("Số lớp tối đa")));
      for (const p of kq.phuongAn)
        for (const s of p.soDo) assert.equal(s.luotTrai, Math.ceil(Object.values(s.lop).reduce((a, b) => a + b, 0) / toiDa));
    }
    const md = toiUuPhuongAnCat({ ...khongMax });
    assert.ok(md.giaDinh.some((g) => g.startsWith("Số lớp tối đa")));
  });

  it("phương án ít bàn không nhiều bàn hơn phương án sát đơn; sát đơn không lệch hơn", () => {
    const kq = toiUuPhuongAnCat(MOT_MAU);
    const sat = kq.phuongAn.find((p) => p.kieu === "sat_don")!, it = kq.phuongAn.find((p) => p.kieu === "it_ban")!;
    assert.ok(it.soLuotTrai <= sat.soLuotTrai);
    assert.ok(sat.tongLech <= it.tongLech);
  });

  it("ưu tiên ít bàn: trong ngưỡng, sát số bàn tối thiểu; có giờ cắt và bàn thừa", () => {
    const kq = toiUuPhuongAnCat({
      ...MOT_MAU, lopMax: 70, tronMau: true,
      mau: [MOT_MAU.mau[0], { ten: "Xanh", dat: { S1: 40, S2: 120, S3: 80, S4: 160, S5: 80 } }],
    });
    const it = kq.phuongAn.find((p) => p.kieu === "it_ban")!, sat = kq.phuongAn.find((p) => p.kieu === "sat_don")!;
    assert.ok(it.datNguong, JSON.stringify(it.vuotNguong));
    assert.ok(kq.banToiThieu > 0 && it.soLuotTrai <= kq.banToiThieu + 1, `${it.soLuotTrai} bàn, tối thiểu ${kq.banToiThieu}`);
    assert.ok(it.soLuotTrai <= sat.soLuotTrai);
    assert.equal(it.thuaBan, it.soLuotTrai - kq.banToiThieu);
    assert.equal(it.gioCat, it.soLuotTrai * 3);
    assert.equal(it.ngayCat, null);
    const can = kq.phuongAn.find((p) => p.kieu === "can_bang")!;
    // cân bằng: thêm 1 bàn chỉ khi bớt được hơn 10 cái lệch
    assert.ok(can.tongLech + 10 * can.soLuotTrai <= it.tongLech + 10 * it.soLuotTrai);
  });

  it("chưa có rập: giới hạn theo số sản phẩm một sơ đồ, ghi giả định, không ra mét vải", () => {
    const kq = toiUuPhuongAnCat({ sizes: SZ, mau: MOT_MAU.mau, lopMin: 20, lopMax: 80, maxSoDo: 2 });
    assert.ok(kq.giaDinh.some((g) => g.includes("Số sản phẩm tối đa")));
    assert.ok(kq.canhBao.some((g) => g.includes("Chưa có diện tích rập")));
    for (const p of kq.phuongAn) {
      assert.equal(p.metVai, null);
      for (const s of p.soDo) assert.ok(s.soSp <= 8);
    }
  });
});

describe("kiemPhuongAn", () => {
  it("một sơ đồ 1/1/1/2/1 × 60 lớp: báo các size vượt ngưỡng", () => {
    const r = kiemPhuongAn(MOT_MAU, [{ mau: "Do", tyLe: { S1: 1, S2: 1, S3: 1, S4: 2, S5: 1 }, lop: 60 }]);
    assert.equal(r.datNguong, false);
    assert.deepEqual(r.vuotNguong.filter((l) => l.size).map((l) => [l.size, l.lech]), [["S1", 30], ["S2", -40]]);
  });
  it("phương án hai sơ đồ sát số đặt: đạt", () => {
    const r = kiemPhuongAn(MOT_MAU, [
      { mau: "Do", tyLe: { S1: 1, S2: 2, S3: 1, S4: 1, S5: 1 }, lop: 30 },
      { mau: "Do", tyLe: { S1: 0, S2: 1, S3: 1, S4: 3, S5: 1 }, lop: 33 },
    ]);
    assert.deepEqual(r.cat.Do, { S1: 30, S2: 93, S3: 63, S4: 129, S5: 63 });
    assert.ok(r.datNguong, JSON.stringify(r.vuotNguong));
  });
});
