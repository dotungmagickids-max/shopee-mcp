/** Gợi ý phương án cắt cho một phiếu: thông số 3 cấp, nhóm vải, đổi sơ đồ thành bàn (số liệu giả). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { banTuGoiY, giaiCauHinh, goiYPhuongAn, type DongCauHinhDu } from "../src/lib/goi-y-cat";
import type { PhuongAnCat } from "../src/lib/toi-uu-cat";

const r = (pham_vi: string, khoa: string, gia_tri: number | null, nguon = "thử"): DongCauHinhDu => ({ pham_vi, khoa, gia_tri, nguon, nguoi_ghi: "Người thử" });
const XUONG = [
  r("xuong_thu", "ban_cat_dai", 6.7), r("xuong_thu", "ban_cat_chua_dau", 0.05), r("xuong_thu", "ban_cat_chua_cuoi", 0.07),
  r("xuong_thu", "so_lop_toi_da", 70), r("xuong_thu", "tron_mau", 1), r("xuong_thu", "gio_moi_ban", 3), r("xuong_thu", "doi_ban_lay_lech", 10),
  r("chung", "lech_mau_pct", 5), r("chung", "lech_size_pct", 10), r("chung", "lech_size_cai", 5),
  r("xuong_thu", "cong_cat", 999),
];
const SZ = ["S1", "S2", "S3", "S4", "S5"];
const dat = (mau: string, a: number[]) => a.map((so, i) => ({ mau, size: SZ[i], so }));
const TEP = [
  { loai: "rap", ten_file: "MA.PDS", ghi_luc: "2026-11-01", thong_tin: { co: SZ.map((ten, i) => ({ ten, dien_tich_m2: 1 + 0.1 * i })) } },
  { loai: "so_do", ten_file: "MA-DO.MRK", ghi_luc: "2026-11-02", thong_tin: { kho_cm: 150, hieu_suat_pct: 85, mau_tu_ten: "DO" } },
];
const CTX = { phieuId: 7, ma: "MA26001", vai: "Vai A" };

describe("giaiCauHinh", () => {
  it("lô đè mã, mã đè loại vải, loại vải đè xưởng; ghi rõ cấp và nguồn", () => {
    const rows = [...XUONG, r("vai:Vai A", "so_lop_toi_da", 110, "vải mỏng"), r("ma:MA26001", "so_lop_toi_da", 90), r("phieu:7", "so_lop_toi_thieu", 15, "lô ít")];
    const ts = giaiCauHinh(rows, CTX);
    const t = (k: string) => ts.find((x) => x.khoa === k)!;
    assert.equal(t("so_lop_toi_da").giaTri, 90);
    assert.equal(t("so_lop_toi_da").cap, "ma");
    assert.equal(t("so_lop_toi_thieu").cap, "phieu");
    assert.equal(t("so_lop_toi_thieu").nguon, "lô ít");
    assert.equal(giaiCauHinh(rows, { ...CTX, ma: "MA26002" }).find((x) => x.khoa === "so_lop_toi_da")!.cap, "vai");
    assert.equal(giaiCauHinh(rows, { ...CTX, ma: "MA26002", vai: "Vai B" }).find((x) => x.khoa === "so_lop_toi_da")!.cap, "xuong");
    assert.equal(t("hieu_suat_giac_pct").giaTri, null);
  });
  it("không trả giá công cắt, không trả ngưỡng lệch", () => {
    const ts = giaiCauHinh(XUONG, CTX);
    assert.ok(!ts.some((x) => /cong_cat|lech_/.test(x.khoa)));
  });
});

describe("goiYPhuongAn", () => {
  it("cùng vải chính thì trải chung; ngưỡng lấy từ thông số; chừa đầu cuối bàn và giờ cắt theo xưởng", () => {
    const kq = goiYPhuongAn({
      phieuId: 7, ma: "MA26001", cauHinh: XUONG, tep: TEP, vai: [{ maVai: "Vai A", khoCm: 150 }],
      dat: [...dat("Đỏ", [30, 100, 60, 130, 60]), ...dat("Xanh", [20, 60, 40, 80, 40])],
      vaiTheoMau: [{ mauAo: "Do", vaiChinh: "Vai A" }, { mauAo: "Xanh", vaiChinh: "Vai A" }],
    });
    assert.equal(kq.nhom.length, 1);
    const g = kq.nhom[0];
    assert.equal(g.dauVao.tronMau, true);
    assert.equal(g.dauVao.khoDungCm, 150);
    assert.equal(g.dauVao.khoNguon, "Danh mục vải Vai A");
    assert.equal(g.dauVao.hieuSuat, 85);
    assert.ok(!g.giaDinh.some((x) => x.startsWith("Ngưỡng") || x.startsWith("Dài bàn") || x.startsWith("Chừa") || x.startsWith("Giờ")), g.giaDinh.join("; "));
    for (const p of g.phuongAn) for (const s of p.soDo) assert.ok(s.daiM! <= 6.58 + 1e-9);
    const can = g.phuongAn.find((p) => p.kieu === "can_bang")!;
    assert.ok(can.datNguong);
    assert.equal(can.gioCat, can.soLuotTrai * 3);
  });
  it("màu chưa khai báo vải: tách nhóm, không trải chung, có cảnh báo", () => {
    const kq = goiYPhuongAn({
      phieuId: 7, ma: "MA26001", cauHinh: XUONG, tep: [], vai: [],
      dat: [...dat("Đỏ", [30, 100, 60, 130, 60]), ...dat("Xanh", [20, 60, 40, 80, 40]), ...dat("Vàng", [10, 30, 20, 40, 20])],
      vaiTheoMau: [{ mauAo: "Đỏ", vaiChinh: "Vai A" }],
    });
    assert.equal(kq.nhom.length, 2);
    const chua = kq.nhom.find((g) => g.vai == null)!;
    assert.deepEqual(chua.maus, ["Xanh", "Vàng"]);
    assert.equal(chua.dauVao.tronMau, false);
    assert.ok(kq.canhBao.some((x) => x.includes("Xanh, Vàng")));
    assert.ok(kq.canhBao.some((x) => x.includes("Chưa có file rập")));
  });
});

describe("khổ vải lấy theo lô", () => {
  it("có khổ trong danh mục vải thì dùng, không lấy khổ file sơ đồ lần cắt trước; chưa có thì tạm dùng và cảnh báo", () => {
    const vao = { phieuId: 7, ma: "MA26001", cauHinh: XUONG, tep: TEP, dat: dat("Đỏ", [30, 100, 60, 130, 60]), vaiTheoMau: [{ mauAo: "Đỏ", vaiChinh: "Vai A" }] };
    const co = goiYPhuongAn({ ...vao, vai: [{ maVai: "Vai A", khoCm: 160 }] }).nhom[0];
    assert.equal(co.dauVao.khoDungCm, 160);
    assert.ok(!co.canhBao.some((x) => x.includes("khổ")));
    const chua = goiYPhuongAn({ ...vao, vai: [] }).nhom[0];
    assert.equal(chua.dauVao.khoDungCm, 150);
    assert.ok(chua.canhBao.some((x) => x.includes("lần cắt trước")));
    assert.ok(chua.dauVao.hieuSuatNguon!.includes("file sơ đồ đã giác"));
  });
});

describe("banTuGoiY", () => {
  const pa = (soDo: PhuongAnCat["soDo"]) => ({ soDo }) as PhuongAnCat;
  it("trải chung: sơ đồ nhiều bàn tách A1, A2 và chia đều số lớp từng màu", () => {
    const { ban, ghiChu } = banTuGoiY([{ maus: ["Đỏ", "Xanh"], lopMax: 70, tronMau: true, phuongAn: pa([{ tyLe: { S1: 1 }, soSp: 1, daiM: 5.5, lop: { Đỏ: 61, Xanh: 40 }, luotTrai: 2 }]) }]);
    assert.deepEqual(ban.map((b) => [b.mau, b.ten, b.soLop]), [["Đỏ", "A1", 31], ["Đỏ", "A2", 30], ["Xanh", "A1", 20], ["Xanh", "A2", 20]]);
    assert.equal(ban[0].daiChinh, 5.5);
    assert.ok(ghiChu[0].includes("2 bàn"));
  });
  it("trải riêng: màu vượt số lớp tối đa thì tách dòng", () => {
    const { ban } = banTuGoiY([{ maus: ["Đỏ"], lopMax: 70, tronMau: false, phuongAn: pa([{ tyLe: { S1: 2 }, soSp: 2, daiM: null, lop: { Đỏ: 75 }, luotTrai: 2 }, { tyLe: { S2: 1 }, soSp: 1, daiM: null, lop: { Đỏ: 30 }, luotTrai: 1 }]) }]);
    assert.deepEqual(ban.map((b) => [b.ten, b.soLop]), [["A1", 38], ["A2", 37], ["B", 30]]);
  });
});
