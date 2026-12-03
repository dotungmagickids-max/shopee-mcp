/** Món đổi của đơn trong Soát đơn (mk_kho_ghi_doi, quy trình "Check đơn thiếu hàng"). Supabase giả ở tầng fetch. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ApiKeyContext } from "../src/lib/api-keys";
import { doiText, monDoi, tomTatDongHang } from "../src/lib/kho-doc";
import { apDoi, cleanDoi, cleanNote, type DayDoc } from "../src/lib/kho-store";
import { registerKhoTools } from "../src/lib/kho-tools";

process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

describe("cleanDoi", () => {
  it("chuẩn hóa mã, số lượng mặc định 1", () => {
    const r = cleanDoi([{ tu: " qd26001den150 ", sang: "QD26001DEN160", so_luong: 2 }, { tu: "AO1", sang: "AO2" }]);
    assert.deepEqual(r.loi, []);
    assert.deepEqual(r.mon, [{ tu: "QD26001DEN150", sang: "QD26001DEN160", so_luong: 2 }, { tu: "AO1", sang: "AO2", so_luong: 1 }]);
  });
  it("món sai thì báo lỗi", () => {
    assert.equal(cleanDoi([{ tu: "AO1", sang: "AO1" }]).loi.length, 1);
    assert.equal(cleanDoi([{ tu: "", sang: "AO1" }]).loi.length, 1);
    assert.equal(cleanDoi([{ tu: "AO1", sang: "AO2", so_luong: 0 }]).loi.length, 1);
    assert.equal(cleanDoi([{ tu: "AO1", sang: "AO2", so_luong: 1.5 }]).loi.length, 1);
    assert.equal(cleanDoi([{ tu: "A O<1>", sang: "AO2" }]).loi.length, 1);
    assert.deepEqual(cleanDoi([]), { mon: [], loi: [] });
  });
});

describe("apDoi, doiText", () => {
  const doi = { mon: [{ tu: "A1", sang: "B1", so_luong: 1 }, { tu: "A2", sang: "B2", so_luong: 3 }], ghi_chu: "khách đồng ý", nguoi: "CSKH", luc: 1 };
  it("giữ lý do / xử lý của kho; doi rỗng thì xóa", () => {
    const n = apDoi({ lyDo: "Hết hàng", xuLy: "đổi màu", state: "" }, doi);
    assert.deepEqual(n, { lyDo: "Hết hàng", xuLy: "đổi màu", state: "", doi });
    assert.deepEqual(apDoi(n, null), { lyDo: "Hết hàng", xuLy: "đổi màu", state: "" });
    assert.deepEqual(apDoi(n, { ...doi, mon: [] }), { lyDo: "Hết hàng", xuLy: "đổi màu", state: "" });
  });
  it("dòng ĐỔI", () => {
    assert.equal(doiText(doi), "ĐỔI: A1 → B1 ×1; A2 → B2 ×3");
    assert.equal(doiText(null), "");
    assert.equal(monDoi(null), null);
  });
  it("trang kho ghi ghi chú không mang theo doi (máy chủ gộp nên doi còn nguyên)", () => {
    assert.deepEqual(cleanNote({ lyDo: "x", doi }), { lyDo: "x" });
  });
});

describe("kho_dong_hang kèm món đổi", () => {
  it("đơn chưa đóng có doi, danh sách don_co_doi gồm cả đơn đã đóng", () => {
    const day: DayDoc = {
      ngay: "2026-12-03",
      codes: ["DON1", "DON2", "DON3"],
      notes: {
        DON1: { lyDo: "Thiếu hàng", doi: { mon: [{ tu: "A1", sang: "B1", so_luong: 1 }], ghi_chu: "", nguoi: "CSKH", luc: Date.parse("2026-12-03T03:00:00Z") } },
        DON2: { doi: { mon: [{ tu: "A2", sang: "B2", so_luong: 2 }], ghi_chu: "đã nhắn", nguoi: "CSKH", luc: 0 } },
      },
      resetAt: 0,
      updatedAt: 0,
    };
    const video = [{ file: "x.mp4", ma: "DON2", ma_don: null, so_don: null, che_do: "DH", bat_dau: "2026-12-03T04:00:00Z", giay: 10, kich_thuoc: 1, soat: "Đủ", kenh: "Shopee", loai_ma: null, may: "m1", da_xoa: false, cap_nhat: "" }];
    const out = tomTatDongHang({ ngay: "2026-12-03", now: Date.parse("2026-12-03T05:00:00Z"), video, day, orders: null }) as any;
    const chua = out.soat_don.danh_sach_chua_dong;
    assert.deepEqual(chua.map((x: any) => x.ma), ["DON1", "DON3"]);
    assert.deepEqual(chua[0].doi, [{ tu: "A1", sang: "B1", so_luong: 1 }]);
    assert.equal(chua[1].doi, undefined);
    assert.deepEqual(
      out.soat_don.don_co_doi.map((x: any) => [x.ma, x.da_dong, x.doi_text, x.doi_luc]),
      [["DON1", false, "ĐỔI: A1 → B1 ×1", "2026-12-03 10:00"], ["DON2", true, "ĐỔI: A2 → B2 ×2", "1970-01-01 07:00"]]
    );
  });
});

// ---------------------------------------------------------------------------
// Công cụ mk_kho_ghi_doi với Supabase giả
// ---------------------------------------------------------------------------

const rows = new Map<string, any>(); // khoa của soat:<ngay> → du_lieu
const upserts: any[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const method = (init.method ?? "GET").toUpperCase();
  const path = url.pathname.replace("/rest/v1/", "");
  const q = url.searchParams;
  if (path === "kho_don") return json(q.get("ngay") === "eq.2026-12-03" ? [{ ma: "DON1", tao_luc: "2026-12-03T01:00:00Z" }] : []);
  if (path === "kho_ghi_chu" && method === "GET") {
    if (q.get("pham_vi") === "eq.soat:2026-12-03") return json([...rows].map(([khoa, du_lieu]) => ({ khoa, du_lieu, cap_nhat: "2026-12-03T01:00:00Z" })));
    return json(null); // ngay-reset (maybeSingle)
  }
  if (path === "kho_ghi_chu" && method === "POST") {
    const b = JSON.parse(String(init.body));
    for (const r of Array.isArray(b) ? b : [b]) {
      upserts.push(r);
      if (r.pham_vi === "soat:2026-12-03") rows.set(r.khoa, r.du_lieu);
    }
    return new Response(null, { status: 201 });
  }
  return json([]);
}) as typeof fetch;

type Handler = (a: any) => Promise<any>;
function tools(access: "read" | "read_write") {
  const m = new Map<string, { def: any; fn: Handler }>();
  const server = { registerTool: (name: string, def: any, fn: Handler) => m.set(name, { def, fn }) };
  registerKhoTools(server as any, { id: "0", label: "CSKH", access, region: "VN", shopIds: [] } as unknown as ApiKeyContext);
  return m;
}
const body = (r: any) => JSON.parse(r.content[0].text);

describe("mk_kho_ghi_doi", () => {
  it("chỉ khóa read_write mới thấy", () => {
    assert.equal(tools("read").has("mk_kho_ghi_doi"), false);
    assert.equal(tools("read_write").get("mk_kho_ghi_doi")!.def.annotations.readOnlyHint, false);
  });

  it("ghi, giữ ghi chú kho, ghi lại thì thay, doi rỗng thì xóa", async () => {
    rows.clear();
    rows.set("DON1", { lyDo: "Thiếu hàng", xuLy: "CSKH nhắn khách", at: 1 });
    const fn = tools("read_write").get("mk_kho_ghi_doi")!.fn;

    const r1 = await fn({ ngay: "2026-12-03", ma_don: "don1", doi: [{ tu: "qd1den150", sang: "QD1DEN160", so_luong: 1 }], ghi_chu: "khách đồng ý" });
    assert.equal(r1.isError, undefined);
    assert.equal(body(r1).da_ghi, "ĐỔI: QD1DEN150 → QD1DEN160 ×1");
    assert.equal(body(r1).truoc_do, null);
    const n1 = rows.get("DON1");
    assert.equal(n1.lyDo, "Thiếu hàng");
    assert.equal(n1.xuLy, "CSKH nhắn khách");
    assert.deepEqual(n1.doi.mon, [{ tu: "QD1DEN150", sang: "QD1DEN160", so_luong: 1 }]);
    assert.equal(n1.doi.ghi_chu, "khách đồng ý");
    assert.equal(n1.doi.nguoi, "CSKH");
    assert.ok(n1.doi.luc > 0);

    const r2 = await fn({ ngay: "2026-12-03", ma_don: "DON1", doi: [{ tu: "A1", sang: "B1", so_luong: 2 }] });
    assert.equal(body(r2).truoc_do, "ĐỔI: QD1DEN150 → QD1DEN160 ×1");
    assert.deepEqual(rows.get("DON1").doi.mon, [{ tu: "A1", sang: "B1", so_luong: 2 }]);

    const r3 = await fn({ ngay: "2026-12-03", ma_don: "DON1", doi: [] });
    assert.equal(body(r3).da_xoa_mon_doi, true);
    assert.equal(rows.get("DON1").doi, undefined);
    assert.equal(rows.get("DON1").lyDo, "Thiếu hàng");
  });

  it("mã đơn không có trong Soát đơn ngày đó: lỗi rõ, không ghi", async () => {
    const fn = tools("read_write").get("mk_kho_ghi_doi")!.fn;
    const n = upserts.length;
    const r = await fn({ ngay: "2026-12-03", ma_don: "DONX", doi: [{ tu: "A1", sang: "B1", so_luong: 1 }] });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /DONX không có trong Soát đơn ngày 2026-12-03/);
    const r2 = await fn({ ngay: "2026-12-04", ma_don: "DON1", doi: [{ tu: "A1", sang: "B1", so_luong: 1 }] });
    assert.equal(r2.isError, true);
    assert.equal(upserts.length, n);
  });

  it("món sai: lỗi, không ghi", async () => {
    const fn = tools("read_write").get("mk_kho_ghi_doi")!.fn;
    const n = upserts.length;
    const r = await fn({ ngay: "2026-12-03", ma_don: "DON1", doi: [{ tu: "A1", sang: "A1", so_luong: 1 }] });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /giống nhau/);
    assert.equal(upserts.length, n);
  });
});
