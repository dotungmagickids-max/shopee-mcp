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
