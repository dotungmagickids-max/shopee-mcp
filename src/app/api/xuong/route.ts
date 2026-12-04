import { createHash } from "node:crypto";
import { homNayVN } from "@/lib/san-xuat";
import { docSoSanXuat } from "@/lib/san-xuat-data";
import { db } from "@/lib/supabase";
import { pancakeStock } from "@/lib/kho";
import { cached } from "@/lib/kho-store";
import { checkXuongKey, docLenhGhi, docMaAnh, locAnh, loiGhi, soChoXuong, suaDuoc } from "@/lib/xuong";
import { docAnhPhieu, docAnhVao } from "@/lib/xuong-doc-anh";
import { tenTuVe } from "@/lib/tai-khoan";
import { congDongCat, docLenhNhap, loiNhap, nguonCongThem } from "@/lib/xuong-nhap";
import { soKhoSauHangVe } from "@/lib/so-kho-nhap";
import { docBan, docCauHinh, goiYChoPhieu, kiemPhuongAn, phamViTuCap, soCatTheoO } from "@/lib/phuong-an-data";
import type { KetQuaPhuongAn } from "@/lib/phuong-an-cat";
import { CHUA_BAT_PHIEU, chuaCoBang, docPhieu, soTiep, trungSo, type PhieuDaLuu, type PhieuGui } from "@/lib/xuong-phieu";
import { docKyThuat } from "@/lib/ky-thuat";
import { docOptitex } from "@/lib/optitex";
import { LOAI_PHIEU_GHI, docCayNhap, docDem, docDongKho, docNpl, type LoaiPhieu } from "@/lib/kho-npl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Trang /xuong nằm cùng máy chủ nên không mở CORS.
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Mã của xưởng (XUONG_API_KEY) tách riêng với mã của kho: xưởng không gọi được API kho. */
function chan(request: Request): Response | null {
  const auth = checkXuongKey(request);
  if (auth === "unset") return json({ error: "Chưa đặt XUONG_API_KEY" }, 503);
  if (auth === "trung") return json({ error: "XUONG_API_KEY phải khác KHO_API_KEY" }, 503);
  if (auth === "bad") return json({ error: "Mã truy cập không đúng" }, 401);
  return null;
}

/**
 * Sổ hàng xưởng cho trang /xuong. Header bắt buộc: x-mk-key: <XUONG_API_KEY>
 *   GET /api/xuong → { at, homNay, tomTat, ghiThongTin, don[], los[] } đã bỏ giá, ghi chú nội bộ và số phiếu Pancake
 *   GET /api/xuong?anh=MA1,MA2 → { anh: { MA1: "https://…" } } ảnh đại diện theo mã hàng (đọc Pancake, lưu tạm 6 giờ); mã chưa có ảnh thì không có trong kết quả
 *   GET /api/xuong?phieu=1 → { phieu: [{ id, so, nguoi, suaLuc, phieu }] } phiếu gửi đối tác đã lưu (có đơn giá vải nếu xưởng đã ghi); { chuaBat: true } khi chưa có bảng
 */
export async function GET(request: Request) {
  const tuChoi = chan(request);
  if (tuChoi) return tuChoi;
  const sp = new URL(request.url).searchParams;
  if (sp.get("phieu")) return docDanhSachPhieu();
  if (sp.get("pa")) return docPhuongAn();
  if (sp.get("vai")) return docVai();
  if (sp.get("ht")) return docHanhTrinh(Number(sp.get("lo")) || null);
  if (sp.get("kho")) return docKho();
  if (sp.get("ghichu")) return docGhiChu();
  if (sp.get("tep")) return docTep(sp.get("ma"));
  if (sp.get("tep_tai")) return taiTep(Number(sp.get("tep_tai")) || 0);
  if (sp.get("tq")) return docTongQuan();
  if (sp.get("lenh")) return docLenh(Number(sp.get("id")) || 0);
  if (sp.get("anh")) return docAnh(docMaAnh(sp.get("anh")));
  try {
    return json(soChoXuong(await docSoSanXuat(), homNayVN()));
  } catch (err) {
    console.error("[xuong] đọc sổ lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được sổ hàng xưởng, thử lại sau ít phút" }, 502);
  }
}

/**
 * Xưởng tự cập nhật một lô ĐÃ CÓ. Header bắt buộc: x-mk-key. Thân JSON:
 *   { action: "hen", ma_hang, lo, ngay_hen, ly_do, nguoi }                                      → đổi ngày hẹn trả (lưu lịch sử)
 *   { action: "thongtin", ma_hang, lo, ngay_chot?, xuong?, ngay_vai_ve?, thong_tin_sx?, nguoi } → ghi thông tin sản xuất (cần migration 0026)
 *   { action: "cat", ma_hang, lo, ngay_cat, hen_tra?, dot_dat?, ghi_de?, dong: [{ mau, size, so }], nguoi }     → phiếu cắt: số cắt vào sổ ngay
 *   { action: "giao", ma_hang, lo, ngay, so_phieu?, dong: [{ mau, size, so }], nguoi }                        → phiếu đóng gói: số xưởng giao, chờ kho đếm
 *   { action: "giao_sua", id, ngay, so_phieu?, huy?, dong: [{ mau, size, so }], nguoi }                        → sửa hoặc hủy phiếu đóng gói do xưởng nhập, khi kho chưa đếm
 *   { action: "doc_anh", loai: "cat" | "giao" | "vai", anh: "data:image/…;base64,…" }                         → AI đọc ảnh phiếu ra bảng để soát, KHÔNG ghi gì
 *   { action: "phieu_luu", id?, nguoi?, phieu }                                                → lưu phiếu gửi đối tác, trả { ok, id, so }
 *   { action: "phieu_xoa", id, nguoi? }                                                        → xóa mềm phiếu
 *   { action: "pa_tinh", phieu_dat_id, ban }                → kiểm phương án cắt (không lưu): sản lượng, lệch, ngưỡng
 *   { action: "pa_goi_y", phieu_dat_id, max_so_do? }        → máy gợi ý 3 phương án (ít bàn, cân bằng, sát đơn) kèm thông số 3 cấp và nguồn; không lưu
 *   { action: "ch_luu", phieu_dat_id, cap: "xuong"|"vai"|"ma"|"phieu", ma_vai?, khoa, gia_tri|null, ly_do, nguoi } → sửa một thông số phương án cắt (null = về theo cấp trên)
 *   { action: "pa_luu", phieu_dat_id, ten, ban, nguoi, ghi_chu? } → lưu phiên bản phương án mới
 *   { action: "pa_giac", id, nguoi, ghi_chu? }              → người giác sơ đồ xác nhận giác được
 *   { action: "pa_duyet", id, nguoi }                       → quản lý xưởng chốt (chỉ phương án trong ngưỡng)
 *   { action: "pa_bo", id, ly_do, nguoi }                   → bỏ phương án chưa duyệt
 *   { action: "vai_luu", ma_vai, …, nguoi }                 → thêm/sửa một mã vải trong danh mục
 *   { action: "vai_dat", id?, so, ncc, ngay_dat, hen_ve, dong: [{ ma_vai, ma_hang, dot, so_cay, kg, don_gia }], nguoi } → phiếu đặt vải
 *   { action: "vai_nhan", dat_vai_id, ngay, dong: [{ ma_vai, ma_hang?, so_cay, kg }], so_hoa_don?, anh_bill?, nguoi } → một lần vải về
 *   { action: "vai_huy", bang: "dat" | "nhan", id, ly_do, nguoi } → hủy phiếu đặt chưa nhận / hủy lần nhận ghi nhầm
 *   GET ?ht=1&lo=<id>                                       → hành trình lô: cắt, từng công đoạn gia công, QC, xưởng giao, kho đếm, chi phí
 *   { action: "gc_giao", lo_id, cong_doan, don_vi, ngay_giao, hen_tra?, dong: [{ mau, size, so }], nguoi } → giao gia công
 *   { action: "gc_nhan", gia_cong_id, ngay, dong: [{ mau, size, nhan, loi }], nguoi } → nhận về từ gia công
 *   { action: "qc_luu", lo_id, ngay, dong: [{ mau, size, dat, loi, tra_sua, thieu, dong_goi, ly_do }], nguoi } → kiểm hàng, đóng gói
 *   { action: "cp_luu", lo_id, loai, so_tien, ngay, doi_tac?, so_hoa_don?, chung_tu?, nguoi } → chi phí theo lô
 *   { action: "s4_huy", bang: "giao" | "nhan" | "qc" | "chi_phi", id, ly_do, nguoi } → hủy lần ghi nhầm
 *   GET ?tq=1                                               → tổng quan lệnh sản xuất (khâu hiện tại, mốc kế tiếp) + cảnh báo
 *   GET ?lenh=1&id=<phiếu đặt>                              → một lệnh: đơn đặt, kỹ thuật, phương án, vải, gia công, thành phẩm, chi phí, chứng từ, lịch, lịch sử
 *   { action: "lich_luu", phieu_dat_id, moc, hen?, thuc_te?, phu_trach?, nguoi } → mốc lịch của lệnh
 *   { action: "ct_xac_nhan", id, trang_thai: "da_xac_nhan" | "bo", ghi_vao?, nguoi } → xác nhận / bỏ ảnh chứng từ
 * Trả { ok: true } hoặc { error } tiếng Việt. Không ghi số kho đếm, không đụng Pancake.
 */
