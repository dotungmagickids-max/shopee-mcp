import { test } from "node:test";
import assert from "node:assert/strict";
import { maTuSoHoan, tinhDoiSoat, type DonShopee } from "../src/lib/doi-soat-don";

const NOW = Date.parse("2026-12-08T10:00:00+07:00");
const ngay = (d: number) => new Date(NOW - d * 86400_000).toISOString();
const d = (sn: string, st: string, lay?: number, tien = 100000): DonShopee => ({ order_sn: sn, shop_id: 1, order_status: st, total_amount: tien, pickup_done_time: lay ? Math.floor((NOW - lay * 86400_000) / 1000) : null });

test("xếp chặng theo trạng thái Shopee, sổ hoàn và sổ hủy", () => {
  const vids = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].map((m, i) => ({ ma_don: m.toLowerCase(), bat_dau: ngay(i + 1) }));
  const don = [d("A", "READY_TO_SHIP"), d("B", "SHIPPED", 1), d("C", "TO_CONFIRM_RECEIVE", 2), d("D", "COMPLETED", 3), d("E", "COMPLETED", 4), d("F", "TO_RETURN", 4), d("G", "TO_RETURN", 5), d("H", "CANCELLED"), d("I", "CANCELLED")];
  const tien = [{ order_sn: "D", escrow_amount: 85000, refund_amount: 0 }];
  const r = tinhDoiSoat(vids, don, tien, new Set(["G"]), new Set(["I"]), NOW);
  const c = Object.fromEntries(r.map((x) => [x.ma_don, x.chang]));
  assert.deepEqual(c, { A: "cho_lay", B: "dang_giao", C: "da_giao_chua_thu", D: "da_thu_tien", E: "da_giao_chua_thu", F: "dang_hoan", G: "hoan_ve_kho", H: "huy_chua_lay", I: "huy_lay_lai", J: "chua_co_so" });
  const dd = r.find((x) => x.ma_don === "D")!;
  assert.equal(dd.tien_ve, 85000);
  assert.equal(dd.ngay_tu_dong, 4);
  assert.equal(dd.ngay_tu_lay, 3);
});

test("đóng lại nhiều lần thì tính lần đóng đầu", () => {
  const r = tinhDoiSoat([{ ma_don: "X", bat_dau: ngay(1) }, { ma_don: "X", bat_dau: ngay(3) }], [d("X", "READY_TO_SHIP")], [], new Set(), new Set(), NOW);
  assert.equal(r.length, 1);
  assert.equal(r[0].ngay_tu_dong, 3);
});

test("mã kiện hoàn đã về lấy từ sổ hoàn (chỉ kiện có tình trạng)", () => {
  const s = maTuSoHoan({ "R:1": { state: "dung", code: "abc" }, "Q:2": { state: "khongvideo", code: "XYZ", codes: ["SPX1"] }, "R:3": { code: "CHUA" } });
  assert.deepEqual([...s].sort(), ["ABC", "SPX1", "XYZ"]);
});

test("gồm cả đơn chưa đóng và đơn đã đi mà không có video; bỏ đơn chưa thanh toán, hủy khi chưa đóng, đặt trước ngày tính", () => {
  const tao = (d: number) => Math.floor((NOW - d * 86400_000) / 1000);
  const don: DonShopee[] = [
    { ...d("M1", "READY_TO_SHIP"), create_time: tao(1) },
    { ...d("M2", "SHIPPED", 1), create_time: tao(3) },
    { ...d("M3", "UNPAID"), create_time: tao(1) },
    { ...d("M4", "CANCELLED"), create_time: tao(1) },
    { ...d("M5", "READY_TO_SHIP"), create_time: tao(20) },
  ];
  const r = tinhDoiSoat([], don, [], new Set(), new Set(), NOW, NOW - 10 * 86400_000);
  const c = Object.fromEntries(r.map((x) => [x.ma_don, [x.chang, x.khong_video, x.ngay_tu_dong]]));
  assert.deepEqual(c, { M1: ["chua_dong", false, 1], M2: ["dang_giao", true, 3], M4: ["huy_truoc_dong", false, 1] });
});

