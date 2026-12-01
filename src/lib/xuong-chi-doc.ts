import { homNayVN, soNgay } from "./san-xuat";
import type { VaiTro } from "./tai-khoan";
import { ngayHopLe, type XuongSo } from "./xuong";

/**
 * Trang xưởng bản "chỉ đọc" cho chủ xưởng (họp xưởng 7/12/2026).
 * - Tài khoản vai_tro = 'chi_doc' (migration 0049) chỉ xem màn gọn trên điện thoại: mỗi lô một thẻ, KHÔNG có giá hay chi phí.
 * - Máy chủ chặn mọi lệnh ghi của tài khoản chỉ đọc, trừ "chốt ngày trả".
 * - Chốt ngày trả: lưu ai chốt (tên tài khoản trong vé) và lúc nào, giữ lịch sử; không ghi đè ngày hẹn chính thức.
 * Hàm thuần, không gọi database: route `/api/xuong` và test dùng chung.
 */

export const LOI_CHI_DOC = "Tài khoản chỉ đọc: không ghi được. Chỉ chốt ngày trả được.";

/** Lệnh ghi (POST action) tài khoản chỉ đọc được dùng. */
export const HANH_DONG_CHI_DOC: readonly string[] = ["chot_ngay_tra"];

/** Lệnh ghi có bị chặn với vai trò này không: trả câu báo lỗi (403) hoặc null khi được phép. */
export function chanGhi(vaiTro: VaiTro, action: unknown): string | null {
  if (vaiTro !== "chi_doc") return null;
  return typeof action === "string" && HANH_DONG_CHI_DOC.includes(action) ? null : LOI_CHI_DOC;
}

/**
 * Lệnh đọc (GET) có bị chặn với vai trò này không. Tài khoản chỉ đọc chỉ được đọc bản gọn (không tham số, hoặc ?gon=1);
 * các phần khác (phiếu, vải, kho, hành trình lô, lệnh...) có đơn giá hoặc chi phí nên bị chặn.
 */
export function chanDoc(vaiTro: VaiTro, sp: URLSearchParams): string | null {
  if (vaiTro !== "chi_doc") return null;
  for (const k of sp.keys()) if (k !== "gon") return "Tài khoản chỉ đọc chỉ xem được danh sách lô.";
  return null;
}

// ---------- Số ngày trễ ----------

/**
 * Số ngày trễ của một lô so với ngày hẹn, tính theo ngày `homNay` (YYYY-MM-DD, giờ Việt Nam).
 * 0 khi chưa có ngày hẹn, chưa tới hẹn, lô đã đóng, hoặc đã trả đủ (còn phải trả ≤ 0).
 */
export function soNgayTre(hen: string | null | undefined, homNay: string, conTra: number | null, dong = false): number {
  if (!hen || !ngayHopLe(hen) || dong || (conTra != null && conTra <= 0)) return 0;
  return Math.max(0, soNgay(hen, homNay));
}

/** Như `soNgayTre`, ngày hôm nay lấy theo giờ Việt Nam (UTC+7) từ đồng hồ `now`. */
export function soNgayTreVN(hen: string | null | undefined, conTra: number | null, dong = false, now: Date = new Date()): number {
  return soNgayTre(hen, homNayVN(now), conTra, dong);
}

// ---------- Bản gọn cho tài khoản chỉ đọc ----------

/** Một dòng của bảng sx_chot_ngay_tra. */
export interface ChotNgayTra {
  id: number;
  lo_id: number;
  ngay_tra: string;
  ngay_truoc: string | null;
  hen_tra_luc_chot?: string | null;
  loai: "chot" | "xac_nhan" | "doi";
  nguoi: string;
  vai_tro?: string | null;
  ghi_chu?: string | null;
  chot_luc: string;
}

export interface LanChot {
  ngay: string;
  truoc: string | null;
  loai: ChotNgayTra["loai"];
  nguoi: string;
  luc: string;
  ghiChu: string;
}

export interface DongChiDoc {
  id: number;
  /** Tên lô (L1, L2…). */
  lo: string;
  /** Tên xưởng gọi khi khác tên lô chuẩn. */
  tenXuong: string | null;
  /** Mã hàng. */
  ma: string;
  /** Ngày hẹn trả chính thức (sx_lo_cat.hen_tra). */
  ngayHen: string | null;
  /** Ngày xưởng đã chốt trả gần nhất; null khi chưa chốt. */
  ngayChot: string | null;
  /** Số ngày trễ so với ngày hẹn (chưa có ngày hẹn thì so với ngày chốt); 0 khi không trễ. */
  ngayTre: number;
  /** Còn phải trả (số cắt − số xưởng đã giao); null khi chưa có số. */
  conTra: number | null;
  /** Lô đã đóng hoặc đã trả đủ. */
  xong: boolean;
  /** Lịch sử chốt ngày trả, cũ trước mới sau. */
  chot: LanChot[];
}

export interface BanChiDoc {
  chiDoc: true;
  at: number;
  homNay: string;
  /** false khi database chưa chạy migration 0049 (chưa chốt ngày trả được). */
  chotBat: boolean;
  los: DongChiDoc[];
}

/**
 * Dựng bản gọn từ sổ xưởng (đã bỏ giá) và lịch sử chốt ngày trả. Chỉ chép đúng các trường cần, nên không lọt giá hay chi phí.
 * Xếp: lô trễ trước (trễ nhiều trước), rồi lô đang làm theo ngày hẹn gần nhất, lô xong cuối cùng.
 */