export async function POST(request: Request) {
  const tuChoi = chan(request);
  if (tuChoi) return tuChoi;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Thân yêu cầu không phải JSON" }, 400);
  }
  const action = (body as { action?: unknown } | null)?.action;
  // Đăng nhập bằng mật khẩu riêng: tên trong vé là người thao tác, thay tên gõ tay.
  const ten = tenTuVe(request, "xuong");
  if (ten && body && typeof body === "object" && !Array.isArray(body)) (body as { nguoi?: string }).nguoi = ten;
  if (action === "phieu_luu") return luuPhieu(body);
  if (action === "phieu_xoa") return xoaPhieu(body);
  if (action === "kt_luu") return luuKyThuat(body);
  if (action === "ch_luu") return luuThongSoCat(body);
  if (action === "tep_luu" || action === "tep_huy" || action === "tep_gan_lo") return ghiTep(action, body);
  if (action === "ghichu_them" || action === "ghichu_xoa" || action === "lo_chot") return ghiChuDon(action, body);
  if (typeof action === "string" && action.startsWith("pa_")) return phuongAn(action, body);
  if (typeof action === "string" && action.startsWith("vai_")) return ghiVai(action, body);
  if (action === "lich_luu" || action === "ct_xac_nhan") return ghiLenh(action, body);
  if (action === "don_sua") return suaDon(body);
  if (action === "gc_giao" || action === "gc_nhan" || action === "qc_luu" || action === "cp_luu" || action === "s4_huy") return ghiGiaCong(action, body);
  if (action === "cat" || action === "giao" || action === "giao_sua") return nhapPhieu(body);
  if (action === "doc_anh") return docAnh1(body);
  if (typeof action === "string" && (action.startsWith("kho_") || action.startsWith("kk_"))) return ghiKho(action, body);
  const lenh = docLenhGhi(body, homNayVN());
  if (!lenh.ok) return json({ error: lenh.error }, 400);
  try {
    const { error } = await db().rpc(lenh.fn, lenh.args);
    if (error) {
      const loi = loiGhi(lenh.fn, error);
      if (loi.status === 502) console.error(`[xuong] ${lenh.fn} lỗi:`, error.message);
      return json({ error: loi.error, chuaBat: loi.chuaBat }, loi.status);
    }
    return json({ ok: true });
  } catch (err) {
    console.error(`[xuong] ${lenh.fn} lỗi:`, err);
    return json({ error: loiGhi("", {}).error }, 502);
  }
}

// ---------- Phiếu gửi đối tác (bảng sx_phieu_gui) ----------

const BANG = "sx_phieu_gui";
const loiPhieu = (viec: string, error: { code?: string | null; message?: string | null }): Response => {
  if (chuaCoBang(error)) return json({ error: CHUA_BAT_PHIEU, chuaBat: true }, 501);
  console.error(`[xuong] ${viec} lỗi:`, error.message);
  return json({ error: "Máy chủ chưa lưu được phiếu, thử lại sau ít phút" }, 502);
};

async function docDanhSachPhieu(): Promise<Response> {
  try {
    const { data, error } = await db()
      .from(BANG)
      .select("id, so, nguoi_ghi, sua_luc, noi_dung")
      .is("xoa_luc", null)
      .order("ngay", { ascending: false })
      .order("id", { ascending: false })
      .limit(200);
    if (error) return chuaCoBang(error) ? json({ phieu: [], chuaBat: true }) : loiPhieu("đọc phiếu", error);
    const phieu: PhieuDaLuu[] = (data ?? []).map((r) => ({
      id: r.id as number,
      so: r.so as string,
      nguoi: r.nguoi_ghi as string,
      suaLuc: r.sua_luc as string,
      phieu: { ...(r.noi_dung as PhieuGui), so: r.so as string },
    }));
    return json({ phieu });
  } catch (err) {
    console.error("[xuong] đọc phiếu lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được phiếu, thử lại sau ít phút" }, 502);
  }
}

async function luuPhieu(body: unknown): Promise<Response> {
  const r = docPhieu(body);
  if (!r.ok) return json({ error: r.error }, 400);
  const dong = (p: PhieuGui) => ({ so: p.so, loai: p.loai, ngay: p.ngay, doi_tac: p.doiTac, ma_hang: p.ma, lo: p.lo, noi_dung: p, nguoi_ghi: r.nguoi });
  try {
    if (r.id != null) {
      const { data, error } = await db()
        .from(BANG)
        .update({ ...dong(r.phieu), sua_luc: new Date().toISOString() })
        .eq("id", r.id)
        .is("xoa_luc", null)
        .select("id, so");
      if (error) return trungSo(error) ? json({ error: `Số phiếu ${r.phieu.so} đã có phiếu khác dùng` }, 400) : loiPhieu("sửa phiếu", error);
      if (!data?.length) return json({ error: "Không còn phiếu này trên máy chủ (đã bị xóa)" }, 404);
      return json({ ok: true, id: data[0].id, so: data[0].so });
    }
    // Phiếu mới: số do máy tự đánh mà trùng (hai máy cùng làm) thì máy chủ đánh số kế tiếp, thử vài lần.
    let phieu = r.phieu;
    for (let lan = 0; lan < 4; lan++) {
      const { data, error } = await db().from(BANG).insert(dong(phieu)).select("id, so");
      if (!error) return json({ ok: true, id: data?.[0]?.id, so: data?.[0]?.so ?? phieu.so });
      if (!trungSo(error)) return loiPhieu("lưu phiếu", error);
      const goc = phieu.so.replace(/\d+$/, "");
      const co = await db().from(BANG).select("so").is("xoa_luc", null).like("so", `${goc}%`).limit(1000);
      if (co.error) return loiPhieu("đọc số phiếu", co.error);
      const moi = soTiep(phieu.so, (co.data ?? []).map((x) => x.so as string));
      if (!moi) return json({ error: `Số phiếu ${phieu.so} đã có phiếu khác dùng. Đổi số phiếu rồi lưu lại` }, 400);
      phieu = { ...phieu, so: moi };
    }
    return json({ error: "Chưa đánh được số phiếu, thử lại" }, 502);
  } catch (err) {
    console.error("[xuong] lưu phiếu lỗi:", err);
    return json({ error: "Máy chủ chưa lưu được phiếu, thử lại sau ít phút" }, 502);
  }
}