test("ví Shopee: tiền vào ví là đã thu tiền; có lần rút sau đó là đã thanh toán", () => {
  const vids = ["P", "Q", "R"].map((m) => ({ ma_don: m, bat_dau: ngay(9) }));
  const don = [d("P", "COMPLETED", 8), d("Q", "COMPLETED", 8), d("R", "TO_CONFIRM_RECEIVE", 8)];
  const vi = {
    thu: new Map([["P", { luc: NOW - 5 * 86400_000, tien: 90000 }], ["Q", { luc: NOW - 1 * 86400_000, tien: 80000 }]]),
    rut: new Map([[1, [NOW - 3 * 86400_000]]]),
  };
  const r = tinhDoiSoat(vids, don, [], new Set(), new Set(), NOW, 0, vi);
  const c = Object.fromEntries(r.map((x) => [x.ma_don, [x.chang, x.tien_ve, x.tt_luc != null]]));
  assert.deepEqual(c, { P: ["da_thanh_toan", 90000, true], Q: ["da_thu_tien", 80000, false], R: ["da_giao_chua_thu", null, false] });
});

test("đọc ví: chỉ lấy giao dịch hoàn tất, không giữ tên người mua, chia khoảng 15 ngày", async () => {
  const calls: any[] = [];
  const call = async (_s: number, _e: string, p: any) => {
    calls.push(p);
    if (p.transaction_type === "ESCROW_VERIFIED_ADD" && p.page_no === 0 && p.create_time_from === 0)
      return { response: { transaction_list: [{ status: "COMPLETED", create_time: 100, order_sn: "ab1", amount: 5000, buyer_name: "x" }, { status: "PENDING", create_time: 101, order_sn: "ab2", amount: 1 }], more: false } };
    if (p.transaction_type === "WITHDRAWAL_CREATED" && p.create_time_from === 0) return { response: { transaction_list: [{ status: "COMPLETED", create_time: 200, amount: -5000 }], more: false } };
    return { response: { transaction_list: [], more: false } };
  };
  const { docViShopee } = await import("../src/lib/doi-soat-don");
  const v = await docViShopee(1, 0, 20 * 86400, call);
  assert.deepEqual(v.thu, [["AB1", { luc: 100000, tien: 5000 }]]);
  assert.deepEqual(v.rut, [200000]);
  assert.equal(calls.filter((p) => p.page_no === 0).length, 4); // 2 khoảng × 2 loại
});

test("Viettel: đọc ngày giờ VN, chỉ giữ cột số và trạng thái (bỏ tên, SĐT, địa chỉ)", async () => {
  const { ngayVn, cleanVtpVanDon } = await import("../src/lib/doi-soat-don");
  assert.equal(ngayVn("08/12/2026 07:38:55"), Date.parse("2026-12-08T07:38:55+07:00"));
  const r = cleanVtpVanDon([{ ma: "pke1593352995", tao: "08/12/2026 07:38:55", tt: "Đã tiếp nhận", cod: "259,000", cuoc: 16500, dsoat: "Chưa đối soát COD", luc: "08/12/2026 07:39:00", nguoi_nhan: "X", sdt: "0900000000", dia_chi: "Y" }, { ma: "xx" }]);
  assert.equal(r.length, 1);
  assert.deepEqual(Object.keys(r[0]).sort(), ["cod", "cuoc", "cuoc_hoan", "dsoat", "luc", "ly_do", "ma", "tao", "tt"]);
  assert.equal(r[0].ma, "PKE1593352995");
  assert.equal(r[0].cod, 259000);
});

