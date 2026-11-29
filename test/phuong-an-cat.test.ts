/** Phương án cắt: số phải khớp Google Sheet thử nghiệm (bảng 03 Phương án cắt, 05 So sánh) với số liệu mẫu. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { soCatTheoO, tinhPhuongAn, type BanCat, type CauHinhCat, type DongDat } from "../src/lib/phuong-an-cat";

const SIZES = ["130", "140", "150", "160", "170", "180"];
const dat = (mau: string, so: number[]): DongDat[] => so.map((n, i) => ({ mau, size: SIZES[i], so: n }));
const ban = (mau: string, ten: string, tl: number[], soLop: number): BanCat => ({
  mau, ten, soLop, tyLe: Object.fromEntries(tl.map((n, i) => [SIZES[i], n])),
});
const CH: CauHinhCat = { lechMauPct: 5, lechSizePct: 10, lechSizeCai: 5, soLopToiDa: null, soLopToiThieu: null, banDai: 6.7, chuaDau: null, soAoToiDa: null };

const datLo1 = [...dat("Xanh than", [110, 90, 140, 120, 60, 90]), ...dat("Trắng", [60, 70, 100, 20, 80, 60])];
const datLo2 = [...dat("Xanh than", [120, 140, 160, 150, 150, 120]), ...dat("Trắng", [80, 110, 110, 80, 120, 60])];

describe("tinhPhuongAn khớp Google Sheet thử nghiệm", () => {
  it("Lô 1 đã cắt: vượt ngưỡng như bảng So sánh", () => {
    const kq = tinhPhuongAn(datLo1, [ban("Xanh than", "A", [2, 1, 2, 2, 1, 1], 80), ban("Trắng", "A", [3, 3, 6, 1, 5, 3], 20)], CH);
    const [than, trang] = kq.mau;
    assert.deepEqual([kq.ban[0].aoSoDo, kq.ban[0].slBan, kq.ban[1].aoSoDo, kq.ban[1].slBan], [9, 720, 21, 420]);
    assert.deepEqual([than.dat, than.cat, than.lech, than.lechPct!.toFixed(1), than.soSizeVuot, than.du, than.thieu], [610, 720, 110, "18.0", 6, 130, 20]);
    assert.deepEqual(than.sizes.map((s) => s.lech), [50, -10, 20, 40, 20, -10]);
    assert.deepEqual([trang.lech, trang.lechPct!.toFixed(1), trang.soSizeVuot, trang.du, trang.thieu], [30, "7.7", 3, 40, 10]);
    assert.deepEqual(trang.sizes.map((s) => s.nguong), [6, 7, 10, 5, 8, 6]);
    assert.equal(kq.datNguong, false);
    assert.deepEqual([kq.tong.dat, kq.tong.cat, kq.tong.lech, kq.tong.du, kq.tong.thieu], [1000, 1140, 140, 170, 30]);
  });

  it("Lô 2 PA1 (lô thí điểm): đạt ngưỡng, 1.395 cái, 4 bàn", () => {
    const kq = tinhPhuongAn(datLo2, [
      ban("Xanh than", "A", [2, 0, 2, 1, 1, 2], 60), ban("Xanh than", "B", [0, 3, 1, 2, 2, 0], 45),
      ban("Trắng", "A", [0, 2, 2, 0, 0, 1], 55), ban("Trắng", "B", [2, 0, 0, 2, 3, 0], 40),
    ], CH);
    const [than, trang] = kq.mau;
    assert.deepEqual(than.sizes.map((s) => s.cat), [120, 135, 165, 150, 150, 120]);
    assert.deepEqual(trang.sizes.map((s) => s.cat), [80, 110, 110, 80, 120, 55]);
    assert.deepEqual([than.cat, than.lech, trang.cat, trang.lech, trang.lechPct!.toFixed(1)], [840, 0, 555, -5, "-0.9"]);
    assert.deepEqual([kq.tong.cat, kq.tong.lech, kq.tong.du, kq.tong.thieu, kq.tong.soBan], [1395, -5, 5, 10, 4]);
    assert.equal(kq.datNguong, true);
    assert.deepEqual(kq.lyDo, []);
    assert.ok(kq.chuaKiem.includes("số lớp tối đa"));
    assert.equal(soCatTheoO(kq).reduce((a, x) => a + x.so, 0), 1395);
  });

  it("Lô 2 PA2: trắng 1 bàn 20 áo × 28 lớp, đủ 1.400, dư 17 thiếu 17", () => {
    const kq = tinhPhuongAn(datLo2, [
      ban("Xanh than", "A", [2, 0, 2, 1, 1, 2], 60), ban("Xanh than", "B", [0, 3, 1, 2, 2, 0], 45), ban("Trắng", "A", [3, 4, 4, 3, 4, 2], 28),
    ], CH);
    assert.deepEqual(kq.mau[1].sizes.map((s) => s.lech), [4, 2, 2, 4, -8, -4]);
    assert.deepEqual([kq.tong.cat, kq.tong.du, kq.tong.thieu, kq.tong.soBan, kq.datNguong], [1400, 17, 17, 3, true]);
  });

  it("màu hoặc size ngoài phiếu, số lớp vượt cấu hình: phải Magickids duyệt", () => {
    const kq = tinhPhuongAn(dat("Đỏ", [10, 10, 10, 10, 10, 10]), [ban("Đỏ", "A", [1, 1, 1, 1, 1, 1], 10), ban("Xanh biển", "A", [1, 0, 0, 0, 0, 0], 86)], {
      ...CH, soLopToiDa: 80,
    });
    assert.equal(kq.datNguong, false);
    assert.ok(kq.lyDo.some((x) => /Xanh biển: màu không có trong phiếu đặt/.test(x)));
    assert.ok(kq.lyDo.some((x) => /số lớp 86 vượt tối đa 80/.test(x)));
    assert.equal(kq.mau[0].datNguong, true);
  });

  it("ngưỡng chưa có thì không kiểm, chỉ báo chưa kiểm được", () => {
    const kq = tinhPhuongAn(dat("Đỏ", [10, 0, 0, 0, 0, 0]), [ban("Đỏ", "A", [1, 0, 0, 0, 0, 0], 30)], {
      lechMauPct: null, lechSizePct: null, lechSizeCai: null, soLopToiDa: null, soLopToiThieu: null, banDai: null, chuaDau: null, soAoToiDa: null,
    });
    assert.equal(kq.datNguong, true);
    assert.equal(kq.mau[0].sizes[0].nguong, null);
    assert.equal(kq.chuaKiem.length, 4);
  });
});

describe("bản tính trên trang /xuong (xem trước, chế độ thử) giống hệt máy chủ", () => {
  it("cùng kết quả với tinhPhuongAn cho các phương án mẫu", async () => {
    const fs = await import("node:fs");
    const html = fs.readFileSync("public/xuong/index.html", "utf8");
    const m = html.match(/\/\*PA-TINH-START\*\/([\s\S]*?)\/\*PA-TINH-END\*\//);
    assert.ok(m, "thiếu đoạn tinhPA trong trang");
    const tinhPA = new Function(`${m![1]}; return tinhPA;`)() as typeof tinhPhuongAn;
    const cases: [DongDat[], BanCat[], CauHinhCat][] = [
      [datLo1, [ban("Xanh than", "A", [2, 1, 2, 2, 1, 1], 80), ban("Trắng", "A", [3, 3, 6, 1, 5, 3], 20)], CH],
      [datLo2, [ban("Xanh than", "A", [2, 0, 2, 1, 1, 2], 60), ban("Xanh than", "B", [0, 3, 1, 2, 2, 0], 45), ban("Trắng", "A", [3, 4, 4, 3, 4, 2], 28)], { ...CH, soLopToiDa: 50 }],
      [dat("Đỏ", [10, 10, 10, 10, 10, 10]), [ban("Đỏ", "A", [1, 1, 1, 1, 1, 1], 10), ban("Xanh biển", "A", [1, 0, 0, 0, 0, 0], 86)], CH],
    ];
    for (const [d, b, c] of cases) assert.deepEqual(JSON.parse(JSON.stringify(tinhPA(d, b, c))), JSON.parse(JSON.stringify(tinhPhuongAn(d, b, c))));
  });
});
