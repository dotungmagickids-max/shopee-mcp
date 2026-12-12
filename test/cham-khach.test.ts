/** Bàn chăm khách: luật quyết định của người duyệt và vé đăng nhập app "cskh" (hàm thuần, không cần database). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";
process.env.TOKEN_ENC_KEY = "test-encryption-key-0123456789abcdef";
process.env.KHO_API_KEY = "kho-key-123456";
delete process.env.CSKH_API_KEY;

const ck = await import("../src/lib/cham-khach");
const tk = await import("../src/lib/tai-khoan");
const route = await import("../src/app/api/cham-khach/route");
const keo = await import("../src/lib/cham-khach-keo");

const the = (over: Record<string, unknown> = {}) => ({ rev: 2, trang_thai: "cho" as const, du_lieu: { draft: "Dạ mẫu này 169K ạ", images: ["https://a/1.jpg"] }, ...over });

describe("bàn chăm khách: quyết định của người duyệt", () => {
  it("gửi nguyên câu là send; sửa câu rồi gửi tự thành edit_send (bài học)", () => {
    const a = ck.chuanQuyetDinh({ action: "send", rev: 2, text: " Dạ mẫu này 169K ạ " }, the());
    assert.deepEqual(a, { hanh_dong: "send", noi_dung: { text: "Dạ mẫu này 169K ạ", original: "Dạ mẫu này 169K ạ", images: ["https://a/1.jpg"] } });
    const b = ck.chuanQuyetDinh({ action: "send", rev: 2, text: "Dạ mẫu này 169K, miễn ship ạ" }, the());
    assert.equal(typeof b === "object" && b.hanh_dong, "edit_send");
    assert.equal(ck.chuanQuyetDinh({ action: "send", rev: 2, text: "  " }, the()), "Câu gửi đang trống");
  });

  it("thẻ đã soạn lại (rev khác) hoặc đã có người bấm thì từ chối", () => {
    assert.match(ck.chuanQuyetDinh({ action: "send", rev: 1, text: "x" }, the()) as string, /vừa được soạn lại/);
    assert.match(ck.chuanQuyetDinh({ action: "send", rev: 2, text: "x" }, the({ trang_thai: "duyet" })) as string, /đã có người xử lý/);
    assert.match(ck.chuanQuyetDinh({ action: "skip", rev: 2 }, the({ trang_thai: "soan_lai" })) as string, /chờ soạn lại/);
    assert.equal(ck.chuanQuyetDinh({ action: "xoa", rev: 2 }, the()), "Hành động không hợp lệ");
  });

  it("soạn lại cần có thay đổi; ghi sản phẩm, bán kèm, ghi chú", () => {
    assert.match(ck.chuanQuyetDinh({ action: "redraft", rev: 2 }, the()) as string, /Chưa đổi/);
    const r = ck.chuanQuyetDinh({ action: "redraft", rev: 2, products: ["QD26001", 5, ""], upsell: ["ADT26001"], note: " khách hỏi màu đen " }, the());
    assert.deepEqual(r, { hanh_dong: "redraft", noi_dung: { products: ["QD26001"], upsell: ["ADT26001"], note: "khách hỏi màu đen", original: "Dạ mẫu này 169K ạ" } });
    assert.deepEqual([ck.trangThaiSau("send"), ck.trangThaiSau("edit_send"), ck.trangThaiSau("skip"), ck.trangThaiSau("redraft")], ["duyet", "duyet", "bo", "soan_lai"]);
  });

  it("thẻ ra trang kèm trạng thái và người bấm", () => {
    const row = { id: "t1", rev: 3, kenh: "Magic Kids", trang_thai: "soan_lai" as const, du_lieu: { customer: "Chị A", draft: "x" }, cap_nhat: "" };
    const c = ck.theRaTrang(row, { hanh_dong: "redraft", noi_dung: { products: ["QD26001"], upsell: ["ADT26001"] }, boi: "van" });
    assert.deepEqual([c.id, c.rev, c.channel, c.redrafting, c.decided, c.by, c.redraft_products], ["t1", 3, "Magic Kids", true, false, "van", "QD26001 + bán kèm ADT26001"]);
    const d = ck.theRaTrang({ ...row, trang_thai: "da_gui" });
    assert.deepEqual([d.decided, d.sent, d.redrafting], [true, true, false]);
  });
});

describe("bàn chăm khách: đăng nhập", () => {
  it("vé app cskh ký bằng mã dẫn xuất, không mở được app khác và ngược lại", () => {
    const v = tk.taoVeV2("cskh", "Vân")!;
    assert.ok(v, "không cần thêm biến môi trường CSKH_API_KEY");
    assert.equal(tk.veV2HopLe(v.ve, "cskh"), "Vân");
    assert.equal(tk.veV2HopLe(v.ve, "kho"), null);
    assert.equal(tk.veV2HopLe(tk.taoVeV2("kho", "Vân")!.ve, "cskh"), null);
    assert.equal(tk.veV2HopLe(v.ve.replace(/.$/, (c) => (c === "0" ? "1" : "0")), "cskh"), null);
  });

  it("API từ chối khi không có vé hoặc vé app khác", async () => {
    const goi = (ve?: string) => route.GET(new Request("https://x/api/cham-khach", { headers: ve ? { "x-mk-key": ve } : {} }));
    assert.equal((await goi()).status, 401);
    assert.equal((await goi(process.env.KHO_API_KEY)).status, 401);
    assert.equal((await goi(tk.taoVeV2("kho", "Vân")!.ve)).status, 401);
    const p = await route.POST(new Request("https://x/api/cham-khach", { method: "POST", body: "{}" }));
    assert.equal(p.status, 401);
  });
});

describe("bàn chăm khách: tổng kết và lịch chăm lại", () => {
  const now = Date.parse("2026-12-11T05:00:00Z"); // 12h trưa 11/12 giờ VN
  const q = (the_id: string, hanh_dong: string, boi: string, gioTruoc: number, snap: any, them: any = {}) => ({ the_id, hanh_dong, boi, luc: new Date(now - gioTruoc * 3600_000).toISOString(), noi_dung: { snap, ...them } });
  const S = (over: any = {}) => ({ channel: "Magic Kids", wait_min: 4, chac: "chac", products: ["QD26001"], order_tong: null, ...over });

  it("đếm khách, gửi nguyên câu, soạn lại, chốt, doanh thu; bỏ thẻ mẫu khi không xin", () => {
    const qd = [
      q("a", "send", "van", 1, S({ order_tong: 338 })),
      q("b", "redraft", "van", 3, S(), { products: ["QD26002"] }), // nhận sai sản phẩm
      q("b", "edit_send", "van", 2, S({ wait_min: 10, products: ["QD26002"] })),
      q("c", "skip", "hien", 26, S({ channel: "Shopee" })),
      q("d", "redraft", "hien", 2, S(), { products: ["QD26001"], note: "thêm màu" }), // còn chờ soạn lại
      q("mau-1", "send", "van", 1, S()),
      q("cu", "send", "van", 24 * 10, S()), // ngoài 7 ngày
    ];
    const t = ck.tinhTongKet(qd, 7, false, now);
    assert.deepEqual([t.tu, t.den, t.ngay.length], ["2026-12-05", "2026-12-11", 7]);
    assert.deepEqual([t.tong.khach, t.tong.gui, t.tong.gui_nguyen, t.tong.sua, t.tong.nguoi_lam, t.tong.soan_lai, t.tong.dang_soan_lai], [4, 2, 1, 1, 1, 2, 1]);
    assert.deepEqual([t.tong.chot, t.tong.doanh_thu, t.tong.cho_tb, t.sai_sp], [1, 338, 7, 1]);
    assert.deepEqual(t.nguoi.map((n) => [n.ten, n.khach]), [["van", 2], ["hien", 2]]);
    assert.equal(t.ngay.find((n) => n.ngay === "2026-12-10")!.nguoi_lam, 1);
    assert.equal(ck.tinhTongKet(qd, 7, true, now).tong.khach, 5, "tính cả thẻ mẫu khi xin");
    assert.equal(ck.tinhTongKet(qd, 1, false, now).tong.khach, 3, "hôm nay");
  });

  it("ngày hẹn: còn mấy ngày, quá hạn, chưa hẹn", () => {
    assert.equal(ck.conNgay("2026-12-11", now), 0);
    assert.equal(ck.conNgay("2026-12-14", now), 3);
    assert.equal(ck.conNgay("2026-12-09", now), -2);
    assert.equal(ck.conNgay(null, now), null);
    assert.equal(ck.phutCho(new Date(now - 7 * 60_000).toISOString(), now), 7);
  });

  it("ghi lịch chăm lại: kiểm kết quả, ngày hẹn, không có gì thì từ chối", () => {
    assert.deepEqual(ck.chuanChamLai({ card_id: "a", ket_qua: "can_nhac", hen: "2026-12-14", ghi_chu: " chờ lương " }), { the_id: "a", loai: "hen_tay", cot: { ket_qua: "can_nhac", hen: "2026-12-14", ghi_chu: "chờ lương" } });
    assert.deepEqual(ck.chuanChamLai({ card_id: "a", trang_thai: "xong" }), { the_id: "a", loai: "hen_tay", cot: { trang_thai: "xong" } });
    // Loại chăm theo quy trình: nhận hàng, báo giá chưa phản hồi; loại mới thêm sau vẫn nhận.
    assert.deepEqual(ck.chuanChamLai({ the_id: "k1", loai: "nhan_hang", hen: "2026-12-14", khach: { customer: "Khách mẫu" } }), { the_id: "k1", loai: "nhan_hang", cot: { khach: { customer: "Khách mẫu" }, hen: "2026-12-14" } });
    assert.equal((ck.chuanChamLai({ card_id: "a", loai: "sinh_nhat_be", hen: "2026-12-14" }) as any).loai, "sinh_nhat_be");
    assert.equal(ck.chuanChamLai({ card_id: "a", loai: "Nhận hàng", hen: "2026-12-14" }), "Loại chăm không hợp lệ");
    assert.equal(ck.chuanChamLai({ card_id: "a", ket_qua: "xyz" }), "Kết quả không hợp lệ");
    assert.equal(ck.chuanChamLai({ card_id: "a", hen: "14/12" }), "Ngày hẹn không hợp lệ");
    assert.equal(ck.chuanChamLai({ card_id: "a" }), "Chưa có gì để lưu");
    assert.equal(ck.chuanChamLai({ hen: "2026-12-14" }), "Thiếu mã thẻ");
  });

  it("ảnh chụp thẻ lúc bấm: kênh, phút chờ, sản phẩm, tổng đơn nháp", () => {
    const sn = ck.chupThe({ channel: "Magic Kids", customer_at: new Date(now - 5 * 60_000).toISOString(), chac: "ngo", products: [{ ma: "QD26001" }, { ma: "ADT26001" }], order: { tong: 338, items: [] } }, now);
    assert.deepEqual(sn, { channel: "Magic Kids", wait_min: 5, chac: "ngo", products: ["QD26001", "ADT26001"], order_tong: 338 });
  });
});

describe("bàn chăm khách: máy chủ kéo tin Pancake thành thẻ (không dùng AI)", () => {
  const P = { id: "111", ten: "Magic Kids" };
  const H = { id: "111_999", capNhat: Date.parse("2026-12-11T03:00:00Z"), ten: "Khách thử", adIds: [] as string[] };
  const m = (id: string, gio: string, tu: "khach" | "shop", chu: string, anh: string[] = []) => ({
    id, inserted_at: `2026-12-11T${gio}`, message: chu,
    from: tu === "shop" ? { id: "111", admin_name: "Vân" } : { id: "999" },
    attachments: anh.map((url) => ({ type: "photo", url })),
  });
  const tin = (...ds: any[]) => ds.map((x) => keo.tinChoThe(x, "111")!).filter(Boolean);

  it("đọc tin: bên gửi, chữ, ảnh https; bỏ tin đã gỡ", () => {
    const t = keo.tinChoThe(m("1", "02:00:00", "khach", "<b>Quần này</b> còn size 140 không", ["https://a/1.jpg", "http://x/2.jpg"]), "111")!;
    assert.deepEqual([t.who, t.text, t.imgs], ["khach", "Quần này còn size 140 không", ["https://a/1.jpg"]]);
    assert.equal(keo.tinChoThe(m("2", "02:01:00", "shop", "Dạ còn ạ"), "111")!.who, "shop");
    assert.equal(keo.tinChoThe({ ...m("3", "02:02:00", "khach", "x"), is_removed: true }, "111"), null);
    assert.equal(keo.rutHoiThoaiMoi({ id: "c1", type: "COMMENT", updated_at: "2026-12-11T02:00:00" }), null, "chỉ lấy hộp thư");
    assert.equal(keo.rutHoiThoaiMoi({ id: "111_999", type: "INBOX", updated_at: "2026-12-11T02:00:00", from: { name: "Khách thử" } })!.ten, "Khách thử");
  });

  it("tin cuối của khách, chưa có thẻ: tạo thẻ chờ soạn, gộp các tin khách liền cuối thành câu hỏi", () => {
    const v = keo.xuLyHoiThoai(H, tin(m("1", "02:00:00", "shop", "Chào mẹ"), m("2", "02:58:00", "khach", "Giá bao nhiêu"), m("3", "02:59:00", "khach", "", ["https://a/1.jpg"])), P, null);
    assert.equal(v.viec, "ghi");
    if (v.viec !== "ghi") return;
    assert.deepEqual([v.trang_thai, v.rev, v.du_lieu.cho_soan, v.du_lieu.draft, v.du_lieu.ask], ["cho", 0, true, "", "Giá bao nhiêu · [ảnh]"]);
    assert.deepEqual([v.du_lieu.customer, v.du_lieu.channel, v.du_lieu.page_id, v.du_lieu.conversation_id], ["Khách thử", "Magic Kids", "111", "111_999"]);
    assert.equal(v.du_lieu.customer_at, "2026-12-11T02:58:00.000Z", "giờ chờ tính từ tin khách đầu tiên chưa được trả lời");
    assert.deepEqual(v.du_lieu.customer_images, ["https://a/1.jpg"]);
    assert.equal((v.du_lieu.thread as any[]).length, 3);
  });

  it("AI soạn xong thì hết chờ soạn; khách nhắn tiếp thì chờ soạn lại, giữ câu soạn cũ và sản phẩm", () => {
    const t1 = tin(m("2", "02:58:00", "khach", "Giá bao nhiêu"));
    const v1 = keo.xuLyHoiThoai(H, t1, P, null) as any;
    const sauAi = ck.gopTheAi(v1.du_lieu, { draft: "Dạ 169K ạ", products: [{ ma: "QD26001" }], thread: [], customer: "AI không được đổi tên" });
    assert.deepEqual([sauAi.cho_soan, sauAi.draft, sauAi.customer, (sauAi.thread as any[]).length, sauAi.soan_cho], [false, "Dạ 169K ạ", "Khách thử", 1, "2026-12-11T02:58:00.000Z"]);
    const the = { rev: 0, trang_thai: "cho" as const, du_lieu: sauAi };
    assert.equal(keo.xuLyHoiThoai(H, t1, P, the).viec, "bo_qua", "không có tin mới: không ghi lại");
    const v2 = keo.xuLyHoiThoai(H, [...t1, ...tin(m("5", "03:05:00", "khach", "Có màu đen không"))], P, the) as any;
    assert.deepEqual([v2.viec, v2.rev, v2.du_lieu.cho_soan, v2.du_lieu.draft, v2.du_lieu.products.length, v2.du_lieu.ask], ["ghi", 0, true, "Dạ 169K ạ", 1, "Giá bao nhiêu · Có màu đen không"]);
    assert.deepEqual(ck.gopTheAi(undefined, { draft: "x" }), { draft: "x" }, "thẻ AI tự tạo: ghi nguyên");
  });

  it("nhân viên đã trả lời trên Pancake: rút thẻ đang chờ; thẻ đã duyệt chờ gửi thì không đụng", () => {
    const t = tin(m("2", "02:58:00", "khach", "Giá bao nhiêu"), m("3", "03:01:00", "shop", "Dạ 169K ạ"));
    assert.equal(keo.xuLyHoiThoai(H, t, P, { rev: 0, trang_thai: "cho", du_lieu: {} }).viec, "dong");
    assert.equal(keo.xuLyHoiThoai(H, t, P, null).viec, "bo_qua");
    assert.equal(keo.xuLyHoiThoai(H, tin(m("2", "02:58:00", "khach", "alo")), P, { rev: 0, trang_thai: "duyet", du_lieu: {} }).viec, "bo_qua");
  });

  it("thẻ đã gửi mà khách nhắn tiếp: mở lại thẻ, rev tăng, câu soạn cũ bỏ", () => {
    const v = keo.xuLyHoiThoai(H, tin(m("9", "03:30:00", "khach", "Chốt nhé")), P, { rev: 2, trang_thai: "da_gui", du_lieu: { draft: "câu cũ", products: [{ ma: "QD26001" }] } }) as any;
    assert.deepEqual([v.viec, v.trang_thai, v.rev, v.du_lieu.draft, v.du_lieu.products, v.du_lieu.cho_soan], ["ghi", "cho", 3, "", undefined, true]);
  });

  it("id thẻ ổn định theo page và hội thoại", () => {
    assert.equal(keo.idThe("111", "111_999"), "111_999", "trùng mã thẻ phiên CSKH tự đặt");
  });

  it("thẻ AI đã tự ghi (có câu soạn, ghi sau tin khách cuối): máy chủ chỉ bổ sung hội thoại, không báo chờ soạn, giữ tên kênh", () => {
    const t = tin(m("2", "02:58:00", "khach", "Giá bao nhiêu"));
    const the = { rev: 1, trang_thai: "cho" as const, cap_nhat: "2026-12-11T03:10:00Z", du_lieu: { draft: "Dạ 169K ạ", channel: "FB Magic Kids", products: [{ ma: "QD26001" }] } };
    const v = keo.xuLyHoiThoai(H, t, P, the) as any;
    assert.deepEqual([v.viec, v.rev, v.du_lieu.cho_soan, v.du_lieu.draft, v.du_lieu.channel, v.du_lieu.nguon_tin], ["ghi", 1, false, "Dạ 169K ạ", "FB Magic Kids", "pancake"]);
    // Khách nhắn sau khi AI ghi thẻ → chờ soạn.
    const v2 = keo.xuLyHoiThoai(H, [...t, ...tin(m("5", "03:20:00", "khach", "Có màu đen không"))], P, the) as any;
    assert.equal(v2.du_lieu.cho_soan, true);
  });
});

describe("bàn chăm khách: thẻ quảng cáo trong đoạn chat, giữ xuống dòng", () => {
  const P = { id: "111", ten: "Magic Kids" };
  it("tin nhiều dòng giữ xuống dòng, bỏ thẻ HTML", () => {
    assert.equal(keo.chuTin("Thông tin áo\r✔ Giá: 160K\r\n* Combo 3 áo   135K<br>Freeship <b>250k</b>"), "Thông tin áo\n✔ Giá: 160K\n* Combo 3 áo 135K\nFreeship 250k");
  });

  it("tin quảng cáo khách bấm: thành thẻ quảng cáo, tra tên và mã sản phẩm theo mã quảng cáo của hội thoại", () => {
    const ad = keo.tinChoThe({ id: "ad-1", inserted_at: "2026-12-10T16:07:58", from: { id: "111" }, attachments: [{ type: "ad_click", url: "https://www.facebook.com/1619210810246172" }] }, "111")!;
    assert.deepEqual([ad.who, ad.qc!.url, ad.qc!.ad_id, ad.text], ["shop", "https://www.facebook.com/1619210810246172", "", ""]);
    const hoi = keo.tinChoThe({ id: "m2", inserted_at: "2026-12-10T16:08:03", from: { id: "999" }, message: "Tư vấn" }, "111")!;
    const H = { id: "111_999", capNhat: 1, ten: "Khách thử", adIds: ["120238033", "120249682769460434"] };
    const v = keo.xuLyHoiThoai(H, [ad, hoi], P, null, new Map([["120249682769460434", { ten: "QD26036-P01-A01", ma: "QD26036" }]])) as any;
    assert.equal(v.viec, "ghi");
    assert.deepEqual(v.du_lieu.quang_cao, { url: "https://www.facebook.com/1619210810246172", ad_id: "120249682769460434", ten: "QD26036-P01-A01", ma: "QD26036", anh: "" });
    assert.deepEqual(v.du_lieu.thread[0].qc.ma, "QD26036");
    assert.equal(v.du_lieu.ask, "Tư vấn");
    assert.deepEqual(keo.rutHoiThoaiMoi({ id: "111_999", type: "INBOX", updated_at: "2026-12-11T02:00:00", ad_ids: ["120249682769460434"] })!.adIds, ["120249682769460434"]);
  });

  it("mã sản phẩm của quảng cáo lấy theo tên quảng cáo, không lấy mã bán nhiều nhất", () => {
    assert.equal(keo.maCuaQuangCao("QD26036-P01-A01", "ADT25002"), "QD26036");
    assert.equal(keo.maCuaQuangCao("adt25002 - video 3", "QD26001"), "ADT25002");
    assert.equal(keo.maCuaQuangCao("Bài viết: Sale 12.12", "QD26001"), "QD26001", "tên không có mã: dùng mã bán nhiều nhất");
    assert.equal(keo.maCuaQuangCao("Bài viết: Sale 12.12", ""), "");
    assert.equal(keo.maCuaQuangCao("ADT26001.ADT26002-P01-A01", "QD26001"), "ADT26001,ADT26002", "quảng cáo 2 mẫu");
  });

  it("video, ghi âm, tệp khác có nhãn riêng", () => {
    const t = (type: string) => keo.tinChoThe({ id: "x", inserted_at: "2026-12-10T16:07:58", from: { id: "999" }, attachments: [{ type }] }, "111")!.text;
    assert.deepEqual([t("video"), t("audio"), t("file")], ["[video]", "[ghi âm]", "[tệp đính kèm]"]);
  });
});

describe("bàn chăm khách: rút thẻ khách đã có đơn trên Pancake POS", () => {
  const hoi = "2026-12-11T00:30:00.000Z";
  const the = (id: string, du: Record<string, unknown> = {}) => ({ id, du_lieu: { customer_at: hoi, page_id: "999", ...du } });
  const don = (ma: string, hoiThoai: string, luc: string, trangThai = 0) => ({ ma, trangThai, taoLuc: Date.parse(luc), hoiThoai, page: "999", sdtBam: "" });
  it("đơn tạo sau câu khách hỏi, cùng mã hội thoại: rút thẻ", () => {
    assert.deepEqual(keo.theCoDon([the("999_100")], [don("9001", "999_100", "2026-12-11T01:08:31Z")]), [{ id: "999_100", ma: "9001" }]);
  });
  it("mã hội thoại trên đơn thiếu tiền tố page vẫn khớp", () => {
    assert.equal(keo.theCoDon([the("999_111")], [don("1", "111", "2026-12-11T01:00:00Z")]).length, 1);
  });
  it("đơn hủy, đơn của hội thoại khác, đơn quá cũ: giữ thẻ", () => {
    const ds = [don("2", "999_111", "2026-12-11T01:00:00Z", 6), don("3", "999_222", "2026-12-11T01:00:00Z"), don("4", "999_111", "2026-12-10T10:00:00Z")];
    assert.deepEqual(keo.theCoDon([the("999_111")], ds), []);
  });
  it("đơn trước câu hỏi trong 6 giờ (khách nhắn cảm ơn sau khi lên đơn): rút thẻ", () => {
    assert.equal(keo.theCoDon([the("999_111")], [don("5", "999_111", "2026-12-11T00:00:00Z")]).length, 1);
  });
  it("đơn đã dùng để rút thẻ một lần: khách nhắn tiếp thì thẻ ở lại", () => {
    assert.deepEqual(keo.theCoDon([the("999_111", { don_rut: "5" })], [don("5", "999_111", "2026-12-11T00:00:00Z")]), []);
  });
  it("thẻ mở lại vẫn giữ mã đơn đã rút", () => {
    const tin = [{ who: "khach" as const, text: "bao giờ giao ạ", imgs: [], luc: Date.parse("2026-12-11T02:00:00Z") }];
    const v = keo.xuLyHoiThoai({ id: "999_111", capNhat: 0, ten: "K", adIds: [] }, tin, { id: "999", ten: "Magic Kids" }, { rev: 1, trang_thai: "dong", du_lieu: { don_rut: "5", draft: "x" } });
    assert.equal(v.viec, "ghi");
    assert.equal((v as any).du_lieu.don_rut, "5");
  });
});

describe("bàn chăm khách: AI không mở lại thẻ Pancake đã rút", () => {
  const pk = { nguon_tin: "pancake" };
  it("thẻ Pancake đã rút / đã gửi / để người làm / đã duyệt: AI ghi rev mới vẫn giữ nguyên", () => {
    for (const tt of ["dong", "da_gui", "bo", "duyet"] as const) assert.equal(ck.aiDuocGhi({ rev: 0, trang_thai: tt, du_lieu: pk }, 1), false, tt);
  });
  it("thẻ Pancake đang chờ hoặc chờ soạn lại: AI ghi rev mới được", () => {
    assert.equal(ck.aiDuocGhi({ rev: 0, trang_thai: "cho", du_lieu: pk }, 1), true);
    assert.equal(ck.aiDuocGhi({ rev: 1, trang_thai: "soan_lai", du_lieu: pk }, 2), true);
  });
  it("thẻ AI tự tạo (kênh khác) đã đóng: khách hỏi tiếp thì AI mở lại bằng rev mới", () => {
    assert.equal(ck.aiDuocGhi({ rev: 1, trang_thai: "dong", du_lieu: {} }, 2), true);
  });
  it("rev cũ hoặc cùng rev mà thẻ đã xử lý: giữ nguyên", () => {
    assert.equal(ck.aiDuocGhi({ rev: 2, trang_thai: "cho", du_lieu: {} }, 1), false);
    assert.equal(ck.aiDuocGhi({ rev: 1, trang_thai: "duyet", du_lieu: {} }, 1), false);
    assert.equal(ck.aiDuocGhi({ rev: 1, trang_thai: "cho", du_lieu: pk }, 1), true);
  });
});

describe("bàn chăm khách: khách chỉ gửi sticker / like không mở lại thẻ", () => {
  const page = "999";
  const tinShop = { who: "shop" as const, text: "Dạ em lên đơn cho chị rồi ạ", imgs: [], luc: Date.parse("2026-12-11T02:00:00Z") };
  it("tin sticker / like / thả cảm xúc của khách thành cam_xuc", () => {
    const t1 = keo.tinChoThe({ id: "m1", inserted_at: "2026-12-11T02:01:00", from: { id: "kh" }, attachments: [{ type: "sticker", url: "https://scontent.xx.fbcdn.net/a.png" }] }, page);
    const t2 = keo.tinChoThe({ id: "m2", inserted_at: "2026-12-11T02:01:00", from: { id: "kh" }, attachments: [{ type: "photo", url: "https://scontent.xx.fbcdn.net/v/t39.1997-6/39178562_1505197616293642_5411344281094848512_n.png" }] }, page);
    const t3 = keo.tinChoThe({ id: "m3", inserted_at: "2026-12-11T02:01:00", from: { id: "kh" }, attachments: [{ type: "photo", url: "https://content.pancake.vn/2-2612/a.jpg" }] }, page);
    assert.equal(t1?.cam_xuc, true);
    assert.equal(t2?.cam_xuc, true);
    assert.equal(t3?.cam_xuc, undefined);
  });
  it("shop trả lời rồi khách gửi like: thẻ đang chờ bị rút, thẻ đã đóng giữ nguyên", () => {
    const like = { who: "khach" as const, text: "👍", imgs: [], luc: Date.parse("2026-12-11T02:01:00Z"), cam_xuc: true };
    const h = { id: "999_1", capNhat: 0, ten: "K", adIds: [] };
    assert.equal(keo.xuLyHoiThoai(h, [tinShop, like], { id: page, ten: "P" }, { rev: 1, trang_thai: "cho", du_lieu: {} }).viec, "dong");
    assert.equal(keo.xuLyHoiThoai(h, [tinShop, like], { id: page, ten: "P" }, { rev: 1, trang_thai: "dong", du_lieu: {} }).viec, "bo_qua");
  });
  it("khách hỏi thật sau like: vẫn mở lại thẻ", () => {
    const like = { who: "khach" as const, text: "👍", imgs: [], luc: Date.parse("2026-12-11T02:01:00Z"), cam_xuc: true };
    const hoi = { who: "khach" as const, text: "bao giờ giao ạ", imgs: [], luc: Date.parse("2026-12-11T02:05:00Z") };
    const v = keo.xuLyHoiThoai({ id: "999_1", capNhat: 0, ten: "K", adIds: [] }, [tinShop, like, hoi], { id: page, ten: "P" }, { rev: 1, trang_thai: "dong", du_lieu: {} });
    assert.equal(v.viec, "ghi");
    assert.equal((v as any).du_lieu.ask, "bao giờ giao ạ");
  });
});

describe("bàn chăm khách: máy chủ gửi ngay và gắn sẵn tồn POS", async () => {
  const gui = await import("../src/lib/cham-khach-gui");
  const ton = await import("../src/lib/cham-khach-ton");
  const pk = { nguon_tin: "pancake", page_id: "999", conversation_id: "999_1" };
  const gio = (h: number) => Date.parse(`2026-12-11T${String((h - 7 + 24) % 24).padStart(2, "0")}:30:00Z`);
  it("chỉ gửi ngay thẻ inbox Pancake có khóa, trong giờ 7h–22h", () => {
    assert.equal(gui.lyDoKhongGui({ id: "999_1", du_lieu: pk }, true, gio(10)), null);
    assert.match(String(gui.lyDoKhongGui({ id: "999_1", du_lieu: pk }, true, gio(22))), /ngoài giờ/);
    assert.match(String(gui.lyDoKhongGui({ id: "999_1", du_lieu: pk }, true, gio(6))), /ngoài giờ/);
    assert.match(String(gui.lyDoKhongGui({ id: "999_1", du_lieu: pk }, false, gio(10))), /khóa/);
    assert.match(String(gui.lyDoKhongGui({ id: "spo_1", du_lieu: { page_id: "x", conversation_id: "y" } }, true, gio(10))), /không phải/);
    assert.match(String(gui.lyDoKhongGui({ id: "mau-demo-01", du_lieu: pk }, true, gio(10))), /mẫu/);
  });
  it("sale đã nhắn sau câu khách hỏi thì không gửi chồng; like của khách không tính", () => {
    const hoi = "2026-12-11T02:00:00.000Z";
    const khach = { who: "khach" as const, text: "còn size ko", imgs: [], luc: Date.parse(hoi) };
    const shop = { who: "shop" as const, text: "dạ còn ạ", imgs: [], luc: Date.parse(hoi) + 60_000 };
    const like = { who: "khach" as const, text: "👍", imgs: [], luc: Date.parse(hoi) + 120_000, cam_xuc: true };
    assert.equal(gui.saleDaTraLoi([khach], hoi), false);
    assert.equal(gui.saleDaTraLoi([khach, shop], hoi), true);
    assert.equal(gui.saleDaTraLoi([khach, shop, like], hoi), true);
  });
  it("tồn POS gộp theo mã → màu → size, âm thành 0, chỉ mã cần", () => {
    const v = (ma: string, mau: string, size: string, q: number) => ({ product: { display_id: ma }, remain_quantity: q, fields: [{ name: "MÀU", value: mau }, { name: "SIZE SỐ", value: size }] });
    const kq = ton.gopTon([v("QD26001", "BE", "140", -3), v("QD26001", "ĐEN", "140", 5), v("QD26001", "ĐEN", "150", 2), v("ADT1", "X", "1", 9)], new Set(["QD26001"]));
    assert.deepEqual(kq, { QD26001: { be: { "140": 0 }, "đen": { "140": 5, "150": 2 } } });
  });
});

describe("bàn chăm khách: khách nhắn thêm thì không gửi câu cũ", async () => {
  const gui = await import("../src/lib/cham-khach-gui");
  const moc = "2026-12-11T03:05:00.000Z";
  const k = (giay: number, cam = false) => ({ who: "khach" as const, text: "x", imgs: [], luc: Date.parse(moc) + giay * 1000, ...(cam ? { cam_xuc: true } : {}) });
  it("tin khách mới sau pk_tin_cuoi: câu đã cũ", () => {
    assert.equal(gui.khachNhanThem([k(0), k(27)], { pk_tin_cuoi: moc }), true);
  });
  it("chỉ tin cũ, hoặc khách chỉ thả like: vẫn gửi", () => {
    assert.equal(gui.khachNhanThem([k(-60), k(0)], { pk_tin_cuoi: moc }), false);
    assert.equal(gui.khachNhanThem([k(0), k(30, true)], { pk_tin_cuoi: moc }), false);
  });
  it("thẻ không có pk_tin_cuoi thì so với customer_at", () => {
    assert.equal(gui.khachNhanThem([k(10)], { customer_at: moc }), true);
  });
});

describe("bàn chăm khách: câu soạn cũ khi máy chủ đã kéo tin mới vào thẻ", async () => {
  const gui = await import("../src/lib/cham-khach-gui");
  it("pk_tin_cuoi đã là tin mới nhưng soan_cho còn tin cũ: câu đã cũ", () => {
    const t = (s: string) => ({ who: "khach" as const, text: "x", imgs: [], luc: Date.parse(s) });
    assert.equal(gui.khachNhanThem([t("2026-12-11T03:00:00Z"), t("2026-12-11T03:05:27Z")], { soan_cho: "2026-12-11T03:00:00.000Z", pk_tin_cuoi: "2026-12-11T03:05:27.000Z" }), true);
  });
});

describe("bàn chăm khách: máy chủ soạn câu bằng API", async () => {
  const soan = await import("../src/lib/cham-khach-soan");
  it("đọc khối JSON trong câu trả lời, bỏ chữ thừa", () => {
    assert.equal(soan.docKetQuaSoan('Đây: {"draft":"Dạ 169K ạ","products":[]} xong')?.draft, "Dạ 169K ạ");
    assert.equal(soan.docKetQuaSoan("không có json"), null);
    assert.equal(soan.docKetQuaSoan('{"khong":"co draft"}'), null);
  });
  it("phần thẻ có đoạn chat, câu khách hỏi, tồn đúng mã liên quan, không lộ mã khác", () => {
    const t = soan.phanThe({ channel: "Magic Kids", quang_cao: { ten: "QD26001-P01", ma: "QD26001" }, ask: "còn size 150 ko", thread: [{ who: "khach", text: "còn size 150 ko", luc: "2026-12-11T10:00:00Z" }], don_cu: { so: 2 } }, { QD26001: { be: { "150": 53 } }, ADT1: { x: { "1": 9 } } });
    assert.match(t, /KHÁCH VỪA HỎI: còn size 150 ko/);
    assert.match(t, /"QD26001"/);
    assert.doesNotMatch(t, /ADT1/);
    assert.match(t, /đã mua 2 đơn/);
  });
  it("phần hệ thống có luật shop và danh mục", () => {
    const h = soan.phanHeThong("- miễn ship từ 500K", [{ ma: "QD26001", gia: "169K" }], []);
    assert.match(h, /miễn ship từ 500K/);
    assert.match(h, /QD26001/);
  });
});

describe("bàn chăm khách: thẻ nào để AI trên máy soạn khi đã bật API", async () => {
  const soan = await import("../src/lib/cham-khach-soan");
  const now = Date.parse("2026-12-11T11:00:00Z");
  const pk = "2026-12-11T10:59:30.000Z";
  it("API đang soạn hoặc tin còn mới: AI trên máy không soạn", () => {
    assert.equal(soan.deAiMay({ soan_api_dang: now - 10_000, pk_tin_cuoi: pk }, true, now), false);
    assert.equal(soan.deAiMay({ pk_tin_cuoi: pk }, true, now), false);
  });
  it("API tắt, tin đã cũ, hoặc API đã bỏ thẻ: AI trên máy soạn", () => {
    assert.equal(soan.deAiMay({ pk_tin_cuoi: pk }, false, now), true);
    assert.equal(soan.deAiMay({ pk_tin_cuoi: "2026-12-11T10:50:00.000Z" }, true, now), true);
    assert.equal(soan.deAiMay({ pk_tin_cuoi: pk, soan_api_bo: pk }, true, now), true);
  });
});

describe("bàn chăm khách: máy chủ gắn ảnh theo luật sau khi Gemini soạn", async () => {
  const soan = await import("../src/lib/cham-khach-soan");
  const dm = [{ ma: "ADT25002", images: ["https://content.pancake.vn/a1.jpg", "https://content.pancake.vn/a2.jpg"] }, { ma: "QD26001", images: ["https://content.pancake.vn/q1.jpg"] }];
  it("mẫu nhắc trong câu mà thiếu ảnh thì thêm 1 ảnh; hỏi số đo thì kèm bảng size", () => {
    const anh = soan.ganAnhTheoLuat("Áo 149K ạ, bé cao nặng bao nhiêu chị?", ["ADT25002", "QD26001"], [], dm);
    assert.deepEqual(anh, ["https://content.pancake.vn/a1.jpg", "https://content.pancake.vn/q1.jpg", soan.ANH_BANG_SIZE]);
  });
  it("đã có ảnh của mẫu thì không thêm; shop đã gửi bảng size thì thôi", () => {
    const anh = soan.ganAnhTheoLuat("Bé nặng bao nhiêu kg chị?", ["ADT25002"], ["https://content.pancake.vn/a2.jpg"], dm, [{ who: "shop", imgs: ["https://content.pancake.vn/2-2606/2026/6/2/b31b3830c424d1fde7291c745f6f3b47cc640de6.jpg"] }]);
    assert.deepEqual(anh, ["https://content.pancake.vn/a2.jpg"]);
  });
  it("câu không hỏi số đo thì không kèm bảng size", () => {
    assert.ok(!soan.ganAnhTheoLuat("Dạ em gửi đơn cho chị nha", [], [], dm).includes(soan.ANH_BANG_SIZE));
  });
});

describe("bàn chăm khách: đo thời gian soạn câu", async () => {
  const ck = await import("../src/lib/cham-khach");
  it("ghi sổ đo theo ngày và nguồn, giữ 35 ngày", () => {
    let so: any = {};
    so = ck.themDoSoan(so, "2026-12-12", "may-api", [20, 25]);
    so = ck.themDoSoan(so, "2026-12-12", "may-ai", [90]);
    assert.deepEqual(so["2026-12-12"], { "may-api": [20, 25], "may-ai": [90] });
    for (let i = 1; i <= 40; i++) so = ck.themDoSoan(so, `2026-10-${String(i).padStart(2, "0")}`, "may-api", [1]);
    assert.equal(Object.keys(so).length, 35);
    assert.ok(so["2026-12-12"]);
  });
  it("trung vị, lâu nhất, % dưới 30 giây trong khoảng ngày", () => {
    const so = { "2026-12-12": { "may-api": [20, 25, 28], "may-ai": [90] }, "2026-12-01": { "may-api": [5] } };
    const t = ck.tinhDoSoan(so, "2026-12-06", "2026-12-12");
    assert.equal(t.cau, 4);
    assert.equal(t.trung_vi_giay, 28);
    assert.equal(t.lau_nhat_giay, 90);
    assert.equal(t.duoi_30s, 75);
    assert.equal(t.nguon.find((n) => n.ten === "Phòng Trực chat")?.cau, 1);
  });
});

describe("bàn chăm khách: đếm khách hỏi size không có", async () => {
  const ck = await import("../src/lib/cham-khach");
  it("gộp qua các lần soạn, bỏ trùng", () => {
    const g = ck.gopHetSize([{ ma: "qd26001", mau: "Đen", size: "130" }], [{ ma: "QD26001", mau: "đen", size: "130" }, { ma: "QD26001", size: "120" }, { ma: "", size: "1" }]);
    assert.equal(g.length, 2);
    assert.equal(g[0].ma, "QD26001");
  });
  it("đếm theo mã × size, mỗi hội thoại 1 khách", () => {
    const d = ck.demHetSize([
      { du_lieu: { het_size: [{ ma: "QD26001", mau: "Đen", size: "130" }, { ma: "QD26001", mau: "Xám", size: "130" }] } },
      { du_lieu: { het_size: [{ ma: "QD26001", mau: "Đen", size: "130" }] } },
      { du_lieu: {} },
    ]);
    assert.deepEqual(d[0], { ma: "QD26001", size: "130", khach: 2, mau: { "Đen": 2, "Xám": 1 } });
  });
  it("thẻ Pancake giữ het_size cũ khi AI ghi lần sau", () => {
    const o = ck.gopTheAi({ nguon_tin: "pancake", het_size: [{ ma: "QD26001", size: "130" }] }, { draft: "x", het_size: [] });
    assert.equal((o.het_size as unknown[]).length, 1);
  });
});

describe("bàn chăm khách: điền mã quảng cáo cho thẻ cũ", async () => {
  const k = await import("../src/lib/cham-khach-keo");
  it("thẻ có ad_id mà thiếu mã thì điền theo bảng tra", () => {
    const m = new Map([["111", { ten: "QD26036-P01-A01", ma: "QD26036" }]]);
    assert.deepEqual(k.dienQcCu({ ad_id: "111", ten: "", ma: "" }, m), { ad_id: "111", ten: "QD26036-P01-A01", ma: "QD26036" });
    assert.equal(k.dienQcCu(null, m), null);
  });
});
