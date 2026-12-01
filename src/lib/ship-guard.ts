/**
 * Chặn "chuẩn bị hàng" Shopee (logistics.ship_order / batch_ship_order / mass_ship_order) khi đơn chưa sẵn sàng ở kho.
 *
 * Vì sao: 1/12/2026 một phiên AI gọi ship_order cho các đơn Shopee đặt trước mà trên Pancake POS còn "Chờ hàng" (11),
 * kho chưa có hàng. Lệnh ship_order không hoàn tác được. Anh Tùng chốt: chặn ngay trong phần mềm.
 *
 * Luật: chỉ chuẩn bị đơn khi đơn trên Pancake ở "Đã xác nhận" (status = 1). Mọi trường hợp khác, kể cả tra Pancake lỗi
 * hay không thấy đơn, đều từ chối (fail closed) và KHÔNG gọi Shopee. Lệnh nhiều đơn: một đơn sai là từ chối cả lệnh.
 *
 * Khớp đơn: đơn Shopee đồng bộ về Pancake có `id` chính là mã đơn Shopee (order_sn), `system_id` là số đơn Pancake
 * (xem kho.ts shapeOrder / orderCodes). Pancake tìm gần đúng, nên chỉ nhận đơn có `id` khớp nguyên mã.
 */

/** Pancake POS: mã trạng thái đơn → tên hiện trên Pancake. */
export const PANCAKE_STATUS: Record<number, string> = {
  0: "Mới",
  1: "Đã xác nhận",
  2: "Đã gửi hàng",
  3: "Đã nhận",
  4: "Đang hoàn",
  5: "Đã hoàn",
  6: "Đã hủy",
  7: "Đã xóa",
  8: "Đang đóng hàng",
  9: "Chờ chuyển hàng",
  11: "Chờ hàng",
  12: "Chờ in",
  13: "Đã in",
  15: "Hoàn một phần",
  16: "Đã thu tiền",
  20: "Đã đặt hàng",
};

/** Trạng thái duy nhất được phép chuẩn bị hàng. */
export const PANCAKE_DA_XAC_NHAN = 1;

export const SHIP_ENDPOINTS = new Set(["logistics.ship_order", "logistics.batch_ship_order", "logistics.mass_ship_order"]);

export const isShipEndpoint = (endpoint: string): boolean => SHIP_ENDPOINTS.has(endpoint);

const RULE = "chỉ chuẩn bị đơn khi Pancake ở Đã xác nhận";

export interface ShipCheck {
  order_sn: string;
  package_number?: string;
  /** Mã trạng thái Pancake; null = không tra được. */
  pancake_status: number | null;
  pancake_status_name: string | null;
  ok: boolean;
  /** Lý do từ chối (trống khi ok). */
  reason: string;
}

export interface ShipGuardDeps {
  /** Đơn Pancake thô tìm theo mã (kho.ts searchPancakeOrders). */
  searchPancake: (orderSn: string) => Promise<any[]>;
  /** mass_ship_order: package_number → order_sn (Shopee order.get_package_detail). */
  packagesToOrders?: (packageNumbers: string[]) => Promise<Map<string, string>>;
}

export interface ShipGuardResult {
  allowed: boolean;
  checks: ShipCheck[];
  /** Thông báo tiếng Việt khi từ chối. */
  message: string;
}

const norm = (v: unknown) => String(v ?? "").replace(/\s+/g, "").toUpperCase();

const statusName = (s: number | null) => (s == null ? null : (PANCAKE_STATUS[s] ?? `Mã ${s}`));

/** Chọn đơn Pancake khớp nguyên order_sn. Nhiều đơn khớp thì không chọn (không đoán). */
export function matchPancakeOrder(orders: any[], orderSn: string): { order: any } | { error: string } {
  const want = norm(orderSn);
  const hits = (orders ?? []).filter((o) => want && norm(o?.id) === want);
  if (!hits.length) return { error: "không thấy đơn trên Pancake" };
  if (hits.length > 1) return { error: `Pancake có ${hits.length} đơn cùng mã, không xác định được đơn nào` };
  return { order: hits[0] };
}

