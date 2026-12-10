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
