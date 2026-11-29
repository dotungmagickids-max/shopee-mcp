import { normSku } from "./autopilot/pancake";
import { productCatalog } from "./kho";
import { cached, veList, type KiemKe } from "./kho-store";
import { NGAY_NHAP_XUONG_TU, skuXuong } from "./so-kho";
import { soKhoSauHangVe } from "./so-kho-nhap";
import { allRows, db } from "./supabase";

/**
 * Kiểm hàng xưởng về bằng máy quét (anh Tùng chốt 30/11/2026):
 *   1. Phiếu xuất của xưởng (số xưởng giao theo màu × size) có sẵn trên phần mềm xưởng, hoặc kho tự thêm.
 *   2. Kho quét từng mã (hoặc quét một mã rồi gõ số cả lô); mỗi lượt lưu ngay lên máy chủ, nhiều người quét cùng phiếu được.
 *   3. Chốt phiếu kiểm: so số quét với số xưởng giao, ghi số kho đếm + người ký nhận vào phiếu (sổ sản xuất),
 *      sổ kho cộng nhập ngay theo SỐ KHO ĐẾM. Phần lệch nằm trong phiếu kiểm gửi Zalo.
 * Bảng dùng chung với phần mềm xưởng (sx_hang_ve, sx_hang_ve_dong), ghi qua hàm mk_sx_arrival_save. Không có giá, không có khách.
 */

const AGENT = "trang_kho";
const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};
const ngayVN = (t = Date.now()) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10);

export interface DongPhieu {
  mau: string;
  size: string;
  sku: string;
  xuong_giao: number | null;
  kho_dem: number | null;
}
export interface PhieuVe {
  id: number;
  ngay: string;
  ma_hang: string;
  lo: string;
  so_phieu_xuong: string | null;
  nguoi_ky: string | null;
  so_phieu_pancake: string | null;
  trang_thai: "cho_kiem" | "da_chot";
  dong: DongPhieu[];
}

function hinhPhieu(h: any, lo: { ma_hang: string; lo: string } | undefined): PhieuVe {
  const ma = lo?.ma_hang ?? "";
  return {
    id: Number(h.id),
    ngay: h.ngay,
    ma_hang: ma,
    lo: lo?.lo ?? "",
    so_phieu_xuong: h.so_phieu_xuong ?? null,
    nguoi_ky: h.nguoi_ky ?? null,
    so_phieu_pancake: h.so_phieu_pancake ?? null,
    trang_thai: h.nguoi_ky ? "da_chot" : "cho_kiem",
    dong: (h.dong ?? [])
      .map((d: any) => ({ mau: d.mau ?? "", size: String(d.size ?? ""), sku: skuXuong(ma, d.mau ?? "", d.size ?? ""), xuong_giao: d.xuong_giao ?? null, kho_dem: d.kho_dem ?? null }))
      .sort((a: DongPhieu, b: DongPhieu) => a.mau.localeCompare(b.mau) || a.size.localeCompare(b.size, undefined, { numeric: true })),
  };
}

async function loCua(ids: number[]): Promise<Map<number, { ma_hang: string; lo: string }>> {
  const m = new Map<number, { ma_hang: string; lo: string }>();
  for (let i = 0; i < ids.length; i += 200) {
    const r = await db().from("sx_lo_cat").select("id, ma_hang, lo").in("id", ids.slice(i, i + 200));
    fail("sx_lo_cat", r.error);
    for (const x of r.data ?? []) m.set(Number(x.id), { ma_hang: x.ma_hang, lo: x.lo });
  }
  return m;
}

