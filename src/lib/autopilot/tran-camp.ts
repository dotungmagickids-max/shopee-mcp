import { db } from "../supabase";

/**
 * Trần ngân sách riêng từng chiến dịch (anh Tùng duyệt 05/12/2026).
 *   - Autopilot không tăng quá trần (guardBudget ép, scale_up dừng và ghi lý do).
 *   - Lần quét thấy ngân sách trên Shopee vượt trần (Shopee "Đẩy nhanh" tự ×1,2, người sửa tay…) thì tự hạ về trần,
 *     ghi nhật ký nguồn rule:tran_camp.
 * Cột budget_max có từ migration 0049; chưa chạy migration thì coi như không có trần (đọc bằng select("*")).
 */

export const TRAN_SOURCE = "rule:tran_camp";

export function tranCua(c: Record<string, unknown> | null | undefined): number | null {
  const v = Number(c?.budget_max ?? 0);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export async function docTran(shopId: number, campaignId: number): Promise<number | null> {
  const { data } = await db().from("ads_campaigns").select("*").eq("shop_id", shopId).eq("campaign_id", campaignId).maybeSingle();
  return tranCua(data);
}

/** Đặt / bỏ trần (max = null) cho một chiến dịch. Chỉ ghi phần mềm mình, không gọi Shopee. */
export async function datTran(
  shopId: number,
  campaignId: number,
  max: number | null,
  ghiChu: string,
  boi: string
): Promise<{ campaign_id: number; ad_name: string | null; ngan_sach_hien_tai: number; tran_cu: number | null; tran_moi: number | null }> {
  const { data: c, error } = await db().from("ads_campaigns").select("*").eq("shop_id", shopId).eq("campaign_id", campaignId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!c) throw new Error(`Không thấy chiến dịch #${campaignId} của shop ${shopId}`);
  if (!("budget_max" in c)) throw new Error("Chưa chạy migration 0049 (cột budget_max): chưa đặt được trần");
  if (max != null && (!Number.isFinite(max) || max < 10_000)) throw new Error("Trần phải ≥ 10.000đ (hoặc để trống để bỏ trần)");
  const moi = max == null ? null : Math.round(max / 1000) * 1000;
  const note = moi == null ? null : `${ghiChu.trim().slice(0, 200) || "anh chốt"} (${boi})`.slice(0, 300);
  const { error: e } = await db()
    .from("ads_campaigns")
    .update({ budget_max: moi, budget_max_note: note, budget_max_at: new Date().toISOString() })
    .eq("shop_id", shopId)
    .eq("campaign_id", campaignId);
  if (e) throw new Error(e.message);
  return { campaign_id: campaignId, ad_name: c.ad_name ?? null, ngan_sach_hien_tai: Number(c.campaign_budget ?? 0), tran_cu: tranCua(c), tran_moi: moi };
}

/** Ghi lịch sử chiến dịch; cột nguon có từ migration 0049, chưa có thì ghi không kèm nguồn. */
export async function ghiLichSu(rows: Record<string, unknown>[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await db().from("ads_campaign_history").insert(rows);
  if (error && /nguon/.test(error.message)) {
    await db().from("ads_campaign_history").insert(rows.map(({ nguon: _n, ...r }) => r));
  }
}
