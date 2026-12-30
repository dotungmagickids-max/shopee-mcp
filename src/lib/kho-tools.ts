import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ApiKeyContext } from "./api-keys";
import { cancelledRecent, giaoProblems, ordersToPack, pancakeStock, returnsExpected } from "./kho";
import { chiMucDaDong, doiText, giaoCoVanDe, huySauKhiDong, layLechGanDay, tomTatDongHang, tomTatHangHoan, tomTatKiemKe, tomTatSoPancake, tomTatTon, vnDay, vnTime } from "./kho-doc";
import { chuanBiDon, soVoiThat, type CbdDon } from "./chuan-bi-don";
import { doiSoatGop, tomTatDoiSoat } from "./doi-soat-don";
import { danhDauLenPancake, hoanChuaLenPancake } from "./hoan-pancake";
import { lenhNhap } from "./kho-lenh-nhap";
import { canSoKho, docTon } from "./so-kho";
import { maHopLe } from "./so-kho-nhap";
import { cached, cleanCodes, cleanDoi, dayGet, dayWrite, doiGhi, kiemList, lechList, marksGet, nhapList, videoList } from "./kho-store";

/**
 * Trang kho (đóng hàng, Soát đơn, hàng hoàn, đơn hủy, Viettel Post, tồn, kiểm kê) cho các phòng AI soi chiếu số
 * (anh Tùng chốt 27/11/2026: phần mềm nội bộ các phòng phải xem được). CHỈ ĐỌC: không ghi Shopee, Pancake,
 * Viettel Post hay sổ kho. Không trả tên, SĐT, địa chỉ khách, tiền thu hộ, tên sản phẩm.
 */

const ro = { readOnlyHint: true, openWorldHint: false } as const;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const MAX_CHARS = 100_000;

function text(v: unknown): CallToolResult {
  let body = JSON.stringify(v, null, 1);
  if (body.length > MAX_CHARS) body = `${body.slice(0, MAX_CHARS)}\n\n[đã cắt bớt: thu hẹp yêu cầu]`;
  return { content: [{ type: "text", text: body }] };
}

const safe =
  <A>(fn: (a: A) => Promise<unknown>) =>
  async (a: A): Promise<CallToolResult> => {
    try {
      return text(await fn(a));
    } catch (err) {
      return { isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] };
    }
  };

/** Số ngày sổ video cần đọc để phủ ngày `ngay` (thêm 2 ngày cho đơn tồn đóng muộn). */
export function soNgayVideo(ngay: string, now: number, toiThieu = 2): number {
  const cach = Math.ceil((now - Date.parse(`${ngay}T00:00:00Z`)) / 86400_000) + 2;
  return Math.min(90, Math.max(toiThieu, cach));
}

