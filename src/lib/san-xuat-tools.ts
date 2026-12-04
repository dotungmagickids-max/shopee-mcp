import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ApiKeyContext } from "./api-keys";
import { agentOf, call } from "./magickids-tools";

/**
 * Việc chạy sau mỗi lần lưu phiếu hàng về (mặc định không làm gì). Máy chủ MCP đặt hàm cộng sổ kho vào đây
 * (anh Tùng chốt 30/11/2026: phiếu hàng về được kho xác nhận thì cộng ngay vào sổ kho).
 */
let sauHangVe: () => Promise<void> = async () => {};
export function datSauHangVe(fn: () => Promise<void>): void {
  sauHangVe = fn;
}
import { loiDongTrung, loiHangVe } from "./san-xuat";
import { soCatTheoO, type KetQuaPhuongAn } from "./phuong-an-cat";
import { db } from "./supabase";

/**
 * Sổ hàng xưởng (mục Sản xuất): công cụ cho phòng Thu Hà ghi phiếu đặt, lô cắt, ngày hẹn, lần hàng về.
 * Mỗi công cụ gọi một hàm Postgres `public.mk_sx_*` (supabase/migrations/0025_san_xuat.sql, 0026_sx_ngay_chot.sql), hàm đó ghi nhật ký.
 * Mốc số lượng (số đặt gốc, chấp nhận mua…) nằm ở bảng chỉ thêm `sx_so_luong_moc` (Sprint 1, M1–M4 trong repo sao lưu).
 * Không công cụ nào ở đây ghi sang Pancake, Shopee hay Meta: số phiếu Pancake chỉ là số tham chiếu.
 */

const ro = { readOnlyHint: true, openWorldHint: false } as const;
const add = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const maHang = z.string().trim().min(3).max(30).describe("Mã hàng, vd ADT26001");
const soNguyen = z.coerce.number().int().min(0).max(1_000_000);
/** Số có thể để trống. `null` và "" nghĩa là chưa có số (KHÔNG phải 0), nên bỏ đi trước khi ép kiểu. */
const soTuyChon = z.preprocess((v) => (v === null || v === "" ? undefined : v), soNguyen.optional());
const mau = z.string().trim().max(40).describe('Màu, vd "Xanh than"; chưa chia màu thì ""');
const size = z.coerce.string().trim().max(10).describe('Size, vd "140"; chưa chia size thì ""');

/**
 * Một số trình gọi gửi mảng hoặc true/false dưới dạng chữ JSON ("[{...}]", "true"): lỗi 28/11 ở mk_sx_arrival_save.
 * Đọc chữ đó ra giá trị thật trước khi kiểm; chữ không đọc được thì để nguyên cho zod báo lỗi.
 */
export const docChuJson = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!/^[[{]/.test(t) && t !== "true" && t !== "false") return v;
  try {
    return JSON.parse(t);
  } catch {
    return v;
  }
};
const mang = <T extends z.ZodTypeAny>(x: T) => z.preprocess(docChuJson, x) as unknown as T;
const boolChu = z.preprocess(docChuJson, z.boolean());

export const nguon = z
  .string()
  .trim()
  .min(3)
  .max(500)
  .describe("Bắt buộc. Nguồn của số: msgId Zalo, số phiếu xưởng, ảnh chữ ký kho… vd 'zalo:<nhóm> msg <id>' hoặc 'phiếu xưởng 21/11 lần 2'");

export const dongDat = mang(z.array(z.object({ mau, size, so_luong: soNguyen })).min(1).max(300));
export const dongCat = mang(z.array(z.object({ mau, size, so_cat: soNguyen })).min(1).max(300));
export const dongVe = mang(
  z
    .array(
      z.object({
        mau,
        size,
        xuong_giao: soTuyChon.describe("Số xưởng ghi trên phiếu giao"),
        kho_dem: soTuyChon.describe("Số kho đếm thực nhận; kho chưa đếm thì bỏ trống (không ghi 0)"),
      })
    )
    .min(1)
    .max(300)
);
/** Dòng mốc số lượng; so để trống = chưa xác minh (KHÔNG phải 0). */
export const dongMoc = mang(z.array(z.object({ mau: z.string().trim().min(1).max(40), size, so: soTuyChon })).min(1).max(300));

export const mocSaveInput = {
  phieu_dat_id: z.coerce.number().int().positive().describe("id phiếu đặt (lấy từ mk_sx_orders)"),
  moc: z
    .enum(["dat_goc", "cat_du_kien", "duyet_cat", "chap_nhan_mua"])
    .describe("dat_goc chỉ ghi được 1 lần (trừ khi lần trước là chưa xác minh); chap_nhan_mua phải có người duyệt và lúc duyệt"),
  loai_so: z.enum(["thuc_te", "du_kien", "gia_dinh", "chua_xac_minh"]).describe("Loại số: thật, dự kiến, giả định hay chưa xác minh"),
  lines: dongMoc,
  nguon,
  lo_id: z.coerce.number().int().positive().optional().describe("id lô cắt nếu mốc gắn với một lô (vd chấp nhận mua của lô)"),
  nguoi_duyet: z.string().trim().max(60).optional(),
  duyet_luc: z.string().datetime({ offset: true }).optional().describe("Lúc duyệt, ISO có múi giờ, vd 2026-11-23T15:43:00+07:00"),
  ly_do: z.string().trim().max(1000).optional(),
  chung_tu: z.string().trim().max(500).optional(),
};