/** Phiếu hàng về trong `ngay` ngày gần nhất (mới nhất trước) và các lô đang về (để kho tự thêm phiếu). */
export async function dsPhieuVe(ngay = 30): Promise<{ phieu: PhieuVe[]; lo: Array<{ id: number; ma_hang: string; lo: string; dong: Array<{ mau: string; size: string; so_cat: number }> }> }> {
  const tu = ngayVN(Date.now() - ngay * 86400_000);
  const hv = await allRows<any>(() =>
    db().from("sx_hang_ve").select("id, lo_id, ngay, so_phieu_xuong, nguoi_ky, so_phieu_pancake, dong:sx_hang_ve_dong(mau, size, xuong_giao, kho_dem)").gte("ngay", tu).order("id", { ascending: false }),
  );
  const los = await allRows<any>(() => db().from("sx_lo_cat").select("id, ma_hang, lo, dong:sx_lo_cat_dong(mau, size, so_cat)").eq("trang_thai", "dang_ve").order("ma_hang"));
  const loBy = await loCua([...new Set(hv.map((h) => Number(h.lo_id)))]);
  return {
    // Phiếu chưa ký từ trước ngày mở sổ kho (hàng đã nằm trong số kiểm 29/11) không hiện ở "chờ kiểm" (anh Tùng 30/11/2026).
    phieu: hv.map((h) => hinhPhieu(h, loBy.get(Number(h.lo_id)))).filter((p) => p.trang_thai === "da_chot" || p.ngay >= NGAY_NHAP_XUONG_TU),
    lo: los.map((l) => ({ id: Number(l.id), ma_hang: l.ma_hang, lo: l.lo, dong: (l.dong ?? []).map((d: any) => ({ mau: d.mau ?? "", size: String(d.size ?? ""), so_cat: Number(d.so_cat) || 0 })) })),
  };
}

export async function docPhieuVe(id: number): Promise<PhieuVe | null> {
  const r = await db().from("sx_hang_ve").select("id, lo_id, ngay, so_phieu_xuong, nguoi_ky, so_phieu_pancake, dong:sx_hang_ve_dong(mau, size, xuong_giao, kho_dem)").eq("id", id).maybeSingle();
  fail("sx_hang_ve", r.error);
  if (!r.data) return null;
  const lo = await loCua([Number(r.data.lo_id)]);
  return hinhPhieu(r.data, lo.get(Number(r.data.lo_id)));
}

export interface KetQuaKiem {
  dong: Array<DongPhieu & { dem: number; lech: number }>;
  ngoai: Array<{ sku: string; qty: number }>;
  tong_giao: number;
  tong_dem: number;
  so_luot: number;
}

/**
 * Cộng các lượt quét theo dòng phiếu. Mã quét không khớp dòng nào (thường do tên màu trên phiếu khác Pancake) nằm ở "ngoai",
 * trừ khi kho đã gán vào một dòng (gan: { mã phân loại: "màu|size" }). Dòng không quét được cái nào: đếm 0.
 */
export function tinhKiemVe(phieu: PhieuVe, luot: Array<Pick<KiemKe, "sku" | "qty">>, gan: Record<string, string> = {}, doiMa: (sku: string) => string = (s) => s): KetQuaKiem {
  const dongBy = new Map(phieu.dong.map((d) => [d.sku, d]));
  const khoa = (d: { mau: string; size: string }) => `${d.mau}|${d.size}`;
  const dongKhoa = new Map(phieu.dong.map((d) => [khoa(d), d]));
  const dem = new Map<string, number>();
  const ngoai = new Map<string, number>();
  for (const l of luot) {
    const sku = doiMa(normSku(l.sku));
    const d = dongBy.get(sku) ?? (gan[sku] ? dongKhoa.get(gan[sku]) : undefined);
    if (d) dem.set(khoa(d), (dem.get(khoa(d)) ?? 0) + l.qty);
    else ngoai.set(sku, (ngoai.get(sku) ?? 0) + l.qty);
  }
  const dong = phieu.dong.map((d) => {
    const n = Math.max(0, dem.get(khoa(d)) ?? 0);
    return { ...d, dem: n, lech: n - (d.xuong_giao ?? 0) };
  });
  return {
    dong,
    ngoai: [...ngoai.entries()].filter(([, q]) => q !== 0).map(([sku, qty]) => ({ sku, qty })).sort((a, b) => a.sku.localeCompare(b.sku)),
    tong_giao: dong.reduce((s, d) => s + (d.xuong_giao ?? 0), 0),
    tong_dem: dong.reduce((s, d) => s + d.dem, 0),
    so_luot: luot.length,
  };
}

