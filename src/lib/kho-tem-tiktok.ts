import { tiktokCall } from "./tiktok/client";

const msg = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 200);

/**
 * Tem vận đơn TikTok (file PDF khổ A6) cho trang kho in (anh Tùng 08/12/2026: nút in ở cuối hàng TikTok trong Soát đơn).
 * Chỉ đọc: đọc đơn lấy mã kiện, rồi GET shipping_documents lấy đường dẫn file, máy chủ tải file và trả về. Không đổi trạng thái đơn.
 * File có tên, địa chỉ khách: chỉ trả cho trang kho để in, máy chủ không lưu.
 */
export async function tiktokLabels(ids: string[]): Promise<{ files: Array<{ id: string; pdf: string }>; failed: Array<{ id: string; reason: string }> }> {
  const failed: Array<{ id: string; reason: string }> = [];
  const pkg = new Map<string, string>();
  try {
    const r = await tiktokCall({ path: "/order/202309/orders", method: "GET", query: { ids: ids.join(",") } });
    for (const o of (r.result as any)?.data?.orders ?? []) {
      const p = o?.packages?.[0]?.id ?? (o?.line_items ?? []).find((l: any) => l?.package_id)?.package_id;
      if (p) pkg.set(String(o.id), String(p));
    }
  } catch (err) {
    return { files: [], failed: ids.map((id) => ({ id, reason: `Chưa đọc được đơn TikTok: ${msg(err)}` })) };
  }
  const got = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      const p = pkg.get(id);
      if (!p) return void failed.push({ id, reason: "TikTok chưa có kiện hàng cho đơn này (đơn chưa sắp xếp vận chuyển, hoặc không phải đơn TikTok)" });
      try {
        const d = await tiktokCall({ path: `/fulfillment/202309/packages/${p}/shipping_documents`, method: "GET", query: { document_type: "SHIPPING_LABEL", document_size: "A6" } });
        const url = String((d.result as any)?.data?.doc_url ?? "");
        if (!/^https:\/\//.test(url)) throw new Error("TikTok không trả đường dẫn file tem");
        const res = await fetch(url);
        if (!res.ok) throw new Error(`tải file tem HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.subarray(0, 4).toString("latin1") !== "%PDF") throw new Error("TikTok không trả file PDF");
        got.set(id, buf.toString("base64"));
      } catch (err) {
        failed.push({ id, reason: `Chưa lấy được tem TikTok: ${msg(err)}` });
      }
    }),
  );
  return { files: ids.filter((id) => got.has(id)).map((id) => ({ id, pdf: got.get(id)! })), failed };
}