export const orderSaveInput = {
  ma_hang: maHang,
  dot: z.string().trim().max(30).default("").describe("Phân biệt các phiếu cùng mã, vd 'L2' hoặc '17/11'; chỉ một phiếu thì để trống"),
  nguon,
  lines: dongDat.optional().describe("Số đặt màu × size. Phiếu mới bắt buộc; khi sửa, có thì thay toàn bộ dòng"),
  ngay_dat: date.optional(),
  gia: z.coerce.number().min(0).max(100_000_000).optional().describe("Giá đ/cái"),
  ngay_du_kien_cat: date.optional(),
  ngay_muon_nhan: date.optional().describe("Ngày Magickids muốn nhận hàng (khác hẹn trả của lô, là ngày xưởng hẹn)"),
  trang_thai: z.enum(["cho_cat", "da_cat", "huy"]).optional().describe("da_cat = xưởng không cắt thêm cho phiếu này"),
  ghi_chu: z.string().max(2000).optional(),
};

export const lotSaveInput = {
  ma_hang: maHang,
  lo: z.string().trim().min(1).max(30).describe("Tên lô, vd 'L1', 'Tái 27/10'"),
  nguon,
  lines: dongCat.optional().describe("Số cắt THẬT màu × size. Lô mới bắt buộc; khi sửa, có thì thay toàn bộ dòng"),
  ngay_cat: date.optional(),
  hen_tra: date.optional().describe("Chỉ đặt lần đầu. Đã có ngày hẹn rồi thì dùng mk_sx_lot_reschedule"),
  gia: z.coerce.number().min(0).max(100_000_000).optional(),
  dot_dat: z.string().trim().max(30).optional().describe("Đợt của phiếu đặt cùng mã để nối lô với phiếu"),
  trang_thai: z
    .enum(["dang_ve", "chua_doi_soat", "dong"])
    .optional()
    .describe("chua_doi_soat = mới có số theo sổ xưởng, kho chưa đếm; dong = đóng lô"),
  ghi_chu: z.string().max(2000).optional(),
};

export const rescheduleInput = {
  ma_hang: maHang,
  lo: z.string().trim().min(1).max(30),
  hen_moi: date,
  ly_do: z.string().trim().min(3).max(1000).describe("Ai báo dời, vì sao"),
  nguon,
};

export const lotInfoInput = {
  ma_hang: maHang,
  lo: z.string().trim().min(1).max(30),
  nguon,
  ngay_chot: date.optional().describe("Ngày chốt sản xuất với xưởng: mốc để đo xưởng làm mất bao lâu"),
  xuong: z.string().trim().max(100).optional().describe("Đơn vị gia công"),
  ngay_vai_ve: date.optional().describe("Ngày vải về xưởng"),
  thong_tin_sx: z.string().trim().max(2000).optional().describe("Thông tin sản xuất của lô: in thêu, may, hoàn thiện, vướng gì…"),
};

export const arrivalSaveInput = {
  nguon,
  id: z.coerce.number().int().positive().optional().describe("Có id = sửa lần hàng về đó (lấy id từ mk_sx_arrivals)"),
  ma_hang: maHang.optional(),
  lo: z.string().trim().min(1).max(30).optional(),
  ngay: date.optional().describe("Ngày hàng về kho"),
  lines: dongVe.optional().describe("Lần mới bắt buộc; khi sửa, có thì thay toàn bộ dòng"),
  so_phieu_xuong: z.string().trim().max(100).optional(),
  nguoi_ky: z.string().trim().max(100).optional().describe("Người của kho ký nhận"),
  pancake: z
    .string()
    .trim()
    .max(40)
    .optional()
    .describe("Số phiếu nhập Pancake (chỉ để tham chiếu). Chỉ ghi khi kho đã đếm đủ và có người ký"),
  khong_nhap: boolChu.optional().describe("true = lần này không nhập Pancake (vd đã nhập trước ở phiếu khác)"),
  ghi_chu: z.string().max(2000).optional(),
};

function loi(text: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text }] };
}