export function registerKhoTools(server: McpServer, _ctx: ApiKeyContext): void {
  // anh Tùng 08/12/2026: "anh cho em quyền đọc nhé. Em hỗ trợ anh vận hành toàn bộ phần này thì phải xem được toàn bộ".
  // Trang kho chỉ cho tài khoản riêng anh Tùng / anh Dũng xem; phòng AI đọc qua công cụ này (mã chung của nhân viên vẫn bị chặn).
  server.registerTool(
    "mk_doi_soat",
    {
      title: "Magickids: Đối soát đơn tới điểm kết thúc (tiền về / hoàn về kho)",
      description:
        "Số của mục Đối soát đơn trên trang kho: mọi đơn Shopee, Facebook (Viettel Post), TikTok từ ngày `tu`, theo tháng đặt đơn × chặng " +
        "(chưa đóng, đang giao, giao xong chưa thu, đã thu chưa về tài khoản, đang hoàn, hủy chưa lấy lại, chưa có số…, và các chặng kết thúc). " +
        "Kèm danh sách đơn CHƯA kết thúc để xử lý, lọc theo `thang` (YYYY-MM, tháng đặt), `chang`, `kenh`. Lần đầu tính mất 30–50 giây, sau đó dùng bản lưu 5 phút. " +
        "Mỗi đơn có phi_vc, phi_hoan (đồng); theo_thang_dat có tổng phí hoàn theo kênh. Viettel: phi_hoan = cột phí hoàn nếu file có, không thì tổng phí cả chiều đi và về. " +
        "Shopee: phí hoàn từ escrow (chưa có thì 2.700đ). Không có tên, SĐT, địa chỉ khách. Chỉ đọc.",
      inputSchema: {
        tu: date.optional().describe("Từ ngày đặt đơn, mặc định ngày 1 tháng trước (giờ VN)"),
        thang: z.string().regex(/^\d{4}-\d{2}$/).optional().describe("Chỉ liệt kê đơn đặt trong tháng này, vd 2026-11"),
        chang: z.array(z.enum(["chua_dong", "chua_co_so", "cho_lay", "dang_giao", "da_giao_chua_thu", "da_thu_tien", "dang_hoan", "huy_chua_lay", "hoan_ve_kho", "hoan_don_so", "hoan_tien", "da_thanh_toan", "huy_lay_lai"])).optional().describe("Chỉ liệt kê các chặng này"),
        kenh: z.enum(["Shopee", "Facebook", "TikTok"]).optional(),
        toi_da: z.coerce.number().int().min(1).max(1000).default(200).describe("Số đơn tối đa trong danh sách"),
      },
      annotations: ro,
    },
    safe(async ({ tu, thang, chang, kenh, toi_da }: { tu?: string; thang?: string; chang?: string[]; kenh?: string; toi_da: number }) => {
      const now = Date.now();
      const vn = new Date(now + 7 * 3600_000);
      const macDinh = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
      const d = await doiSoatGop(tu ?? macDinh);
      return { tu: tu ?? macDinh, doc_luc: vnTime(now), loi: d.loi, vtp: d.vtp, don_so_truoc: vnTime(d.donSoTruoc), ...tomTatDoiSoat(d.rows, { thang, chang, kenh, toiDa: toi_da }) };
    })
  );

  server.registerTool(
    "mk_kho_chuan_bi_don",
    {
      title: "Magickids: máy lọc đơn cho lượt chuẩn bị đơn (chỉ đọc)",
      description:
        "Danh sách đơn đi được và đơn bị giữ kèm lý do theo phiếu Chuẩn bị đơn: hỏa tốc riêng, Shopee cả 2 shop, TikTok, FB tự đẩy, đơn chờ chị Hiền kiểm, đơn hôm trước chưa đóng. " +
        "`so_ngay`: thay vào đó trả kết quả so bản máy chụp mỗi lượt của ngày đó với đơn đã đưa lên Soát đơn (máy sót / máy thừa). " +
        "Bản chạy thử song song: KHÔNG thay phiếu, không chuẩn bị đơn, không ghi Shopee, Pancake, Viettel Post. Mất 10–40 giây.",
      inputSchema: { so_ngay: date.optional().describe("Ngày cần so máy với lượt thật") },
      annotations: ro,
    },
    safe(async ({ so_ngay }: { so_ngay?: string }) => {
      if (so_ngay) {
        const r = await soVoiThat(so_ngay);
        return { ...r, luot: r.luot.map((x) => ({ ...x, at: vnTime(x.at) })) };
      }
      const l = await chuanBiDon();
      const dong = (d: CbdDon) => `${d.id} | ${d.shop} | ${d.hang} | ${d.trangThai}${d.han ? ` | hạn ${vnTime(d.han)}` : ""} | ${d.items.map((i) => i.sku + (i.sl > 1 ? `x${i.sl}` : "")).join(" ")}${d.lyDo ? ` | ${d.lyDo}` : ""}`;
      return { doc_luc: vnTime(l.at), loi: l.loi, fb: l.fb, nhom: Object.fromEntries(Object.entries(l.nhom).map(([k, v]) => [k, { so: v.length, don: v.map(dong) }])), da_len_soat_don: l.daSoat.length, hom_truoc: l.homTruoc };
    })
  );

  server.registerTool(
    "mk_kho_dong_hang",
    {
      title: "Magickids: đóng hàng và Soát đơn (phần mềm kho)",
      description:
        "Số của phần mềm đóng hàng nội bộ cho một ngày (mặc định hôm nay, giờ VN): video đóng hàng theo kênh; Soát đơn (đơn trong danh sách chuẩn bị đã đóng / chưa đóng, kèm lý do kho ghi); " +
        "đơn Shopee quá hạn gửi hoặc đến hạn trong ngày mà CHƯA có video đóng; số đơn chờ đóng hiện tại theo kênh. " +
        "`tra`: tra từng mã đơn / mã vận đơn / số đơn Pancake xem đã có video đóng chưa (sổ 90 ngày). " +
        "Dùng để đối chiếu mọi báo cáo đi đơn, đơn quá hạn, đơn nợ: Pancake 'Đã gửi hàng' mà chưa có video đóng là CHƯA ĐÓNG. Chỉ đọc.",
      inputSchema: {
        ngay: date.optional().describe("Ngày soát, mặc định hôm nay (giờ VN)"),
        tra: z.array(z.string().trim().min(4).max(40)).max(200).optional().describe("Mã đơn, mã vận đơn hoặc số đơn Pancake cần tra"),
        don_cho: z.boolean().default(true).describe("Đọc đơn chờ gửi (Shopee API + Pancake, mất 10–30 giây). false nếu chỉ cần Soát đơn / tra mã"),
        toi_da: z.coerce.number().int().min(1).max(300).default(50).describe("Số dòng tối đa mỗi danh sách"),
      },
      annotations: ro,
    },
    safe(async ({ ngay, tra, don_cho, toi_da }: { ngay?: string; tra?: string[]; don_cho: boolean; toi_da: number }) => {
      const now = Date.now();
      const d = ngay ?? vnDay(now);
      const days = tra?.length ? 90 : soNgayVideo(d, now);
      const [video, day, orders] = await Promise.all([
        videoList(days),
        dayGet(d).catch(() => null),
        don_cho ? ordersToPack().catch((err) => ({ orders: null, errors: [String(err instanceof Error ? err.message : err)] })) : Promise.resolve(null),
      ]);
      return tomTatDongHang({
        ngay: d,
        now,
        video: video.rows,
        day: day && day.codes.length ? day : null,
        orders: orders?.orders ?? null,
        ordersErrors: orders?.errors,
        tra,
        toiDa: toi_da,
      });
    })
  );

  server.registerTool(
    "mk_kho_su_co",
    {
      title: "Magickids: sự cố kho (đơn hủy sau khi đóng, giao có vấn đề, lấy lệch)",
      description:
        "Ba danh sách của phần mềm kho: (1) đơn đã hủy trên Pancake trong 5 ngày mà kho đã quay video đóng (phải lấy lại hàng), kèm kho đã ghi lấy lại chưa; " +
        "(2) đơn Viettel Post giao có vấn đề còn mở theo báo cáo mail hằng ngày, kèm kết quả xử lý đã ghi; (3) lần lấy hàng lệch khi đóng trong 7 ngày. Chỉ đọc.",
      inputSchema: { toi_da: z.coerce.number().int().min(1).max(300).default(50) },
      annotations: ro,
    },
    safe(async ({ toi_da }: { toi_da: number }) => {
      const now = Date.now();
      const [video, huy, giao, lech] = await Promise.all([videoList(7), cancelledRecent(now), giaoProblems(now), lechList()]);
      const idx = chiMucDaDong(video.rows);
      const sauDong = huySauKhiDong(huy.rows, idx, huy.marks);
      return {
        doc_luc: vnTime(now),
        huy_sau_khi_dong: { so_don: sauDong.length, danh_sach: sauDong.slice(0, toi_da), ...(huy.errors.length ? { loi: huy.errors } : {}) },
        giao_co_van_de: { bao_cao_ngay: giao.ngay, ...giaoCoVanDe(giao.rows, giao.marks, toi_da) },
        lay_lech_7_ngay: layLechGanDay(lech.entries, now).slice(0, toi_da),
      };
    })
  );

  server.registerTool(
    "mk_kho_hang_hoan",
    {
      title: "Magickids: hàng hoàn (phần mềm kho)",
      description:
        "Kiện hoàn đang về kho (Shopee trả hàng, Viettel Post giao thất bại / hoàn một phần) theo kênh, tình trạng kho đã ghi khi kiện về, " +
        "và số lượt nhập hàng hoàn 7 ngày gần nhất. Chỉ đọc.",
      inputSchema: { toi_da: z.coerce.number().int().min(1).max(300).default(50) },
      annotations: ro,
    },
    safe(async ({ toi_da }: { toi_da: number }) => {
      const now = Date.now();
      const [ret, marks, nhap] = await Promise.all([cached("hoan", 10 * 60_000, returnsExpected, (v) => !v.errors.length), marksGet(), nhapList()]);
      return {
        doc_luc: vnTime(now),
        nguon_viettel: ret.vtp,
        ...tomTatHangHoan(ret.returns, marks.marks, nhap.entries, now, toi_da),
        ...(ret.errors.length ? { loi: ret.errors } : {}),
      };
    })
  );

  server.registerTool(
    "mk_kho_ton",
    {
      title: "Magickids: tồn kho thực và tổng kiểm kho (trang Quản lý kho)",
      description:
        "Tồn thực Pancake gom theo mã hàng (chỉ mã, không tên sản phẩm) và số đơn đang chờ hàng; lọc `ma` để xem từng phân loại. " +
        "`kiem_ke` = ngày bắt đầu đợt tổng kiểm kho: tổng số đếm và các phân loại lệch so với tồn Pancake. Số lưu tạm 10 phút. " +
        "Luôn kèm `so_kho`: tồn sổ kho phần mềm so với tồn kho chính Pancake từng phân loại, không tính Kho Hà Nội (các số tồn khác ở đây cộng cả hai kho; không lọc `ma` thì chỉ liệt kê ô lệch). Chỉ đọc.",
      inputSchema: {
        ma: z.array(z.string().trim().min(3).max(30)).max(30).optional().describe("Mã hàng cần xem, vd ADT26001"),
        kiem_ke: date.optional().describe("Ngày bắt đầu đợt tổng kiểm kho"),
      },
      annotations: ro,
    },
    safe(async ({ ma, kiem_ke }: { ma?: string[]; kiem_ke?: string }) => {
      const now = Date.now();
      const stock = await cached("tonpancake3", 10 * 60_000, pancakeStock, (v) => v.stock.length > 0);
      const out: Record<string, unknown> = { doc_luc: vnTime(now), so_ton_luc: vnTime(stock.at), ...tomTatTon(stock.stock, ma) };
      // Sổ kho lỗi thì vẫn trả tồn Pancake, ghi rõ lỗi thay vì mất cả hai.
      try {
        // Bản lưu tạm từ trước khi có khoKhac thì đọc lại: thiếu phần này sẽ so nhầm cả Kho Hà Nội.
        const s = stock.khoKhac ? stock : await cached("tonpancake3", 10 * 60_000, pancakeStock, (v) => v.stock.length > 0, true);
        out.so_kho = { pancake_luc: vnTime(s.at), ...tomTatSoPancake((await docTon()).rows, s.stock, s.khoKhac, ma) };
      } catch (err) {
        out.so_kho = { loi: err instanceof Error ? err.message : String(err) };
      }
      if (kiem_ke) out.kiem_ke = { dot: kiem_ke, ...tomTatKiemKe((await kiemList(kiem_ke)).entries, stock.stock) };
      return out;
    })
  );
  // Lệnh nhập cả 2 bên cho phiếu hàng xưởng về (anh Tùng 03/12/2026): soát sổ kho + soạn phiếu nhập Pancake. Chỉ đọc.
  server.registerTool(
    "mk_kho_lenh_nhap",
    {
      title: "Magickids: lệnh nhập cả 2 bên cho phiếu hàng xưởng về (sổ kho + phiếu nhập Pancake)",
      description:
        "Cho một phiếu hàng về (id ở mk_sx_arrivals): (1) sổ kho phần mềm đóng hàng đã cộng nhap_xuong đủ theo số kho đếm chưa " +
        "(sổ tự cộng khi phiếu có kho_dem + nguoi_ky, chốt trên trang kho hoặc mk_sx_arrival_save; cộng theo phần chênh nên không cộng hai lần); " +
        "(2) phiếu nhập Pancake: đã có chưa (số phiếu trên phiếu hàng về, hoặc phiếu Pancake gần đây có ghi chú chứa '[hang-ve:<id>]'), " +
        "chưa có thì soạn sẵn lenh_pos_purchase_write (variation_id, số kho đếm, giá nhập gần nhất, ghi chú có dấu chống trùng). " +
        "CHỈ ĐỌC: không ghi sổ kho, không tạo phiếu Pancake. Phòng Vận hành tạo phiếu Pancake bằng pos_purchase_write theo luật duyệt hiện hành (anh chốt 02/12: Thu Hà tự nhập theo số kho đếm), " +
        "rồi ghi số phiếu bằng mk_sx_arrival_save { id, pancake }.",
      inputSchema: { id: z.coerce.number().int().positive().describe("id phiếu hàng về") },
      annotations: ro,
    },
    safe(async ({ id }: { id: number }) => lenhNhap(id))
  );

  // Hàng hoàn kho đã nhập mà chưa lên Pancake (anh Tùng chốt 30/11; 10/12 duyệt công cụ để Thu Hà tự đọc và tự đánh dấu).
  server.registerTool(
    "mk_kho_hoan_pancake",
    {
      title: "Magickids: hàng hoàn kho đã nhập mà chưa lên Pancake",
      description:
        "Các lượt nhập hàng hoàn trên phần mềm kho (từ 29/11/2026) chưa đánh dấu 'đã lên Pancake': id lượt, mã phân loại, số cái (lượt hủy là số âm), giờ nhập kho; " +
        "kèm tổng theo mã phân loại để tạo phiếu nhập Pancake. Tạo phiếu xong thì đánh dấu bằng mk_kho_hoan_pancake_danh_dau. Chỉ đọc.",
      inputSchema: { toi_da: z.coerce.number().int().min(1).max(1000).default(500).describe("Số lượt tối đa trả về (cũ nhất trước)") },
      annotations: ro,
    },
    safe(async ({ toi_da }: { toi_da: number }) => {
      const kq = await hoanChuaLenPancake();
      const rows = [...kq.rows].sort((a, b) => a.at - b.at);
      return {
        doc_luc: vnTime(Date.now()),
        so_luot: rows.length,
        tong_so_cai: rows.reduce((t, r) => t + r.qty, 0),
        theo_ma: kq.theoSku,
        luot: rows.slice(0, toi_da).map((r) => ({ id: r.id, ma: r.sku, so_cai: r.qty, gio: vnTime(r.at) })),
        ...(rows.length > toi_da ? { con_lai: rows.length - toi_da } : {}),
      };
    })
  );

  // Ghi: thêm mã đơn vào danh sách Soát đơn (anh Tùng chốt thẳng với Hải 01/12/2026: "đẩy các đơn lên phần mềm đóng hàng"),
  // và ghi món đổi của đơn (mk_kho_ghi_doi). Trang kho tự kéo về khi đồng bộ. Chỉ khóa read_write mới thấy hai công cụ này.
  if (_ctx.access === "read_write") {
    server.registerTool(
      "mk_kho_hoan_pancake_danh_dau",
      {
        title: "Magickids: đánh dấu lượt hàng hoàn đã lên Pancake",
        description:
          "Sau khi đã tạo phiếu nhập Pancake cho hàng hoàn, đánh dấu các lượt đó (id lấy ở mk_kho_hoan_pancake) để Tồn dùng trên trang kho không cộng trùng. " +
          "`phieu` = số phiếu nhập Pancake, hoặc lý do không nhập (vd \"đã nằm trong cân kho\"). Chỉ nhận id đang chưa đánh dấu; id lạ hoặc đã đánh dấu thì báo lại, không ghi. " +
          "Chỉ ghi sổ phần mềm kho, không ghi Pancake.",
        inputSchema: {
          ids: z.array(z.string().trim().min(6).max(80)).min(1).max(500).describe("id các lượt nhập hàng hoàn"),
          phieu: z.string().trim().min(1).max(60).describe("Số phiếu nhập Pancake, hoặc lý do không nhập"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      safe(async ({ ids, phieu }: { ids: string[]; phieu: string }) => {
        const chua = new Set((await hoanChuaLenPancake()).rows.map((r) => r.id));
        const hop = [...new Set(ids)].filter((i) => chua.has(i));
        const la = ids.filter((i) => !chua.has(i));
        if (!hop.length) throw new Error(`Không có id nào đang chờ đánh dấu (id lạ hoặc đã đánh dấu: ${la.slice(0, 10).join(", ")})`);
        const r = await danhDauLenPancake(hop, phieu, "may-ai");
        return { da_danh_dau: r.saved, phieu, ...(la.length ? { bo_qua_id_la_hoac_da_danh_dau: la } : {}) };
      })
    );

    // Cân sổ kho từng phân loại (anh Tùng duyệt 15/12/2026 09:35 "Cho làm"): trang kho không có bước chốt, Thu Hà tự ghi qua đây.
    server.registerTool(
      "mk_kho_can_so",
      {
        title: "Magickids: cân sổ kho phần mềm theo số đếm (từng phân loại)",
        description:
          "Đặt tồn sổ kho phần mềm đóng hàng của từng phân loại (sku đầy đủ, vd BD24066-…, tra bằng mk_kho_ton) về số mới. " +
          "Chỉ đụng các phân loại được đưa vào (không như chốt kiểm cả mẫu). `so_moi` = số hàng thật đang có, TÍNH CẢ hàng đã nhặt cho đơn chưa đóng " +
          "(đơn đóng sau sẽ tự trừ sổ). Chạy `xem: true` trước để đọc chênh; ghi thật cần `duyet` (người duyệt + mốc, vd \"anh Tùng popup 09:29 15/12\") " +
          "theo luật: cân kho chị Hiền hoặc anh duyệt. Ghi mốc mới + một dòng sổ kiem_ke ghi phần chênh. Chỉ ghi sổ phần mềm kho, không ghi Pancake.",
        inputSchema: {
          dong: z
            .array(z.object({ sku: z.string().trim().min(4).max(60), so_moi: z.coerce.number().int().min(0).max(99999) }))
            .min(1)
            .max(100)
            .describe("Các phân loại và số mới"),
          xem: z.boolean().optional().describe("true = chỉ xem chênh, không ghi"),
          duyet: z.string().trim().max(80).optional().describe("Người duyệt và mốc duyệt (bắt buộc khi ghi)"),
          ly_do: z.string().trim().max(150).optional().describe("Lý do ngắn, vd: chị Nhung đếm 15/12"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      safe(async ({ dong, xem, duyet, ly_do }: { dong: Array<{ sku: string; so_moi: number }>; xem?: boolean; duyet?: string; ly_do?: string }) => {
        const r = await canSoKho(dong, { duyet: duyet ?? "", nguoi: "Thu Hà (may-ai)", ly_do: ly_do ?? "", xem: !!xem || !duyet, validSku: await maHopLe() });
        return { luc: vnTime(Date.parse(r.luc)), da_ghi: r.daGhi, tong_chenh: r.dong.reduce((a, x) => a + x.chenh, 0), dong: r.dong };
      })
    );

    server.registerTool(
      "mk_kho_them_don",
      {
        title: "Magickids: thêm đơn đã chuẩn bị vào Soát đơn (phần mềm đóng hàng)",
        description:
          "Thêm mã đơn (Shopee order_sn, mã TikTok, số đơn Pancake hoặc mã vận đơn) vào danh sách Soát đơn của trang kho cho một ngày (mặc định hôm nay, giờ VN). " +
          "Chỉ thêm: mã đã có thì bỏ qua; không xóa, không thay danh sách, không ghi chú. Chỉ đưa đơn ĐÃ chuẩn bị/đẩy vận chuyển và đã được chị Hiền duyệt. " +
          "Không ghi Shopee, Pancake hay Viettel Post. Trả về số mã thêm mới và tổng mã của ngày.",
        inputSchema: {
          ma_don: z.array(z.string().trim().min(5).max(40)).min(1).max(300).describe("Các mã đơn cần thêm"),
          ngay: date.optional().describe("Ngày soát, mặc định hôm nay (giờ VN)"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      safe(async ({ ma_don, ngay }: { ma_don: string[]; ngay?: string }) => {
        const d = ngay ?? vnDay(Date.now());
        const codes = cleanCodes(ma_don, 300);
        const loai = ma_don.length - codes.length;
        if (!codes.length) throw new Error("Không có mã đơn hợp lệ (chỉ chữ in hoa, số, - _; 5–40 ký tự).");
        const truoc = new Set((await dayGet(d)).codes);
        const sau = await dayWrite(d, { add: codes, nguon: "may-ai" });
        const moi = codes.filter((c) => !truoc.has(c));
        return {
          ngay: d,
          them_moi: moi.length,
          da_co_san: codes.length - moi.length,
          ...(loai > 0 ? { ma_khong_hop_le: loai } : {}),
          tong_ma_trong_ngay: sau.codes.length,
          ma_them_moi: moi,
        };
      })
    );

    // Ghi sản phẩm đổi của một đơn trong Soát đơn (quy trình "Check đơn thiếu hàng": AI tìm mã thay thế, nhắn khách,
    // khách đồng ý thì ghi món đổi để kho đóng đúng). Chỉ ghi phần mềm kho; không sửa đơn Shopee / Pancake.
    server.registerTool(
      "mk_kho_ghi_doi",
      {
        title: "Magickids: ghi sản phẩm đổi của đơn trong Soát đơn (phần mềm đóng hàng)",
        description:
          "Ghi món đổi cho MỘT đơn đã có trong Soát đơn của ngày (mặc định hôm nay, giờ VN) để kho đóng đúng món: mỗi món { tu: mã phân loại cũ, sang: mã phân loại mới, so_luong }. " +
          "Trang kho hiện 'ĐỔI: <cũ> → <mới> ×n' ở đơn đó. Gọi lại sẽ THAY toàn bộ món đổi cũ của đơn; `doi` rỗng = xóa món đổi. " +
          "Mã đơn chưa có trong Soát đơn ngày đó thì báo lỗi (thêm bằng mk_kho_them_don trước). Chỉ ghi khi khách đã đồng ý đổi. " +
          "Không sửa đơn Shopee, Pancake hay Viettel Post: đơn Pancake phải sửa riêng. Không ghi tên, SĐT khách vào ghi_chu.",
        inputSchema: {
          ma_don: z.string().trim().min(4).max(40).describe("Mã đơn đúng như trong Soát đơn"),
          doi: z
            .array(
              z.object({
                tu: z.string().trim().min(2).max(60).describe("Mã phân loại cũ (khách đặt)"),
                sang: z.string().trim().min(2).max(60).describe("Mã phân loại mới kho sẽ đóng"),
                so_luong: z.coerce.number().int().min(1).max(99).default(1),
              })
            )
            .max(20)
            .describe("Danh sách món đổi; mảng rỗng = xóa món đổi của đơn"),
          ghi_chu: z.string().max(300).optional().describe("Ghi chú ngắn cho kho (vd 'khách đồng ý qua chat 10:15')"),
          ngay: date.optional().describe("Ngày soát, mặc định hôm nay (giờ VN)"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      safe(async ({ ma_don, doi, ghi_chu, ngay }: { ma_don: string; doi: Array<{ tu: string; sang: string; so_luong?: number }>; ghi_chu?: string; ngay?: string }) => {
        const d = ngay ?? vnDay(Date.now());
        const { mon, loi } = cleanDoi(doi);
        if (loi.length) throw new Error(`Món đổi chưa hợp lệ, chưa ghi gì: ${loi.join("; ")}`);
        const r = await doiGhi(d, ma_don, mon, ghi_chu ?? "", _ctx.label || "may-ai");
        return {
          ngay: d,
          ma_don: r.ma,
          ...(r.sau ? { da_ghi: doiText(r.sau), so_mon: r.sau.mon.length, ghi_chu: r.sau.ghi_chu || null } : { da_xoa_mon_doi: true }),
          truoc_do: r.truoc ? doiText(r.truoc) : null,
          luc: vnTime(r.sau?.luc ?? Date.now()),
        };
      })
    );
  }
}
