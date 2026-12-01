/** Trang xưởng bản chỉ đọc (chủ xưởng): chặn ghi ở máy chủ, số ngày trễ theo giờ Việt Nam, chốt ngày trả có người và giờ. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SoSanXuat } from "../src/lib/san-xuat-data";
import { dangNhap, doiMatKhau, type Kho } from "../src/lib/dang-nhap";
import { bamMatKhau, docVaiTro, taoVeV2, vaiTroTuVe, veV2, veV2HopLe, type DemSai, type TaiKhoanRow } from "../src/lib/tai-khoan";
import { checkKhoKey } from "../src/lib/kho";
import { checkXuongKey, soChoXuong } from "../src/lib/xuong";
import {
  HANH_DONG_CHI_DOC,
  LOI_CHI_DOC,
  banChiDoc,
  chanDoc,
  chanGhi,
  chotNgayTra,
  docLenhChot,
  soNgayTre,
  soNgayTreVN,
  type ChotNgayTra,
  type KhoChot,
} from "../src/lib/xuong-chi-doc";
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
const t0 = Date.parse("2026-12-05T03:00:00Z");
const U = "https://x.test/api/xuong";

// Mọi action ghi đang có ở POST /api/xuong (xem route.ts): tài khoản chỉ đọc phải bị chặn hết.
const ACTION_GHI = [
  "hen", "thongtin", "cat", "giao", "giao_sua", "doc_anh", "phieu_luu", "phieu_xoa", "kt_luu", "ch_luu", "tep_luu", "tep_huy",
  "ghichu_them", "ghichu_xoa", "lo_chot", "pa_tinh", "pa_goi_y", "pa_luu", "pa_giac", "pa_duyet", "pa_bo",
  "vai_luu", "vai_dat", "vai_nhan", "vai_huy", "gc_giao", "gc_nhan", "qc_luu", "cp_luu", "s4_huy", "lich_luu", "ct_xac_nhan",
  "kho_npl", "kho_cay", "kho_phieu", "kho_huy", "kk_tao", "kk_dem", "kk_chot", "action_la", "",
];

describe("vé chỉ đọc", () => {
  it("vé chỉ đọc mở được xưởng với vai trò chi_doc; bỏ đoạn cd thì chữ ký sai", () =>
    voiEnv(KHOA, () => {
      const v = taoVeV2("xuong", "xuong_demo", t0, "chi_doc")!;
      assert.match(v.ve, /^v2\.xuong\.[A-Za-z0-9_-]+\.\d{13}\.cd\.[0-9a-f]{64}$/);
      assert.deepEqual(veV2(v.ve, "xuong", t0 + 1), { ten: "xuong_demo", vaiTro: "chi_doc" });
      assert.equal(checkXuongKey(new Request(U, { headers: { "x-mk-key": v.ve } }), t0 + 1), "ok");
      const boCd = v.ve.replace(".cd.", ".");
      assert.equal(veV2HopLe(boCd, "xuong", t0 + 1), null);
      assert.equal(checkXuongKey(new Request(U, { headers: { "x-mk-key": boCd } }), t0 + 1), "bad");
      // thêm cd vào vé đầy đủ quyền cũng sai chữ ký
      const du = taoVeV2("xuong", "xuong_demo", t0)!;
      const p = du.ve.split(".");
      assert.equal(veV2([...p.slice(0, 4), "cd", p[4]].join("."), "xuong", t0 + 1), null);
      assert.deepEqual(veV2(du.ve, "xuong", t0 + 1), { ten: "xuong_demo", vaiTro: "day_du" });
    }));

  it("không có vé chỉ đọc cho app kho", () =>
    voiEnv(KHOA, () => {
      assert.equal(taoVeV2("kho", "kho_demo", t0, "chi_doc"), null);
      const x = taoVeV2("xuong", "xuong_demo", t0, "chi_doc")!;
      assert.equal(checkKhoKey(new Request(U, { headers: { "x-mk-key": x.ve } }), t0 + 1), "bad");
    }));

  it("vaiTroTuVe: mã chung và vé thường là day_du; chỉ vé cd hợp lệ là chi_doc", () =>
    voiEnv(KHOA, () => {
      const goi = (k: string) => new Request(U, { headers: { "x-mk-key": k } });
      assert.equal(vaiTroTuVe(goi("khoa-xuong-thu"), "xuong", t0), "day_du");
      assert.equal(vaiTroTuVe(goi(taoVeV2("xuong", "A", t0)!.ve), "xuong", t0 + 1), "day_du");
      assert.equal(vaiTroTuVe(goi(taoVeV2("xuong", "A", t0, "chi_doc")!.ve), "xuong", t0 + 1), "chi_doc");
    }));

  it("docVaiTro: null/thiếu là day_du, giá trị lạ không cho vào", () => {
    assert.equal(docVaiTro(undefined), "day_du");
    assert.equal(docVaiTro(null), "day_du");
    assert.equal(docVaiTro("chi_doc"), "chi_doc");
    assert.equal(docVaiTro("admin"), null);
  });
});

function khoGia(rows: (TaiKhoanRow & { app: string; ten_dang_nhap: string })[]): Kho {
  const sai = new Map<string, DemSai>();
  return {
    taiKhoan: async (app, tdn) => rows.find((r) => r.app === app && r.ten_dang_nhap === tdn && r.bat !== false) ?? null,
    doiMatKhau: async (app, tdn, h) => {
      const r = rows.find((x) => x.app === app && x.ten_dang_nhap === tdn)!;
      r.mk_hash = h;
      r.doi_mk_luc = new Date(t0).toISOString();
    },
    docSai: async (k) => sai.get(k) ?? null,
    ghiSai: async (k, _a, d) => void sai.set(k, d),
    xoaSai: async (k) => void sai.delete(k),
  };
}

describe("đăng nhập tài khoản chỉ đọc", () => {
  it("đăng nhập và đổi mật khẩu đều trả vé chỉ đọc (đổi mật khẩu không nâng quyền)", () =>
    voiEnv(KHOA, async () => {
      const h = await bamMatKhau("tam-123");
      const kho = khoGia([
        { app: "xuong", ten: "xuong_demo", ten_dang_nhap: "xuong_demo", mk_hash: h, vai_tro: "chi_doc" },
        { app: "xuong", ten: "nguoi_khac", ten_dang_nhap: "nguoi_khac", mk_hash: h },
        { app: "kho", ten: "kho_demo", ten_dang_nhap: "kho_demo", mk_hash: h, vai_tro: "chi_doc" },
      ]);
      const a = await dangNhap("xuong", "xuong_demo", "tam-123", "1.1.1.1", kho, t0);
      assert.ok(a.status === 200 && a.vai_tro === "chi_doc");
      assert.equal(veV2(a.status === 200 ? a.ve : "", "xuong", t0 + 1)?.vaiTro, "chi_doc");
      const b = await dangNhap("xuong", "nguoi_khac", "tam-123", "1.1.1.1", kho, t0);
      assert.ok(b.status === 200 && b.vai_tro === "day_du");
      const d = await doiMatKhau("xuong", "xuong_demo", "tam-123", "moi-12345678", "1.1.1.1", kho, t0);
      assert.ok(d.status === 200 && d.vai_tro === "chi_doc");
      assert.equal(veV2(d.status === 200 ? d.ve : "", "xuong", t0 + 1)?.vaiTro, "chi_doc");
      // dòng kho ghi nhầm chi_doc: không cấp vé
      assert.equal((await dangNhap("kho", "kho_demo", "tam-123", "2.2.2.2", kho, t0)).status, 403);
    }));
});

describe("chặn quyền của tài khoản chỉ đọc", () => {
  it("chanGhi: chỉ chốt ngày trả qua được; tài khoản đầy đủ không bị chặn", () => {
    assert.deepEqual(HANH_DONG_CHI_DOC, ["chot_ngay_tra"]);
    for (const a of ACTION_GHI) assert.equal(chanGhi("chi_doc", a), LOI_CHI_DOC, a);
    assert.equal(chanGhi("chi_doc", undefined), LOI_CHI_DOC);
    assert.equal(chanGhi("chi_doc", "chot_ngay_tra"), null);
    for (const a of ACTION_GHI) assert.equal(chanGhi("day_du", a), null);
  });

  it("chanDoc: chỉ đọc bản gọn; phiếu, vải, kho, hành trình, lệnh (có giá, chi phí) bị chặn", () => {
    const sp = (q: string) => new URLSearchParams(q);
    assert.equal(chanDoc("chi_doc", sp("")), null);
    assert.equal(chanDoc("chi_doc", sp("gon=1")), null);
    for (const q of ["phieu=1", "pa=1", "vai=1", "ht=1&lo=1", "kho=1", "ghichu=1", "tep=1", "tep_tai=3", "tq=1", "lenh=1&id=2", "anh=MA1", "gon=1&phieu=1"]) {
      assert.ok(chanDoc("chi_doc", sp(q)), q);
      assert.equal(chanDoc("day_du", sp(q)), null);
    }
  });

  it("/api/xuong: vé chỉ đọc bị chặn 403 ở mọi lệnh ghi khác và các lệnh đọc có giá, trước khi tới database", () =>
    voiEnv(KHOA, async () => {
      const { GET, POST } = await import("../src/app/api/xuong/route");
      const ve = taoVeV2("xuong", "xuong_demo", Date.now(), "chi_doc")!.ve;
      for (const action of ACTION_GHI) {
        const r = await POST(new Request(U, { method: "POST", headers: { "x-mk-key": ve }, body: JSON.stringify({ action, nguoi: "Người A", ma_hang: "MA26001", lo: "L1" }) }));
        assert.equal(r.status, 403, action);
        assert.equal((await r.json()).error, LOI_CHI_DOC);
      }
      for (const q of ["phieu=1", "vai=1", "kho=1", "ht=1&lo=1", "lenh=1&id=1", "tq=1", "pa=1"]) {
        assert.equal((await GET(new Request(`${U}?${q}`, { headers: { "x-mk-key": ve } }))).status, 403, q);
      }
      // chốt ngày trả: qua cổng quyền, sai đầu vào thì 400 (chưa tới database)
      const r = await POST(new Request(U, { method: "POST", headers: { "x-mk-key": ve }, body: JSON.stringify({ action: "chot_ngay_tra", lo_id: 1, ngay_tra: "mai" }) }));
      assert.equal(r.status, 400);
      assert.match((await r.json()).error, /YYYY-MM-DD/);
      // vé đầy đủ quyền vẫn đi tiếp tới kiểm đầu vào như cũ (400, không phải 403)
      const du = taoVeV2("xuong", "nguoi_khac", Date.now())!.ve;
      const r2 = await POST(new Request(U, { method: "POST", headers: { "x-mk-key": du }, body: JSON.stringify({ action: "hen", ma_hang: "MA26001", lo: "L1", ngay_hen: "x", ly_do: "abc" }) }));
      assert.equal(r2.status, 400);
    }));

  it("mã chung (không có tên) không chốt được ngày trả", () =>
    voiEnv(KHOA, async () => {
      const { POST } = await import("../src/app/api/xuong/route");
      const r = await POST(new Request(U, { method: "POST", headers: { "x-mk-key": "khoa-xuong-thu" }, body: JSON.stringify({ action: "chot_ngay_tra", lo_id: 1, ngay_tra: "2099-01-01" }) }));
      assert.equal(r.status, 403);
    }));
});

describe("số ngày trễ theo giờ Việt Nam (UTC+7)", () => {
  it("23:30 giờ VN ngày 5/12 (16:30 UTC) vẫn là ngày 5; 00:30 giờ VN ngày 6 (17:30 UTC ngày 5) đã là ngày 6", () => {
    assert.equal(soNgayTreVN("2026-12-04", 10, false, new Date("2026-12-05T16:30:00Z")), 1);
    assert.equal(soNgayTreVN("2026-12-04", 10, false, new Date("2026-12-05T17:30:00Z")), 2);
    // hẹn đúng hôm nay: chưa trễ, kể cả khi theo giờ UTC vẫn là hôm qua
    assert.equal(soNgayTreVN("2026-12-06", 10, false, new Date("2026-12-05T17:30:00Z")), 0);
  });

  it("chưa tới hẹn, chưa có hẹn, đã trả đủ hoặc lô đóng thì 0", () => {
    assert.equal(soNgayTre("2026-12-10", "2026-12-05", 10), 0);
    assert.equal(soNgayTre(null, "2026-12-05", 10), 0);
    assert.equal(soNgayTre("2026-12-01", "2026-12-05", 0), 0);
    assert.equal(soNgayTre("2026-12-01", "2026-12-05", 10, true), 0);
    assert.equal(soNgayTre("2026-12-01", "2026-12-05", 10), 4);
    assert.equal(soNgayTre("2026-11-30", "2026-12-05", null), 5);
  });
});

const so: SoSanXuat = {
  los: [
    { id: 1, ma_hang: "MA26001", lo: "L1", hen_tra: "2026-12-04", gia: 91000, trang_thai: "dang_ve", ghi_chu: "Giá 91.000 đ/cái", dong: [{ mau: "Đỏ", size: "130", so_cat: 40 }] },
    { id: 2, ma_hang: "MA26002", lo: "L2", hen_tra: "2026-12-01", gia: 77000, trang_thai: "dang_ve", dong: [{ mau: "Đen", size: "160", so_cat: 30 }] },
    { id: 3, ma_hang: "MA26003", lo: "L1", hen_tra: "2026-12-20", gia: 55000, trang_thai: "dang_ve", dong: [{ mau: "Be", size: "150", so_cat: 20 }] },
    { id: 4, ma_hang: "MA26004", lo: "L3", hen_tra: "2026-11-20", gia: 44000, trang_thai: "dang_ve", dong: [{ mau: "Be", size: "150", so_cat: 10 }] },
  ],
  hangVe: [
    { id: 1, lo_id: 1, ngay: "2026-12-02", so_phieu_pancake: "1003", dong: [{ mau: "Đỏ", size: "130", xuong_giao: 15, kho_dem: 15 }] },
    { id: 2, lo_id: 4, ngay: "2026-11-19", so_phieu_pancake: "1004", dong: [{ mau: "Be", size: "150", xuong_giao: 10, kho_dem: 10 }] },
  ],
  phieu: [],
};

describe("bản gọn theo lô", () => {
  const chot: ChotNgayTra[] = [
    { id: 1, lo_id: 3, ngay_tra: "2026-12-18", ngay_truoc: null, loai: "chot", nguoi: "xuong_demo", chot_luc: "2026-12-05T02:00:00Z" },
    { id: 2, lo_id: 3, ngay_tra: "2026-12-19", ngay_truoc: "2026-12-18", loai: "doi", nguoi: "xuong_demo", ghi_chu: "chờ vải", chot_luc: "2026-12-05T03:00:00Z" },
  ];
  const r = banChiDoc(soChoXuong(so, "2026-12-05", 1), chot, 1);
  const txt = JSON.stringify(r);

  it("không có giá, chi phí, ghi chú nội bộ, số phiếu Pancake", () => {
    assert.ok(!/"gia"|"ghi_chu"|"pancake"|"chiPhi"|"donGia"|"soTien"/i.test(txt));
    for (const x of ["91000", "91.000", "77000", "55000", "44000", "1003", "1004"]) assert.ok(!txt.includes(x), x);
  });

  it("mỗi lô một dòng: tên lô, mã, ngày hẹn, số ngày trễ, còn phải trả; lô trễ lên trước, lô xong cuối", () => {
    assert.deepEqual(r.los.map((x) => [x.ma, x.lo, x.ngayHen, x.ngayTre, x.conTra, x.xong]), [
      ["MA26002", "L2", "2026-12-01", 4, 30, false],
      ["MA26001", "L1", "2026-12-04", 1, 25, false],
      ["MA26003", "L1", "2026-12-20", 0, 20, false],
      ["MA26004", "L3", "2026-11-20", 0, 0, true],
    ]);
    assert.equal(r.chotBat, true);
    assert.equal(r.homNay, "2026-12-05");
  });

  it("ngày chốt là lần mới nhất, lịch sử giữ đủ các lần", () => {
    const l = r.los.find((x) => x.id === 3)!;
    assert.equal(l.ngayChot, "2026-12-19");
    assert.deepEqual(l.chot.map((c) => [c.ngay, c.truoc, c.loai, c.nguoi]), [
      ["2026-12-18", null, "chot", "xuong_demo"],
      ["2026-12-19", "2026-12-18", "doi", "xuong_demo"],
    ]);
  });

  it("database chưa có bảng chốt (null) thì chotBat false", () => {
    assert.equal(banChiDoc(soChoXuong(so, "2026-12-05", 1), null).chotBat, false);
  });
});

describe("chốt ngày trả", () => {
  function khoChotGia(): KhoChot & { rows: ChotNgayTra[] } {
    const rows: ChotNgayTra[] = [];
    return {
      rows,
      async ghi(x) {
        if (x.loId === 999) throw new Error("Không có lô này trong sổ");
        const truoc = [...rows].reverse().find((r) => r.lo_id === x.loId)?.ngay_tra ?? null;
        const r: ChotNgayTra = {
          id: rows.length + 1, lo_id: x.loId, ngay_tra: x.ngayTra, ngay_truoc: truoc,
          loai: truoc == null ? "chot" : truoc === x.ngayTra ? "xac_nhan" : "doi",
          nguoi: x.nguoi, vai_tro: x.vaiTro, ghi_chu: x.ghiChu, chot_luc: x.luc,
        };
        rows.push(r);
        return r;
      },
    };
  }

  it("ghi người chốt (từ vé, không từ thân yêu cầu) và giờ máy chủ; lần sau giữ ngày trước, không ghi đè", async () => {
    const kho = khoChotGia();
    const luc1 = new Date("2026-12-07T01:15:00Z"); // 08:15 giờ VN ngày 7/12
    const a = await chotNgayTra(kho, { action: "chot_ngay_tra", lo_id: 3, ngay_tra: "2026-12-15", nguoi: "người giả mạo" }, "xuong_demo", "chi_doc", luc1);
    assert.equal(a.status, 200);
    assert.deepEqual(kho.rows[0], {
      id: 1, lo_id: 3, ngay_tra: "2026-12-15", ngay_truoc: null, loai: "chot", nguoi: "xuong_demo", vai_tro: "chi_doc", ghi_chu: null,
      chot_luc: "2026-12-07T01:15:00.000Z",
    });
    const luc2 = new Date("2026-12-08T02:00:00Z");
    const b = await chotNgayTra(kho, { lo_id: 3, ngay_tra: "2026-12-17", ghi_chu: "  chờ vải  " }, "xuong_demo", "chi_doc", luc2);
    assert.ok(b.status === 200 && b.chot.ngay_truoc === "2026-12-15" && b.chot.loai === "doi" && b.chot.ghi_chu === "chờ vải");
    const c = await chotNgayTra(kho, { lo_id: 3, ngay_tra: "2026-12-17" }, "xuong_demo", "chi_doc", luc2);
    assert.ok(c.status === 200 && c.chot.loai === "xac_nhan");
    assert.equal(kho.rows.length, 3);
    assert.deepEqual(kho.rows.map((r) => r.chot_luc), ["2026-12-07T01:15:00.000Z", "2026-12-08T02:00:00.000Z", "2026-12-08T02:00:00.000Z"]);
  });

  it("không có tên tài khoản → 403; ngày sai, quá khứ theo giờ VN, quá xa → 400; lô không có → 404", async () => {
    const kho = khoChotGia();
    const luc = new Date("2026-12-06T17:30:00Z"); // 00:30 giờ VN ngày 7/12
    assert.equal((await chotNgayTra(kho, { lo_id: 3, ngay_tra: "2026-12-10" }, null, "day_du", luc)).status, 403);
    assert.equal((await chotNgayTra(kho, { lo_id: 3, ngay_tra: "2026-12-06" }, "xuong_demo", "chi_doc", luc)).status, 400);
    assert.equal((await chotNgayTra(kho, { lo_id: 3, ngay_tra: "2026-12-07" }, "xuong_demo", "chi_doc", luc)).status, 200);
    assert.equal((await chotNgayTra(kho, { lo_id: 3, ngay_tra: "2028-01-01" }, "xuong_demo", "chi_doc", luc)).status, 400);
    assert.equal((await chotNgayTra(kho, { lo_id: 0, ngay_tra: "2026-12-10" }, "xuong_demo", "chi_doc", luc)).status, 400);
    assert.equal((await chotNgayTra(kho, { lo_id: 999, ngay_tra: "2026-12-10" }, "xuong_demo", "chi_doc", luc)).status, 404);
    assert.equal(kho.rows.length, 1);
  });

  it("docLenhChot kiểm đầu vào", () => {
    assert.deepEqual(docLenhChot({ lo_id: "5", ngay_tra: "2026-12-10" }, "2026-12-07"), { ok: true, loId: 5, ngayTra: "2026-12-10", ghiChu: null });
    assert.equal(docLenhChot({ lo_id: 5, ngay_tra: "2026-02-30" }, "2026-01-01").ok, false);
    assert.equal(docLenhChot([], "2026-12-07").ok, false);
    assert.equal(docLenhChot({ lo_id: 5, ngay_tra: "2026-12-10", ghi_chu: 3 }, "2026-12-07").ok, false);
  });
});

describe("scripts/dat-mat-khau: tài khoản chỉ đọc", () => {
  it("vai_tro chi_doc chỉ cho app xuong; SQL có cột vai_tro khi ghi rõ, không có thì giữ vai trò cũ", async () => {
    assert.equal(kiemDanhSach([{ app: "kho", ten: "kho_demo", ten_dang_nhap: "kho_demo", mat_khau: "tam-123", vai_tro: "chi_doc" }]).ok, false);
    assert.equal(kiemDanhSach([{ app: "xuong", ten: "xuong_demo", ten_dang_nhap: "xuong_demo", mat_khau: "tam-123", vai_tro: "admin" }]).ok, false);
    const k = kiemDanhSach([
      { app: "xuong", ten: "xuong_demo", ten_dang_nhap: "xuong_demo", mat_khau: "tam-123", vai_tro: "chi_doc" },
      { app: "xuong", ten: "nguoi_khac", ten_dang_nhap: "nguoi_khac", mat_khau: "tam-123" },
    ]);
    assert.ok(k.ok);
    const s = await taoSql(k.ok ? k.rows : []);
    const [, dong1, dong2] = s.trim().split("\n");
    assert.match(dong1, /vai_tro\) values .*'chi_doc'\)/);
    assert.match(dong1, /vai_tro = excluded\.vai_tro/);
    assert.ok(!/vai_tro/.test(dong2));
    assert.ok(!s.includes("tam-123"));
  });
});