export function registerSanXuatTools(server: McpServer, ctx: ApiKeyContext): void {
  const agent = agentOf(ctx);

  server.registerTool(
    "mk_sx_progress",
    {
      title: "Sản xuất: tiến độ theo lô",
      description:
        "Factory progress per cut lot: cut qty, counted by warehouse, still owed (con_no = so_cat − kho_dem), days late " +
        "(ngay_tre), colour × size matrix and the history of moved due dates. cho_kho_dem = delivered by the factory " +
        "but not yet counted by the warehouse (not counted as received). size_chua_xac_minh = true: warehouse counted " +
        "the total but not per size, so per-size numbers of that lot are not reliable (report totals / per colour only).",
      inputSchema: {
        ma_hang: z.string().trim().max(30).optional().describe("Mã hàng hoặc đầu mã, vd QD26"),
        chi_con_no: boolChu.default(false).describe("true = chỉ lô đang về còn nợ"),
      },
      annotations: ro,
    },
    async ({ ma_hang, chi_con_no }) =>
      call("mk_sx_progress", { p_agent: agent, p_ma_hang: ma_hang || null, p_chi_con_no: chi_con_no })
  );

  server.registerTool(
    "mk_sx_arrivals",
    {
      title: "Sản xuất: nhật ký hàng về",
      description: "Deliveries from the factory, newest first, with colour × size lines and the id needed to edit one.",
      inputSchema: {
        ma_hang: z.string().trim().max(30).optional(),
        from: date.optional(),
        to: date.optional(),
        limit: z.coerce.number().int().min(1).max(500).default(50),
      },
      annotations: ro,
    },
    async ({ ma_hang, from, to, limit }) =>
      call("mk_sx_arrivals", { p_agent: agent, p_ma_hang: ma_hang || null, p_from: from ?? null, p_to: to ?? null, p_limit: limit })
  );

  server.registerTool(
    "mk_sx_orders",
    {
      title: "Sản xuất: phiếu đặt",
      description:
        "Purchase orders to the factory with ordered qty, qty already cut and qty still waiting to be cut. " +
        "so_dat = current ordered qty; dat_goc = ORIGINAL ordered qty (never edited; null + dat_goc_loai 'chua_xac_minh' = unknown); " +
        "chap_nhan_mua = qty Magickids agreed to buy, with who approved and when; so_pdh = purchase-order number.",
      inputSchema: {
        ma_hang: z.string().trim().max(30).optional(),
        trang_thai: z.enum(["cho_cat", "da_cat", "huy"]).optional(),
      },
      annotations: ro,
    },
    async ({ ma_hang, trang_thai }) =>
      call("mk_sx_orders", { p_agent: agent, p_ma_hang: ma_hang || null, p_trang_thai: trang_thai ?? null })
  );

  server.registerTool(
    "mk_sx_pa_list",
    {
      title: "Sản xuất: phương án cắt",
      description:
        "Cutting plans (Sprint 2), newest first, with every version. Each has the tables (colour, size ratio, layers), the " +
        "server's check result (ket_qua: per colour/size ordered vs cut, deviation, thresholds) and status: vuot_nguong " +
        "(outside thresholds, needs Magickids), dat_so_hoc (within thresholds on paper), da_giac (marker confirmed it can " +
        "be laid out), da_duyet (approved for production), bo (dropped). A plan the computer finds is NOT guaranteed cuttable.",
      inputSchema: { phieu_dat_id: z.coerce.number().int().positive().optional().describe("id phiếu đặt; trống = mọi phiếu") },
      annotations: ro,
    },
    async ({ phieu_dat_id }) => call("mk_sx_pa_list", { p_agent: agent, p_phieu_dat_id: phieu_dat_id ?? null })
  );

  server.registerTool(
    "mk_sx_vai_list",
    {
      title: "Sản xuất: sổ vải",
      description:
        "Fabric ledger (Sprint 3): fabric catalogue (code, type, supplier colour, width, gsm, avg kg per roll, price/kg, " +
        "stock; empty = not verified), fabric orders with allocation per product code, every delivery (rolls, kg, bill), " +
        "and progress per order × fabric (ordered vs received rolls/kg, missing, days late). trang_thai can_xac_nhan = " +
        "numbers read from photos, not yet confirmed by the factory.",
      inputSchema: {},
      annotations: ro,
    },
    async () => call("mk_sx_vai_list", { p_agent: agent })
  );

  server.registerTool(
    "mk_sx_hanh_trinh",
    {
      title: "Sản xuất: hành trình lô",
      description:
        "Journey of a cut lot (Sprint 4): cut qty → each outsourced step (in/theu/may/giat…: sent, received, defects, still " +
        "at the partner, due date) → QC (passed, defects, sent back for repair, missing, packed) → factory delivered → " +
        "warehouse counted, plus costs recorded for the lot. Use it to see where goods are and the loss at each step.",
      inputSchema: {
        lo_id: z.coerce.number().int().positive().optional(),
        ma_hang: z.string().trim().max(30).optional().describe("Mã hàng hoặc đầu mã"),
      },
      annotations: ro,
    },
    async ({ lo_id, ma_hang }) => call("mk_sx_hanh_trinh", { p_agent: agent, p_lo_id: lo_id ?? null, p_ma_hang: ma_hang || null })
  );

  server.registerTool(
    "mk_sx_tong_quan",
    {
      title: "Sản xuất: tổng quan lệnh",
      description:
        "Every production order (= purchase order to the factory) not cancelled: current stage (cho_phuong_an, cho_dat_vai, " +
        "cho_vai_ve, cho_cat, da_cat, dang_gia_cong, dang_tra, xong), original order qty, cut, factory delivered, warehouse " +
        "counted, next scheduled milestone and number of alerts.",
      inputSchema: {},
      annotations: ro,
    },
    async () => call("mk_sx_tong_quan", { p_agent: agent })
  );
  server.registerTool(
    "mk_sx_lenh",
    {
      title: "Sản xuất: một lệnh sản xuất",
      description:
        "Everything about one production order: order lines and quantity milestones with history, technical file, cutting " +
        "plans with approval history, fabric, lots with journey (outsourcing, QC), costs, documents, schedule (planned / " +
        "actual / owner per milestone; actual dates are filled from recorded data when empty), alerts and change log. " +
        "Purchase prices are not included.",
      inputSchema: { phieu_dat_id: z.coerce.number().int().positive() },
      annotations: ro,
    },
    async ({ phieu_dat_id }) => call("mk_sx_lenh", { p_agent: agent, p_phieu_dat_id: phieu_dat_id })
  );
  server.registerTool(
    "mk_sx_canh_bao",
    {
      title: "Sản xuất: cảnh báo",
      description:
        "Production alerts computed with plain SQL (no AI): lots past due with goods owed, fabric late, outsourcing past due, " +
        "cutting plans waiting for Magickids approval, plans waiting for marker/factory, factory-delivered vs warehouse-counted " +
        "mismatches, schedule milestones past due, approved plans without a fabric order. doi_tuong anh = Magickids, xuong = factory.",
      inputSchema: {},
      annotations: ro,
    },
    async () => call("mk_sx_canh_bao", { p_agent: agent })
  );

  if (ctx.access !== "read_write") return;

  server.registerTool(
    "mk_sx_order_save",
    {
      title: "Sản xuất: thêm/sửa phiếu đặt",
      description:
        "Add or edit a factory order, keyed by (ma_hang, dot). Editing keeps fields you leave out. " +
        "Writes only to the production ledger; never touches Pancake.",
      inputSchema: orderSaveInput,
      annotations: add,
    },
    async (v) => {
      const trung = v.lines && loiDongTrung(v.lines);
      if (trung) return loi(trung);
      return call("mk_sx_order_save", {
        p_agent: agent,
        p_ma_hang: v.ma_hang,
        p_nguon: v.nguon,
        p_dot: v.dot,
        p_lines: v.lines ?? null,
        p_ngay_dat: v.ngay_dat ?? null,
        p_gia: v.gia ?? null,
        p_ngay_du_kien_cat: v.ngay_du_kien_cat ?? null,
        p_trang_thai: v.trang_thai ?? null,
        p_ghi_chu: v.ghi_chu ?? null,
        ...(v.ngay_muon_nhan ? { p_ngay_muon_nhan: v.ngay_muon_nhan } : {}),
      });
    }
  );

  server.registerTool(
    "mk_sx_lot_save",
    {
      title: "Sản xuất: thêm/sửa lô cắt",
      description:
        "Add or edit a cut lot with the REAL cut quantities per colour × size, keyed by (ma_hang, lo). " +
        "hen_tra can only be set the first time here; to move it use mk_sx_lot_reschedule so the history is kept.",
      inputSchema: lotSaveInput,
      annotations: add,
    },
    async (v) => {
      const trung = v.lines && loiDongTrung(v.lines);
      if (trung) return loi(trung);
      return call("mk_sx_lot_save", {
        p_agent: agent,
        p_ma_hang: v.ma_hang,
        p_lo: v.lo,
        p_nguon: v.nguon,
        p_lines: v.lines ?? null,
        p_ngay_cat: v.ngay_cat ?? null,
        p_hen_tra: v.hen_tra ?? null,
        p_gia: v.gia ?? null,
        p_dot_dat: v.dot_dat ?? null,
        p_trang_thai: v.trang_thai ?? null,
        p_ghi_chu: v.ghi_chu ?? null,
      });
    }
  );

  server.registerTool(
    "mk_sx_lot_reschedule",
    {
      title: "Sản xuất: đổi ngày hẹn trả",
      description: "Move a lot's due date. The old date, new date, reason and source are appended to the lot's history.",
      inputSchema: rescheduleInput,
      annotations: add,
    },
    async (v) =>
      call("mk_sx_lot_reschedule", {
        p_agent: agent,
        p_ma_hang: v.ma_hang,
        p_lo: v.lo,
        p_hen_moi: v.hen_moi,
        p_ly_do: v.ly_do,
        p_nguon: v.nguon,
      })
  );

  server.registerTool(
    "mk_sx_lot_info",
    {
      title: "Sản xuất: ngày chốt và thông tin sản xuất của lô",
      description:
        "Set the production-confirmed date (ngay_chot) and production info (factory, fabric arrival date, free notes) " +
        "of an EXISTING cut lot. Fields you leave out are kept. ngay_chot is the starting point for measuring how long " +
        "the factory takes: confirmed → cut → first delivery → fully delivered (shown by mk_sx_progress).",
      inputSchema: lotInfoInput,
      annotations: add,
    },
    async (v) => {
      if (v.ngay_chot == null && v.xuong == null && v.ngay_vai_ve == null && v.thong_tin_sx == null) {
        return loi("Chưa có thông tin nào để ghi: cần ít nhất ngay_chot, xuong, ngay_vai_ve hoặc thong_tin_sx");
      }
      return call("mk_sx_lot_info", {
        p_agent: agent,
        p_ma_hang: v.ma_hang,
        p_lo: v.lo,
        p_nguon: v.nguon,
        p_ngay_chot: v.ngay_chot ?? null,
        p_xuong: v.xuong ?? null,
        p_ngay_vai_ve: v.ngay_vai_ve ?? null,
        p_thong_tin_sx: v.thong_tin_sx ?? null,
      });
    }
  );

  server.registerTool(
    "mk_sx_arrival_save",
    {
      title: "Sản xuất: thêm/sửa lần hàng về",
      description:
        "Record one delivery from the factory for one lot on one day: per colour × size the factory's qty (xuong_giao) " +
        "and the warehouse count (kho_dem; leave empty until the warehouse has counted, never 0). " +
        "A Pancake receipt number is only accepted once every line is counted and someone from the warehouse signed. " +
        "This does NOT create anything in Pancake.",
      inputSchema: arrivalSaveInput,
      annotations: add,
    },
    async (v) => {
      const sai = loiHangVe(v);
      if (sai) return loi(sai);
      const kq = await call("mk_sx_arrival_save", {
        p_agent: agent,
        p_nguon: v.nguon,
        p_id: v.id ?? null,
        p_ma_hang: v.ma_hang ?? null,
        p_lo: v.lo ?? null,
        p_ngay: v.ngay ?? null,
        p_lines: v.lines ?? null,
        p_so_phieu_xuong: v.so_phieu_xuong ?? null,
        p_nguoi_ky: v.nguoi_ky ?? null,
        p_pancake: v.pancake ?? null,
        p_khong_nhap: v.khong_nhap ?? null,
        p_ghi_chu: v.ghi_chu ?? null,
      });
      await sauHangVe(); // phiếu hàng về được kho ký nhận: cộng ngay vào sổ kho
      return kq;
    }
  );

  server.registerTool(
    "mk_sx_moc_save",
    {
      title: "Sản xuất: ghi mốc số lượng",
      description:
        "Record one quantity milestone for a factory order (append-only, never edits old rows): dat_goc = original order " +
        "(only once), cat_du_kien = planned cut, duyet_cat = cut qty agreed before cutting, chap_nhan_mua = qty Magickids " +
        "accepts to buy (needs nguoi_duyet and duyet_luc). A newer record for the same order/lot/milestone supersedes the " +
        "older one when read; the older one is kept. Leave 'so' empty for an unknown number (not 0).",
      inputSchema: mocSaveInput,
      annotations: add,
    },
    async (v) => {
      if (v.moc === "chap_nhan_mua" && (!v.nguoi_duyet || !v.duyet_luc)) return loi("Số chấp nhận mua phải có nguoi_duyet và duyet_luc");
      return call("mk_sx_moc_save", {
        p_agent: agent,
        p_phieu_dat_id: v.phieu_dat_id,
        p_moc: v.moc,
        p_loai_so: v.loai_so,
        p_lines: v.lines,
        p_nguon: v.nguon,
        p_lo_id: v.lo_id ?? null,
        p_nguoi_duyet: v.nguoi_duyet ?? null,
        p_duyet_luc: v.duyet_luc ?? null,
        p_ly_do: v.ly_do ?? null,
        p_chung_tu: v.chung_tu ?? null,
      });
    }
  );

  server.registerTool(
    "mk_sx_pa_duyet",
    {
      title: "Sản xuất: Magickids duyệt phương án cắt",
      description:
        "Record MAGICKIDS approval of a cutting plan (any plan, including one outside thresholds). Only use when the owner " +
        "approved it directly; nguon must say where (message id, time). The plan must already be confirmed by the marker " +
        "(da_giac). Writes the planned cut per colour × size as milestone duyet_cat; a previously approved plan of the same " +
        "order is marked replaced.",
      inputSchema: {
        id: z.coerce.number().int().positive().describe("id phương án (từ mk_sx_pa_list)"),
        nguoi_duyet: z.string().trim().min(2).max(60),
        nguon,
      },
      annotations: add,
    },
    async (v) => {
      const r = await db().from("sx_phuong_an").select("ket_qua").eq("id", v.id).maybeSingle();
      if (r.error) return loi(r.error.message);
      if (!r.data) return loi("Không có phương án này");
      return call("mk_sx_pa_duyet", {
        p_agent: agent,
        p_id: v.id,
        p_nguoi: v.nguoi_duyet,
        p_vai_tro: "magickids",
        p_nguon: v.nguon,
        p_lines: soCatTheoO(r.data.ket_qua as KetQuaPhuongAn),
      });
    }
  );

  server.registerTool(
    "mk_sx_ky_thuat_save",
    {
      title: "Sản xuất: hồ sơ kỹ thuật theo mã",
      description:
        "Add or edit the technical file of a product code: name, Drive folder link (store the link, never copy files), " +
        "main/contrast fabric per garment colour, notes. Fields left out are kept.",
      inputSchema: {
        ma_hang: maHang,
        nguon,
        ten: z.string().trim().max(200).optional(),
        thu_muc_drive: z.string().trim().max(500).optional().describe("Đường dẫn thư mục kỹ thuật của mã trên Drive"),
        vai_theo_mau: mang(
          z.array(z.object({ mau_ao: z.string().trim().min(1).max(40), vai_chinh: z.string().trim().max(80), vai_phoi: z.string().trim().max(80).optional(), phoi_o: z.string().trim().max(80).optional() })).max(30)
        ).optional(),
        ghi_chu: z.string().max(2000).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_ky_thuat_save", {
        p_agent: agent,
        p_ma_hang: v.ma_hang,
        p_nguon: v.nguon,
        p_ten: v.ten ?? null,
        p_thu_muc_drive: v.thu_muc_drive ?? null,
        p_vai_theo_mau: v.vai_theo_mau ?? null,
        p_ghi_chu: v.ghi_chu ?? null,
      })
  );

  /* Bảng theo khâu 4 cột (anh Tùng 04/12/2026): checklist sản xuất và công nợ / đã thanh toán. Migration 0079, repo sao lưu. */
  server.registerTool(
    "mk_sx_khong_lam_save",
    {
      title: "Sản xuất: công đoạn mã không làm",
      description:
        "Set which processing steps a product code does NOT have (in = print, theu = embroidery, giat = wash), so the production " +
        "checklist shows 'không làm' instead of 'chưa xong'. Replaces the whole list; empty list = all steps done.",
      inputSchema: {
        ma_hang: maHang,
        khong_lam: z.array(z.enum(["in", "theu", "giat"])).max(3).describe("Công đoạn KHÔNG làm; [] = làm đủ"),
        nguon,
      },
      annotations: add,
    },
    async (v) => call("mk_sx_khong_lam_save", { p_agent: agent, p_ma_hang: v.ma_hang, p_khong_lam: v.khong_lam, p_nguon: v.nguon })
  );
  server.registerTool(
    "mk_sx_thanh_toan_save",
    {
      title: "Sản xuất: đã thanh toán tiền xưởng",
      description:
        "Mark a production order (phiếu đặt) as paid to the factory (ngay = payment date) or clear it back to 'công nợ' (ngay = null). " +
        "ONLY the Finance room (Tài chính, Uyển Như) calls this (owner decided 04/12/2026); other rooms only read the label. " +
        "Record who confirmed in nguoi and the evidence in nguon.",
      inputSchema: {
        phieu_dat_id: z.coerce.number().int().positive(),
        ngay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().describe("Ngày thanh toán YYYY-MM-DD; null = bỏ, về công nợ"),
        nguoi: z.string().trim().max(80).optional().describe("Người xác nhận đã thanh toán"),
        nguon,
        ghi_chu: z.string().max(300).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_thanh_toan_save", {
        p_agent: agent,
        p_phieu_dat_id: v.phieu_dat_id,
        p_ngay: v.ngay,
        p_nguoi: v.nguoi ?? null,
        p_nguon: v.nguon,
        p_ghi_chu: v.ghi_chu ?? null,
      })
  );

  const soTuy = z.preprocess((v) => (v === null || v === "" ? undefined : v), z.coerce.number().min(0).max(1_000_000_000).optional());
  server.registerTool(
    "mk_sx_vai_save",
    {
      title: "Sản xuất: thêm/sửa mã vải",
      description: "Add or edit one fabric in the catalogue. Fields left out are kept; unknown values stay empty (never 0).",
      inputSchema: {
        ma_vai: z.string().trim().min(2).max(20).describe("Mã vải, vd V-TO-36"),
        nguon,
        loai: z.string().trim().max(80).optional(),
        mau_ncc: z.string().trim().max(80).optional().describe("Màu theo mã nhà cung cấp, vd 'Xanh than 36'"),
        ncc: z.string().trim().max(80).optional(),
        kho_cm: soTuy, dinh_luong: soTuy.describe("g/m²"), kg_cay_tb: soTuy, gia_kg: soTuy, ton_kg: soTuy.describe("Vải dư để ở xưởng (kg)"),
        trang_thai: z.enum(["da_xac_nhan", "can_xac_nhan"]).optional(),
        ghi_chu: z.string().max(1000).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_vai_save", {
        p_agent: agent, p_ma_vai: v.ma_vai, p_nguon: v.nguon, p_loai: v.loai ?? null, p_mau_ncc: v.mau_ncc ?? null, p_ncc: v.ncc ?? null,
        p_kho_cm: v.kho_cm ?? null, p_dinh_luong: v.dinh_luong ?? null, p_kg_cay_tb: v.kg_cay_tb ?? null, p_gia_kg: v.gia_kg ?? null,
        p_ton_kg: v.ton_kg ?? null, p_trang_thai: v.trang_thai ?? null, p_ghi_chu: v.ghi_chu ?? null,
      })
  );

  server.registerTool(
    "mk_sx_dat_vai_save",
    {
      title: "Sản xuất: phiếu đặt vải",
      description:
        "Create a fabric order (several fabrics for several product codes in one order, keeping the allocation per code), " +
        "or edit one that has no delivery yet (id). hen_ve (promised arrival date) is required.",
      inputSchema: {
        so: z.string().trim().min(3).max(30), ncc: z.string().trim().min(2).max(80), ngay_dat: date, hen_ve: date,
        lines: mang(z.array(z.object({
          ma_vai: z.string().trim().min(2).max(20), ma_hang: maHang, dot: z.string().trim().max(30).optional().describe("Đợt của phiếu đặt hàng để nối"),
          so_cay: soTuy, kg: soTuy, don_gia: soTuy,
        })).min(1).max(60)),
        nguon,
        id: z.coerce.number().int().positive().optional(),
        phuong_an_id: z.coerce.number().int().positive().optional(),
        trang_thai: z.enum(["da_xac_nhan", "can_xac_nhan"]).optional(),
        ghi_chu: z.string().max(1000).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_dat_vai_save", {
        p_agent: agent, p_so: v.so, p_ncc: v.ncc, p_ngay_dat: v.ngay_dat, p_lines: v.lines, p_nguon: v.nguon, p_hen_ve: v.hen_ve,
        p_id: v.id ?? null, p_phuong_an_id: v.phuong_an_id ?? null, p_trang_thai: v.trang_thai ?? null, p_ghi_chu: v.ghi_chu ?? null,
      })
  );

  server.registerTool(
    "mk_sx_nhan_vai_save",
    {
      title: "Sản xuất: ghi vải về",
      description:
        "Record one fabric delivery for a fabric order: per line fabric code, rolls and real weighed kg (one line per roll " +
        "when each roll is weighed, with the product code it is for). Store a link to the bill photo, never the photo.",
      inputSchema: {
        dat_vai_id: z.coerce.number().int().positive(), ngay: date,
        lines: mang(z.array(z.object({ ma_vai: z.string().trim().min(2).max(20), ma_hang: maHang.optional(), so_cay: soTuy, kg: soTuy })).min(1).max(200)),
        nguon,
        so_hoa_don: z.string().trim().max(40).optional(), anh_bill: z.string().trim().max(500).optional(),
        trang_thai: z.enum(["da_xac_nhan", "can_xac_nhan"]).optional(), ghi_chu: z.string().max(500).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_nhan_vai_save", {
        p_agent: agent, p_dat_vai_id: v.dat_vai_id, p_ngay: v.ngay, p_lines: v.lines, p_nguon: v.nguon,
        p_so_hoa_don: v.so_hoa_don ?? null, p_anh_bill: v.anh_bill ?? null, p_trang_thai: v.trang_thai ?? null, p_ghi_chu: v.ghi_chu ?? null,
      })
  );

  server.registerTool(
    "mk_sx_vai_huy",
    {
      title: "Sản xuất: hủy phiếu đặt vải / lần nhận vải",
      description: "Cancel a fabric order that has no delivery (bang 'dat') or a delivery recorded by mistake (bang 'nhan'). Rows are kept and logged.",
      inputSchema: { bang: z.enum(["dat", "nhan"]), id: z.coerce.number().int().positive(), ly_do: z.string().trim().min(3).max(300) },
      annotations: add,
    },
    async (v) => call("mk_sx_vai_huy", { p_agent: agent, p_bang: v.bang, p_id: v.id, p_ly_do: v.ly_do })
  );

  const congDoan = z.enum(["in", "theu", "may", "giat", "hoan_thien", "khac"]);
  const soDong = z.preprocess((v) => (v === null || v === "" ? undefined : v), z.coerce.number().int().min(0).max(1_000_000).optional());
  server.registerTool(
    "mk_sx_gc_giao",
    {
      title: "Sản xuất: giao gia công",
      description:
        "Record goods sent from a cut lot to an outsourced step (print, embroidery, sewing, washing…) by colour × size, " +
        "with the partner, date sent and promised return date. One shared mechanism for every step; send many times.",
      inputSchema: {
        lo_id: z.coerce.number().int().positive(), cong_doan: congDoan, don_vi: z.string().trim().min(2).max(80), ngay_giao: date,
        lines: mang(z.array(z.object({ mau, size, so: soDong })).min(1).max(300)),
        nguon, hen_tra: date.optional(), so_phieu: z.string().trim().max(40).optional(), chung_tu: z.string().trim().max(500).optional(),
        ghi_chu: z.string().max(500).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_gc_giao", {
        p_agent: agent, p_lo_id: v.lo_id, p_cong_doan: v.cong_doan, p_don_vi: v.don_vi, p_ngay_giao: v.ngay_giao, p_lines: v.lines, p_nguon: v.nguon,
        p_hen_tra: v.hen_tra ?? null, p_so_phieu: v.so_phieu ?? null, p_chung_tu: v.chung_tu ?? null, p_ghi_chu: v.ghi_chu ?? null,
      })
  );
  server.registerTool(
    "mk_sx_gc_nhan",
    {
      title: "Sản xuất: nhận về từ gia công",
      description: "Record goods received back from an outsourced step (id from mk_sx_hanh_trinh): per colour × size received (nhan) and defective among them (loi). Receive many times.",
      inputSchema: {
        gia_cong_id: z.coerce.number().int().positive(), ngay: date,
        lines: mang(z.array(z.object({ mau, size, nhan: soDong, loi: soDong })).min(1).max(300)),
        nguon, so_phieu: z.string().trim().max(40).optional(), chung_tu: z.string().trim().max(500).optional(), ghi_chu: z.string().max(500).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_gc_nhan", {
        p_agent: agent, p_gia_cong_id: v.gia_cong_id, p_ngay: v.ngay, p_lines: v.lines, p_nguon: v.nguon,
        p_so_phieu: v.so_phieu ?? null, p_chung_tu: v.chung_tu ?? null, p_ghi_chu: v.ghi_chu ?? null,
      })
  );
  server.registerTool(
    "mk_sx_qc_save",
    {
      title: "Sản xuất: kiểm hàng, đóng gói",
      description: "Record a QC check of a lot at the main workshop by colour × size: passed, defects (with reason), sent back for repair, missing, packed.",
      inputSchema: {
        lo_id: z.coerce.number().int().positive(), ngay: date,
        lines: mang(z.array(z.object({ mau, size, dat: soDong, loi: soDong, tra_sua: soDong, thieu: soDong, dong_goi: soDong, ly_do: z.string().trim().max(200).optional() })).min(1).max(300)),
        nguon, nguoi_kiem: z.string().trim().max(60).optional(), ghi_chu: z.string().max(500).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_qc_save", { p_agent: agent, p_lo_id: v.lo_id, p_ngay: v.ngay, p_lines: v.lines, p_nguon: v.nguon, p_nguoi_kiem: v.nguoi_kiem ?? null, p_ghi_chu: v.ghi_chu ?? null })
  );
  server.registerTool(
    "mk_sx_chi_phi_save",
    {
      title: "Sản xuất: chi phí theo lô",
      description: "Record one cost and its invoice for a lot (or a purchase order): fabric, trims, cutting, print, embroidery, sewing, washing, transport, sample, other. No cost formula yet.",
      inputSchema: {
        loai: z.enum(["vai", "phu_lieu", "cat", "in", "theu", "may", "giat", "van_chuyen", "mau", "khac"]),
        so_tien: z.coerce.number().min(0).max(10_000_000_000), ngay: date, nguon,
        lo_id: z.coerce.number().int().positive().optional(), phieu_dat_id: z.coerce.number().int().positive().optional(),
        doi_tac: z.string().trim().max(80).optional(), so_hoa_don: z.string().trim().max(40).optional(), chung_tu: z.string().trim().max(500).optional(),
        ghi_chu: z.string().max(500).optional(),
      },
      annotations: add,
    },
    async (v) => {
      if (!v.lo_id && !v.phieu_dat_id) return loi("Cần lo_id hoặc phieu_dat_id");
      return call("mk_sx_chi_phi_save", {
        p_agent: agent, p_loai: v.loai, p_so_tien: v.so_tien, p_ngay: v.ngay, p_nguon: v.nguon, p_lo_id: v.lo_id ?? null, p_phieu_dat_id: v.phieu_dat_id ?? null,
        p_doi_tac: v.doi_tac ?? null, p_so_hoa_don: v.so_hoa_don ?? null, p_chung_tu: v.chung_tu ?? null, p_ghi_chu: v.ghi_chu ?? null,
      });
    }
  );
  server.registerTool(
    "mk_sx_s4_huy",
    {
      title: "Sản xuất: hủy lần giao/nhận gia công, QC, chi phí ghi nhầm",
      description: "Cancel one record entered by mistake (rows are kept and logged). A send that already has an active receipt cannot be cancelled until the receipt is.",
      inputSchema: { bang: z.enum(["giao", "nhan", "qc", "chi_phi"]), id: z.coerce.number().int().positive(), ly_do: z.string().trim().min(3).max(300) },
      annotations: add,
    },
    async (v) => call("mk_sx_s4_huy", { p_agent: agent, p_bang: v.bang, p_id: v.id, p_ly_do: v.ly_do })
  );

  server.registerTool(
    "mk_sx_lich_save",
    {
      title: "Sản xuất: mốc lịch của lệnh",
      description: "Set the planned date, actual date and owner of one milestone of a production order. Fields left out are kept. Actual dates are usually filled automatically from recorded data.",
      inputSchema: {
        phieu_dat_id: z.coerce.number().int().positive(),
        moc: z.enum(["chot_pa", "dat_vai", "vai_ve", "cat", "in", "theu", "may", "qc", "giao_hang"]),
        nguon, hen: date.optional(), thuc_te: date.optional(), phu_trach: z.string().trim().max(60).optional(), ghi_chu: z.string().max(300).optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_lich_save", {
        p_agent: agent, p_phieu_dat_id: v.phieu_dat_id, p_moc: v.moc, p_nguon: v.nguon, p_hen: v.hen ?? null, p_thuc_te: v.thuc_te ?? null,
        p_phu_trach: v.phu_trach ?? null, p_ghi_chu: v.ghi_chu ?? null,
      })
  );
  server.registerTool(
    "mk_sx_chung_tu_nhan",
    {
      title: "Sản xuất: nhận ảnh chứng từ (chống trùng)",
      description:
        "Register a document photo by its SHA-256 (e.g. a cut sheet or delivery slip forwarded from Zalo) BEFORE entering its " +
        "numbers. If the same photo was already registered it is not added again: the result has da_co = true and shows " +
        "whether it was already entered (trang_thai, ghi_vao). AI-read numbers go in ban_nhap as a draft only. After the " +
        "numbers are entered and checked by a person, call mk_sx_chung_tu_xac_nhan.",
      inputSchema: {
        sha256: z.string().trim().regex(/^[0-9a-fA-F]{64}$/, "SHA-256 dạng 64 ký tự hex").describe("Mã băm SHA-256 của file ảnh"),
        kenh: z.enum(["zalo", "xuong_web", "khac"]),
        loai: z.enum(["phieu_cat", "phieu_giao", "bill_vai", "phieu_gia_cong", "phieu_qc", "hoa_don", "khac"]),
        nguon, link: z.string().trim().max(500).optional(), ban_nhap: z.record(z.string(), z.unknown()).optional(),
        phieu_dat_id: z.coerce.number().int().positive().optional(), lo_id: z.coerce.number().int().positive().optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_chung_tu_nhan", {
        p_agent: agent, p_sha256: v.sha256, p_kenh: v.kenh, p_loai: v.loai, p_nguon: v.nguon, p_link: v.link ?? null,
        p_ban_nhap: v.ban_nhap ?? null, p_phieu_dat_id: v.phieu_dat_id ?? null, p_lo_id: v.lo_id ?? null,
      })
  );
  server.registerTool(
    "mk_sx_chung_tu_xac_nhan",
    {
      title: "Sản xuất: xác nhận / bỏ ảnh chứng từ",
      description: "After a person checked the numbers and they were written to the ledger, mark the document confirmed (da_xac_nhan) with where it went (ghi_vao); or drop it (bo). Only once.",
      inputSchema: {
        id: z.coerce.number().int().positive(), nguoi: z.string().trim().min(2).max(60), trang_thai: z.enum(["da_xac_nhan", "bo"]),
        ghi_vao: z.string().trim().max(200).optional(), phieu_dat_id: z.coerce.number().int().positive().optional(), lo_id: z.coerce.number().int().positive().optional(),
      },
      annotations: add,
    },
    async (v) =>
      call("mk_sx_chung_tu_xac_nhan", {
        p_agent: agent, p_id: v.id, p_nguoi: v.nguoi, p_trang_thai: v.trang_thai, p_ghi_vao: v.ghi_vao ?? null,
        p_phieu_dat_id: v.phieu_dat_id ?? null, p_lo_id: v.lo_id ?? null,
      })
  );
}
