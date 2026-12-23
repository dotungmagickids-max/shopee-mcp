import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ApiKeyContext } from "./api-keys";
import { cheKhoa } from "./che-khoa";
import { pancakeStock } from "./kho";
import { cached } from "./kho-store";
import { hoSoTheoVai, type HoSoRow } from "./mau";
import { maBanTheoVai, type MaBanRow } from "./mau-ban";
import { allRows, db } from "./supabase";

/**
 * Các trang nội bộ còn lại của web quản trị cho phòng AI soi chiếu số (anh Tùng chốt 27/11/2026):
 * CSKH chất lượng (/cskh), mẫu và media (/mau), FB Magic Tool (/fb). CHỈ ĐỌC, cùng nguồn với trang.
 * Không trả tên, SĐT, nội dung tin của khách; mẫu không có giá nhập (đọc như vai "người làm").
 */

const ro = { readOnlyHint: true, openWorldHint: false } as const;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const MAX_CHARS = 100_000;
const vnNow = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

function text(v: unknown): CallToolResult {
  let body = cheKhoa(JSON.stringify(v, null, 1));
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

/** Hồ sơ mẫu cho phòng AI: bỏ giá nhập (vai người làm), lọc theo trạng thái hoặc mã. */
export function locHoSo(rows: HoSoRow[], trangThai?: string, ma?: string): Record<string, unknown>[] {
  const q = ma?.trim().toUpperCase();
  const ds = hoSoTheoVai(rows, new Map(), "lam") as Record<string, unknown>[];
  return ds
    .filter((r) => !trangThai || r.trang_thai === trangThai)
    .filter((r) => !q || String(r.ma ?? "").toUpperCase().includes(q) || String(r.ma_chinh_thuc ?? "").toUpperCase().includes(q))
    .map(({ anh: _anh, ...r }) => r);
}

export function registerNoiBoTools(server: McpServer, _ctx: ApiKeyContext): void {
  server.registerTool(
    "mk_cskh_chat_luong",
    {
      title: "Magickids: trang Quản lý chất lượng CSKH",
      description:
        "Số của trang CSKH chất lượng cho một ngày (mặc định hôm qua): số cuộc chat, tỉ lệ chốt theo page và người trực, mã khách hỏi kèm tồn, điểm AI chấm và các danh sách cần sale xử lý (link mở cuộc chat Pancake). " +
        "`xu_huong` = số ngày (tối đa 90) để lấy dòng gọn từng ngày thay vì chi tiết một ngày. Không có tên, SĐT, nội dung tin của khách. Chỉ đọc.",
      inputSchema: {
        ngay: date.optional().describe("Ngày, mặc định hôm qua (giờ VN)"),
        xu_huong: z.coerce.number().int().min(1).max(90).optional(),
      },
      annotations: ro,
    },
    safe(async ({ ngay, xu_huong }: { ngay?: string; xu_huong?: number }) => {
      const { congNgay, layNgay, layXuHuong, ngayVN, tenPage, tinhLaiNgay } = await import("./cskh/data");
      const { layCham } = await import("./cskh/cham-data");
      const { tonTheoMa } = await import("./cskh/ton");
      const d = ngay ?? congNgay(ngayVN(), -1);
      if (xu_huong) return { den: d, ngay: await layXuHuong(congNgay(d, -(xu_huong - 1)), d) };
      let k = (await layNgay(d)) ?? (await tinhLaiNgay(d));
      if (k.cuoc.length && (!k.cuoc[0].id || k.cuoc[0].choKhach === undefined)) k = await tinhLaiNgay(d);
      let ton: Record<string, unknown> = {};
      try {
        const s = await cached("tonpancake3", 10 * 60_000, pancakeStock, (v) => v.stock.length > 0);
        ton = tonTheoMa(k.ma.map((m) => m.ma), s.stock);
      } catch {
        /* thiếu tồn thì vẫn trả số chat */
      }
      const link = (page: string, id: string) => `https://pancake.vn/${encodeURIComponent(page)}?c_id=${encodeURIComponent(id)}`;
      const boId = <T extends { page: string; id: string }>(xs: T[]) => xs.map(({ id, ...r }) => ({ ...r, link: link(r.page, id) }));
      const g = await layCham(k);
      const cham = g ? { ...g, viec: boId(g.viec), xau: boId(g.xau), khach: boId(g.khach), chamLai: boId(g.chamLai) } : null;
      const { cuoc, ...con } = k;
      return { ...con, so_cuoc: cuoc.length, tenPage: tenPage(), ton, cham };
    })
  );

  server.registerTool(
    "mk_mau_media",
    {
      title: "Magickids: trang Mẫu và media",
      description:
        "Hồ sơ mẫu (lấy mẫu, chụp ảnh, quay video, trạng thái, số ảnh/video, link Shopee) của trang /mau, không có giá nhập. " +
        "Lọc `trang_thai` (dang_xem = Danh sách mẫu, cho_duyet = chờ quản lý duyệt khả thi, chon_lam = Đang thiết kế mẫu (khâu `tk_khau`, người `tk_nguoi`, hạn `tk_han`), co_media = Đã có media, test_1 = Đang test quảng cáo, bo = Bỏ; mẫu đã xóa không có trong danh sách) hoặc `ma`. `ma_ban=true` để xem danh sách mã bán tốt tự quản (số bán, nhóm hot/đều). Chỉ đọc.",
      inputSchema: {
        trang_thai: z.string().max(40).optional(),
        ma: z.string().max(30).optional(),
        ma_ban: z.boolean().default(false),
        toi_da: z.coerce.number().int().min(1).max(300).default(100),
      },
      annotations: ro,
    },
    safe(async ({ trang_thai, ma, ma_ban, toi_da }: { trang_thai?: string; ma?: string; ma_ban: boolean; toi_da: number }) => {
      if (ma_ban) {
        const cot = "ma, ten, gioi, loai, mua, nam, anh_url, sl_ban, nam_ban, so_ban_luc, nguon, an, ly_do_an, nhom";
        const rows = await allRows<MaBanRow>(() => db().from("mau_ma_ban").select(cot).order("ma"));
        const ds = maBanTheoVai(rows, new Map(), "lam")
          .filter((r) => !ma || r.ma.includes(ma.toUpperCase()))
          .map(({ anh: _a, anhRieng: _b, ...r }) => r);
        return { tong: ds.length, ds: ds.slice(0, toi_da) };
      }
      const rows = await allRows<HoSoRow>(() => db().from("mau_ho_so").select("*").order("cap_nhat_luc", { ascending: false }).order("id"));
      const ds = locHoSo(rows, trang_thai, ma);
      const dem: Record<string, number> = {};
      for (const r of ds) dem[String(r.trang_thai)] = (dem[String(r.trang_thai)] ?? 0) + 1;
      return { tong: ds.length, theo_trang_thai: dem, ds: ds.slice(0, toi_da) };
    })
  );

  server.registerTool(
    "mk_fb_quang_cao",
    {
      title: "Magickids: FB Magic Tool (trần, mục tiêu, lịch sử lên camp, đề xuất)",
      description:
        "Số của phần mềm quảng cáo Facebook /fb. phan=tran: bảng trần chi/doanh thu từng mã; muc_tieu: mục tiêu tháng, dự chi hôm nay, còn phải lên bao nhiêu; " +
        "lich_su: các lần lên camp gần đây (kết quả từng quảng cáo); de_xuat: đề xuất chạy theo mã và theo bài. Chỉ đọc, không gọi lệnh ghi Meta.",
      inputSchema: {
        phan: z.enum(["tran", "muc_tieu", "lich_su", "de_xuat"]),
        ngay: date.optional().describe("muc_tieu: ngày lập kế hoạch, mặc định hôm nay"),
        so_ngay: z.coerce.number().int().min(1).max(60).default(14).describe("lich_su: số ngày gần nhất"),
      },
      annotations: ro,
    },
    safe(async ({ phan, ngay, so_ngay }: { phan: "tran" | "muc_tieu" | "lich_su" | "de_xuat"; ngay?: string; so_ngay: number }) => {
      const today = vnNow();
      if (phan === "tran") return (await import("./facebook/magic-data")).listCeilings();
      if (phan === "muc_tieu") return (await import("./facebook/targets-data")).loadTargetsView(today, ngay ?? today);
      if (phan === "lich_su") return (await import("./facebook/launch-data")).loadHistory(so_ngay, 30);
      return (await import("./facebook/suggest-run-data")).loadSuggest(today);
    })
  );

  server.registerTool(
    "mk_fb_bai_page",
    {
      title: "Magickids: số bài đăng thường trên page Facebook (lượt xem, tương tác)",
      description:
        "Bài đã đăng trên page FB trong `so_ngay` ngày gần nhất, kèm cảm xúc, bình luận, chia sẻ và các chỉ số Page Insights Meta còn trả " +
        "(lượt xem, tiếp cận, lượt bấm…). Mặc định 3 page Magic Kids, Magickids.Official, Magickids Store. Page chưa gán cho token hệ thống thì báo lỗi riêng page đó. " +
        "Chỉ đọc, không đăng hay sửa gì trên page.",
      inputSchema: {
        page_ids: z.array(z.string().regex(/^\d+$/)).max(10).optional().describe("Bỏ trống = 3 page mặc định"),
        so_ngay: z.coerce.number().int().min(1).max(30).default(7),
      },
      annotations: ro,
    },
    safe(async ({ page_ids, so_ngay }: { page_ids?: string[]; so_ngay: number }) => {
      const { pagePostStats } = await import("./facebook/meta");
      const ids = page_ids?.length ? page_ids : FB_PAGES_MAC_DINH;
      const pages = [];
      for (const id of ids) pages.push(await pagePostStats(id, so_ngay));
      return { so_ngay, pages };
    })
  );

  server.registerTool(
    "mk_hom_nay",
    {
      title: "Magickids: trang Hôm nay (web quản trị)",
      description: "Số của trang /admin/hom-nay: 6 khối số trong ngày (doanh số các kênh, quảng cáo, đơn, kho…), mỗi số kèm nguồn và mốc giờ. Chỉ đọc.",
      inputSchema: {},
      annotations: ro,
    },
    safe(async () => (await import("./quan-tri/hom-nay")).taiHomNay())
  );

  server.registerTool(
    "mk_shopee_autopilot",
    {
      title: "Magickids: Shopee Autopilot (web quản trị)",
      description:
        "Số của Shopee Autopilot: phan=tong_quan (hôm nay từng shop: chi, doanh thu, ROAS, đề xuất), chien_dich (chiến dịch kèm xếp hạng, cần `shop_id`), " +
        "nhat_ky (các lệnh/đề xuất gần đây), cho_duyet (đề xuất đang chờ anh duyệt), do_phu (giờ nào thiếu số trong 48 giờ), " +
        "gio_yeu (luật giờ yếu: giờ yếu tuần này, dự báo tuần tới, chỗ lệch, chiến dịch dưới hòa vốn giờ yếu, lệnh khóa hôm nay — cho bảng 17h). Chỉ đọc, không bấm duyệt.",
      inputSchema: {
        phan: z.enum(["tong_quan", "chien_dich", "nhat_ky", "cho_duyet", "do_phu", "gio_yeu"]).default("tong_quan"),
        shop_id: z.coerce.number().int().optional().describe("chien_dich, gio_yeu: shop_id; bỏ trống = shop đầu tiên"),
        toi_da: z.coerce.number().int().min(1).max(200).default(50),
      },
      annotations: ro,
    },
    safe(async ({ phan, shop_id, toi_da }: { phan: "tong_quan" | "chien_dich" | "nhat_ky" | "cho_duyet" | "do_phu" | "gio_yeu"; shop_id?: number; toi_da: number }) => {
      const d = await import("./autopilot/dashboard");
      const { shops } = await import("./autopilot/config");
      if (phan === "tong_quan") return Promise.all(shops().map(async (s) => ({ shop: s.name ?? s.shopId, shop_id: s.shopId, hom_nay: await d.todayOverview(s.shopId), kinh_te: await d.econSummary(s.shopId) })));
      if (phan === "chien_dich") return (await d.campaignsWithRanking(shop_id ?? shops()[0].shopId)).slice(0, toi_da);
      if (phan === "nhat_ky") return d.recentLog(toi_da);
      if (phan === "cho_duyet") return d.pendingProposals();
      if (phan === "gio_yeu") {
        const { loadSettings } = await import("./autopilot/settings");
        const { weakReport } = await import("./autopilot/weak-hours");
        return weakReport(await loadSettings(shop_id ?? shops()[0].shopId));
      }
      return d.collectCoverage(48);
    })
  );

  // ---------- Bàn chăm khách (/cham-khach): AI ghi thẻ, đọc quyết định của người duyệt ----------
  server.registerTool(
    "mk_cham_khach_doc",
    {
      title: "Magickids: Bàn chăm khách — đọc",
      description:
        "Đọc Bàn chăm khách (/cham-khach). phan=quyet_dinh: các quyết định người duyệt đã bấm mà AI chưa xử lý (send / edit_send: gửi đúng `noi_dung.text` kèm `noi_dung.images`; " +
        "skip: để người làm; redraft: soạn lại theo products / upsell / note rồi ghi lại thẻ với rev + 1), kèm page_id và conversation_id của thẻ. Thẻ có the_mau=true là thẻ mẫu, KHÔNG gửi cho khách. " +
        "phan=thong_ke: bảng đếm theo ngày, kênh, người bấm (gửi nguyên câu / sửa rồi gửi / soạn lại / để người làm, tính cả thẻ đã đóng) và thời gian từ tin khách tới câu soạn (trung vị, lâu nhất, % dưới 30 giây), và het_size: khách hỏi size không có theo mã × size, trong `so_ngay` ngày. " +
        "phan=the: các thẻ đang trên bàn và trạng thái, kèm products, quang_cao (ad_id, tên, mã), draft, warn, may_soan (máy chủ Gemini soạn) để soát trước khi người duyệt bấm. phan=bai_hoc: các lần người duyệt sửa câu hoặc bắt soạn lại trong `so_ngay` ngày. " +
        "phan=can_soan: thẻ máy chủ đã kéo từ Pancake (tin khách mới, kèm hội thoại) đang chờ AI soạn câu — soạn rồi ghi lại bằng mk_cham_khach_ghi với đúng id và rev trả về " +
        "(chỉ cần gửi phần AI soạn: products, chac, can_cu, size, draft, images, upsell, info, warn, tag_after, order, profile; hội thoại máy chủ tự giữ). Gọi phan này cũng làm máy chủ kéo tin mới một lượt. Chỉ đọc.",
      inputSchema: {
        phan: z.enum(["quyet_dinh", "the", "bai_hoc", "can_soan", "thong_ke"]).default("quyet_dinh"),
        so_ngay: z.coerce.number().int().min(1).max(60).default(7).describe("bai_hoc, thong_ke: số ngày gần nhất (thong_ke: 1 = hôm nay)"),
        toi_da: z.coerce.number().int().min(1).max(200).default(50),
      },
      annotations: ro,
    },
    safe(async ({ phan, so_ngay, toi_da }: { phan: "quyet_dinh" | "the" | "bai_hoc" | "can_soan" | "thong_ke"; so_ngay: number; toi_da: number }) => {
      const ck = await import("./cham-khach");
      if (phan === "thong_ke") return await ck.docTongKet(so_ngay, false);
      if (phan === "can_soan") {
        const k = await import("./cham-khach-keo");
        const keo = await k.keoTin().catch((err) => ({ loi: [err instanceof Error ? err.message : String(err)] }));
        return { keo, can_soan: await k.docCanSoan(toi_da) };
      }
      if (phan === "quyet_dinh") return { quyet_dinh: await ck.docQuyetDinhCho(toi_da) };
      if (phan === "bai_hoc") return { bai_hoc: await ck.docBaiHoc(so_ngay, toi_da) };
      const t = await ck.docTrang();
      return {
        cap_nhat: t.updated,
        the: (t.cards as Record<string, unknown>[]).slice(0, toi_da).map((c) => ({
          id: c.id, rev: c.rev, kenh: c.channel, khach: c.customer, cho_duyet: !c.decided && !c.redrafting, dang_cho_soan_lai: c.redrafting, da_duyet: c.decided, da_gui: c.sent, de_nguoi_lam: c.skipped, nguoi_bam: c.by ?? null,
          // Để Trực chat soát thẻ máy chủ (Gemini) soạn sẵn trước khi người duyệt bấm (Ngọc Anh, Trực chat đề nghị 12/12).
          may_soan: (c as any).nguon_soan === "may-api", products: c.products ?? null, quang_cao: c.quang_cao ?? null, draft: c.draft ?? null, warn: c.warn || null,
        })),
      };
    })
  );

  if (_ctx.access === "read_write") {
    const rw = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    server.registerTool(
      "mk_cham_khach_ghi",
      {
        title: "Magickids: Bàn chăm khách — AI ghi thẻ",
        description:
          "Ghi thẻ chăm khách lên Bàn chăm khách (/cham-khach) để người duyệt bấm Gửi / Soạn lại / Để người làm. Chỉ ghi sổ phần mềm, KHÔNG gửi tin cho khách. " +
          "`the`: danh sách thẻ, mỗi thẻ có id (ổn định theo cuộc chat), rev (tăng 1 mỗi lần soạn lại) và các trường như bản thử: customer, channel, customer_at (ISO), ask, customer_images[], post{title,url}, " +
          "products[{ma,ten,gia,ton}], chac (chac|ngo|khong), can_cu, size, upsell[], upsell_in_draft[], info, warn, images[], draft, tag_after, hot, page_id, conversation_id, content_ids, " +
          "het_size[{ma,mau,size}] (khách hỏi màu × size mà tồn bằng 0 hoặc mã không có size đó; để đếm cho quyết định tái). " +
          "Thẻ người duyệt đã bấm mà rev không tăng thì giữ nguyên (trả về trong giu_nguyen). `dong`: id thẻ rút khỏi bàn (khách đã được trả lời). " +
          "`ton` {lay_luc, ton:{mã:{màu:{size:số}}}}, `danh_muc` [...], `combo` [...]: thay cả khối khi truyền. " +
          "`cham_lai`: các dòng lịch chăm lại theo quy trình (trang /cham-khach/luu), mỗi dòng {the_id, loai (bao_gia_im | nhan_hang | hen_tay | mã loại mới), hen (YYYY-MM-DD), ghi_chu, ket_qua, trang_thai (cho | xong), " +
          "khach {customer, channel, ask, products[], thread[]}}; khach chỉ cần khi không có thẻ cùng id trên bàn. Chỉ ghi lịch, không gửi tin.",
        inputSchema: {
          the: z.array(z.object({ id: z.string().trim().min(1).max(120), rev: z.coerce.number().int().min(0).max(999).default(0) }).passthrough()).max(100).default([]),
          dong: z.array(z.string().trim().min(1).max(120)).max(200).default([]),
          ton: z.object({ lay_luc: z.string().max(40).default(""), ton: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.coerce.number()))) }).optional(),
          danh_muc: z.array(z.object({ ma: z.string().trim().min(1).max(40) }).passthrough()).max(300).optional(),
          combo: z.array(z.object({ id: z.string().trim().min(1).max(40) }).passthrough()).max(30).optional(),
          luat_soan: z.string().trim().min(200).max(20000).optional().describe("Bộ luật soạn câu gọn (bản LUAT-SOAN-CAU.md của phòng CSKH) để máy chủ tự soạn câu bằng API. Không ghi tên, SĐT, mã hội thoại của khách. Thay cả khối khi truyền."),
          cham_lai: z.array(z.object({ the_id: z.string().trim().min(1).max(120), loai: z.string().regex(/^[a-z0-9_]{1,40}$/).default("hen_tay") }).passthrough()).max(200).optional(),
        },
        annotations: rw,
      },
      safe(async (a: { the: { id: string; rev: number }[]; dong: string[]; ton?: unknown; danh_muc?: unknown; combo?: unknown; luat_soan?: string; cham_lai?: Record<string, unknown>[] }) => {
        const ck = await import("./cham-khach");
        for (const t of a.the) if (JSON.stringify(t).length > 20_000) throw new Error(`Thẻ ${t.id} quá lớn (trên 20.000 ký tự)`);
        const out: Record<string, unknown> = {};
        if (a.ton) { await ck.ghiKv("ton", a.ton); out.ton = "đã ghi"; }
        if (a.danh_muc) { await ck.ghiKv("danh_muc", a.danh_muc); out.danh_muc = "đã ghi"; }
        if (a.combo) { await ck.ghiKv("combo", a.combo); out.combo = "đã ghi"; }
        if (a.luat_soan) { await ck.ghiKv("luat_soan", { text: a.luat_soan, cap_nhat: new Date().toISOString() }); out.luat_soan = "đã ghi"; }
        if (a.the.length || a.dong.length) Object.assign(out, await ck.ghiThe(a.the, a.dong));
        if (a.cham_lai?.length) {
          const loi: string[] = [];
          let ok = 0;
          for (const d of a.cham_lai) {
            const k = await ck.ghiChamLai(d, "may-ai");
            if ("error" in k) loi.push(`${String(d.the_id)}: ${k.error}`);
            else ok++;
          }
          out.cham_lai = { da_ghi: ok, ...(loi.length ? { loi } : {}) };
        }
        return out;
      })
    );

    server.registerTool(
      "mk_cham_khach_xu_ly",
      {
        title: "Magickids: Bàn chăm khách — AI báo đã xử lý quyết định",
        description:
          "Sau khi xử lý quyết định lấy từ mk_cham_khach_doc: báo lại để không xử lý trùng. `ket_qua`: \"da_gui\" (đã gửi tin cho khách → thẻ thành Đã gửi), " +
          "\"da_gui_extension\" (gửi qua extension), \"loi: …\" (gửi lỗi, thẻ vẫn ở Đã duyệt), \"da_nhan\" (đã nhận skip / redraft). Chỉ ghi sổ phần mềm.",
        inputSchema: {
          ids: z.array(z.coerce.number().int().positive()).min(1).max(100).describe("id quyết định"),
          ket_qua: z.string().trim().min(1).max(300),
        },
        annotations: rw,
      },
      safe(async ({ ids, ket_qua }: { ids: number[]; ket_qua: string }) => (await import("./cham-khach")).danhDauXuLy(ids, ket_qua))
    );
  }
}

/** Magic Kids, Magickids.Official, Magickids Store. */
const FB_PAGES_MAC_DINH = ["159993608025607", "341841645677834", "458712413984606"];
