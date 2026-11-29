/** Phương án cắt: cách tính giống Google Sheet thử nghiệm (bảng Phương án cắt, So sánh). Số liệu trong test là số giả. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { soCatTheoO, tinhPhuongAn, type BanCat, type CauHinhCat, type DongDat } from "../src/lib/phuong-an-cat";

const SIZES = ["130", "140", "150", "160", "170", "180"];
const dat = (mau: string, so: number[]): DongDat[] => so.map((n, i) => ({ mau, size: SIZES[i], so: n }));
const ban = (mau: string, ten: string, tl: number[], soLop: number): BanCat => ({
  mau, ten, soLop, tyLe: Object.fromEntries(tl.map((n, i) => [SIZES[i], n])),
});
const CH: CauHinhCat = { lechMauPct: 5, lechSizePct: 10, lechSizeCai: 5, soLopToiDa: null, soLopToiThieu: null, banDai: 6.7, chuaDau: null, soAoToiDa: null };

// Số liệu giả (repo công khai: không dùng số đặt thật). Cách tính và cách kiểm giống Google Sheet thử nghiệm.
const datVuot = [...dat("Màu X", [100, 80, 120, 100, 50, 80]), ...dat("Màu Y", [50, 60, 90, 20, 70, 50])];
const datDat = [...dat("Màu X", [100, 120, 140, 130, 130, 100]), ...dat("Màu Y", [70, 90, 90, 70, 100, 50])];
const banX = [ban("Màu X", "A", [2, 0, 2, 1, 1, 2], 50), ban("Màu X", "B", [0, 3, 1, 2, 2, 0], 40)];

describe("tinhPhuongAn (cách tính như Google Sheet thử nghiệm)", () => {
  it("cắt cả cây vải theo một bàn: vượt ngưỡng mỗi màu và nhiều size", () => {
    const kq = tinhPhuongAn(datVuot, [ban("Màu X", "A", [2, 1, 2, 2, 1, 1], 70), ban("Màu Y", "A", [3, 3, 6, 1, 5, 3], 18)], CH);
    const [x, y] = kq.mau;
    assert.deepEqual([kq.ban[0].aoSoDo, kq.ban[0].slBan, kq.ban[1].aoSoDo, kq.ban[1].slBan], [9, 630, 21, 378]);
    assert.deepEqual([x.dat, x.cat, x.lech, x.lechPct!.toFixed(1), x.soSizeVuot, x.du, x.thieu], [530, 630, 100, "18.9", 6, 120, 20]);
    assert.deepEqual(x.sizes.map((s) => s.lech), [40, -10, 20, 40, 20, -10]);
    assert.deepEqual([y.lech, y.lechPct!.toFixed(1), y.soSizeVuot, y.du, y.thieu], [38, "11.2", 2, 46, 8]);
    assert.deepEqual(y.sizes.map((s) => s.nguong), [5, 6, 9, 5, 7, 5]);
    assert.equal(kq.datNguong, false);
    assert.deepEqual([kq.tong.dat, kq.tong.cat, kq.tong.lech, kq.tong.du, kq.tong.thieu], [870, 1008, 138, 166, 28]);
  });

  it("hai bàn mỗi màu, sát số đặt: đạt ngưỡng", () => {
    const kq = tinhPhuongAn(datDat, [...banX, ban("Màu Y", "A", [0, 2, 2, 0, 0, 1], 45), ban("Màu Y", "B", [2, 0, 0, 2, 3, 0], 35)], CH);
    const [x, y] = kq.mau;
    assert.deepEqual(x.sizes.map((s) => s.cat), [100, 120, 140, 130, 130, 100]);
    assert.deepEqual(y.sizes.map((s) => s.cat), [70, 90, 90, 70, 105, 45]);
    assert.deepEqual([x.cat, x.lech, y.cat, y.lech], [720, 0, 470, 0]);
    assert.deepEqual([kq.tong.cat, kq.tong.lech, kq.tong.du, kq.tong.thieu, kq.tong.soBan], [1190, 0, 5, 5, 4]);
    assert.equal(kq.datNguong, true);
    assert.deepEqual(kq.lyDo, []);
    assert.ok(kq.chuaKiem.includes("số lớp tối đa"));
    assert.equal(soCatTheoO(kq).reduce((a, x) => a + x.so, 0), 1190);
  });

  it("một màu một bàn: vẫn trong ngưỡng, dư và thiếu tính riêng", () => {
    const kq = tinhPhuongAn(datDat, [...banX, ban("Màu Y", "A", [3, 4, 4, 3, 4, 2], 24)], CH);
    assert.deepEqual(kq.mau[1].sizes.map((s) => s.lech), [2, 6, 6, 2, -4, -2]);
    assert.deepEqual([kq.tong.cat, kq.tong.du, kq.tong.thieu, kq.tong.soBan, kq.datNguong], [1200, 16, 6, 3, true]);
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
      [datVuot, [ban("Màu X", "A", [2, 1, 2, 2, 1, 1], 70), ban("Màu Y", "A", [3, 3, 6, 1, 5, 3], 18)], CH],
      [datDat, [...banX, ban("Màu Y", "A", [3, 4, 4, 3, 4, 2], 24)], { ...CH, soLopToiDa: 45 }],
      [dat("Đỏ", [10, 10, 10, 10, 10, 10]), [ban("Đỏ", "A", [1, 1, 1, 1, 1, 1], 10), ban("Xanh biển", "A", [1, 0, 0, 0, 0, 0], 86)], CH],
    ];
    for (const [d, b, c] of cases) assert.deepEqual(JSON.parse(JSON.stringify(tinhPA(d, b, c))), JSON.parse(JSON.stringify(tinhPhuongAn(d, b, c))));
  });
});