/** Đổi mã vạch sang mã phân loại theo danh mục Pancake (máy kho đã đổi sẵn; đây là lưới an toàn). */
async function doiMaVach(): Promise<(sku: string) => string> {
  try {
    const cat = await cached("danhmuc2", 6 * 3600_000, productCatalog, (v) => v.codes.length > 0);
    const m = new Map(cat.pairs);
    return (s) => m.get(s) ?? s;
  } catch {
    return (s) => s;
  }
}

/** Xem kết quả quét của một phiếu (chưa chốt). */
export async function xemKiemVe(id: number, gan: Record<string, string> = {}) {
  const phieu = await docPhieuVe(id);
  if (!phieu) throw new Error(`Không có phiếu hàng về #${id}`);
  const { entries } = await veList(id);
  return { phieu, ...tinhKiemVe(phieu, entries, gan, await doiMaVach()), luot: entries };
}

/**
 * Chốt phiếu kiểm: ghi số kho đếm vào từng dòng (dòng không quét = 0) và người ký nhận, rồi cộng sổ kho ngay.
 * Còn mã quét ngoài phiếu chưa gán thì không chốt (tránh mất hàng khỏi sổ).
 */
export async function chotKiemVe(id: number, gan: Record<string, string>, nguoi: string) {
  const ten = String(nguoi ?? "").trim().slice(0, 60);
  if (!ten) throw new Error("Cần tên người chốt (đăng nhập bằng tài khoản kho)");
  const kq = await xemKiemVe(id, gan);
  if (kq.phieu.ngay < NGAY_NHAP_XUONG_TU) throw new Error(`Phiếu #${id} ngày ${kq.phieu.ngay} có từ trước khi mở sổ kho: không kiểm trên trang kho. Báo phòng Vận hành xử lý trên phần mềm xưởng.`);
  if (kq.phieu.trang_thai === "da_chot") throw new Error(`Phiếu #${id} đã chốt (${kq.phieu.nguoi_ky}). Muốn sửa thì báo phòng Vận hành sửa trên phần mềm xưởng.`);
  if (kq.ngoai.length) throw new Error(`Còn ${kq.ngoai.length} mã quét ngoài phiếu chưa gán vào dòng nào: ${kq.ngoai.map((x) => x.sku).join(", ")}`);
  if (!kq.so_luot) throw new Error("Phiếu chưa có lượt quét nào");
  const lines = kq.dong.map((d) => ({ mau: d.mau, size: d.size, xuong_giao: d.xuong_giao, kho_dem: d.dem }));
  const { error } = await db().rpc("mk_sx_arrival_save", {
    p_agent: AGENT,
    p_nguon: `Trang kho: ${ten} quét kiểm phiếu hàng về #${id} (${kq.so_luot} lượt quét)`,
    p_id: id,
    p_lines: lines,
    p_nguoi_ky: ten,
  });
  fail("mk_sx_arrival_save", error);
  await soKhoSauHangVe();
  return { ...kq, phieu: { ...kq.phieu, nguoi_ky: ten, trang_thai: "da_chot" as const }, chot_luc: Date.now() };
}

