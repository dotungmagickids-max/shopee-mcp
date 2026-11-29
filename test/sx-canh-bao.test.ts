/** Cảnh báo sản xuất: tin gộp cho anh (số liệu giả). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tinCanhBao, type CanhBao } from "../src/lib/sx-canh-bao";

const cb = (loai: string, muc: CanhBao["muc"], doi: CanhBao["doi_tuong"], noi: string): CanhBao => ({ khoa: loai + noi, muc, doi_tuong: doi, loai, phieu_dat_id: 1, ma_hang: "MA26001", noi_dung: noi });

describe("tinCanhBao", () => {
  it("chỉ gộp cảnh báo cho anh, nhóm theo loại, loại có mức cao lên trước, thoát ký tự HTML", () => {
    const t = tinCanhBao([
      cb("vai_tre", "vua", "anh", "Vải V-A trễ 2 ngày"),
      cb("pa_cho_duyet", "cao", "anh", "MA26001 L2: phương án <PA1> chờ duyệt"),
      cb("pa_cho_chot", "thap", "xuong", "chờ giác"),
    ], "2026-12-01")!;
    assert.match(t, /^<b>Sản xuất: 2 việc cần xử lý \(01\/12\/2026\)<\/b>/);
    assert.ok(t.indexOf("Phương án chờ Magickids duyệt") < t.indexOf("Vải trễ hẹn về"));
    assert.ok(t.includes("&lt;PA1&gt;"));
    assert.ok(!t.includes("chờ giác"));
  });
  it("không có cảnh báo cho anh thì không gửi; quá 8 việc một loại thì gọn lại", () => {
    assert.equal(tinCanhBao([cb("pa_cho_chot", "thap", "xuong", "x")], "2026-12-01"), null);
    const nhieu = Array.from({ length: 11 }, (_, i) => cb("lo_tre", "vua", "anh", `Lô ${i}`));
    assert.match(tinCanhBao(nhieu, "2026-12-01")!, /… và 3 việc nữa/);
  });
});
