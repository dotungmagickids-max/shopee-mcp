/** Nút Chuẩn bị đơn: máy chủ chỉ nhận đơn chính nó lọc là đi được, và khóa đúng người. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chonDuocBam, chuanBiBam, HAN_LOC_MS } from "../src/lib/chuan-bi-bam";
import type { CbdDon, CbdLuot } from "../src/lib/chuan-bi-don";

const luc9h = Date.parse("2026-12-25T02:00:00Z");
const don = (id: string, them: Partial<CbdDon> = {}): CbdDon => ({ id, kenh: "Shopee", shop: "Magickids", hang: "SPX", trangThai: "", han: null, tao: null, doi: false, ghiChu: "", items: [], lyDo: "", ...them });
const luot = (at: number, nhom: Partial<CbdLuot["nhom"]>): CbdLuot => ({ at, nhom: { hoaToc: [], shopee: [], tiktok: [], fbTuDay: [], choChi: [], giu: [], ...nhom }, fb: { moi: 0, daXacNhan: 0 }, daSoat: [], homTruoc: null, loi: [] });
const ma = (r: ReturnType<typeof chonDuocBam>) => r.lam.map((d) => d.id);

describe("chonDuocBam", () => {
  it("chỉ nhận đơn Shopee máy cho đi; đơn giữ, chờ chị, Facebook, mã lạ đều bị loại", () => {
    const l = luot(luc9h, { shopee: [don("A1")], choChi: [don("A2", { lyDo: "hãng lạ" })], giu: [don("A3", { lyDo: "tồn 0" })], fbTuDay: [don("500701", { kenh: "Facebook" })] });
    const r = chonDuocBam(l, ["a1", "A1", "A2", "A3", "500701", "LA"], luc9h);
    assert.deepEqual(ma(r), ["A1"]);
    assert.deepEqual(r.khong.map((k) => k.id), ["A2", "A3", "500701", "LA"]);
    assert.match(r.khong[1].reason, /tồn 0/);
  });
  it("hỏa tốc trước 8h không cho bấm, từ 8h thì được", () => {
    const t = Date.parse("2026-12-25T00:59:00Z");
    assert.deepEqual(ma(chonDuocBam(luot(t, { hoaToc: [don("H1", { hang: "Hỏa tốc" })], shopee: [don("A1")] }), ["H1", "A1"], t)), ["A1"]);
    assert.deepEqual(ma(chonDuocBam(luot(t, { hoaToc: [don("H1", { hang: "Hỏa tốc" })] }), ["H1"], t + 60_000)), ["H1"]);
  });
  it("đơn hỏa tốc của khách Facebook không chuẩn bị trên Shopee", () => {
    assert.deepEqual(ma(chonDuocBam(luot(luc9h, { hoaToc: [don("500702", { kenh: "Facebook", hang: "Hỏa tốc" })] }), ["500702"], luc9h)), []);
  });
  it("danh sách quá 10 phút thì không làm đơn nào", () => {
    assert.deepEqual(ma(chonDuocBam(luot(luc9h - HAN_LOC_MS - 1, { shopee: [don("A1")] }), ["A1"], luc9h)), []);
  });
});

describe("chuanBiBam: khóa", () => {
  it("mã truy cập chung (không có tên người) không bấm được, kể cả khi đã mở khóa", async () => {
    process.env.KHO_CHUAN_BI = "1";
    await assert.rejects(chuanBiBam(["A1"], "pickup", null), /tài khoản riêng/);
  });
  it("máy chủ chưa mở khóa thì không chạy", async () => {
    delete process.env.KHO_CHUAN_BI;
    await assert.rejects(chuanBiBam(["A1"], "pickup", "Hiền"), /chưa được mở khóa/);
  });
});