/** Kiểm một đơn: chỉ ok khi Pancake ở Đã xác nhận. Lỗi tra Pancake → không ok. */
export async function checkOne(orderSn: string, deps: ShipGuardDeps): Promise<ShipCheck> {
  const sn = String(orderSn ?? "").trim();
  if (!sn) return { order_sn: "", pancake_status: null, pancake_status_name: null, ok: false, reason: "thiếu order_sn" };
  let orders: any[];
  try {
    orders = await deps.searchPancake(sn);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { order_sn: sn, pancake_status: null, pancake_status_name: null, ok: false, reason: `không tra được Pancake (${msg.slice(0, 200)})` };
  }
  const m = matchPancakeOrder(orders, sn);
  if ("error" in m) return { order_sn: sn, pancake_status: null, pancake_status_name: null, ok: false, reason: m.error };
  const raw = m.order?.status;
  const status = raw == null || raw === "" || !Number.isFinite(Number(raw)) ? null : Number(raw);
  if (status == null) return { order_sn: sn, pancake_status: null, pancake_status_name: null, ok: false, reason: "đơn Pancake không có trạng thái" };
  const ok = status === PANCAKE_DA_XAC_NHAN;
  return { order_sn: sn, pancake_status: status, pancake_status_name: statusName(status), ok, reason: ok ? "" : `Pancake đang ở ${status} (${statusName(status)})` };
}

/** Các order_sn (hoặc package_number với mass_ship_order) trong tham số lệnh. */
export function shipTargets(endpoint: string, params: Record<string, unknown>): { orderSns: string[] } | { packages: string[] } | { error: string } {
  if (endpoint === "logistics.ship_order") {
    const sn = String(params?.order_sn ?? "").trim();
    return sn ? { orderSns: [sn] } : { error: "thiếu order_sn" };
  }
  if (endpoint === "logistics.batch_ship_order") {
    const list = Array.isArray(params?.order_list) ? (params.order_list as any[]) : [];
    const sns = list.map((o) => String(o?.order_sn ?? "").trim());
    if (!sns.length) return { error: "order_list trống" };
    if (sns.some((s) => !s)) return { error: "có dòng trong order_list thiếu order_sn" };
    return { orderSns: sns };
  }
  if (endpoint === "logistics.mass_ship_order") {
    const list = Array.isArray(params?.package_list) ? (params.package_list as any[]) : [];
    const pk = list.map((p) => String(p?.package_number ?? "").trim());
    if (!pk.length) return { error: "package_list trống" };
    if (pk.some((s) => !s)) return { error: "có dòng trong package_list thiếu package_number" };
    return { packages: pk };
  }
  return { error: `không phải lệnh chuẩn bị hàng: ${endpoint}` };
}

