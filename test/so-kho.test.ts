import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { apLayLech, tinhChotKiem, chenhNhapXuong, dongNhapHoan, dongNhapXuong, skuXuong, chenhPhien, cleanPhien, cleanSoDong, dongTamTinh, gomMaQuet, ngayVN, soatDu, soatTamTinh, tinhTon } from "../src/lib/so-kho";

const NOW = Date.parse("2026-11-30T05:00:00Z");

describe("sổ kho: phiên đóng", () => {
  it("gộp mã quét: chuẩn hóa, cộng trùng, bỏ số sai, sắp theo mã", () => {
    assert.deepEqual(gomMaQuet([{ sku: " qd26001den170 ", so_luong: 1 }, { sku: "ADT25002TRANG150", quantity: 2 }, { sku: "QD26001DEN170", so_luong: 1 }, { sku: "x", so_luong: 1 }, { sku: "QD26001BE170", so_luong: 0 }, null]), [
      { sku: "ADT25002TRANG150", so_luong: 2 },
      { sku: "QD26001DEN170", so_luong: 2 },
    ]);
    assert.deepEqual(gomMaQuet("x"), []);
  });

  it("đóng lại đơn có đổi mã: chỉ ra phần chênh", () => {
    const cu = gomMaQuet([{ sku: "QD26001DEN170", so_luong: 2 }, { sku: "BD26011GHI150", so_luong: 1 }]);
    const moi = gomMaQuet([{ sku: "QD26001DEN170", so_luong: 1 }, { sku: "QD26001BE170", so_luong: 1 }, { sku: "BD26011GHI150", so_luong: 1 }]);
    assert.deepEqual(chenhPhien(cu, moi), [
      { sku: "QD26001BE170", so_luong: 1 },
      { sku: "QD26001DEN170", so_luong: -1 },
    ]);
    // Đóng lại y hệt: không chênh, tồn không bị trừ lần hai.
    assert.deepEqual(chenhPhien(moi, moi), []);
    // Phiên đầu: chênh = toàn bộ mã quét.
    assert.deepEqual(chenhPhien([], cu), cu);
  });

  it("kiểm phiên máy kho gửi", () => {
    const p = cleanPhien({ ma_don: "2611245ex74jj", phien: 2, luc: "2026-11-30T04:00:00Z", ma_quet: [{ sku: "QD26001DEN170", so_luong: 1 }], may: "may-ukkg", ten: "x" }, NOW);
    assert.ok(typeof p !== "string");
    assert.equal(p.ma_don, "2611245EX74JJ");
    assert.equal(p.phien, 2);
    assert.equal(p.luc, "2026-11-30T04:00:00.000Z");
    assert.deepEqual(Object.keys(p).sort(), ["luc", "ma_don", "ma_quet", "may", "nguoi", "phien", "soat", "video"]);
    assert.equal(cleanPhien({ ma_don: "1", phien: 1, luc: NOW, ma_quet: [] }, NOW), "ma_don không hợp lệ");
    assert.equal(cleanPhien({ ma_don: "501055", phien: 0, luc: NOW, ma_quet: [] }, NOW), "phien phải là số nguyên từ 1");
    assert.equal(cleanPhien({ ma_don: "501055", phien: 1, luc: NOW + 3600_000, ma_quet: [] }, NOW), "luc không hợp lệ");
    assert.equal(cleanPhien({ ma_don: "501055", phien: 1, luc: NOW }, NOW), "thiếu ma_quet");
  });
});