test("Viettel: chặng theo trạng thái và đối soát COD; giữ mốc lần đầu giao / nhận COD", async () => {
  const { changViettel, gopVtp } = await import("../src/lib/doi-soat-don");
  const v = (tt: string, dsoat = "Chưa đối soát COD") => ({ ma: "PKE1", tao: NOW - 5 * 86400_000, tt, ly_do: "", cod: 200000, cuoc: 16000, dsoat, luc: NOW - 2 * 86400_000 });
  const c = (x: any, dong: number | null = NOW - 5 * 86400_000, ve = new Set<string>(), ll = new Set<string>()) => changViettel("PKE1", x, dong, ve, ll, [], NOW).chang;
  assert.equal(c(v("Đã tiếp nhận")), "cho_lay");
  assert.equal(c(v("Đã tiếp nhận"), null), "chua_dong");
  assert.equal(c(v("Đang giao hàng")), "dang_giao");
  assert.equal(c(gopVtp(undefined, v("Giao thành công"), NOW)), "da_thu_tien");
  assert.equal(c(v("Giao thành công", "Đã nhận COD")), "da_thanh_toan");
  assert.equal(c(v("Giao thành công", "Không có COD")), "da_thanh_toan");
  assert.equal(c(v("Đã trả")), "dang_hoan");
  assert.equal(c(v("Đã trả"), NOW, new Set(["PKE1"])), "hoan_ve_kho");
  assert.equal(c(v("Shop hủy lấy")), "huy_chua_lay");
  assert.equal(c(null), "chua_co_so");
  const a = gopVtp(undefined, v("Giao thành công"), NOW);
  assert.equal(a.giao_luc, NOW - 2 * 86400_000);
  assert.equal(a.nhan_luc, null);
  const b = gopVtp(a, v("Giao thành công", "Đã nhận COD"), NOW + 86400_000);
  assert.equal(b.giao_luc, a.giao_luc);
  assert.equal(b.nhan_luc, NOW + 86400_000);
  const r = changViettel("PKE1", b, NOW - 5 * 86400_000, new Set(), new Set(), [], NOW + 86400_000);
  assert.equal(r.tien_ve, 184000);
  assert.equal(r.tt_luc, NOW + 86400_000);
});

test("TikTok: chặng theo trạng thái, bảng đối soát và lần chuyển ngân hàng; bỏ đơn chưa trả tiền và hủy khi chưa đóng", async () => {
  const { changTiktok, donTiktokTu } = await import("../src/lib/doi-soat-don");
  const o = (status: string, x: any = {}) => donTiktokTu({ id: "587" + status.length, status, create_time: Math.floor((NOW - 5 * 86400_000) / 1000), payment: { total_amount: "179999" }, tracking_number: "8628", ...x });
  const dong = NOW - 4 * 86400_000;
  const c = (d: any, thu: any = null, rut: number[] = [], dl: number | null = dong) => changTiktok(d, dl, thu, rut, new Set(), new Set(), NOW)?.chang ?? null;
  assert.equal(c(o("UNPAID")), null);
  assert.equal(c(o("CANCELLED"), null, [], null), "huy_truoc_dong");
  assert.equal(c(o("CANCELLED")), "huy_chua_lay");
  assert.equal(c(o("AWAITING_SHIPMENT"), null, [], null), "chua_dong");
  assert.equal(c(o("AWAITING_COLLECTION")), "cho_lay");
  assert.equal(c(o("IN_TRANSIT")), "dang_giao");
  assert.equal(c(o("DELIVERED")), "da_giao_chua_thu");
  const thu = { luc: NOW - 2 * 86400_000, tien: 106922 };
  assert.equal(c(o("COMPLETED"), thu), "da_thu_tien");
  assert.equal(c(o("COMPLETED"), thu, [NOW - 86400_000]), "da_thanh_toan");
  assert.equal(c(o("COMPLETED"), thu, [NOW - 3 * 86400_000]), "da_thu_tien"); // lần chuyển trước lúc thu
  assert.equal(c(o("COMPLETED"), { luc: thu.luc, tien: -1620 }), "hoan_tien"); // tiền <= 0 = khách trả hàng, hoàn tiền; đơn đặt trước mốc gửi nhầm địa chỉ (anh 08/12) → loại
  const r = changTiktok(o("IN_TRANSIT", { collection_time: Math.floor((NOW - 3 * 86400_000) / 1000) }), dong, null, [], new Set(), new Set(), NOW)!;
  assert.equal(r.ngay_tu_lay, 3);
  // đơn đã giao mà tiền đối soát <= 0 = khách trả hàng, đã hoàn tiền (anh 08/12: hàng hoàn gửi nhầm địa chỉ → loại)
  const tra = o("COMPLETED");
  assert.equal(changTiktok(tra, dong, { luc: NOW, tien: -3000 }, [], new Set(), new Set(), NOW, NOW + 1)!.chang, "hoan_tien");
  assert.equal(changTiktok(tra, dong, { luc: NOW, tien: -3000 }, [], new Set(), new Set(), NOW, NOW - 30 * 86400_000)!.chang, "dang_hoan");
  assert.equal(changTiktok(tra, dong, null, [], new Set(), new Set(), NOW, NOW + 1)!.chang, "da_giao_chua_thu");
  assert.equal(r.gia_tri, 179999);
});