/** Kho tự thêm phiếu xưởng giao (khi phần mềm xưởng chưa có): chọn lô đang về, gõ số theo màu × size. */
export async function taoPhieuVe(v: any, nguoi: string): Promise<{ id: number | null }> {
  const ten = String(nguoi ?? "").trim().slice(0, 60);
  const ma = normSku(String(v?.ma_hang ?? ""));
  const lo = String(v?.lo ?? "").trim().slice(0, 30);
  const ngay = /^\d{4}-\d{2}-\d{2}$/.test(String(v?.ngay ?? "")) ? String(v.ngay) : ngayVN();
  const dong = (Array.isArray(v?.dong) ? v.dong.slice(0, 300) : [])
    .map((d: any) => ({ mau: String(d?.mau ?? "").trim().slice(0, 40), size: String(d?.size ?? "").trim().slice(0, 20), xuong_giao: Math.round(Number(d?.so)) }))
    .filter((d: any) => d.mau && d.size && Number.isFinite(d.xuong_giao) && d.xuong_giao > 0);
  if (!ten) throw new Error("Cần tên người nhập (đăng nhập bằng tài khoản kho)");
  if (!ma || !lo) throw new Error("Chọn lô đang về");
  if (!dong.length) throw new Error("Phiếu chưa có dòng nào có số");
  const soPhieu = String(v?.so_phieu ?? "").trim().slice(0, 100);
  const { data, error } = await db().rpc("mk_sx_arrival_save", {
    p_agent: AGENT,
    p_nguon: `Trang kho: ${ten} nhập phiếu xưởng giao ${soPhieu || ngay}`,
    p_ma_hang: ma,
    p_lo: lo,
    p_ngay: ngay,
    p_lines: dong,
    p_so_phieu_xuong: soPhieu || null,
  });
  fail("mk_sx_arrival_save", error);
  return { id: Number((data as any)?.hang_ve?.id) || null };
}

/* ---------- Phiếu xưởng gửi bằng ảnh (anh Tùng 30/11/2026): kho chụp phiếu (viết tay hoặc ảnh Excel), AI đọc thành phiếu,
   kho soát rồi lưu; một ảnh có thể ra nhiều phiếu (mỗi mã hàng + lô một phiếu). Ảnh đã lưu phiếu thì báo trùng. ---------- */

const PHAM_VI_ANH = "anh-phieu-xuong";

export async function anhDaDung(sha: string): Promise<{ at: number; phieu: number[]; nguoi?: string } | null> {
  const r = await db().from("kho_ghi_chu").select("du_lieu").eq("pham_vi", PHAM_VI_ANH).eq("khoa", sha).maybeSingle();
  if (r.error) return null;
  return (r.data?.du_lieu as any) ?? null;
}

/** Lưu nhiều phiếu xưởng giao cùng lúc (từ một ảnh). Trả id từng phiếu và lỗi của nhóm nào không lưu được. */
export async function taoNhieuPhieuVe(v: any, nguoi: string): Promise<{ ok: Array<{ ma_hang: string; lo: string; id: number | null }>; loi: Array<{ ma_hang: string; lo: string; error: string }> }> {
  const nhom = Array.isArray(v?.nhom) ? v.nhom.slice(0, 30) : [];
  if (!nhom.length) throw new Error("Phiếu chưa có dòng nào");
  const ok: Array<{ ma_hang: string; lo: string; id: number | null }> = [];
  const loi: Array<{ ma_hang: string; lo: string; error: string }> = [];
  for (const g of nhom) {
    const ma = normSku(String(g?.ma_hang ?? "")), lo = String(g?.lo ?? "").trim();
    try {
      const r = await taoPhieuVe({ ma_hang: ma, lo, ngay: v?.ngay, so_phieu: v?.so_phieu, dong: g?.dong }, nguoi);
      ok.push({ ma_hang: ma, lo, id: r.id });
    } catch (e) {
      loi.push({ ma_hang: ma, lo, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const sha = String(v?.sha ?? "");
  if (/^[0-9a-f]{64}$/.test(sha) && ok.length) {
    await db().from("kho_ghi_chu").upsert({ pham_vi: PHAM_VI_ANH, khoa: sha, du_lieu: { at: Date.now(), phieu: ok.map((x) => x.id), nguoi }, cap_nhat: new Date().toISOString() });
  }
  return { ok, loi };
}
