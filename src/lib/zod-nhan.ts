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