describe("sổ kho: dòng máy kho ghi", () => {
  const base = { id: "hoan:PKE1572654397:QD26001DEN160", luc: "2026-11-30T03:00:00Z", sku: "QD26001DEN160", so_luong: 1, loai: "nhap_hoan" };
  it("nhận nhập hoàn, lấy lại, cách ly; chặn xuất, kiểm kê, điều chỉnh", () => {
    const r = cleanSoDong(base, NOW);
    assert.ok(typeof r !== "string");
    assert.equal(r.nguon, "quet");
    assert.equal(typeof cleanSoDong({ ...base, loai: "cach_ly", so_luong: 1 }, NOW), "object");
    for (const loai of ["xuat_dong", "kiem_ke", "dieu_chinh", "nhap_xuong"]) assert.match(String(cleanSoDong({ ...base, loai }, NOW)), /không được ghi/);
    assert.equal(cleanSoDong({ ...base, so_luong: -1 }, NOW), "nhập hoàn, lấy lại phải là số dương");
    assert.equal(cleanSoDong({ ...base, id: "x" }, NOW), "id không hợp lệ");
    assert.equal(cleanSoDong({ ...base, nguon: "dieu_chinh_tay" }, NOW), "nguon không hợp lệ");
  });
});

describe("sổ kho: tính tồn", () => {
  const moc = { so_moc: 10, moc_luc: "2026-11-29T15:00:00Z" };
  it("mốc + dòng sau mốc; dòng trước mốc không tính; cách ly tách riêng", () => {
    const dong = [
      { luc: "2026-11-29T14:00:00Z", so_luong: -3, loai: "xuat_dong" }, // trước lúc kiểm: đã nằm trong số kiểm
      { luc: "2026-11-30T02:00:00Z", so_luong: -2, loai: "xuat_dong" },
      { luc: "2026-11-30T03:00:00Z", so_luong: 1, loai: "nhap_hoan" },
      { luc: "2026-11-30T03:00:00Z", so_luong: 1, loai: "cach_ly" },
    ];
    assert.deepEqual(tinhTon(moc, dong), { ton: 9, cach_ly: 1 });
  });
  it("mã chưa có mốc: chưa xác định (null), không phải 0", () => {
    assert.deepEqual(tinhTon(undefined, [{ luc: "2026-11-30T02:00:00Z", so_luong: -1, loai: "xuat_dong" }]), { ton: null, cach_ly: 0 });
    assert.deepEqual(tinhTon({ so_moc: null, moc_luc: null }, []), { ton: null, cach_ly: 0 });
  });
  it("tồn âm giữ nguyên", () => {
    assert.equal(tinhTon({ so_moc: 0, moc_luc: "2026-11-29T15:00:00Z" }, [{ luc: "2026-11-30T02:00:00Z", so_luong: -2, loai: "xuat_dong" }]).ton, -2);
  });
  it("tạm tính rồi đảo khi có quét thật: tồn ra đúng", () => {
    const dong = [
      { luc: "2026-11-30T02:00:00Z", so_luong: -1, loai: "xuat_dong" }, // tạm tính theo video
      { luc: "2026-11-30T04:00:00Z", so_luong: 1, loai: "xuat_dong" }, // đảo tạm tính
      { luc: "2026-11-30T04:00:00Z", so_luong: -1, loai: "xuat_dong" }, // quét thật
    ];
    assert.equal(tinhTon(moc, dong).ton, 9);
  });
});

