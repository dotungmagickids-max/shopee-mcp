import { productCatalog } from "./kho";
import { cached, nhapEntry } from "./kho-store";
import { dongBoNhapXuong, ghiNhapHoan } from "./so-kho";

/**
 * Cộng hàng nhập vào sổ kho ngay lúc ghi (anh Tùng chốt 30/11/2026): kho bấm Nhập kho hàng hoàn, hoặc phiếu hàng về xưởng
 * được kho xác nhận (ký nhận, thường báo trên nhóm Zalo rồi ghi vào phần mềm Xưởng). Tác vụ đêm vẫn chạy lại để bù.
 * Lỗi ở đây không làm hỏng việc lưu chính: chỉ ghi nhật ký.
 */
export async function maHopLe(): Promise<(sku: string) => boolean> {
  const cat = await cached("danhmuc2", 6 * 3600_000, productCatalog, (v) => v.codes.length > 0);
  const valid = new Set<string>([...cat.codes, ...cat.pairs.map((p) => p[1])]);
  return (sku) => valid.has(sku);
}

export async function soKhoSauNhapHoan(rows: unknown): Promise<void> {
  try {
    const list = (Array.isArray(rows) ? rows.slice(0, 500) : []).map((v) => nhapEntry(v)).filter((e): e is NonNullable<typeof e> => !!e);
    if (!list.length) return;
    await ghiNhapHoan(await maHopLe(), list);
  } catch (err) {
    console.error("[so-kho] ghi nhập hoàn lỗi:", err instanceof Error ? err.message : err);
  }
}

export async function soKhoSauHangVe(): Promise<void> {
  try {
    await dongBoNhapXuong(await maHopLe());
  } catch (err) {
    console.error("[so-kho] đồng bộ nhập xưởng lỗi:", err instanceof Error ? err.message : err);
  }
}