async function xoaPhieu(body: unknown): Promise<Response> {
  const id = Number((body as { id?: unknown } | null)?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Mã phiếu không hợp lệ" }, 400);
  try {
    const { error } = await db().from(BANG).update({ xoa_luc: new Date().toISOString() }).eq("id", id).is("xoa_luc", null);
    if (error) return loiPhieu("xóa phiếu", error);
    return json({ ok: true });
  } catch (err) {
    console.error("[xuong] xóa phiếu lỗi:", err);
    return json({ error: "Máy chủ chưa xóa được phiếu, thử lại sau ít phút" }, 502);
  }
}

// ---------- Phương án cắt (Sprint 2; bảng sx_phuong_an, migration 0064 ở repo sao lưu) ----------

const loiPa = (viec: string, error: { code?: string | null; message?: string | null }): Response => {
  if (/sx_phuong_an|mk_sx_pa_|sx_cau_hinh|sx_so_luong_moc|sx_vai|mk_sx_vai|sx_dat_vai|sx_nhan_vai|sx_gia_cong|sx_qc|sx_chi_phi|sx_hanh_trinh|mk_sx_gc_|mk_sx_hanh_trinh|sx_lich|sx_chung_tu|mk_sx_tong_quan|mk_sx_lenh|mk_sx_canh_bao|sx_npl|sx_cay_vai|sx_kho_|sx_kiem_ke|sx_ton_|mk_sx_kho_|mk_sx_kiem_ke_|mk_sx_cay_vai|mk_sx_npl|sx_ghi_chu|mk_sx_ghi_chu|mk_sx_lo_chot|sx_tep_ky_thuat|mk_sx_tep_/.test(error.message ?? "") && /does not exist|schema cache|could not find/i.test(error.message ?? "")) {
    return json({ error: "Máy chủ chưa bật phần phương án cắt", chuaBat: true }, 501);
  }
  if (error.code === "P0001") return json({ error: error.message }, 400);
  console.error(`[xuong] ${viec} lỗi:`, error.message);
  return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
};

/** Phiếu đặt (chưa hủy) kèm số đặt gốc theo màu × size, cấu hình, phương án cắt, hồ sơ kỹ thuật. Không có giá. */
async function docPhuongAn(): Promise<Response> {
  try {
    const [phieu, moc, dong, pa, kt, cauHinh] = await Promise.all([
      db().from("sx_phieu_dat").select("id, ma_hang, dot, so_pdh, trang_thai").neq("trang_thai", "huy").order("id"),
      db().from("sx_so_luong_moc_hien_tai").select("phieu_dat_id, mau, size, so, loai_so").eq("moc", "dat_goc"),
      db().from("sx_phieu_dat_dong").select("phieu_id, mau, size, so_luong"),
      db().rpc("mk_sx_pa_list", { p_agent: "trang_xuong", p_phieu_dat_id: null }),
      db().from("sx_ky_thuat").select("ma_hang, ten, thu_muc_drive, vai_theo_mau, ghi_chu"),
      docCauHinh(),
    ]);
    for (const r of [phieu, moc, dong, pa, kt]) if (r.error) return loiPa("đọc phương án", r.error);
    const mocDs = (moc.data ?? []) as { phieu_dat_id: number; mau: string; size: string; so: number | null; loai_so: string }[];
    const dongDs = (dong.data ?? []) as { phieu_id: number; mau: string; size: string; so_luong: number }[];
    const ds = ((phieu.data ?? []) as { id: number; ma_hang: string; dot: string; so_pdh: string | null; trang_thai: string }[]).map((p) => {
      const g = mocDs.filter((m) => m.phieu_dat_id === p.id);
      const daXacMinh = g.length > 0 && g.every((m) => m.so != null);
      return {
        id: p.id, ma: p.ma_hang, dot: p.dot, soPdh: p.so_pdh, trangThai: p.trang_thai,
        nguonDat: daXacMinh ? "dat_goc" : "so_dat_dang_ghi",
        dat: daXacMinh
          ? g.map((m) => ({ mau: m.mau, size: m.size, so: m.so as number }))
          : dongDs.filter((d) => d.phieu_id === p.id).map((d) => ({ mau: d.mau, size: d.size, so: d.so_luong })),
      };
    });
    return json({ cauHinh, phieu: ds, phuongAn: pa.data ?? [], kyThuat: kt.data ?? [] });
  } catch (err) {
    console.error("[xuong] đọc phương án lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được phương án cắt, thử lại sau ít phút" }, 502);
  }
}

/** { action: "kt_luu", ma_hang, ten?, thu_muc_drive?, vai_theo_mau?: [{ mau_ao, vai_chinh, vai_phoi, phoi_o, g_chinh, g_phoi }], ghi_chu?, nguoi } */
// ---------- Chốt xong lô, ghi chú đơn hàng (migration 0073 ở repo sao lưu) ----------

async function docGhiChu(): Promise<Response> {
  try {
    const { data, error } = await db().rpc("mk_sx_ghi_chu_list", { p_agent: "trang_xuong" });
    if (error) return loiPa("đọc ghi chú", error);
    return json({ ghiChu: data ?? [] });
  } catch (err) {
    console.error("[xuong] đọc ghi chú lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được ghi chú, thử lại sau ít phút" }, 502);
  }
}

/**
 *   { action: "ghichu_them", phieu_dat_id?, lo_id?, noi_dung, nguoi } · { action: "ghichu_xoa", id, nguoi }
 *   { action: "lo_chot", lo_id, dong: true | false, ly_do, nguoi }   → chốt xong lô (không giao thêm) / mở lại
 */
async function ghiChuDon(action: string, body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const id = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const chu = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const goiHam = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db().rpc(fn, { p_agent: "trang_xuong", ...args });
    return error ? loiPa(fn, error) : json({ ok: true, data });
  };
  try {
    if (action === "ghichu_them") {
      const nd = chu(b.noi_dung, 1000);
      if (!nd) return json({ error: "Ghi chú trống" }, 400);
      if (!id(b.phieu_dat_id) && !id(b.lo_id)) return json({ error: "Thiếu đơn hoặc lô" }, 400);
      return goiHam("mk_sx_ghi_chu_them", { p_phieu_dat_id: id(b.phieu_dat_id), p_lo_id: id(b.lo_id), p_noi_dung: nd, p_nguoi: nguoi });
    }
    if (action === "ghichu_xoa") {
      if (!id(b.id)) return json({ error: "Thiếu ghi chú cần xóa" }, 400);
      return goiHam("mk_sx_ghi_chu_xoa", { p_id: id(b.id), p_nguoi: nguoi });
    }
    const lyDo = chu(b.ly_do, 300);
    if (!id(b.lo_id) || typeof b.dong !== "boolean") return json({ error: "Thiếu lô hoặc thao tác" }, 400);
    if (!lyDo || lyDo.length < 3) return json({ error: "Ghi lý do (ví dụ: hàng lỗi, hao hụt, không giao được)" }, 400);
    return goiHam("mk_sx_lo_chot", { p_lo_id: id(b.lo_id), p_dong: b.dong, p_ly_do: lyDo, p_nguoi: nguoi });
  } catch (err) {
    console.error("[xuong] ghi chú / chốt lô lỗi:", err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

// ---------- Tệp kỹ thuật theo mã: rập .PDS, sơ đồ cắt .MRK, tài liệu (migration 0075 ở repo sao lưu) ----------

const DUOI_TEP = /\.(pds|mrk|dxf|plt|pdf|jpe?g|png|webp|xlsx?|docx?|zip)$/i;
/** Loại tệp hồ sơ kỹ thuật (anh Tùng 04/12/2026: rập, tiêu chuẩn kỹ thuật, thông số trước khi cắt; mỗi lần cắt một file cắt). */
const LOAI_TEP = new Set(["rap", "tckt", "thong_so", "so_do", "tai_lieu"]);
const TEP_TOI_DA = 3_000_000;

async function docTep(ma: string | null): Promise<Response> {
  try {
    const m = ma && /^[A-Za-z]{2,4}[0-9]{5}$/.test(ma.trim()) ? ma.trim().toUpperCase() : null;
    const { data, error } = await db().rpc("mk_sx_tep_list", { p_agent: "trang_xuong", p_ma_hang: m });
    if (error) return loiPa("đọc tệp kỹ thuật", error);
    return json({ tep: data ?? [] });
  } catch (err) {
    console.error("[xuong] đọc tệp lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được tệp, thử lại sau ít phút" }, 502);
  }
}

/** Nội dung một tệp (base64) để trang tự tạo file tải về (trang gửi mã truy cập bằng header nên không dùng link thường). */
async function taiTep(id: number): Promise<Response> {
  if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Thiếu tệp" }, 400);
  try {
    const { data, error } = await db().rpc("mk_sx_tep_doc", { p_agent: "trang_xuong", p_id: id });
    if (error) return loiPa("đọc tệp", error);
    return json(data ?? {});
  } catch (err) {
    console.error("[xuong] tải tệp lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được tệp, thử lại sau ít phút" }, 502);
  }
}