describe("sổ kho: tạm tính ban đêm", () => {
  it("chỉ tạm tính video soát Đủ", () => {
    assert.equal(soatDu("Đủ 3/3"), true);
    assert.equal(soatDu("Đủ 2/2 · quét sai 1 lần · LẤY LỆCH 1"), true);
    for (const s of ["Thiếu 1/2", "Không soát", "Đơn đã hủy", "", null]) assert.equal(soatDu(s), false);
    assert.equal(soatTamTinh("Thiếu 0/2", false), false);
    assert.equal(soatTamTinh("Thiếu 0/2", true), true);
    assert.equal(soatTamTinh("Đơn đã hủy", true), false);
    assert.equal(soatTamTinh("Không soát", true), false);
  });
  it("lấy lệch trừ đúng mã thực lấy, không trừ mã gốc", () => {
    const items = gomMaQuet([{ sku: "QD26001DEN170", so_luong: 2 }, { sku: "BD26011GHI150", so_luong: 1 }]);
    assert.deepEqual(apLayLech(items, [{ sku: "QD26001DEN160", thay: "QD26001DEN170" }]), [
      { sku: "BD26011GHI150", so_luong: 1 },
      { sku: "QD26001DEN160", so_luong: 1 },
      { sku: "QD26001DEN170", so_luong: 1 },
    ]);
  });
  it("dòng tạm tính: số âm, id cố định theo đơn và mã (chạy lại không thêm dòng)", () => {
    const r = dongTamTinh("2611245EX74JJ", "2026-11-30T04:00:00.000Z", [{ sku: "QD26001DEN170", so_luong: 2 }], "a.mp4", "may-ukkg");
    assert.equal(r.length, 1);
    assert.equal(r[0].id, "tam:2611245EX74JJ:QD26001DEN170");
    assert.equal(r[0].so_luong, -2);
    assert.equal(r[0].nguon, "tam_tinh_video");
    assert.equal(r[0].chung_tu, "2611245EX74JJ");
  });
  it("ngày giờ Việt Nam ra khoảng giờ UTC", () => {
    assert.deepEqual(ngayVN("2026-11-30"), { from: "2026-11-29T17:00:00.000Z", to: "2026-11-30T17:00:00.000Z" });
  });
});

describe("sổ kho: cộng hàng nhập", () => {
  it("mã phân loại từ phiếu xưởng", () => {
    assert.equal(skuXuong("QD26001", "Xanh than", "150"), "QD26001XANHTHAN150");
    assert.equal(skuXuong("ADT26001", "Đỏ", 160), "ADT26001DO160");
    assert.equal(skuXuong("ADT25005", "Ghi sáng", 130), "ADT25005GHISANG130");
  });
  it("nhập xưởng: cộng theo số kho đếm, bỏ ô 0, id theo phiếu và mã", () => {
    const r = dongNhapXuong({ id: 51, ngay: "2026-11-30", ghi_luc: "2026-11-30T09:00:00Z", dong: [{ mau: "Đỏ", size: "160", kho_dem: 14 }, { mau: "Đỏ", size: "170", kho_dem: 0 }, { mau: "Đỏ", size: "160", kho_dem: 1 }] }, "ADT26001");
    assert.equal(r.length, 1);
    assert.equal(r[0].id, "xuong:51:ADT26001DO160");
    assert.equal(r[0].so_luong, 15);
    assert.equal(r[0].loai, "nhap_xuong");
    assert.equal(r[0].luc, "2026-11-30T09:00:00.000Z");
  });
  it("nhập hoàn: chỉ lượt Nhập kho sau mốc; lượt hủy là số âm; Không nhập bỏ qua", () => {
    const at = Date.parse("2026-11-30T03:00:00Z");
    const r = dongNhapHoan([
      { id: "m1", sku: "qd26001den170", qty: 2, kind: "nhap", at },
      { id: "m2", sku: "QD26001DEN170", qty: -2, kind: "nhap", at: at + 1 },
      { id: "m3", sku: "QD26001DEN170", qty: 1, kind: "bo", at },
      { id: "m4", sku: "QD26001DEN170", qty: 1, kind: "nhap", at: Date.parse("2026-11-29T10:00:00Z") },
    ]);
    assert.deepEqual(r.map((x) => [x.id, x.sku, x.so_luong]), [["hoan:m1", "QD26001DEN170", 2], ["hoan:m2", "QD26001DEN170", -2]]);
  });
});