export function banChiDoc(so: XuongSo, chot: ChotNgayTra[] | null, now: number = Date.now()): BanChiDoc {
  const theoLo = new Map<number, ChotNgayTra[]>();
  for (const c of [...(chot ?? [])].sort((a, b) => a.id - b.id)) {
    const ds = theoLo.get(c.lo_id) ?? [];
    ds.push(c);
    theoLo.set(c.lo_id, ds);
  }
  const los: DongChiDoc[] = so.los.map((x) => {
    const ds = theoLo.get(x.id) ?? [];
    const ngayChot = ds.length ? ds[ds.length - 1].ngay_tra : null;
    const conTra = Number.isFinite(x.conTra) ? Math.max(0, x.conTra) : null;
    const xong = x.trangThai === "dong" || conTra === 0;
    return {
      id: x.id,
      lo: x.lo,
      tenXuong: x.tenXuong ?? null,
      ma: x.ma,
      ngayHen: x.henTra ?? null,
      ngayChot,
      ngayTre: soNgayTre(x.henTra ?? ngayChot, so.homNay, conTra, xong),
      conTra,
      xong,
      chot: ds.map((c) => ({
        ngay: c.ngay_tra,
        truoc: c.ngay_truoc ?? null,
        loai: c.loai,
        nguoi: c.nguoi,
        luc: c.chot_luc,
        ghiChu: c.ghi_chu ?? "",
      })),
    };
  });
  const moc = (d: DongChiDoc) => d.ngayHen ?? d.ngayChot ?? "9999-12-31";
  los.sort(
    (a, b) =>
      Number(a.xong) - Number(b.xong) ||
      b.ngayTre - a.ngayTre ||
      moc(a).localeCompare(moc(b)) ||
      a.ma.localeCompare(b.ma) ||
      a.lo.localeCompare(b.lo, "vi"),
  );
  return { chiDoc: true, at: now, homNay: so.homNay, chotBat: chot != null, los };
}

// ---------- Chốt ngày trả ----------

export type LenhChot = { ok: true; loId: number; ngayTra: string; ghiChu: string | null } | { ok: false; error: string };

/** { action: "chot_ngay_tra", lo_id, ngay_tra: "YYYY-MM-DD", ghi_chu? }. Ngày trả từ hôm nay tới một năm nữa. */
export function docLenhChot(body: unknown, homNay: string): LenhChot {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Thân yêu cầu phải là một đối tượng JSON" };
  const b = body as Record<string, unknown>;
  const loId = Number(b.lo_id);
  if (!Number.isSafeInteger(loId) || loId <= 0) return { ok: false, error: "Thiếu lô cần chốt" };
  if (!ngayHopLe(b.ngay_tra)) return { ok: false, error: "Ngày trả phải có dạng YYYY-MM-DD" };
  if (b.ngay_tra < homNay) return { ok: false, error: "Ngày trả không được ở quá khứ" };
  if (soNgay(homNay, b.ngay_tra) > 365) return { ok: false, error: "Ngày trả quá xa (hơn một năm)" };
  let ghiChu: string | null = null;
  if (b.ghi_chu != null && b.ghi_chu !== "") {
    if (typeof b.ghi_chu !== "string" || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(b.ghi_chu)) return { ok: false, error: "Ghi chú không hợp lệ" };
    ghiChu = b.ghi_chu.trim().slice(0, 300) || null;
  }
  return { ok: true, loId, ngayTra: b.ngay_tra, ghiChu };
}

/** Nơi lưu lần chốt (Supabase thật hoặc bản giả trong test). */
export interface KhoChot {
  ghi(x: { loId: number; ngayTra: string; nguoi: string; vaiTro: VaiTro; ghiChu: string | null; luc: string }): Promise<ChotNgayTra>;
}

export type KetQuaChot = { status: 200; chot: ChotNgayTra } | { status: 400 | 403 | 404 | 501 | 502; error: string };

/**
 * Ghi một lần chốt ngày trả. `nguoi` lấy từ vé đăng nhập (KHÔNG lấy từ thân yêu cầu): mã chung không có tên thì không chốt được.
 * `luc` là đồng hồ máy chủ. Mỗi lần chốt thêm một dòng; ngày chốt trước nằm ở `ngay_truoc`.
 */
export async function chotNgayTra(
  kho: KhoChot,
  body: unknown,
  nguoi: string | null,
  vaiTro: VaiTro,
  now: Date = new Date(),
): Promise<KetQuaChot> {
  const ten = (nguoi ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!ten) return { status: 403, error: "Cần đăng nhập bằng tài khoản riêng để chốt ngày trả" };
  const lenh = docLenhChot(body, homNayVN(now));
  if (!lenh.ok) return { status: 400, error: lenh.error };
  try {
    const chot = await kho.ghi({ loId: lenh.loId, ngayTra: lenh.ngayTra, nguoi: ten, vaiTro, ghiChu: lenh.ghiChu, luc: now.toISOString() });
    return { status: 200, chot };
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err);
    if (/Không có lô/.test(m)) return { status: 404, error: "Không có lô này trong sổ" };
    if (/mk_sx_chot_ngay_tra|sx_chot_ngay_tra|schema cache|does not exist|could not find/i.test(m)) {
      return { status: 501, error: "Máy chủ chưa bật phần chốt ngày trả" };
    }
    console.error("[xuong] chốt ngày trả lỗi:", m);
    return { status: 502, error: "Máy chủ chưa ghi được, thử lại sau ít phút" };
  }
}