/**
 *   { action: "tep_luu", ma_hang, ten_file, noi_dung_b64, nguoi, loai?, lo_id? } → lưu tệp (tối đa 3 MB); .PDS/.MRK tự đọc số Optitex.
 *     loai: rap | tckt | thong_so | so_do | tai_lieu (bỏ trống thì đoán theo đuôi file); lo_id: lô cắt của file cắt (chỉ loai so_do).
 *   { action: "tep_huy", id, nguoi }
 *   { action: "tep_gan_lo", id, lo_id (null = bỏ gắn), nguoi } → gắn file cắt đã có vào lô cắt cùng mã
 */
async function ghiTep(action: string, body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  try {
    if (action === "tep_huy") {
      const id = Number(b.id);
      if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Thiếu tệp cần xóa" }, 400);
      const { error } = await db().rpc("mk_sx_tep_huy", { p_agent: "trang_xuong", p_id: id, p_nguoi: nguoi });
      return error ? loiPa("xóa tệp", error) : json({ ok: true });
    }
    if (action === "tep_gan_lo") {
      const id = Number(b.id);
      const lo = b.lo_id === null || b.lo_id === "" || b.lo_id === undefined ? null : Number(b.lo_id);
      if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Thiếu tệp" }, 400);
      if (lo !== null && (!Number.isSafeInteger(lo) || lo <= 0)) return json({ error: "Lô cắt không hợp lệ" }, 400);
      const { data, error } = await db().rpc("mk_sx_tep_gan_lo", { p_agent: "trang_xuong", p_id: id, p_lo_id: lo, p_nguoi: nguoi });
      return error ? loiPa("gắn file cắt vào lô", error) : json({ ok: true, data });
    }
    const ma = typeof b.ma_hang === "string" ? b.ma_hang.replace(/\s/g, "").toUpperCase() : "";
    if (!/^[A-Z]{2,4}[0-9]{5}$/.test(ma)) return json({ error: "Mã hàng không hợp lệ" }, 400);
    const ten = typeof b.ten_file === "string" ? b.ten_file.replace(/[\/\u0000-\u001f]/g, "_").trim().slice(0, 200) : "";
    if (!ten || !DUOI_TEP.test(ten)) return json({ error: "Chỉ nhận file rập .PDS, sơ đồ .MRK, .DXF, .PLT, .ZIP, PDF, ảnh, Excel, Word" }, 400);
    if (typeof b.noi_dung_b64 !== "string" || !b.noi_dung_b64) return json({ error: "File trống" }, 400);
    const buf = Buffer.from(b.noi_dung_b64, "base64");
    if (!buf.length) return json({ error: "File trống" }, 400);
    if (buf.length > TEP_TOI_DA) return json({ error: "File quá 3 MB" }, 400);
    const doan = /\.pds$/i.test(ten) ? "rap" : /\.mrk$/i.test(ten) ? "so_do" : "tai_lieu";
    const loai = typeof b.loai === "string" && LOAI_TEP.has(b.loai) ? b.loai : doan;
    const loId = b.lo_id === null || b.lo_id === "" || b.lo_id === undefined ? null : Number(b.lo_id);
    if (loId !== null && (!Number.isSafeInteger(loId) || loId <= 0)) return json({ error: "Lô cắt không hợp lệ" }, 400);
    if (loId !== null && loai !== "so_do") return json({ error: "Chỉ file cắt mới gắn với lô cắt" }, 400);
    // Chỉ đọc số Optitex khi đúng đuôi .PDS / .MRK (file .zip, .docx… để nguyên).
    const thongTin = /\.(pds|mrk)$/i.test(ten) ? docOptitex(new Uint8Array(buf), ten) : null;
    const { data, error } = await db().rpc("mk_sx_tep_luu", {
      p_agent: "trang_xuong", p_ma_hang: ma, p_loai: loai, p_ten_file: ten, p_kieu: typeof b.kieu === "string" ? b.kieu.slice(0, 100) : null,
      p_noi_dung_b64: buf.toString("base64"), p_sha256: createHash("sha256").update(buf).digest("hex"), p_thong_tin: thongTin, p_nguoi: nguoi,
      ...(loId !== null ? { p_lo_id: loId } : {}),
    });
    if (error) return loiPa("lưu tệp", error);
    return json({ ok: true, data });
  } catch (err) {
    console.error("[xuong] lưu tệp lỗi:", err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

/** Sửa một thông số phương án cắt ở cấp xưởng / loại vải / mã / lô. Hàm database kiểm khóa, khoảng giá trị và ghi nhật ký. */
async function luuThongSoCat(body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const phieuId = Number(b.phieu_dat_id);
  if (!Number.isSafeInteger(phieuId) || phieuId <= 0) return json({ error: "Thiếu phiếu đặt" }, 400);
  const lyDo = typeof b.ly_do === "string" ? b.ly_do.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  if (lyDo.length < 3) return json({ error: "Ghi lý do sửa thông số" }, 400);
  const giaTri = b.gia_tri === null || b.gia_tri === "" || b.gia_tri === undefined ? null : Number(String(b.gia_tri).replace(",", "."));
  if (giaTri !== null && !Number.isFinite(giaTri)) return json({ error: "Giá trị không hợp lệ" }, 400);
  try {
    const [ph, x] = await Promise.all([
      db().from("sx_phieu_dat").select("ma_hang").eq("id", phieuId).maybeSingle(),
      db().from("sx_cau_hinh").select("pham_vi").like("pham_vi", "xuong\\_%").limit(1),
    ]);
    if (ph.error) return loiPa("đọc phiếu đặt", ph.error);
    if (!ph.data) return json({ error: "Không có phiếu đặt này" }, 404);
    const pv = phamViTuCap(b.cap, { phieuId, ma: ph.data.ma_hang as string, maVai: b.ma_vai, xuong: (x.data?.[0]?.pham_vi as string) ?? null });
    if (!pv) return json({ error: "Cấp không hợp lệ" }, 400);
    const { data, error } = await db().rpc("mk_sx_cau_hinh_luu", {
      p_agent: "trang_xuong", p_pham_vi: pv, p_khoa: String(b.khoa ?? ""), p_gia_tri: giaTri, p_ly_do: lyDo, p_nguoi: nguoi,
    });
    if (error) return loiPa("lưu thông số", error);
    return json({ ok: true, data });
  } catch (err) {
    console.error("[xuong] lưu thông số lỗi:", err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

async function luuKyThuat(body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const k = docKyThuat(b);
  if (!k.ok) return json({ error: k.error }, 400);
  try {
    const { data, error } = await db().rpc("mk_sx_ky_thuat_save", {
      p_agent: "trang_xuong", p_ma_hang: k.v.ma_hang, p_nguon: `Trang xưởng: ${nguoi}`, p_ten: k.v.ten,
      p_thu_muc_drive: k.v.thu_muc_drive, p_vai_theo_mau: k.v.vai_theo_mau, p_ghi_chu: k.v.ghi_chu,
    });
    if (error) return loiPa("lưu hồ sơ kỹ thuật", error);
    return json({ ok: true, data });
  } catch (err) {
    console.error("[xuong] lưu hồ sơ kỹ thuật lỗi:", err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

async function phuongAn(action: string, body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const id = Number(b.id), phieuId = Number(b.phieu_dat_id);
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  try {
    if (action === "pa_goi_y") {
      if (!Number.isSafeInteger(phieuId) || phieuId <= 0) return json({ error: "Thiếu phiếu đặt" }, 400);
      const k = b.max_so_do == null || b.max_so_do === "" ? undefined : Number(b.max_so_do);
      if (k !== undefined && (!Number.isInteger(k) || k < 1 || k > 4)) return json({ error: "Số sơ đồ tối đa từ 1 đến 4" }, 400);
      const kq = await goiYChoPhieu(phieuId, k);
      return kq ? json({ ok: true, ...kq }) : json({ error: "Không có phiếu đặt này" }, 404);
    }
    if (action === "pa_tinh" || action === "pa_luu") {
      if (!Number.isSafeInteger(phieuId) || phieuId <= 0) return json({ error: "Thiếu phiếu đặt" }, 400);
      const ban = docBan(b.ban);
      if (!ban.ok) return json({ error: ban.error }, 400);
      const { kq, nguonDat } = await kiemPhuongAn(phieuId, ban.ban);
      if (action === "pa_tinh") return json({ ok: true, kq, nguonDat });
      if (!nguoi) return json({ error: "Ghi tên người lập phương án" }, 400);
      const ten = typeof b.ten === "string" && b.ten.trim() ? b.ten.trim().slice(0, 20) : "PA1";
      const ghiChu = typeof b.ghi_chu === "string" ? b.ghi_chu.trim().slice(0, 1000) || null : null;
      const { data, error } = await db().rpc("mk_sx_pa_save", {
        p_agent: "trang_xuong", p_phieu_dat_id: phieuId, p_ten: ten, p_ban: ban.ban, p_ket_qua: { ...kq, nguonDat },
        p_dat_nguong: kq.datNguong, p_nguoi: nguoi, p_ghi_chu: ghiChu,
      });
      if (error) return loiPa("lưu phương án", error);
      return json({ ok: true, phuongAn: data, kq });
    }
    if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Thiếu phương án" }, 400);
    if (!nguoi) return json({ error: "Ghi tên người xác nhận" }, 400);
    if (action === "pa_giac") {
      const ghiChu = typeof b.ghi_chu === "string" ? b.ghi_chu.trim().slice(0, 500) || null : null;
      const { error } = await db().rpc("mk_sx_pa_giac", { p_agent: "trang_xuong", p_id: id, p_nguoi: nguoi, p_ghi_chu: ghiChu });
      return error ? loiPa("xác nhận giác", error) : json({ ok: true });
    }
    if (action === "pa_duyet") {
      // Trang xưởng chỉ chốt với vai trò quản lý xưởng: hàm database từ chối phương án vượt ngưỡng (chỉ Magickids duyệt).
      const r = await db().from("sx_phuong_an").select("ket_qua").eq("id", id).maybeSingle();
      if (r.error) return loiPa("đọc phương án", r.error);
      if (!r.data) return json({ error: "Không có phương án này" }, 404);
      const { error } = await db().rpc("mk_sx_pa_duyet", {
        p_agent: "trang_xuong", p_id: id, p_nguoi: nguoi, p_vai_tro: "xuong",
        p_nguon: `Trang xưởng: ${nguoi} chốt phương án trong ngưỡng`, p_lines: soCatTheoO(r.data.ket_qua as KetQuaPhuongAn),
      });
      return error ? loiPa("duyệt phương án", error) : json({ ok: true });
    }
    if (action === "pa_bo") {
      const lyDo = typeof b.ly_do === "string" ? b.ly_do.trim().slice(0, 300) : "";
      const { error } = await db().rpc("mk_sx_pa_bo", { p_agent: "trang_xuong", p_id: id, p_ly_do: `${lyDo} (${nguoi})` });
      return error ? loiPa("bỏ phương án", error) : json({ ok: true });
    }
    return json({ error: "Không rõ thao tác" }, 400);
  } catch (err) {
    console.error(`[xuong] ${action} lỗi:`, err);
    return json({ error: "Máy chủ chưa xử lý được phương án, thử lại sau ít phút" }, 502);
  }
}

// ---------- Vải (Sprint 3; bảng sx_vai, sx_dat_vai, sx_nhan_vai, migration 0065 ở repo sao lưu) ----------
// Giá vải hiện cho người đăng nhập trang xưởng (chủ shop chốt 30/11: quản lý xưởng xem giá vải và gia công).

async function docVai(): Promise<Response> {
  try {
    const [v, p] = await Promise.all([
      db().rpc("mk_sx_vai_list", { p_agent: "trang_xuong" }),
      db().from("sx_phieu_dat").select("id, ma_hang, dot, so_pdh, trang_thai").neq("trang_thai", "huy").order("id"),
    ]);
    if (v.error) return loiPa("đọc vải", v.error);
    if (p.error) return loiPa("đọc phiếu đặt", p.error);
    return json({ ...(v.data as object), phieu: p.data ?? [] });
  } catch (err) {
    console.error("[xuong] đọc vải lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được sổ vải, thử lại sau ít phút" }, 502);
  }
}

async function ghiVai(action: string, body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const chu = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const so = (v: unknown) => (v === undefined || v === null || v === "" ? null : Number(String(v).replace(",", ".")));
  const ngay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const nguon = `Trang xưởng: ${nguoi}`;
  const goiHam = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db().rpc(fn, { p_agent: "trang_xuong", ...args });
    return error ? loiPa(fn, error) : json({ ok: true, data });
  };
  try {
    if (action === "vai_luu") {
      const n = (k: string) => {
        const x = so(b[k]);
        return x != null && (!Number.isFinite(x) || x < 0) ? NaN : x;
      };
      const vals = { p_kho_cm: n("kho_cm"), p_dinh_luong: n("dinh_luong"), p_kg_cay_tb: n("kg_cay_tb"), p_gia_kg: n("gia_kg"), p_ton_kg: n("ton_kg") };
      if (Object.values(vals).some((x) => Number.isNaN(x))) return json({ error: "Số không hợp lệ" }, 400);
      if (!chu(b.ma_vai, 20)) return json({ error: "Thiếu mã vải" }, 400);
      return goiHam("mk_sx_vai_save", {
        p_ma_vai: chu(b.ma_vai, 20), p_nguon: nguon, p_loai: chu(b.loai), p_mau_ncc: chu(b.mau_ncc), p_ncc: chu(b.ncc), ...vals,
        p_trang_thai: null, p_ghi_chu: chu(b.ghi_chu, 500),
      });
    }
    if (action === "vai_dat") {
      if (!Array.isArray(b.dong) || !b.dong.length || b.dong.length > 60) return json({ error: "Phiếu phải có từ 1 đến 60 dòng" }, 400);
      if (!ngay(b.ngay_dat)) return json({ error: "Ngày đặt phải có dạng YYYY-MM-DD" }, 400);
      // Anh 28/11: đặt vải phải hẹn ngày về.
      if (!ngay(b.hen_ve)) return json({ error: "Chưa ghi ngày hẹn về" }, 400);
      const id = so(b.id);
      return goiHam("mk_sx_dat_vai_save", {
        p_so: chu(b.so, 30), p_ncc: chu(b.ncc, 80), p_ngay_dat: b.ngay_dat, p_lines: b.dong, p_nguon: nguon, p_hen_ve: b.hen_ve,
        p_id: id, p_phuong_an_id: so(b.phuong_an_id), p_trang_thai: "da_xac_nhan", p_ghi_chu: chu(b.ghi_chu, 1000),
      });
    }
    if (action === "vai_nhan") {
      if (!Array.isArray(b.dong) || !b.dong.length || b.dong.length > 200) return json({ error: "Phải có từ 1 đến 200 dòng" }, 400);
      if (!ngay(b.ngay)) return json({ error: "Ngày về phải có dạng YYYY-MM-DD" }, 400);
      return goiHam("mk_sx_nhan_vai_save", {
        p_dat_vai_id: so(b.dat_vai_id), p_ngay: b.ngay, p_lines: b.dong, p_nguon: nguon,
        p_so_hoa_don: chu(b.so_hoa_don, 40), p_anh_bill: chu(b.anh_bill, 500), p_trang_thai: "da_xac_nhan", p_ghi_chu: chu(b.ghi_chu, 500),
      });
    }
    if (action === "vai_huy") {
      if (b.bang !== "dat" && b.bang !== "nhan") return json({ error: "Thiếu loại cần hủy" }, 400);
      return goiHam("mk_sx_vai_huy", { p_bang: b.bang, p_id: so(b.id), p_ly_do: `${chu(b.ly_do, 300) ?? ""} (${nguoi})` });
    }
    return json({ error: "Không rõ thao tác" }, 400);
  } catch (err) {
    console.error(`[xuong] ${action} lỗi:`, err);
    return json({ error: "Máy chủ chưa ghi được sổ vải, thử lại sau ít phút" }, 502);
  }
}

// ---------- Gia công, QC, chi phí (Sprint 4; migration 0067 ở repo sao lưu) ----------

async function docHanhTrinh(loId: number | null): Promise<Response> {
  try {
    const [ht, cat] = await Promise.all([
      db().rpc("mk_sx_hanh_trinh", { p_agent: "trang_xuong", p_lo_id: loId, p_ma_hang: null }),
      loId ? db().from("sx_lo_cat_dong").select("mau, size, so_cat").eq("lo_id", loId) : Promise.resolve({ data: [], error: null }),
    ]);
    if (ht.error) return loiPa("đọc hành trình", ht.error);
    if (cat.error) return loiPa("đọc số cắt", cat.error);
    return json({ hanhTrinh: ht.data ?? [], dongCat: cat.data ?? [] });
  } catch (err) {
    console.error("[xuong] đọc hành trình lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được hành trình lô, thử lại sau ít phút" }, 502);
  }
}

// ---------- Kho nguyên phụ liệu (vải theo cây + NPL; migration 0072 ở repo sao lưu) ----------

/** Tồn theo cây vải, tồn NPL, phiếu gần đây, các đợt kiểm kê. */
async function docKho(): Promise<Response> {
  try {
    const { data, error } = await db().rpc("mk_sx_kho_ton", { p_agent: "trang_xuong" });
    if (error) return loiPa("đọc kho nguyên phụ liệu", error);
    return json(data ?? {});
  } catch (err) {
    console.error("[xuong] đọc kho lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được kho nguyên phụ liệu, thử lại sau ít phút" }, 502);
  }
}

/**
 *   { action: "kho_npl", ma_npl, ten?, don_vi?, quy_cach?, ncc?, gia?, nguoi }          → thêm / sửa mã NPL
 *   { action: "kho_cay", ngay, dong: [{ ma_cay, ma_vai, kg, chu_so_huu? }], nhan_vai_id?, nguoi } → nhập cây vải mua
 *   { action: "kho_phieu", loai, ngay, dong: [{ ma_cay | ma_npl, so_luong }], lo_id?, gia_cong_id?, ly_do?, so_chung_tu?, nguoi }
 *   { action: "kho_huy", bang: "phieu" | "cay", id, ly_do, nguoi }
 *   { action: "kk_tao", ten, ngay, pham_vi?, nguoi } · { action: "kk_dem", id, dong, nguoi } · { action: "kk_chot", id, nguoi }
 */
async function ghiKho(action: string, body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const chu = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const ngay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const id = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const nguon = `Trang xưởng: ${nguoi}`;
  const goiHam = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db().rpc(fn, { p_agent: "trang_xuong", ...args });
    return error ? loiPa(fn, error) : json({ ok: true, data });
  };
  try {
    if (action === "kho_npl") {
      const n = docNpl(b);
      if (!n.ok) return json({ error: n.error }, 400);
      return goiHam("mk_sx_npl_save", { p_ma_npl: n.v.ma_npl, p_nguon: nguon, p_ten: n.v.ten, p_don_vi: n.v.don_vi, p_quy_cach: n.v.quy_cach, p_ncc: n.v.ncc, p_gia: n.v.gia, p_ghi_chu: chu(b.ghi_chu, 300) });
    }
    if (action === "kho_cay") {
      const d = docCayNhap(b.dong);
      if (!d.ok) return json({ error: d.error }, 400);
      if (!ngay(b.ngay)) return json({ error: "Thiếu ngày nhập (YYYY-MM-DD)" }, 400);
      return goiHam("mk_sx_cay_vai_nhap", { p_ngay: b.ngay, p_lines: d.v, p_nguon: nguon, p_nhan_vai_id: id(b.nhan_vai_id), p_ghi_chu: chu(b.ghi_chu, 300) });
    }
    if (action === "kho_phieu") {
      if (!LOAI_PHIEU_GHI.includes(b.loai as LoaiPhieu)) return json({ error: "Loại phiếu không hợp lệ" }, 400);
      if (!ngay(b.ngay)) return json({ error: "Thiếu ngày (YYYY-MM-DD)" }, 400);
      const d = docDongKho(b.dong);
      if (!d.ok) return json({ error: d.error }, 400);
      if (b.loai === "xuat_cat" && !id(b.lo_id)) return json({ error: "Xuất cho cắt cần chọn lô" }, 400);
      if (b.loai === "xuat_gia_cong" && !id(b.gia_cong_id)) return json({ error: "Cấp NPL cần chọn lần giao gia công" }, 400);
      if (b.loai === "xuat_khac" && !chu(b.ly_do)) return json({ error: "Xuất khác phải ghi lý do" }, 400);
      return goiHam("mk_sx_kho_phieu_save", {
        p_loai: b.loai, p_ngay: b.ngay, p_lines: d.v, p_nguon: nguon, p_lo_id: id(b.lo_id), p_gia_cong_id: id(b.gia_cong_id),
        p_dat_vai_id: id(b.dat_vai_id), p_ly_do: chu(b.ly_do, 300), p_so_chung_tu: chu(b.so_chung_tu, 60), p_ghi_chu: chu(b.ghi_chu, 300),
      });
    }
    if (action === "kho_huy") {
      if ((b.bang !== "phieu" && b.bang !== "cay") || !id(b.id) || !chu(b.ly_do)) return json({ error: "Thiếu phiếu/cây cần hủy hoặc lý do" }, 400);
      return goiHam("mk_sx_kho_huy", { p_bang: b.bang, p_id: id(b.id), p_ly_do: `${chu(b.ly_do, 300)} (${nguoi})` });
    }
    if (action === "kk_tao") {
      if (!chu(b.ten) || !ngay(b.ngay)) return json({ error: "Thiếu tên đợt hoặc ngày kiểm kê" }, 400);
      return goiHam("mk_sx_kiem_ke_tao", { p_ten: chu(b.ten, 120), p_ngay: b.ngay, p_nguon: nguon, p_pham_vi: chu(b.pham_vi, 300) });
    }
    if (action === "kk_dem") {
      const d = docDem(b.dong);
      if (!d.ok) return json({ error: d.error }, 400);
      if (!id(b.id)) return json({ error: "Thiếu đợt kiểm kê" }, 400);
      return goiHam("mk_sx_kiem_ke_dem", { p_kiem_ke_id: id(b.id), p_lines: d.v, p_nguoi: nguoi });
    }
    if (action === "kk_chot") {
      if (!id(b.id)) return json({ error: "Thiếu đợt kiểm kê" }, 400);
      return goiHam("mk_sx_kiem_ke_chot", { p_kiem_ke_id: id(b.id), p_nguoi: nguoi });
    }
    return json({ error: "Thao tác kho không hợp lệ" }, 400);
  } catch (err) {
    console.error("[xuong] ghi kho lỗi:", err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

async function ghiGiaCong(action: string, body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const chu = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  const ngay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const id = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const dong = Array.isArray(b.dong) && b.dong.length > 0 && b.dong.length <= 300 ? b.dong : null;
  const nguon = `Trang xưởng: ${nguoi}`;
  const goiHam = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await db().rpc(fn, { p_agent: "trang_xuong", ...args });
    return error ? loiPa(fn, error) : json({ ok: true, data });
  };
  try {
    if (action === "gc_giao") {
      if (!id(b.lo_id) || !ngay(b.ngay_giao) || !dong) return json({ error: "Thiếu lô, ngày giao hoặc số giao" }, 400);
      return goiHam("mk_sx_gc_giao", {
        p_lo_id: id(b.lo_id), p_cong_doan: b.cong_doan, p_don_vi: chu(b.don_vi, 80), p_ngay_giao: b.ngay_giao, p_lines: dong, p_nguon: nguon,
        p_hen_tra: ngay(b.hen_tra), p_so_phieu: chu(b.so_phieu, 40), p_chung_tu: chu(b.chung_tu, 500), p_ghi_chu: chu(b.ghi_chu, 500),
      });
    }
    if (action === "gc_nhan") {
      if (!id(b.gia_cong_id) || !ngay(b.ngay) || !dong) return json({ error: "Thiếu lần giao, ngày nhận hoặc số nhận" }, 400);
      return goiHam("mk_sx_gc_nhan", {
        p_gia_cong_id: id(b.gia_cong_id), p_ngay: b.ngay, p_lines: dong, p_nguon: nguon,
        p_so_phieu: chu(b.so_phieu, 40), p_chung_tu: chu(b.chung_tu, 500), p_ghi_chu: chu(b.ghi_chu, 500),
      });
    }
    if (action === "qc_luu") {
      if (!id(b.lo_id) || !ngay(b.ngay) || !dong) return json({ error: "Thiếu lô, ngày kiểm hoặc số kiểm" }, 400);
      return goiHam("mk_sx_qc_save", { p_lo_id: id(b.lo_id), p_ngay: b.ngay, p_lines: dong, p_nguon: nguon, p_nguoi_kiem: chu(b.nguoi_kiem, 60), p_ghi_chu: chu(b.ghi_chu, 500) });
    }
    if (action === "cp_luu") {
      const tien = Number(String(b.so_tien ?? "").replace(/[.\s]/g, "").replace(",", "."));
      if (!id(b.lo_id) || !ngay(b.ngay) || !Number.isFinite(tien) || tien < 0) return json({ error: "Thiếu lô, ngày hoặc số tiền" }, 400);
      return goiHam("mk_sx_chi_phi_save", {
        p_loai: b.loai, p_so_tien: tien, p_ngay: b.ngay, p_nguon: nguon, p_lo_id: id(b.lo_id), p_phieu_dat_id: null,
        p_doi_tac: chu(b.doi_tac, 80), p_so_hoa_don: chu(b.so_hoa_don, 40), p_chung_tu: chu(b.chung_tu, 500), p_ghi_chu: chu(b.ghi_chu, 500),
      });
    }
    if (!["giao", "nhan", "qc", "chi_phi"].includes(String(b.bang)) || !id(b.id)) return json({ error: "Thiếu bản ghi cần hủy" }, 400);
    return goiHam("mk_sx_s4_huy", { p_bang: b.bang, p_id: id(b.id), p_ly_do: `${chu(b.ly_do, 300) ?? ""} (${nguoi})` });
  } catch (err) {
    console.error(`[xuong] ${action} lỗi:`, err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

// ---------- Lệnh sản xuất, lịch, chứng từ, cảnh báo (Sprint 5; migration 0068 ở repo sao lưu) ----------

async function docTongQuan(): Promise<Response> {
  try {
    const [tq, cb] = await Promise.all([
      db().rpc("mk_sx_tong_quan", { p_agent: "trang_xuong" }),
      db().rpc("mk_sx_canh_bao", { p_agent: "trang_xuong" }),
    ]);
    if (tq.error) return loiPa("đọc tổng quan", tq.error);
    if (cb.error) return loiPa("đọc cảnh báo", cb.error);
    return json({ lenh: tq.data ?? [], canhBao: cb.data ?? [] });
  } catch (err) {
    console.error("[xuong] đọc tổng quan lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được tổng quan, thử lại sau ít phút" }, 502);
  }
}

async function docLenh(id: number): Promise<Response> {
  if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Thiếu lệnh sản xuất" }, 400);
  try {
    const { data, error } = await db().rpc("mk_sx_lenh", { p_agent: "trang_xuong", p_phieu_dat_id: id });
    if (error) return loiPa("đọc lệnh", error);
    return json({ lenh: data });
  } catch (err) {
    console.error("[xuong] đọc lệnh lỗi:", err);
    return json({ error: "Máy chủ chưa đọc được lệnh, thử lại sau ít phút" }, 502);
  }
}

async function ghiLenh(action: string, body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const ngay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const chu = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
  try {
    const { data, error } =
      action === "lich_luu"
        ? await db().rpc("mk_sx_lich_save", {
            p_agent: "trang_xuong", p_phieu_dat_id: Number(b.phieu_dat_id), p_moc: b.moc, p_nguon: `Trang xưởng: ${nguoi}`,
            p_hen: ngay(b.hen), p_thuc_te: ngay(b.thuc_te), p_phu_trach: chu(b.phu_trach, 60), p_ghi_chu: chu(b.ghi_chu, 300),
          })
        : await db().rpc("mk_sx_chung_tu_xac_nhan", {
            p_agent: "trang_xuong", p_id: Number(b.id), p_nguoi: nguoi, p_trang_thai: b.trang_thai, p_ghi_vao: chu(b.ghi_vao, 200), p_phieu_dat_id: null, p_lo_id: null,
          });
    return error ? loiPa(action, error) : json({ ok: true, data });
  } catch (err) {
    console.error(`[xuong] ${action} lỗi:`, err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

/**
 * Nút "Sửa đơn" trên thẻ bảng xưởng (anh Tùng duyệt demo 04/12/2026 "Duyệt, làm thật"):
 *   { action: "don_sua", phieu_dat_id, nguoi, ly_do, dong?: [{ mau, size, so }], ngay_dat?, ngay_nhan? }
 *   - dong: số đặt hiện hành màu × size (thay cả bảng); số đặt GỐC giữ nguyên (mk_sx_order_save).
 *   - ngay_dat: ngày đặt. ngay_nhan: ngày Magickids muốn nhận hàng (cột ngay_muon_nhan, migration 0081). Không sửa hẹn trả
 *     của lô (ngày xưởng hẹn) và không sửa mốc lịch giao_hang.
 *   - ly_do bắt buộc, ghi vào nguồn của nhật ký sửa (sx_nhat_ky) để xem lịch sử ai sửa gì.
 */
async function suaDon(body: unknown): Promise<Response> {
  const b = (body ?? {}) as Record<string, unknown>;
  const nguoi = typeof b.nguoi === "string" ? b.nguoi.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!nguoi) return json({ error: "Ghi tên người thao tác" }, 400);
  const lyDo = typeof b.ly_do === "string" ? b.ly_do.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  if (lyDo.length < 3) return json({ error: "Ghi lý do sửa đơn" }, 400);
  const id = Number(b.phieu_dat_id);
  if (!Number.isSafeInteger(id) || id <= 0) return json({ error: "Thiếu phiếu đặt" }, 400);
  const ngay = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const ngayDat = ngay(b.ngay_dat);
  const ngayNhan = ngay(b.ngay_nhan);
  let dong: { mau: string; size: string; so_luong: number }[] | null = null;
  if (b.dong !== undefined && b.dong !== null) {
    if (!Array.isArray(b.dong) || !b.dong.length || b.dong.length > 300) return json({ error: "Bảng số đặt không hợp lệ" }, 400);
    dong = [];
    for (const x of b.dong as Record<string, unknown>[]) {
      const so = Number(x?.so);
      if (!Number.isInteger(so) || so < 0 || so > 1_000_000) return json({ error: "Số đặt phải là số nguyên không âm" }, 400);
      dong.push({ mau: String(x?.mau ?? "").trim().slice(0, 40), size: String(x?.size ?? "").trim().slice(0, 20), so_luong: so });
    }
  }
  if (!dong && !ngayDat && !ngayNhan) return json({ error: "Chưa sửa gì" }, 400);
  const tomTat = typeof b.tom_tat === "string" ? b.tom_tat.replace(/\s+/g, " ").trim().slice(0, 250) : "";
  // Nguồn nhật ký đọc được ngay ở lịch sử: "người · sửa 150: 28 → 30 · tổng X · \"lý do\"".
  const nguon = `Trang xưởng: ${nguoi} · ${tomTat || "sửa đơn"} · "${lyDo}"`.slice(0, 500);
  try {
    const p = await db().from("sx_phieu_dat").select("ma_hang, dot").eq("id", id).maybeSingle();
    if (p.error) return loiPa("đọc phiếu đặt", p.error);
    if (!p.data) return json({ error: "Không có phiếu đặt này" }, 400);
    const { error } = await db().rpc("mk_sx_order_save", {
      p_agent: "trang_xuong", p_ma_hang: p.data.ma_hang, p_nguon: nguon, p_dot: p.data.dot ?? "",
      p_lines: dong, p_ngay_dat: ngayDat, ...(ngayNhan ? { p_ngay_muon_nhan: ngayNhan } : {}),
    });
    if (error) return loiPa("sửa phiếu đặt", error);
    return json({ ok: true });
  } catch (err) {
    console.error("[xuong] sửa đơn lỗi:", err);
    return json({ error: "Máy chủ chưa ghi được, thử lại sau ít phút" }, 502);
  }
}

// ---------- Ảnh đại diện sản phẩm (chỉ đọc Pancake) ----------

async function docAnh(ma: string[]): Promise<Response> {
  if (!ma.length) return json({ anh: {} });
  try {
    // Một lượt đọc danh mục Pancake cho mọi mã, lưu tạm 6 giờ; chỉ trả ảnh của các mã được hỏi.
    const tatCa = await cached("xuong-anh", 6 * 3600_000, async () => (await pancakeStock()).images, (v) => v.length > 0);
    return json({ anh: locAnh(tatCa, ma) });
  } catch (err) {
    console.error("[xuong] đọc ảnh lỗi:", err instanceof Error ? err.message : err);
    return json({ anh: {}, loi: true });
  }
}

// ---------- Xưởng nhập phiếu cắt, phiếu đóng gói (vào sổ ngay) ----------

async function nhapPhieu(body: unknown): Promise<Response> {
  const lenh = docLenhNhap(body, homNayVN());
  if (!lenh.ok) return json({ error: lenh.error }, 400);
  try {
    if (lenh.loai === "cat") {
      // Lô đã có số cắt thì phải bấm ghi đè rõ ràng, tránh nhập nhầm tên lô làm mất số cũ.
      const co = await db()
        .from("sx_lo_cat")
        .select("id, nguon, ngay_cat, dong:sx_lo_cat_dong(mau, size, so_cat)")
        .eq("ma_hang", lenh.ma)
        .eq("lo", lenh.lo)
        .maybeSingle();
      if (co.error) {
        console.error("[xuong] kiểm lô lỗi:", co.error.message);
        return json({ error: loiNhap({}).error }, 502);
      }
      if (co.data && !lenh.ghiDe && !lenh.congThem) return json({ error: `Lô ${lenh.ma} ${lenh.lo} đã có số cắt`, daCo: true }, 409);
      if (!co.data && (lenh.ghiDe || lenh.congThem)) return json({ error: `Chưa có lô ${lenh.ma} ${lenh.lo} để ${lenh.ghiDe ? "ghi đè" : "cộng thêm"}` }, 400);
      if (co.data && lenh.congThem) {
        // Một lô cắt nhiều lần: cộng số lần này vào số cũ, giữ ngày cắt đầu tiên, nối nguồn.
        const lo = co.data as unknown as { nguon: string | null; ngay_cat: string | null; dong: { mau: string; size: string; so_cat: number }[] };
        lenh.args.p_lines = congDongCat(lo.dong ?? [], lenh.args.p_lines as { mau: string; size: string; so_cat: number }[]);
        lenh.args.p_ngay_cat = lo.ngay_cat ? null : lenh.ngayCat;
        lenh.args.p_nguon = nguonCongThem(lo.nguon, lenh.ngayCat, lenh.tong, lenh.nguoi);
      }
    }
    if (lenh.loai === "giao_sua") {
      // Kiểm lại ngay trước khi ghi: chỉ phiếu do xưởng nhập ở trang này và kho chưa đếm mới được sửa.
      const co = await db().from("sx_hang_ve").select("id, nguon, so_phieu_pancake, dong:sx_hang_ve_dong(kho_dem)").eq("id", lenh.id).maybeSingle();
      if (co.error) {
        console.error("[xuong] kiểm phiếu đóng gói lỗi:", co.error.message);
        return json({ error: loiNhap({}).error }, 502);
      }
      if (!co.data) return json({ error: "Không còn phiếu đóng gói này trong sổ" }, 404);
      const h = co.data as unknown as { nguon: string | null; so_phieu_pancake: string | null; dong: { kho_dem: number | null }[] };
      if (!suaDuoc({ nguon: h.nguon, so_phieu_pancake: h.so_phieu_pancake, dong: h.dong.map((d) => ({ mau: "", size: "", xuong_giao: null, kho_dem: d.kho_dem })) })) {
        return json({ error: "Phiếu này kho Magickids đã đếm, hoặc không phải do xưởng nhập ở đây: không sửa được. Báo Magickids để sửa" }, 409);
      }
    }
    const { error } = await db().rpc(lenh.fn, lenh.args);
    if (error) {
      const loi = loiNhap(error);
      if (loi.status === 502) console.error(`[xuong] ${lenh.fn} lỗi:`, error.message);
      return json({ error: loi.error }, loi.status);
    }
    if (lenh.fn === "mk_sx_arrival_save") await soKhoSauHangVe();
    // Phiếu nhập từ ảnh: đánh dấu ảnh chứng từ đã ghi vào sổ (lần sau đọc lại ảnh này sẽ bị báo trùng).
    const ctId = Number((body as { chung_tu_id?: unknown } | null)?.chung_tu_id);
    if (Number.isSafeInteger(ctId) && ctId > 0) {
      // Số đã ghi rồi: đánh dấu chứng từ lỗi thì chỉ ghi log, không báo lỗi phiếu.
      await Promise.resolve(db().rpc("mk_sx_chung_tu_xac_nhan", {
        p_agent: "trang_xuong", p_id: ctId, p_nguoi: ("nguoi" in lenh && lenh.nguoi) || "xưởng", p_trang_thai: "da_xac_nhan",
        p_ghi_vao: "ma" in lenh ? `${lenh.loai === "cat" ? "phiếu cắt" : "phiếu đóng gói"} ${lenh.ma} ${lenh.lo}` : `sửa phiếu đóng gói #${lenh.id}`,
        p_phieu_dat_id: null, p_lo_id: null,
      })).then((r) => r.error && console.error("[xuong] đánh dấu chứng từ lỗi:", r.error.message), (e) => console.error("[xuong] đánh dấu chứng từ lỗi:", e));
    }
    return json({ ok: true, tong: lenh.tong });
  } catch (err) {
    console.error(`[xuong] ${lenh.fn} lỗi:`, err);
    return json({ error: loiNhap({}).error }, 502);
  }
}

// ---------- Đọc ảnh phiếu ra bảng (không ghi database) ----------

async function docAnh1(body: unknown): Promise<Response> {
  const anh = docAnhVao(body);
  if (!anh.ok) return json({ error: anh.error }, 400);
  try {
    // Chống nhập trùng: mã băm của ảnh; ảnh đã nhận trước đó thì báo lại (đã ghi vào đâu, lúc nào).
    const sha256 = createHash("sha256").update(Buffer.from(anh.duLieu, "base64")).digest("hex");
    // Kiểm trùng không được làm hỏng việc đọc ảnh: database lỗi hoặc chưa có bảng thì bỏ qua bước này.
    let chungTu: Record<string, unknown> | null = null;
    try {
      const ct = await db().rpc("mk_sx_chung_tu_nhan", {
        p_agent: "trang_xuong", p_sha256: sha256, p_kenh: "xuong_web",
        p_loai: anh.loai === "cat" ? "phieu_cat" : anh.loai === "giao" ? "phieu_giao" : "bill_vai", p_nguon: "Trang xưởng: đọc ảnh",
      });
      chungTu = ct.error ? null : (ct.data as Record<string, unknown>);
    } catch {
      chungTu = null;
    }
    if (chungTu?.da_co && chungTu.trang_thai === "da_xac_nhan") {
      return json({ ok: false, trung: true, chungTu, error: `Ảnh này đã nhập lúc ${String(chungTu.xac_nhan_luc ?? chungTu.ghi_luc).slice(0, 16).replace("T", " ")}${chungTu.ghi_vao ? ` (${chungTu.ghi_vao})` : ""}. Không nhập lại.` }, 409);
    }
    const r = await docAnhPhieu(anh, homNayVN());
    if (!r.ok) return json({ error: r.error, chuaBat: r.status === 501 ? true : undefined }, r.status);
    const them = chungTu ? { chungTuId: chungTu.id } : {};
    return json(r.loai === "vai" ? { ok: true, loai: r.loai, vai: r.vai, ...them } : { ok: true, loai: r.loai, bang: r.bang, ...them });
  } catch (err) {
    console.error("[xuong] đọc ảnh lỗi:", err instanceof Error ? err.message : err);
    return json({ error: "Máy đọc ảnh đang lỗi, thử lại sau hoặc nhập tay" }, 502);
  }
}