test("quyền xem Đối soát đơn: chỉ anh Tùng, anh Dũng (và mã chung của hệ thống)", async () => {
  const { donSo, mocDonSo, KET_THUC } = await import("../src/lib/doi-soat-don");
  const moc = mocDonSo("");
  assert.equal(new Date(moc).toISOString(), "2026-11-24T17:00:00.000Z");
  const truoc = moc - 1, sau = moc + 1;
  const kq = donSo([
    { chang: "dang_hoan", tao_luc: truoc }, { chang: "huy_chua_lay", tao_luc: truoc }, { chang: "dang_giao", tao_luc: truoc },
    { chang: "dang_hoan", tao_luc: sau }, { chang: "huy_chua_lay", tao_luc: null },
  ] as any, moc);
  assert.deepEqual(kq.map((r: any) => r.chang), ["hoan_don_so", "huy_don_so", "dang_giao", "dang_hoan", "huy_chua_lay"]);
  assert.ok(KET_THUC.has("hoan_don_so") && KET_THUC.has("huy_don_so") && KET_THUC.has("da_thu_tien"));
  const { tomTatDoiSoat } = await import("../src/lib/doi-soat-don");
  const T11 = Date.parse("2026-11-10T03:00:00Z"), T12 = Date.parse("2026-12-02T03:00:00Z");
  const r = (chang: string, tao: number, kenh = "Shopee") => ({ ma_don: chang + tao, chang, tao_luc: tao, kenh, dong_luc: null, lay_luc: null, thu_luc: null, gia_tri: 100, tien_ve: null, trang_thai: null, ngay_tu_dong: null, ngay_tu_lay: null, khong_video: false } as any);
  const tt = tomTatDoiSoat([r("dang_giao", T11), r("da_thanh_toan", T11), r("da_thu_tien", T11, "Facebook"), r("dang_giao", T12)], { thang: "2026-11", toiDa: 10 });
  assert.equal(tt.theo_thang_dat["2026-11"].don, 3);
  assert.equal(tt.theo_thang_dat["2026-11"].con_do, 1); // đã thu (tiền về ví) tính là kết thúc (anh 08/12)
  assert.deepEqual(tt.don_chua_ket_thuc.ds.map((x: any) => x.chang), ["dang_giao"]);
  assert.equal(tomTatDoiSoat([r("dang_giao", T11), r("da_thu_tien", T11, "Facebook")], { chang: ["dang_giao"], toiDa: 10 }).don_chua_ket_thuc.tong, 1);
  const { duocXemDoiSoat } = await import("../src/lib/doi-soat-don");
  assert.equal(duocXemDoiSoat("anh Tùng", ""), true);
  assert.equal(duocXemDoiSoat(" dũng ", ""), true);
  assert.equal(duocXemDoiSoat("Hiền", ""), false);
  assert.equal(duocXemDoiSoat("Khánh", ""), false);
  assert.equal(duocXemDoiSoat(null, ""), false); // mã chung không xem được (08/12/2026)
  assert.equal(duocXemDoiSoat("Hiền", "anh Tùng, Hiền"), true);
});

