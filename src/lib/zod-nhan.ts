import { z } from "zod";

/**
 * Kiểu tham số "dễ tính" cho công cụ MCP (Hải 04/12/2026).
 * Khi phiên Claude giữ bản mô tả công cụ rỗng ({"type":"object"}), nó gửi mọi giá trị dạng chữ:
 * "92907330" thay vì 92907330, '{"a":1}' thay vì {"a":1}, "false" thay vì false. Trước đây máy chủ từ chối
 * ("expected number, received string") và phòng phải /clear mới chạy lại. Các kiểu dưới đây nhận cả hai dạng,
 * còn bản mô tả gửi cho client vẫn là number / boolean / object như cũ.
 */

/** Số: nhận 12 hoặc "12". */
export const so = () => z.coerce.number();

/** true/false: nhận true hoặc "true". */
export const dung = () =>
  z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());

const docJson = (v: unknown) => {
  if (typeof v !== "string") return v;
  const s = v.trim();
  if (!s.startsWith("{") && !s.startsWith("[")) return v;
  try {
    return JSON.parse(s);
  } catch {
    return v;
  }
};

/** Object khóa chữ: nhận {"a":1} hoặc chuỗi JSON '{"a":1}'. */
export const banGhi = () => z.preprocess(docJson, z.record(z.string(), z.unknown()));

/** Giá trị bất kỳ, chuỗi JSON object/mảng thì đọc ra. */
export const tuDo = () => z.preprocess(docJson, z.any());

/**
 * Bọc MỌI tham số của một công cụ (Hải 04/12/2026, sau lỗi mk_kho_ghi_doi "expected array, received string"):
 * giá trị dạng chữ mà kiểu gốc không nhận thì thử đọc như JSON ("5" → 5, "true" → true, '[{…}]' → mảng, '{…}' → object).
 * Chuỗi mà kiểu gốc đã nhận (vd mã đơn "261126…") giữ nguyên. Mô tả gửi client không đổi (kể cả trường bắt buộc).
 */
export function deTinh<T extends z.ZodType>(f: T): T {
  return z.preprocess((v) => {
    if (typeof v === "string" && !f.safeParse(v).success) {
      try {
        return JSON.parse(v);
      } catch {
        /* để kiểu gốc báo lỗi như cũ */
      }
    }
    return v;
  }, f) as unknown as T;
}

/** Bọc từng trường của inputSchema dạng { tên: kiểu zod }. inputSchema đã là z.object thì để nguyên. */
export function deTinhShape(shape: unknown): unknown {
  if (!shape || typeof shape !== "object" || typeof (shape as any).safeParse === "function") return shape;
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(shape as Record<string, unknown>)) {
    out[k] = f && typeof (f as any).safeParse === "function" ? deTinh(f as z.ZodType) : f;
  }
  return out;
}

/** Mọi công cụ đăng ký trên server này đều nhận tham số dạng chữ (gọi ngay sau new McpServer). */
export function nhanThamSoDangChu<S extends { registerTool: (...a: any[]) => any }>(server: S): S {
  const goc = server.registerTool.bind(server);
  (server as any).registerTool = (name: string, def: any, cb: any) =>
    goc(name, def && def.inputSchema ? { ...def, inputSchema: deTinhShape(def.inputSchema) } : def, cb);
  return server;
}
