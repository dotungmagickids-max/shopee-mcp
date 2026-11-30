import { allRows, db } from "./supabase";
import { nhapList, type NhapHoan } from "./kho-store";

/**
 * Hàng hoàn kho đã nhập trên phần mềm mà chưa lên Pancake (anh Tùng chốt 30/11/2026, làm cả hai):
 *   (a) Tồn dùng của mã chưa kiểm = tồn Pancake + phần hàng hoàn chưa lên Pancake;
 *   (b) Thu Hà nhập phần đó lên Pancake (phiếu nhập), nhập lượt nào thì đánh dấu lượt đó "đã lên Pancake".
 * Lượt đã đánh dấu không còn cộng ở (a), nên không bị tính hai lần.
 * Tính từ 29/11/2026 00:00 giờ VN: trước đó hàng hoàn do người nhập tay lên Pancake (chị Hiền thôi nhập từ 30/11);
 * kiểm 30/11 cho thấy hàng hoàn kho nhập chiều 29/11 chưa có trên Pancake.
 * Đánh dấu lưu ở kho_ghi_chu, phạm vi "hoan-pancake", khóa = id lượt nhập.
 */

export const HOAN_PK_TU = Date.parse("2026-11-29T00:00:00+07:00");
const PHAM_VI = "hoan-pancake";

const fail = (what: string, error: { message: string } | null) => {
  if (error) throw new Error(`${what}: ${error.message}`);
};

/** Thuần: các lượt nhập (kể cả lượt hủy số âm) từ mốc, chưa đánh dấu; cộng theo mã (bỏ mã có tổng ≤ 0). */
export function tinhChuaLen(entries: NhapHoan[], daLen: Set<string>, tu = HOAN_PK_TU): { rows: NhapHoan[]; theoSku: Record<string, number> } {
  const rows = entries.filter((e) => e.kind === "nhap" && e.at >= tu && !daLen.has(e.id));
  const m: Record<string, number> = {};
  for (const e of rows) m[e.sku] = (m[e.sku] ?? 0) + e.qty;
  for (const k of Object.keys(m)) if (m[k] <= 0) delete m[k];
  return { rows, theoSku: m };
}

async function daDanhDau(): Promise<Set<string>> {
  const rows = await allRows<{ khoa: string }>(() => db().from("kho_ghi_chu").select("khoa").eq("pham_vi", PHAM_VI).order("khoa"));
  return new Set(rows.map((r) => r.khoa));
}

export async function hoanChuaLenPancake() {
  const [{ entries }, da] = await Promise.all([nhapList(), daDanhDau()]);
  const kq = tinhChuaLen(entries, da);
  return { at: Date.now(), tu: HOAN_PK_TU, ...kq };
}

/** Đánh dấu các lượt đã lên Pancake (Thu Hà gọi sau khi tạo phiếu nhập trên Pancake). */
export async function danhDauLenPancake(ids: unknown, phieu: unknown, nguoi: string): Promise<{ saved: number }> {
  const list = (Array.isArray(ids) ? ids : []).map((x) => String(x)).filter((x) => /^[\w.-]{6,80}$/.test(x)).slice(0, 500);
  const p = String(phieu ?? "").trim().slice(0, 60);
  if (!list.length) throw new Error("thiếu id lượt nhập");
  if (!p) throw new Error("thiếu số phiếu nhập Pancake");
  const now = new Date().toISOString();
  fail(
    "kho_ghi_chu",
    (await db().from("kho_ghi_chu").upsert(list.map((id) => ({ pham_vi: PHAM_VI, khoa: id, du_lieu: { phieu: p, nguoi: String(nguoi ?? "").slice(0, 60), at: Date.now() }, cap_nhat: now })), { onConflict: "pham_vi,khoa" })).error,
  );
  return { saved: list.length };
}