test("phí vận chuyển, phí hoàn: Shopee từ escrow (hoàn chưa có số = 2.700đ), Viettel tổng phí", async () => {
  const { phiShopee, changViettel } = await import("../src/lib/doi-soat-don");
  assert.deepEqual(phiShopee({ actual_shipping_fee: 30000, shopee_shipping_rebate: 15000, buyer_paid_shipping_fee: 5000, shipping_fee_discount_from_3pl: 0, reverse_shipping_fee: 0 }, "da_thanh_toan"), { phi_vc: 10000, phi_hoan: 0 });
  assert.deepEqual(phiShopee(null, "dang_hoan"), { phi_vc: null, phi_hoan: 2700 });
  const v = (tt: string) => ({ ma: "PKE1", tao: NOW - 5 * 86400_000, tt, ly_do: "", cod: 200000, cuoc: 16000, dsoat: "Chưa đối soát COD", luc: NOW });
  const g = changViettel("PKE1", v("Giao thành công"), NOW - 5 * 86400_000, new Set(), new Set(), [], NOW);
  assert.equal(g.phi_vc, 16000); assert.equal(g.phi_hoan, 0);
  const h = changViettel("PKE1", v("Đã trả"), NOW - 5 * 86400_000, new Set(), new Set(), [], NOW);
  assert.equal(h.phi_vc, 0); assert.equal(h.phi_hoan, 16000);
  assert.equal(changViettel("PKE1", v("Shop hủy lấy"), null, new Set(), new Set(), [], NOW).chang, "huy_truoc_dong");
});

test("Shopee trả hàng sau khi giao: có trả hàng → đang hoàn / hoàn về kho; hoàn tiền không trả hàng → hoan_tien", () => {
  const vids = ["R1", "R2", "R3"].map((m) => ({ ma_don: m, bat_dau: ngay(9) }));
  const don = [d("R1", "COMPLETED", 8), d("R2", "COMPLETED", 8), d("R3", "COMPLETED", 8)];
  const tra = new Map([["R1", { can_tra: true }], ["R2", { can_tra: true }], ["R3", { can_tra: false }]]);
  const r = tinhDoiSoat(vids, don, [], new Set(["R2"]), new Set(), NOW, 0, { thu: new Map(), rut: new Map() }, tra);
  assert.deepEqual(Object.fromEntries(r.map((x) => [x.ma_don, x.chang])), { R1: "dang_hoan", R2: "hoan_ve_kho", R3: "hoan_tien" });
});

test("Viettel: đơn không COD là đã thanh toán nhưng không đưa vào đo tốc độ về tài khoản", async () => {
  const { changViettel } = await import("../src/lib/doi-soat-don");
  const x = changViettel("PKE1", { ma: "PKE1", tao: NOW - 5 * 86400_000, tt: "Giao thành công", ly_do: "", cod: 0, cuoc: 16000, dsoat: "Không có COD", luc: NOW - 86400_000 }, NOW - 5 * 86400_000, new Set(), new Set(), [], NOW);
  assert.equal(x.chang, "da_thanh_toan");
  assert.equal(x.tt_luc, null);
});

test("Viettel: nhập lại file có đơn đã nhận COD từ trước thì không ghi mốc nhận COD mới", async () => {
  const { gopVtp } = await import("../src/lib/doi-soat-don");
  const v = { ma: "PKE1", tao: NOW - 9 * 86400_000, tt: "Giao thành công", ly_do: "", cod: 200000, cuoc: 16000, dsoat: "Đã nhận COD", luc: NOW - 7 * 86400_000 };
  const lan1 = gopVtp(undefined, v, NOW);
  assert.equal(lan1.nhan_luc, null);
  const lan2 = gopVtp(lan1, v, NOW + 3600_000);
  assert.equal(lan2.nhan_luc, null);
});

test("phí hoàn: Viettel lấy cột phí hoàn nếu có, không thì tổng phí; danh sách và tổng tháng có phí hoàn", async () => {
  const { changViettel, cleanVtpVanDon, tomTatDoiSoat } = await import("../src/lib/doi-soat-don");
  const NOW = Date.parse("2026-12-08T05:00:00Z");
  const [co, khong] = cleanVtpVanDon([
    { ma: "PKE1000001", tao: "01/12/2026 08:00:00", tt: "Đã trả", cod: 300000, cuoc: 40000, cuoc_hoan: "18,000", dsoat: "Chưa đối soát COD" },
    { ma: "PKE1000002", tao: "01/12/2026 08:00:00", tt: "Đã trả", cod: 300000, cuoc: 40000, cuoc_hoan: "", dsoat: "Chưa đối soát COD" },
  ]);
  assert.equal(co.cuoc_hoan, 18000);
  assert.equal(khong.cuoc_hoan, null);
  const a = changViettel("PKE1000001", co, NOW - 5 * 86400_000, new Set(), new Set(), [], NOW);
  const b = changViettel("PKE1000002", khong, NOW - 5 * 86400_000, new Set(), new Set(), [], NOW);
  assert.equal(a.chang, "dang_hoan");
  assert.equal(a.phi_hoan, 18000);
  assert.equal(b.phi_hoan, 40000);
  const tt = tomTatDoiSoat([{ ...a, kenh: "Facebook" }, { ...b, kenh: "Facebook" }], { chang: ["dang_hoan"], toiDa: 10 });
  assert.deepEqual(tt.theo_thang_dat["2026-12"].phi_hoan, { Facebook: { don: 2, tien: 58000 } });
  assert.deepEqual(tt.don_chua_ket_thuc.ds.map((x: any) => x.phi_hoan), [18000, 40000]);
});

