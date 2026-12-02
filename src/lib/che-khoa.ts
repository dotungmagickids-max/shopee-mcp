/**
 * Che khóa bí mật lọt vào kết quả trả cho phòng AI (02/12/2026: khóa Claude dán nhầm vào CSKH_AI_MODEL
 * hiện ra ở ô cham.model của mk_doc_phan_mem). Lưới an toàn chung: mọi chữ trả ra đều qua đây.
 */
const MAU_KHOA = /\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{30,}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,})/g;

export const cheKhoa = (s: string): string => s.replace(MAU_KHOA, "[đã che khóa]");

/** Trông giống khóa bí mật chứ không phải tên model (vd "claude-opus-5-5", "deepseek-chat"). */
export const giongKhoa = (s: string): boolean => cheKhoa(s) !== s || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/.test(s);
