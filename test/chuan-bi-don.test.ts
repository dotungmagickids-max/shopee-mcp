/** Chuẩn bị đơn (bản chỉ đọc): lọc theo phiếu quy trình và so với lượt làm thật. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cheSdt, hoaTocPancake, ngayLamTruoc, phanLuot, soLuot, tomChup, type CbdNhom, type TonCho } from "../src/lib/chuan-bi-don";
import type { XuatOrder } from "../src/lib/kho";

const now = Date.parse("2026-12-24T00:31:00Z");
const pk = (system_id: number, sku: string, them: any = {}) => ({
  id: system_id, system_id, status: 0, order_sources_name: "Facebook", inserted_at: "2026-12-23T10:00:00",
  items: [{ quantity: 1, variation_info: { display_id: sku } }], ...them,
});
const sp = (id: string, sku: string, them: Partial<XuatOrder> = {}): XuatOrder => ({
  id, channel: "Shopee", shop: "Magickids", carrier: "SPX Express", group: "SPX", urgent: false, shipBy: now + 3600_000, created: now, eligible: true, reason: "",
  items: [{ sku, product: sku, name: "", detail: "", quantity: 1, image: "" }], ...them,
});
const ton = (o: Record<string, [number, number]>): TonCho => new Map(Object.entries(o).map(([k, [co, cho]]) => [k, { co, cho }]));
const chay = (pancake: any[], shopee: XuatOrder[] = [], t = ton({ A150: [50, 0] }), soat: string[] = []) => phanLuot({ now, pancake, shopee, ton: t, soat: new Set(soat) });
const ma = (l: ReturnType<typeof chay>, k: CbdNhom) => l.nhom[k].map((d) => d.id);

describe("phanLuot", () => {
  it("FB: lấy cả Mới và Đã xác nhận, đếm riêng", () => {
    const l = chay([pk(1, "A150"), pk(2, "A150", { status: 1 })]);
    assert.deepEqual(ma(l, "fbTuDay").sort(), ["1", "2"]);
    assert.deepEqual(l.fb, { moi: 1, daXacNhan: 1 });
  });
  it("đơn mã số Pancake nguồn Shopee / TikTok là đơn ngoài, lọc như FB (lỗi sót 504066)", () => {
    const l = chay([pk(504066, "A150", { order_sources_name: "Shopee" }), pk(504067, "A150", { order_sources_name: "Tiktok" })]);
    assert.deepEqual(ma(l, "fbTuDay").sort(), ["504066", "504067"]);
    assert.equal(l.nhom.fbTuDay[0].kenh, "Đơn ngoài");
  });
  it("đơn Shopee đồng bộ về Pancake không tính hai lần, món lấy theo mã Pancake", () => {
    const l = chay([pk(9, "A150", { id: "2612240ABC", order_sources_name: "Shopee", status: 1 })], [sp("2612240ABC", "SAI")]);
    assert.deepEqual(ma(l, "shopee"), ["2612240ABC"]);
    assert.equal(l.nhom.giu.length, 0);
    assert.equal(l.nhom.shopee[0].items[0].sku, "A150");
  });
  it("hỏa tốc nhận qua Pancake dù Shopee và partner_name ghi SPX Express (lỗi 05/12)", () => {
    const p = pk(9, "A150", { id: "2612240ABC", order_sources_name: "Shopee", status: 1, partner: { partner_name: "SPX Express" }, additional_info: { service_partner: "instant" } });
    assert.equal(hoaTocPancake(p), true);
    const l = chay([p], [sp("2612240ABC", "A150"), sp("261224THUONG", "A150")]);
    assert.deepEqual(ma(l, "hoaToc"), ["2612240ABC"]);
    assert.deepEqual(ma(l, "shopee"), ["261224THUONG"]);
  });
  it("TikTok chỉ lấy Đã xác nhận", () => {
    const t = (id: string, status: number) => pk(status + 10, "A150", { id, status, order_sources_name: "Tiktok" });
    const l = chay([t("587263114848921000", 1), t("587263114848921001", 0)]);
    assert.deepEqual(ma(l, "tiktok"), ["587263114848921000"]);
    assert.match(l.nhom.giu[0].lyDo, /chưa xác nhận/);
  });
  it("ghi chú thường và đơn đổi thì chờ chị Hiền kiểm; ghi chú chặn (đợi chốt, chưa gửi) thì giữ", () => {
    const l = chay([
      pk(1, "A150", { note: "khách dặn gọi trước" }),
      pk(2, "A150", { status: 1, note: "khách dặn gọi trước" }),
      pk(3, "A150", { note: "đơn đổi cầm 1 quần về" }),
      pk(4, "A150", { status: 1, note: "đợi chốt" }),
    ]);
    assert.deepEqual(ma(l, "giu"), ["4"]);
    assert.deepEqual(ma(l, "choChi").sort(), ["1", "2", "3"]);
    assert.match(l.nhom.choChi.find((d) => d.id === "3")!.lyDo, /GGDH/);
    assert.equal(l.nhom.fbTuDay.length, 0);
  });
  it("tồn: hết, không đủ cho cả lượt, đơn chờ hàng giữ, chưa đọc được đều bị giữ kèm lý do", () => {
    const t = ton({ HET: [0, 0], IT: [1, 0], CHO: [2, 2], A150: [50, 0] });
    const l = chay([pk(1, "HET"), pk(2, "IT"), pk(3, "IT"), pk(4, "CHO"), pk(5, "LA"), pk(6, "A150")], [], t);
    assert.deepEqual(ma(l, "fbTuDay"), ["6"]);
    const ly = Object.fromEntries(l.nhom.giu.map((d) => [d.id, d.lyDo]));
    assert.match(ly["1"], /tồn 0/);
    assert.match(ly["2"], /tồn 1, cả lượt cần 2/);
    assert.match(ly["4"], /đơn chờ hàng giữ 2/);
    assert.match(ly["5"], /chưa kiểm được tồn/);
  });
  it("Đã xác nhận không bị chặn vì đơn chờ hàng khác", () => {
    assert.deepEqual(ma(chay([pk(1, "CHO", { status: 1 })], [], ton({ CHO: [2, 2] })), "fbTuDay"), ["1"]);
  });
  it("không đọc được tồn thì không cho đơn nào đi", () => {
    const l = phanLuot({ now, pancake: [pk(1, "A150")], shopee: [sp("S1", "A150")], ton: null, soat: new Set() });
    assert.equal(l.nhom.fbTuDay.length + l.nhom.shopee.length, 0);
    assert.equal(l.nhom.giu.length, 2);
  });
  it("bỏ đơn đã lên Soát đơn, đơn Shopee đã chuẩn bị; có vận đơn mà chưa lên Soát đơn thì nêu ra", () => {
    const l = chay([pk(1, "A150"), pk(2, "A150", { partner: { extend_code: "PKE1" } })], [sp("S1", "A150", { arranged: true }), sp("S2", "A150")], undefined, ["1", "S2"]);
    assert.deepEqual(l.daSoat.sort(), ["1", "S2"]);
    assert.equal(l.nhom.shopee.length, 0);
    assert.match(l.nhom.giu[0].lyDo, /chưa lên Soát đơn/);
  });
  it("Annie Baby có mặt; hãng lạ đưa người kiểm", () => {
    const l = chay([], [sp("S1", "A150", { shop: "Annie Baby" }), sp("S2", "A150", { group: "Tủ, điểm nhận hàng" })]);
    assert.equal(l.nhom.shopee[0].shop, "Annie Baby");
    assert.deepEqual(ma(l, "choChi"), ["S2"]);
  });
  it("che SĐT trong ghi chú", () => {
    assert.equal(cheSdt("gọi 0912 345 678 trước"), "gọi ***678 trước");
    assert.equal(cheSdt("đổi đơn 504066 size 150"), "đổi đơn 504066 size 150");
    assert.doesNotMatch(chay([pk(1, "A150", { note: "đợi khách 0912345678" })]).nhom.giu[0].lyDo, /0912/);
  });
  it("đơn hôm trước chưa đóng", () => {
    const day = { ngay: "2026-12-23", codes: ["X1", "X2"], notes: { X2: { lyDo: "khách hủy" } }, resetAt: 0, updatedAt: 0 } as any;
    const video = [{ da_xoa: false, che_do: "DH", bat_dau: "2026-12-23T05:00:00Z", ma: "X1", ma_don: null, so_don: null }] as any;
    const l = phanLuot({ now, pancake: [], shopee: [], ton: ton({}), soat: new Set(), homTruoc: { day, video } });
    assert.deepEqual(l.homTruoc, { ngay: "2026-12-23", tong: 2, chuaDong: [{ ma: "X2", lyDo: "khách hủy", xuLy: "" }] });
  });
});

describe("so với lượt thật", () => {
  it("chỉ ra đơn máy thừa, đơn máy sót kèm lý do, tách theo lượt", () => {
    const c1 = { ...tomChup(chay([pk(1, "A150"), pk(2, "A150"), pk(3, "A150", { note: "đợi chốt" }), pk(4, "A150", { note: "đơn đổi cầm 1 áo về" })])), at: 1000 };
    const c2 = { at: 5000, di: ["9"], cho: [], giu: [], loi: [] } as any;
    const r = soLuot([c2, c1], [{ ma: "1", luc: 1500 }, { ma: "3", luc: 1600 }, { ma: "4", luc: 1600 }, { ma: "7", luc: 1700 }, { ma: "9", luc: 6000 }, { ma: "0", luc: 500 }]);
    assert.equal(r[0].khop, 1);
    assert.deepEqual(r[0].mayThua, ["2"]);
    assert.deepEqual(r[0].maySot.map((x) => x.ma), ["3", "7"]);
    assert.match(r[0].maySot[0].lyDo, /đợi chốt/);
    assert.equal(r[0].choDaDi, 1);
    assert.deepEqual([r[1].khop, r[1].mayThua.length, r[1].maySot.length], [1, 0, 0]);
  });
  it("ngày làm trước bỏ chủ nhật", () => {
    assert.equal(ngayLamTruoc("2026-12-28"), "2026-12-26");
    assert.equal(ngayLamTruoc("2026-12-24"), "2026-12-23");
  });
});
