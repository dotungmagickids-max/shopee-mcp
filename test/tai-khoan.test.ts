/** Tài khoản riêng từng người cho trang kho / xưởng: băm, tên đăng nhập, vé v2, đổi mật khẩu, chặn dò, công tắc tắt mã chung. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LOI_SAI, dangNhap, doiMatKhau, type Kho } from "../src/lib/dang-nhap";
import { checkKhoKey } from "../src/lib/kho";
import { checkXuongKey, taoVe } from "../src/lib/xuong";
import { HAN_VE_V2_MS, KHOA_MS, SAI_TEN_TOI_DA, SAI_TOI_DA, bamMatKhau, chuanTenDangNhap, conKhoa, kiemMatKhauBam, kiemMatKhauTaiKhoan, sauLanSai, taoVeV2, tenTuVe, veV2HopLe, type DemSai, type TaiKhoanRow } from "../src/lib/tai-khoan";
import { kiemDanhSach, taoSql } from "../scripts/dat-mat-khau";
import { nguoiCuaKhoa } from "../src/lib/mau";

const ENV = ["KHO_API_KEY", "XUONG_API_KEY", "XUONG_MAT_KHAU", "TAT_MA_CHUNG_KHO", "TAT_MA_CHUNG_XUONG", "TAT_MA_CHUNG_MAU", "MAU_QUAN_LY_KEY", "MAU_LAM_KEY", "MAU_XEM_KEY"] as const;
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

  it("kiemMatKhauTaiKhoan: không có tài khoản hoặc đã tắt thì false", async () => {
    const h = await bamMatKhau("an1234");
    assert.equal(await kiemMatKhauTaiKhoan("an1234", { ten: "An", mk_hash: h }), true);
    assert.equal(await kiemMatKhauTaiKhoan("an1234", { ten: "An", mk_hash: h, bat: false }), false);
    assert.equal(await kiemMatKhauTaiKhoan("an1234", null), false);
  });

  it("chuanTenDangNhap: chữ thường, bỏ khoảng trắng hai đầu; có khoảng trắng giữa hoặc rỗng thì không hợp lệ", () => {
    assert.equal(chuanTenDangNhap("  NguoiThu.A "), "nguoithu.a");
    assert.equal(chuanTenDangNhap("hai tu"), "");
    assert.equal(chuanTenDangNhap("   "), "");
    assert.equal(chuanTenDangNhap(undefined), "");
    assert.equal(chuanTenDangNhap("x".repeat(41)), "");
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

interface DongGia extends TaiKhoanRow {
  app: string;
  ten_dang_nhap: string;
}
function khoGia(rows: DongGia[]): Kho & { sai: Map<string, DemSai>; rows: DongGia[] } {
  const sai = new Map<string, DemSai>();
  return {
    sai,
    rows,
    taiKhoan: async (app, tdn) => rows.find((r) => r.app === app && r.ten_dang_nhap === tdn && r.bat !== false) ?? null,
    doiMatKhau: async (app, tdn, h) => {
      const r = rows.find((x) => x.app === app && x.ten_dang_nhap === tdn);
      if (!r) throw new Error("không có");
      r.mk_hash = h;
      r.doi_mk_luc = new Date(t0).toISOString();
    },
    docSai: async (k) => sai.get(k) ?? null,
    ghiSai: async (k, _app, d) => void sai.set(k, d),
    xoaSai: async (k) => void sai.delete(k),
  };
}
const MK_TAM = "tam-123"; // mật khẩu tạm giả, mọi người dùng chung
async function khoMau() {
  const h = await bamMatKhau(MK_TAM);
  return khoGia([
    { app: "kho", ten: "Người A", ten_dang_nhap: "nguoia", mk_hash: h },
    { app: "kho", ten: "Người B", ten_dang_nhap: "nguoib", mk_hash: h, doi_mk_luc: "2026-11-30T01:00:00Z" },
    { app: "xuong", ten: "Người C", ten_dang_nhap: "nguoic", mk_hash: h },
  ]);
}

describe("dangNhap bằng tên đăng nhập", () => {
  it("đúng tên + mật khẩu → vé v2 có tên; can_doi_mk theo doi_mk_luc; tên không phân biệt hoa thường", () =>
    voiEnv(KHOA, async () => {
      const kho = await khoMau();
      const a = await dangNhap("kho", "nguoia", MK_TAM, "1.1.1.1", kho, t0);
      assert.ok(a.status === 200 && a.ten === "Người A" && a.can_doi_mk === true);
      assert.equal(veV2HopLe(a.status === 200 ? a.ve : "", "kho", t0 + 1), "Người A");
      const b = await dangNhap("kho", "  NguoiB ", MK_TAM, "1.1.1.1", kho, t0);
      assert.ok(b.status === 200 && b.ten === "Người B" && b.can_doi_mk === false);
      // tài khoản xưởng không đăng nhập được kho và ngược lại
      assert.equal((await dangNhap("kho", "nguoic", MK_TAM, "1.1.1.1", kho, t0)).status, 401);
      assert.equal((await dangNhap("xuong", "nguoia", MK_TAM, "2.2.2.2", kho, t0)).status, 401);
      assert.equal((await dangNhap("xuong", "NGUOIC", MK_TAM, "2.2.2.2", kho, t0)).status, 200);
    }));

  it("sai tên và sai mật khẩu trả cùng một câu 401", () =>
    voiEnv(KHOA, async () => {
      const x = await dangNhap("kho", "khongco", MK_TAM, "1.1.1.1", await khoMau(), t0);
      const y = await dangNhap("kho", "nguoia", "sai-mk-1", "1.1.1.1", await khoMau(), t0);
      assert.equal(x.status, 401);
      assert.equal(y.status, 401);
      assert.deepEqual(x, y);
      assert.ok(x.status === 401 && x.error.startsWith(LOI_SAI));
    }));

  it("theo IP: sai 5 lần → 429 kể cả mật khẩu đúng; IP khác vẫn vào; hết 15 phút vào lại", () =>
    voiEnv(KHOA, async () => {
      const kho = await khoMau();
      for (let i = 0; i < SAI_TOI_DA - 1; i++) assert.equal((await dangNhap("kho", `ai${i}`, "sai-mk", "1.1.1.1", kho, t0 + i)).status, 401);
      assert.equal((await dangNhap("kho", "ai9", "sai-mk", "1.1.1.1", kho, t0 + 5)).status, 429);
      assert.equal((await dangNhap("kho", "nguoia", MK_TAM, "1.1.1.1", kho, t0 + 6)).status, 429);
      assert.equal((await dangNhap("kho", "nguoia", MK_TAM, "2.2.2.2", kho, t0 + 6)).status, 200);
      assert.equal((await dangNhap("kho", "nguoia", MK_TAM, "1.1.1.1", kho, t0 + 6 + KHOA_MS)).status, 200);
    }));

  it("theo tên đăng nhập: sai 10 lần từ nhiều IP → khóa tên đó, tên khác vẫn vào", () =>
    voiEnv(KHOA, async () => {
      const kho = await khoMau();
      for (let i = 0; i < SAI_TEN_TOI_DA - 1; i++) assert.equal((await dangNhap("kho", "NguoiA", "sai-mk", `10.0.0.${i}`, kho, t0 + i)).status, 401);
      assert.equal((await dangNhap("kho", "nguoia", "sai-mk", "10.0.1.1", kho, t0 + 20)).status, 429);
      assert.equal((await dangNhap("kho", "nguoia", MK_TAM, "10.0.2.2", kho, t0 + 21)).status, 429);
      assert.equal((await dangNhap("kho", "nguoib", MK_TAM, "10.0.2.2", kho, t0 + 21)).status, 200);
      assert.equal((await dangNhap("kho", "nguoia", MK_TAM, "10.0.2.2", kho, t0 + 21 + KHOA_MS)).status, 200);
    }));

  it("mã chung cũ: bỏ trống tên, gõ mã vào ô mật khẩu → vào được (tên null) tới khi bật công tắc", () =>
    voiEnv({ ...KHOA, XUONG_MAT_KHAU: "matkhau-chung" }, async () => {
      const kho = await khoMau();
      const a = await dangNhap("kho", "", "khoa-kho-thu", "1.1.1.1", kho, t0);
      assert.ok(a.status === 200 && a.ve === "khoa-kho-thu" && a.ten === null && !a.can_doi_mk);
      const b = await dangNhap("xuong", undefined, "matkhau-chung", "1.1.1.1", kho, t0);
      assert.ok(b.status === 200 && b.ten === null && b.ve.startsWith("v1."));
      // có tên đăng nhập thì không thử mã chung
      assert.equal((await dangNhap("kho", "nguoia", "khoa-kho-thu", "1.1.1.1", kho, t0)).status, 401);
      // mật khẩu riêng mà bỏ trống tên thì không vào
      assert.equal((await dangNhap("kho", "", MK_TAM, "3.3.3.3", kho, t0)).status, 401);
      process.env.TAT_MA_CHUNG_KHO = "1";
      process.env.TAT_MA_CHUNG_XUONG = "1";
      assert.equal((await dangNhap("kho", "", "khoa-kho-thu", "4.4.4.4", kho, t0)).status, 401);
      assert.equal((await dangNhap("xuong", "", "matkhau-chung", "4.4.4.4", kho, t0)).status, 401);
    }));

  it("bảng chưa có (database lỗi) thì mã chung vẫn dùng được", () =>
    voiEnv(KHOA, async () => {
      const loi = async () => {
        throw new Error("relation does not exist");
      };
      const hong: Kho = { taiKhoan: loi, doiMatKhau: loi, docSai: loi, ghiSai: loi, xoaSai: loi };
      assert.equal((await dangNhap("kho", "", "khoa-kho-thu", "1.1.1.1", hong, t0)).status, 200);
      assert.equal((await dangNhap("kho", "nguoia", MK_TAM, "1.1.1.1", hong, t0)).status, 401);
    }));

  it("chưa đặt mã API → 503; thiếu mật khẩu → 400", () =>
    voiEnv({}, async () => {
      assert.equal((await dangNhap("kho", "a", "x", "1", khoGia([]), t0)).status, 503);
      process.env.KHO_API_KEY = "k";
      assert.equal((await dangNhap("kho", "a", "", "1", khoGia([]), t0)).status, 400);
    }));
});

describe("doiMatKhau", () => {
  it("sai mật khẩu cũ 401; mới ngắn hơn 8 hoặc trùng cũ 400; đúng thì đặt doi_mk_luc, mật khẩu cũ hết dùng", () =>
    voiEnv(KHOA, async () => {
      const kho = await khoMau();
      const sai = await doiMatKhau("kho", "nguoia", "sai-mk-1", "mat-khau-moi-1", "1.1.1.1", kho, t0);
      assert.ok(sai.status === 401 && sai.error.startsWith(LOI_SAI));
      assert.equal((await doiMatKhau("kho", "nguoia", MK_TAM, "ngan123", "1.1.1.1", kho, t0)).status, 400);
      assert.equal((await doiMatKhau("kho", "nguoia", "mat-khau-moi-1", "mat-khau-moi-1", "1.1.1.1", kho, t0)).status, 400);
      const a = kho.rows.find((r) => r.ten_dang_nhap === "nguoia")!;
      assert.equal(a.doi_mk_luc, undefined);
      assert.equal((await doiMatKhau("kho", "", MK_TAM, "mat-khau-moi-1", "1.1.1.1", kho, t0)).status, 400);
      assert.equal((await doiMatKhau("kho", "khongco", MK_TAM, "mat-khau-moi-1", "1.1.1.1", kho, t0)).status, 401);

      const ok = await doiMatKhau("kho", "NguoiA", MK_TAM, "mat-khau-moi-1", "1.1.1.1", kho, t0);
      assert.ok(ok.status === 200 && ok.ten === "Người A" && ok.can_doi_mk === false);
      assert.equal(veV2HopLe(ok.status === 200 ? ok.ve : "", "kho", t0 + 1), "Người A");
      assert.ok(a.doi_mk_luc);
      assert.ok(!a.mk_hash.includes("mat-khau-moi-1"));

      assert.equal((await dangNhap("kho", "nguoia", MK_TAM, "2.2.2.2", kho, t0)).status, 401);
      const moi = await dangNhap("kho", "nguoia", "mat-khau-moi-1", "2.2.2.2", kho, t0);
      assert.ok(moi.status === 200 && moi.can_doi_mk === false);
      // người khác vẫn dùng mật khẩu tạm như cũ
      assert.equal((await dangNhap("kho", "nguoib", MK_TAM, "2.2.2.2", kho, t0)).status, 200);
    }));

  it("đổi mật khẩu cũng bị khóa khi sai quá số lần", () =>
    voiEnv(KHOA, async () => {
      const kho = await khoMau();
      for (let i = 0; i < SAI_TOI_DA - 1; i++) assert.equal((await doiMatKhau("kho", "nguoia", `sai-${i}-xx`, "mat-khau-moi-1", "1.1.1.1", kho, t0 + i)).status, 401);
      assert.equal((await doiMatKhau("kho", "nguoia", "sai-9-xx", "mat-khau-moi-1", "1.1.1.1", kho, t0 + 9)).status, 429);
      assert.equal((await doiMatKhau("kho", "nguoia", MK_TAM, "mat-khau-moi-1", "1.1.1.1", kho, t0 + 10)).status, 429);
    }));
});

describe("scripts/dat-mat-khau", () => {
  it("SQL chỉ có chuỗi băm, không có mật khẩu; đặt ten_dang_nhap chữ thường, doi_mk_luc = null; không begin/commit", async () => {
    const k = kiemDanhSach([
      { app: "kho", ten: "O'Neil", ten_dang_nhap: " ONeil ", mat_khau: "tam-123" },
      { app: "xuong", ten: "Người C", ten_dang_nhap: "nguoic", mat_khau: "tam-123" },
    ]);
    assert.ok(k.ok);
    const s = await taoSql(k.ok ? k.rows : []);
    assert.ok(!s.includes("tam-123"));
    assert.match(s, /values \('kho', 'O''Neil', 'oneil', 'scrypt\$[^']+', true, null\)/);
    assert.match(s, /on conflict \(app, ten\) do update set ten_dang_nhap = excluded\.ten_dang_nhap, mk_hash = excluded\.mk_hash, bat = excluded\.bat, doi_mk_luc = null/);
    assert.ok(!/\bbegin\b|\bcommit\b/i.test(s));
  });

  it("báo lỗi độ dài, thiếu tên đăng nhập, trùng tên đăng nhập; không in mật khẩu", () => {
    const sai = kiemDanhSach([
      { app: "kho", ten: "A", ten_dang_nhap: "a1", mat_khau: "12345" },
      { app: "x", ten: "B", ten_dang_nhap: "b1", mat_khau: "123456" },
      { app: "kho", ten: "C", ten_dang_nhap: "", mat_khau: "tam-123" },
      { app: "kho", ten: "D", ten_dang_nhap: "dd", mat_khau: "tam-123" },
      { app: "kho", ten: "E", ten_dang_nhap: "DD", mat_khau: "tam-123" },
    ]);
    assert.ok(!sai.ok && sai.loi.length === 4);
    assert.ok(!sai.ok && sai.loi.every((l) => !l.includes("tam-123") && !l.includes("12345")));
  });
});

describe("trang Mẫu và media (/mau) đăng nhập bằng tài khoản (10/12/2026)", () => {
  const MAU = { ...KHOA, MAU_QUAN_LY_KEY: "ma-ql-thu", MAU_LAM_KEY: "ma-lam-thu", MAU_XEM_KEY: "ma-xem-thu" };
  async function khoMauApp() {
    const h = await bamMatKhau(MK_TAM);
    return khoGia([
      { app: "mau", ten: "Người D", ten_dang_nhap: "nguoid", mk_hash: h, vai: "lam", doi_mk_luc: "2026-12-01T01:00:00Z" },
      { app: "mau", ten: "Người E", ten_dang_nhap: "nguoie", mk_hash: h, vai: null },
      { app: "kho", ten: "Người A", ten_dang_nhap: "nguoia", mk_hash: h },
    ]);
  }
  const goiMau = (key: string) => new Request("https://x.test/api/mau", { headers: { "x-mk-key": key } });

  it("đúng mật khẩu → vé mau mang vai và tên; route đọc ra đúng vai, đúng tên", () =>
    voiEnv(MAU, async () => {
      const a = await dangNhap("mau", "nguoid", MK_TAM, "1.1.1.1", await khoMauApp(), t0);
      assert.ok(a.status === 200 && a.ten === "Người D" && a.vai === "lam" && a.can_doi_mk === false);
      const ve = a.status === 200 ? a.ve : "";
      assert.ok(ve.startsWith("v2.mau."));
      assert.deepEqual(nguoiCuaKhoa(goiMau(ve), t0 + 1), { vai: "lam", ten: "Người D" });
      // vé mau không mở được kho
      assert.equal(veV2HopLe(ve, "kho", t0 + 1), null);
    }));

  it("tài khoản mau chưa có vai → 403; tài khoản kho không vào được mau", () =>
    voiEnv(MAU, async () => {
      const kho = await khoMauApp();
      assert.equal((await dangNhap("mau", "nguoie", MK_TAM, "1.1.1.1", kho, t0)).status, 403);
      assert.equal((await dangNhap("mau", "nguoia", MK_TAM, "1.1.1.1", kho, t0)).status, 401);
    }));

  it("vé kho hay vé giả không mở được /mau", () =>
    voiEnv(MAU, async () => {
      const kho = taoVeV2("kho", "lam:Người A", t0)!;
      assert.equal(nguoiCuaKhoa(goiMau(kho.ve), t0 + 1), "bad");
      const gia = taoVeV2("mau", "Người A", t0)!; // không có phần vai
      assert.equal(nguoiCuaKhoa(goiMau(gia.ve), t0 + 1), "bad");
    }));

  it("mã chung cũ vẫn vào được (không có tên) cho tới khi bật TAT_MA_CHUNG_MAU", () =>
    voiEnv(MAU, async () => {
      assert.deepEqual(nguoiCuaKhoa(goiMau("ma-xem-thu")), { vai: "xem", ten: null });
      const a = await dangNhap("mau", "", "ma-ql-thu", "1.1.1.1", await khoMauApp(), t0);
      assert.ok(a.status === 200 && a.ve === "ma-ql-thu" && a.ten === null);
      process.env.TAT_MA_CHUNG_MAU = "1";
      try {
        assert.equal(nguoiCuaKhoa(goiMau("ma-xem-thu")), "bad");
        assert.equal((await dangNhap("mau", "", "ma-ql-thu", "1.1.1.1", await khoMauApp(), t0)).status, 401);
      } finally {
        delete process.env.TAT_MA_CHUNG_MAU;
      }
    }));

  it("script cấp tài khoản: app mau bắt buộc có vai, SQL ghi cột vai", async () => {
    const thieu = kiemDanhSach([{ app: "mau", ten: "Người D", ten_dang_nhap: "nguoid", mat_khau: MK_TAM }]);
    assert.equal(thieu.ok, false);
    const ok = kiemDanhSach([{ app: "mau", ten: "Người D", ten_dang_nhap: "nguoid", mat_khau: MK_TAM, vai: "xem" }]);
    assert.ok(ok.ok);
    const sql = await taoSql(ok.ok ? ok.rows : []);
    assert.match(sql, /, vai\) values \('mau', 'Người D', 'nguoid', 'scrypt\$[^']+', true, null, 'xem'\)/);
    assert.ok(!sql.includes(MK_TAM));
  });
});
