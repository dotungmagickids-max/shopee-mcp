/** Mật khẩu riêng từng người cho trang kho / xưởng: băm, vé v2, chặn dò, công tắc tắt mã chung. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dangNhap, type Kho } from "../src/lib/dang-nhap";
import { checkKhoKey } from "../src/lib/kho";
import { checkXuongKey, taoVe } from "../src/lib/xuong";
import { HAN_VE_V2_MS, KHOA_MS, SAI_TOI_DA, bamMatKhau, conKhoa, kiemMatKhauBam, kiemTaiKhoan, sauLanSai, taoVeV2, tenTuVe, veV2HopLe, type DemSai } from "../src/lib/tai-khoan";
import { kiemDanhSach, taoSql } from "../scripts/dat-mat-khau";

const ENV = ["KHO_API_KEY", "XUONG_API_KEY", "XUONG_MAT_KHAU", "TAT_MA_CHUNG_KHO", "TAT_MA_CHUNG_XUONG"] as const;
async function voiEnv(dat: Partial<Record<(typeof ENV)[number], string>>, fn: () => unknown | Promise<unknown>) {
  const cu = ENV.map((k) => process.env[k]);
  try {
    for (const k of ENV) delete process.env[k];
    Object.assign(process.env, dat);
    await fn();
  } finally {
    ENV.forEach((k, i) => (cu[i] == null ? delete process.env[k] : (process.env[k] = cu[i])));
  }
}
const KHOA = { KHO_API_KEY: "khoa-kho-thu", XUONG_API_KEY: "khoa-xuong-thu" };
const goi = (key?: string) => new Request("https://x.test/api", { headers: key == null ? {} : { "x-mk-key": key } });
const t0 = Date.parse("2026-11-30T03:00:00Z");

describe("băm mật khẩu", () => {
  it("đúng mật khẩu thì khớp, sai thì không; mỗi lần băm muối khác nhau", async () => {
    const h = await bamMatKhau("abc123");
    assert.match(h, /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    assert.ok(!h.includes("abc123"));
    assert.equal(await kiemMatKhauBam("abc123", h), true);
    assert.equal(await kiemMatKhauBam("abc124", h), false);
    assert.notEqual(await bamMatKhau("abc123"), h);
    assert.equal(await kiemMatKhauBam("abc123", "rac"), false);
  });

  it("kiemTaiKhoan: đúng app, bỏ người đã tắt, bỏ mật khẩu ngắn hơn 6", async () => {
    const rows = [
      { app: "kho", ten: "An", mk_hash: await bamMatKhau("an1234") },
      { app: "kho", ten: "Bình", mk_hash: await bamMatKhau("binh99"), bat: false },
      { app: "xuong", ten: "Cường", mk_hash: await bamMatKhau("cuong1") },
      { app: "kho", ten: "Ngắn", mk_hash: await bamMatKhau("abc") },
    ];
    assert.equal(await kiemTaiKhoan("kho", "an1234", rows), "An");
    assert.equal(await kiemTaiKhoan("kho", "binh99", rows), null);
    assert.equal(await kiemTaiKhoan("kho", "cuong1", rows), null);
    assert.equal(await kiemTaiKhoan("xuong", "cuong1", rows), "Cường");
    assert.equal(await kiemTaiKhoan("kho", "abc", rows), null);
    assert.equal(await kiemTaiKhoan("kho", undefined, rows), null);
  });
});

describe("vé v2", () => {
  it("vé đúng app trả tên; vé kho không mở xưởng và ngược lại", () =>
    voiEnv(KHOA, () => {
      const kho = taoVeV2("kho", "Thu Hà", t0)!;
      const xuong = taoVeV2("xuong", "Dũng", t0)!;
      assert.equal(kho.han, t0 + HAN_VE_V2_MS);
      assert.equal(veV2HopLe(kho.ve, "kho", t0 + 1000), "Thu Hà");
      assert.equal(veV2HopLe(kho.ve, "xuong", t0 + 1000), null);
      assert.equal(veV2HopLe(xuong.ve, "xuong", t0 + 1000), "Dũng");
      assert.equal(veV2HopLe(xuong.ve, "kho", t0 + 1000), null);
      // đổi chữ "kho" thành "xuong" trong vé: chữ ký không khớp
      assert.equal(veV2HopLe(kho.ve.replace("v2.kho.", "v2.xuong."), "xuong", t0 + 1000), null);
      assert.equal(checkKhoKey(goi(kho.ve), t0 + 1000), "ok");
      assert.equal(checkKhoKey(goi(xuong.ve), t0 + 1000), "bad");
      assert.equal(checkXuongKey(goi(xuong.ve), t0 + 1000), "ok");
      assert.equal(checkXuongKey(goi(kho.ve), t0 + 1000), "bad");
      assert.equal(tenTuVe(goi(kho.ve), "kho", t0 + 1000), "Thu Hà");
      assert.equal(tenTuVe(goi("khoa-kho-thu"), "kho", t0 + 1000), null);
    }));

  it("vé hết hạn, vé sửa tên, vé ký bằng mã cũ đều bị từ chối", () =>
    voiEnv(KHOA, () => {
      const { ve, han } = taoVeV2("kho", "An", t0)!;
      assert.equal(veV2HopLe(ve, "kho", han), null);
      assert.equal(checkKhoKey(goi(ve), han + 1), "bad");
      const p = ve.split(".");
      p[2] = Buffer.from("Bình").toString("base64url");
      assert.equal(veV2HopLe(p.join("."), "kho", t0 + 1000), null);
      process.env.KHO_API_KEY = "khoa-kho-moi";
      assert.equal(veV2HopLe(ve, "kho", t0 + 1000), null);
    }));

  it("chưa đặt mã API thì không tạo được vé", () => voiEnv({}, () => assert.equal(taoVeV2("kho", "An", t0), null)));
});

describe("mã chung cũ và công tắc TAT_MA_CHUNG_*", () => {
  it("mã chung vẫn dùng được khi chưa đặt công tắc", () =>
    voiEnv(KHOA, () => {
      assert.equal(checkKhoKey(goi("khoa-kho-thu")), "ok");
      assert.equal(checkXuongKey(goi("khoa-xuong-thu")), "ok");
      assert.equal(checkXuongKey(goi(taoVe(t0).ve), t0 + 1000), "ok");
    }));

  it("đặt công tắc thì mã chung (và vé v1) hết dùng, vé riêng vẫn dùng", () =>
    voiEnv({ ...KHOA, TAT_MA_CHUNG_KHO: "1", TAT_MA_CHUNG_XUONG: "1" }, () => {
      assert.equal(checkKhoKey(goi("khoa-kho-thu")), "bad");
      assert.equal(checkXuongKey(goi("khoa-xuong-thu")), "bad");
      assert.equal(checkXuongKey(goi(taoVe(t0).ve), t0 + 1000), "bad");
      assert.equal(checkKhoKey(goi(taoVeV2("kho", "An", t0)!.ve), t0 + 1000), "ok");
      assert.equal(checkXuongKey(goi(taoVeV2("xuong", "An", t0)!.ve), t0 + 1000), "ok");
    }));

  it("chỉ tắt một app không ảnh hưởng app kia", () =>
    voiEnv({ ...KHOA, TAT_MA_CHUNG_KHO: "1" }, () => {
      assert.equal(checkKhoKey(goi("khoa-kho-thu")), "bad");
      assert.equal(checkXuongKey(goi("khoa-xuong-thu")), "ok");
    }));
});

describe("chặn dò mật khẩu", () => {
  it("5 lần sai trong 15 phút thì khóa 15 phút, hết khóa đếm lại", () => {
    let d: DemSai | null = null;
    for (let i = 1; i < SAI_TOI_DA; i++) {
      d = sauLanSai(d, t0 + i * 1000);
      assert.equal(d.so_lan, i);
      assert.equal(conKhoa(d, t0 + i * 1000), 0);
    }
    d = sauLanSai(d, t0 + 10_000);
    assert.equal(d.so_lan, SAI_TOI_DA);
    assert.equal(conKhoa(d, t0 + 10_000), KHOA_MS);
    assert.ok(conKhoa(d, t0 + 10_000 + KHOA_MS - 1) > 0);
    assert.equal(conKhoa(d, t0 + 10_000 + KHOA_MS), 0);
    assert.equal(sauLanSai(d, t0 + 10_000 + KHOA_MS).so_lan, 1);
  });

  it("các lần sai cách nhau quá 15 phút thì không cộng dồn", () => {
    const d = sauLanSai({ so_lan: 4, dau_luc: t0, khoa_den: null }, t0 + KHOA_MS + 1);
    assert.equal(d.so_lan, 1);
    assert.equal(d.khoa_den, null);
  });
});

function khoGia(rows: { app: string; ten: string; mk_hash: string }[]): Kho & { sai: Map<string, DemSai> } {
  const sai = new Map<string, DemSai>();
  return {
    sai,
    taiKhoan: async (app) => rows.filter((r) => r.app === app),
    docSai: async (k) => sai.get(k) ?? null,
    ghiSai: async (k, _app, d) => void sai.set(k, d),
    xoaSai: async (k) => void sai.delete(k),
  };
}

describe("dangNhap", () => {
  it("mật khẩu riêng → vé v2 có tên; sai 5 lần → 429 kể cả mật khẩu đúng; IP khác không bị khóa", () =>
    voiEnv(KHOA, async () => {
      const kho = khoGia([{ app: "kho", ten: "An", mk_hash: await bamMatKhau("an1234") }]);
      const ok = await dangNhap("kho", "an1234", "1.1.1.1", kho, t0);
      assert.equal(ok.status, 200);
      assert.ok(ok.status === 200 && ok.ten === "An" && veV2HopLe(ok.ve, "kho", t0 + 1) === "An");
      // mật khẩu kho không đăng nhập được xưởng
      assert.equal((await dangNhap("xuong", "an1234", "1.1.1.1", kho, t0)).status, 401);
      for (let i = 0; i < 4; i++) assert.equal((await dangNhap("kho", "sai-mk", "1.1.1.1", kho, t0 + i)).status, 401);
      assert.equal((await dangNhap("kho", "sai-mk", "1.1.1.1", kho, t0 + 5)).status, 429);
      assert.equal((await dangNhap("kho", "an1234", "1.1.1.1", kho, t0 + 6)).status, 429);
      assert.equal((await dangNhap("kho", "an1234", "2.2.2.2", kho, t0 + 6)).status, 200);
      assert.equal((await dangNhap("kho", "an1234", "1.1.1.1", kho, t0 + 6 + KHOA_MS)).status, 200);
      assert.equal(kho.sai.size, 1); // còn đếm sai của app xưởng
    }));

  it("mã chung cũ vẫn đăng nhập được (tên null) cho tới khi bật công tắc", () =>
    voiEnv({ ...KHOA, XUONG_MAT_KHAU: "matkhau-chung" }, async () => {
      const kho = khoGia([]);
      const a = await dangNhap("kho", "khoa-kho-thu", "1.1.1.1", kho, t0);
      assert.ok(a.status === 200 && a.ve === "khoa-kho-thu" && a.ten === null);
      const b = await dangNhap("xuong", "matkhau-chung", "1.1.1.1", kho, t0);
      assert.ok(b.status === 200 && b.ten === null && b.ve.startsWith("v1."));
      process.env.TAT_MA_CHUNG_KHO = "1";
      process.env.TAT_MA_CHUNG_XUONG = "1";
      assert.equal((await dangNhap("kho", "khoa-kho-thu", "3.3.3.3", kho, t0)).status, 401);
      assert.equal((await dangNhap("xuong", "matkhau-chung", "3.3.3.3", kho, t0)).status, 401);
    }));

  it("bảng chưa tạo (database lỗi) thì mã chung vẫn dùng được", () =>
    voiEnv(KHOA, async () => {
      const hong: Kho = {
        taiKhoan: async () => { throw new Error("relation does not exist"); },
        docSai: async () => { throw new Error("relation does not exist"); },
        ghiSai: async () => { throw new Error("relation does not exist"); },
        xoaSai: async () => { throw new Error("relation does not exist"); },
      };
      assert.equal((await dangNhap("kho", "khoa-kho-thu", "1.1.1.1", hong, t0)).status, 200);
      assert.equal((await dangNhap("kho", "sai-mk", "1.1.1.1", hong, t0)).status, 401);
    }));

  it("chưa đặt mã API → 503; thiếu mật khẩu → 400", () =>
    voiEnv({}, async () => {
      assert.equal((await dangNhap("kho", "x", "1", khoGia([]), t0)).status, 503);
      process.env.KHO_API_KEY = "k";
      assert.equal((await dangNhap("kho", "", "1", khoGia([]), t0)).status, 400);
    }));
});

describe("scripts/dat-mat-khau", () => {
  it("SQL chỉ có chuỗi băm, không có mật khẩu; kiểm độ dài và trùng", async () => {
    const k = kiemDanhSach([{ app: "kho", ten: "O'Neil", mat_khau: "oneil-123" }, { app: "xuong", ten: "An", mat_khau: "an1234" }]);
    assert.ok(k.ok);
    const s = await taoSql(k.ok ? k.rows : []);
    assert.ok(!s.includes("oneil-123") && !s.includes("an1234"));
    assert.match(s, /values \('kho', 'O''Neil', 'scrypt\$/);
    assert.match(s, /on conflict \(app, ten\) do update set mk_hash = excluded\.mk_hash/);
    const sai = kiemDanhSach([{ app: "kho", ten: "A", mat_khau: "12345" }, { app: "x", ten: "B", mat_khau: "123456" }, { app: "kho", ten: "C", mat_khau: "trung1" }, { app: "kho", ten: "D", mat_khau: "trung1" }]);
    assert.ok(!sai.ok && sai.loi.length === 3);
    assert.ok(!sai.ok && sai.loi.every((l) => !l.includes("trung1") && !l.includes("12345")));
  });
});