test("#818 mục 1: chỉ hỏi lại đơn Shopee còn dở quá 3 ngày, theo shop", async () => {
  const { donCanLamMoi } = await import("../src/lib/doi-soat-don");
  const NOW = Date.parse("2026-12-08T05:00:00Z");
  const s = (d: number) => Math.floor((NOW - d * 86400_000) / 1000);
  const kq = donCanLamMoi([
    { order_sn: "A", shop_id: 1, create_time: s(20), order_status: "SHIPPED" },
    { order_sn: "B", shop_id: 1, create_time: s(20), order_status: "COMPLETED" },
    { order_sn: "C", shop_id: 2, create_time: s(25), order_status: "PROCESSED" },
    { order_sn: "D", shop_id: 1, create_time: s(1), order_status: "READY_TO_SHIP" },
  ] as any, NOW);
  assert.deepEqual(kq, [[2, ["C"]], [1, ["A"]]]);
});

test("#818 mục 3: số đơn Pancake đi Viettel gộp vào dòng Viettel; đơn đi SPX lấy chặng theo Pancake", async () => {
  const { noiMaPancake, maCanTraPancake } = await import("../src/lib/doi-soat-don");
  assert.equal(maCanTraPancake("501064"), true);
  assert.equal(maCanTraPancake("SPXVN06043590530B"), true);
  assert.equal(maCanTraPancake("PKE1593728047"), false);
  assert.equal(maCanTraPancake("2611124UNQGPQ1"), false);
  const base = { shop_id: null, trang_thai: null, tao_luc: null, khong_video: false, lay_luc: null, gia_tri: null, tien_ve: null, thu_luc: null, tt_luc: null, hoan_tien: null, ngay_tu_dong: 1, ngay_tu_lay: null };
  const rows: any[] = [
    { ...base, ma_don: "501064", kenh: "Shopee", chang: "chua_co_so", dong_luc: 111 },
    { ...base, ma_don: "PKE1579902034", kenh: "Facebook", chang: "dang_giao", dong_luc: null, khong_video: true },
    { ...base, ma_don: "SPXVN06043590530B", kenh: "Facebook", chang: "chua_co_so", dong_luc: 222 },
  ];
  const get = async (path: string, p: Record<string, string | number>) => {
    if (path === "orders/501064") return { data: { status: 3, partner: { order_number_vtp: "PKE1579902034", extend_code: "PKE10974849396", partner_name: "VTP" } } };
    if (path === "orders" && p.search === "SPXVN06043590530B") return { data: [{ status: 3, status_name: "delivered", cod: 359000, partner_fee: 11000, partner: { partner_name: "SPX", extend_code: "SPXVN06043590530B" }, inserted_at: "2026-11-28T03:00:00" }] };
    throw new Error("không có");
  };
  const kq = await noiMaPancake(rows, new Set(), new Set(), get);
  assert.deepEqual(kq.rows.map((r) => r.ma_don), ["PKE1579902034", "SPXVN06043590530B"]);
  assert.equal(kq.rows[0].dong_luc, 111);
  assert.equal(kq.rows[0].khong_video, false);
  assert.equal(kq.rows[1].chang, "da_thu_tien");
  assert.equal(kq.rows[1].gia_tri, 359000);
  assert.equal(kq.rows[1].tao_luc, Date.parse("2026-11-28T03:00:00Z"));
});