describe("sổ kho: phiếu hàng về sửa số", () => {
  const p = { id: 60, ngay: "2026-11-30", ghi_luc: "2026-11-30T09:00:00Z", dong: [{ mau: "Đỏ", size: "160", kho_dem: 14 }, { mau: "Đen", size: "150", kho_dem: 5 }] };
  const muc = dongNhapXuong(p, "ADT26001");
  const now = "2026-11-30T10:00:00.000Z";
  it("lần đầu: ghi đủ, id gốc", () => {
    const r = chenhNhapXuong(60, muc, new Map(), now);
    assert.deepEqual(r.map((x) => [x.id, x.so_luong]), [["xuong:60:ADT26001DEN150", 5], ["xuong:60:ADT26001DO160", 14]]);
  });
  it("chạy lại khi đã đủ: không ghi gì", () => {
    assert.deepEqual(chenhNhapXuong(60, muc, new Map([["ADT26001DO160", [14, 1]], ["ADT26001DEN150", [5, 1]]]), now), []);
  });
  it("sửa số kho đếm 14 → 15, bỏ dòng Đen: ghi phần chênh với id mới", () => {
    const sua = dongNhapXuong({ ...p, dong: [{ mau: "Đỏ", size: "160", kho_dem: 15 }] }, "ADT26001");
    const r = chenhNhapXuong(60, sua, new Map([["ADT26001DO160", [14, 1]], ["ADT26001DEN150", [5, 1]]]), now);
    assert.deepEqual(r.map((x) => [x.id, x.so_luong]), [["xuong:60:ADT26001DEN150:1", -5], ["xuong:60:ADT26001DO160:1", 1]]);
  });
  it("phiếu bị xóa: ghi đảo hết", () => {
    const r = chenhNhapXuong("60", [], new Map([["ADT26001DO160", [15, 2]]]), now);
    assert.deepEqual(r.map((x) => [x.id, x.so_luong, x.chung_tu]), [["xuong:60:ADT26001DO160:2", -15, "hang-ve:60"]]);
  });
});

describe("sổ kho: chốt kiểm một mẫu", () => {
  const mocs = new Map([
    ["QD26001DEN150", { so_moc: 30, moc_luc: "2026-11-29T14:41:00.000Z" }],
    ["QD26001DEN160", { so_moc: 5, moc_luc: "2026-11-29T14:41:00.000Z" }],
  ]);
  const dong = new Map([["QD26001DEN150", [
    { luc: "2026-11-30T03:00:00.000Z", so_luong: -2, loai: "xuat_dong" },
    { luc: "2026-12-02T03:00:00.000Z", so_luong: -1, loai: "xuat_dong" }, // sau lúc đếm: không tính vào sổ trước
  ]]]);
  const at = Date.parse("2026-12-01T11:00:00Z");
  const entries = [
    { sku: "QD26001DEN150", qty: 20, at: at - 1000 },
    { sku: "QD26001DEN150", qty: 7, at },
    { sku: "QD26001BE170", qty: 4, at: at - 500 },
    { sku: "QD26002DEN150", qty: 9, at }, // mẫu khác: bỏ
  ];
  it("số đếm từng phân loại, sổ trước lúc đếm, chênh; mã có mốc mà không đếm thấy = 0", () => {
    const r = tinhChotKiem("QD26001", entries, mocs, dong);
    assert.equal(r.luc, new Date(at).toISOString());
    assert.deepEqual(r.dong, [
      { sku: "QD26001BE170", dem: 4, truoc: null, chenh: null },
      { sku: "QD26001DEN150", dem: 27, truoc: 28, chenh: -1 },
      { sku: "QD26001DEN160", dem: 0, truoc: 5, chenh: -5 },
    ]);
  });
  it("lượt hủy (số âm) trừ khỏi số đếm; chưa đếm mẫu này thì không có gì để chốt", () => {
    const r = tinhChotKiem("QD26001", [{ sku: "QD26001DEN150", qty: 5, at }, { sku: "QD26001DEN150", qty: -5, at }], new Map(), new Map());
    assert.deepEqual(r.dong, [{ sku: "QD26001DEN150", dem: 0, truoc: null, chenh: null }]);
    assert.deepEqual(tinhChotKiem("QD26001", [], mocs, dong), { luc: null, dong: [] });
  });
});
