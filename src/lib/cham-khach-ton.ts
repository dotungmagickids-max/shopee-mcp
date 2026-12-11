/**
 * Bàn chăm khách: MÁY CHỦ GẮN SẴN dữ liệu POS (anh Tùng chọn "Làm cả 2" trên popup 11/12/2026 09:45), để AI chỉ việc soạn,
 * không phải tự tra tồn và đơn cũ mỗi lượt.
 * - Tồn: đọc Pancake POS (chỉ đọc) 10 phút một lần, ghi khối `ton` của Bàn (mã → màu → size → số còn bán được),
 *   cho các mã trong danh mục và mã đang có trên thẻ chờ. Số = remain_quantity (đã trừ đơn đang chờ hàng), âm thì 0.
 * - Đơn cũ của khách: đếm đơn chưa hủy khớp cùng hội thoại trong bảng cskh_don_khop (có từ 20/11/2026).
 */
import { db } from "./supabase";
import { eachVariation } from "./kho";
import { normSku } from "./autopilot/pancake";
import { HUY } from "./cskh/data";

export const GIAN_CACH_TON_MS = 10 * 60_000;

/** Màu và size của một phân loại POS từ các trường thuộc tính (vd "Màu": "Đen", "Size": "170"). Hàm thuần. */
export function mauSize(v: any): { mau: string; size: string } {
  const f: any[] = Array.isArray(v?.fields) ? v.fields : [];
  const lay = (re: RegExp): string => String(f.find((x) => re.test(String(x?.name ?? "")))?.value ?? "").trim();
  const mau = lay(/m[aàÀ]u|colou?r/i).toLowerCase();
  const size = lay(/size|c[ỡo]|k[íi]ch/i);
  return { mau: mau || "?", size: size || "?" };
}

/** Gộp các phân loại thành mã → màu → size → số. Chỉ giữ mã trong `can`. Hàm thuần. */
export function gopTon(ds: any[], can: Set<string>): Record<string, Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, Record<string, number>>> = {};
  for (const v of ds) {
    const ma = normSku(v?.product?.display_id);
    if (!ma || !can.has(ma)) continue;
    const { mau, size } = mauSize(v);
    const q = Math.max(0, Math.floor(Number(v?.remain_quantity ?? 0)) || 0);
    ((out[ma] ??= {})[mau] ??= {})[size] = (out[ma][mau][size] ?? 0) + q;
  }
  return out;
}

/**
 * Giá bán POS theo mã (nghìn đồng): giá bán lẻ (retail_price) phổ biến nhất của các phân loại. Hàm thuần.
 * Dùng làm bảng giá cho máy chủ soạn câu (Kiều Giao giao 11/12, việc 2) cho tới khi có bảng giá anh duyệt (#861).
 */
export function giaTheoMa(ds: any[], can: Set<string>): Record<string, number> {
  const dem = new Map<string, Map<number, number>>();
  for (const v of ds) {
    const ma = normSku(v?.product?.display_id);
    const g = Math.round((Number(v?.retail_price ?? 0) || 0) / 1000);
    if (!ma || !can.has(ma) || g <= 0) continue;
    const m = dem.get(ma) ?? new Map<number, number>();
    m.set(g, (m.get(g) ?? 0) + 1);
    dem.set(ma, m);
  }
  return Object.fromEntries([...dem].map(([ma, m]) => [ma, [...m].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]]));
}

/** Làm mới khối tồn của Bàn từ POS nếu đã quá 10 phút. Không ném lỗi. */
export async function lamMoiTon(now = Date.now()): Promise<{ bo_qua?: string; ma?: number; loi?: string }> {
  try {
    const { data: kv } = await db().from("cham_khach_kv").select("khoa, du_lieu").in("khoa", ["ton", "danh_muc", "trang_thai"]);
    const by = new Map((kv ?? []).map((r) => [r.khoa, r.du_lieu as any]));
    const tt = (by.get("trang_thai") ?? {}) as Record<string, unknown>;
    if (now - Number(tt.ton_luc ?? 0) < GIAN_CACH_TON_MS) return { bo_qua: "vừa làm mới" };
    // Giữ chỗ trước để nhiều lượt cùng lúc không đọc POS chồng nhau.
    await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...tt, ton_luc: now }, cap_nhat: new Date(now).toISOString() });
    const can = new Set<string>();
    for (const k of (by.get("danh_muc") ?? []) as any[]) if (k?.ma) can.add(normSku(String(k.ma)));
    const { data: the } = await db().from("cham_khach_the").select("du_lieu").in("trang_thai", ["cho", "soan_lai", "duyet"]).limit(300);
    for (const t of the ?? []) for (const p of ((t.du_lieu as any)?.products ?? []) as any[]) if (p?.ma) can.add(normSku(String(p.ma)));
    for (const t of the ?? []) {
      const m = String((t.du_lieu as any)?.quang_cao?.ma ?? "");
      if (m) can.add(normSku(m));
    }
    if (!can.size) return { bo_qua: "chưa có mã nào cần tồn" };
    const ds: any[] = [];
    await eachVariation((v) => ds.push(v));
    const ton = gopTon(ds, can);
    const p2 = (x: number) => String(x).padStart(2, "0");
    const d = new Date(now + 7 * 3600_000);
    const layLuc = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} ${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)} (POS)`;
    const cu = (by.get("ton") ?? {}) as { ton?: Record<string, unknown> };
    // Mã POS không trả (vd mã mới chưa lên POS) thì giữ số cũ.
    const gia = giaTheoMa(ds, can);
    await db().from("cham_khach_kv").upsert({ khoa: "ton", du_lieu: { lay_luc: layLuc, ton: { ...(cu.ton ?? {}), ...ton }, gia: { ...((cu as any).gia ?? {}), ...gia } }, cap_nhat: new Date().toISOString() });
    return { ma: Object.keys(ton).length };
  } catch (err) {
    return { loi: (err instanceof Error ? err.message : String(err)).slice(0, 200) };
  }
}

/** Số đơn cũ chưa hủy của từng hội thoại (khớp đơn POS ↔ hội thoại từ 20/11/2026). */
export async function donCu(ids: string[]): Promise<Map<string, { so: number; gan_nhat: string }>> {
  const out = new Map<string, { so: number; gan_nhat: string }>();
  if (!ids.length) return out;
  const { data, error } = await db().from("cskh_don_khop").select("hoi_thoai_id, tao_luc, trang_thai").in("hoi_thoai_id", ids);
  if (error) return out;
  for (const d of data ?? []) {
    if (HUY.has(Number(d.trang_thai))) continue;
    const o = out.get(d.hoi_thoai_id) ?? { so: 0, gan_nhat: "" };
    o.so++;
    if (String(d.tao_luc) > o.gan_nhat) o.gan_nhat = String(d.tao_luc);
    out.set(d.hoi_thoai_id, o);
  }
  return out;
}