function refuseMessage(endpoint: string, checks: ShipCheck[], extra?: string): string {
  const bad = checks.filter((c) => !c.ok);
  const lines = bad.map((c) => {
    const st = c.pancake_status == null ? "trạng thái Pancake: không rõ" : `trạng thái Pancake: ${c.pancake_status} (${c.pancake_status_name})`;
    const who = c.package_number ? `${c.order_sn || "?"} (kiện ${c.package_number})` : c.order_sn || "?";
    return `- ${who}: ${st}; ${c.reason}`;
  });
  return [
    `Từ chối ${endpoint}: KHÔNG gọi Shopee. Lý do: ${RULE}.`,
    extra ?? "",
    bad.length ? `Đơn không đạt (${bad.length}/${checks.length}):` : "",
    ...lines,
    checks.length > 1 ? "Lệnh nhiều đơn: một đơn không đạt là từ chối cả lệnh. Bỏ các đơn trên rồi gọi lại." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Kiểm toàn bộ lệnh chuẩn bị hàng. Trả allowed=false là không được gọi Shopee. */
export async function guardShip(endpoint: string, params: Record<string, unknown>, deps: ShipGuardDeps): Promise<ShipGuardResult> {
  const t = shipTargets(endpoint, params);
  if ("error" in t) return { allowed: false, checks: [], message: refuseMessage(endpoint, [], `Tham số: ${t.error}.`) };

  let pairs: { order_sn: string; package_number?: string }[];
  if ("packages" in t) {
    let map: Map<string, string>;
    try {
      if (!deps.packagesToOrders) throw new Error("chưa có cách đổi package_number ra order_sn");
      map = await deps.packagesToOrders(t.packages);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const checks = t.packages.map((p) => ({ order_sn: "", package_number: p, pancake_status: null, pancake_status_name: null, ok: false, reason: `không tra được order_sn của kiện (${msg.slice(0, 200)})` }));
      return { allowed: false, checks, message: refuseMessage(endpoint, checks) };
    }
    pairs = t.packages.map((p) => ({ order_sn: map.get(p) ?? "", package_number: p }));
  } else pairs = t.orderSns.map((sn) => ({ order_sn: sn }));

  const checks: ShipCheck[] = [];
  const cache = new Map<string, Promise<ShipCheck>>();
  for (const p of pairs) {
    if (!p.order_sn) {
      checks.push({ order_sn: "", package_number: p.package_number, pancake_status: null, pancake_status_name: null, ok: false, reason: "không tìm được order_sn của kiện" });
      continue;
    }
    if (!cache.has(p.order_sn)) cache.set(p.order_sn, checkOne(p.order_sn, deps));
    const c = await cache.get(p.order_sn)!;
    checks.push(p.package_number ? { ...c, package_number: p.package_number } : c);
  }
  const allowed = checks.length > 0 && checks.every((c) => c.ok);
  return { allowed, checks, message: allowed ? "" : refuseMessage(endpoint, checks) };
}

export interface ShipLogRow {
  endpoint: string;
  shop_id: number | null;
  order_sn: string | null;
  package_number: string | null;
  pancake_status: number | null;
  pancake_status_name: string | null;
  /** refused = bị chặn, không gọi Shopee; shopee_ok / shopee_error = đã cho qua, kết quả từ Shopee. */
  result: "refused" | "shopee_ok" | "shopee_error";
  reason: string | null;
  api_key_id: string | null;
  client: string | null;
}

/** Mỗi đơn một dòng nhật ký. */
export function logRows(
  endpoint: string,
  shopId: number | null,
  checks: ShipCheck[],
  result: ShipLogRow["result"],
  who: { apiKeyId: string | null; client: string | null },
  reason?: string | null
): ShipLogRow[] {
  const base = { endpoint, shop_id: shopId, api_key_id: who.apiKeyId, client: who.client, result };
  if (!checks.length) return [{ ...base, order_sn: null, package_number: null, pancake_status: null, pancake_status_name: null, reason: (reason ?? "").slice(0, 1000) || null }];
  return checks.map((c) => ({
    ...base,
    order_sn: c.order_sn || null,
    package_number: c.package_number ?? null,
    pancake_status: c.pancake_status,
    pancake_status_name: c.pancake_status_name,
    reason: (reason ?? c.reason ?? "").slice(0, 1000) || null,
  }));
}

/** Ghi nhật ký; lỗi ghi không làm hỏng lệnh (chỉ cảnh báo). */
export async function writeShipLog(rows: ShipLogRow[], insert: (rows: ShipLogRow[]) => Promise<{ error: { message: string } | null }>): Promise<void> {
  try {
    const { error } = await insert(rows);
    if (error) console.warn(`ship_order_log: ghi nhật ký lỗi: ${error.message}`);
  } catch (err) {
    console.warn(`ship_order_log: ghi nhật ký lỗi: ${err instanceof Error ? err.message : String(err)}`);
  }
}
