import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { tinCanhBao, type CanhBao } from "../src/lib/sx-canh-bao";

const cb = (loai: string, muc: CanhBao["muc"], doi: CanhBao["doi_tuong"], noi: string): CanhBao => ({ khoa: loai + noi, muc, doi_tuong: doi, loai, phieu_dat_id: 1, ma_hang: "MA26001", noi_dung: noi });

describe("tinCanhBao", () => {
  it("chi tiết chỉ các loại của chủ shop, loại có mức cao lên trước, phần xưởng gộp một dòng, thoát ký tự HTML", () => {
    const t = tinCanhBao([
      cb("lo_tre", "vua", "anh", "Lô X trễ 2 ngày"),
      cb("pa_cho_duyet", "cao", "anh", "MA26001 L2: phương án <PA1> chờ duyệt"),
      cb("vai_tre", "vua", "anh", "Vải V-A trễ 2 ngày"),
      cb("pa_cho_chot", "thap", "xuong", "chờ giác"),
    ], "2026-12-01")!;
    assert.match(t, /^<b>Sản xuất: 2 việc cần anh xử lý \(01\/12\/2026\)<\/b>/);
    assert.ok(t.indexOf("Phương án chờ Magickids duyệt") < t.indexOf("Lô trễ hẹn trả"));
    assert.ok(t.includes("&lt;PA1&gt;"));
    assert.ok(!t.includes("Vải V-A") && !t.includes("• chờ giác"));
    assert.match(t, /Xưởng đang xử lý 2 việc: vải trễ hẹn về 1, phương án chờ giác \/ chốt 1\./);
  });
  it("không có cảnh báo thì không gửi; chỉ có phần xưởng thì vẫn gửi dòng tổng hợp; quá 8 việc một loại thì gọn lại", () => {
    assert.equal(tinCanhBao([], "2026-12-01"), null);
    assert.match(tinCanhBao([cb("pa_cho_chot", "thap", "xuong", "x")], "2026-12-01")!, /0 việc cần anh xử lý[\s\S]*Xưởng đang xử lý 1 việc/);
    const nhieu = Array.from({ length: 11 }, (_, i) => cb("lo_tre", "vua", "anh", `Lô ${i}`));
    assert.match(tinCanhBao(nhieu, "2026-12-01")!, /… và 3 việc nữa/);
  });
});
