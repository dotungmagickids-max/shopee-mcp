import { esc, sendAlertOnce } from "./autopilot/telegram";
import { db } from "./supabase";

/**
 * Cảnh báo sản xuất (Sprint 5). Danh sách tính bằng SQL thường (`mk_sx_canh_bao`, không AI).
 * Chia người nhận theo LOẠI (chủ shop chốt 30/11/2026); mọi tin đi qua hàng chờ Minh Anh:
 *   - chủ shop: chi tiết lô trễ hẹn, phương án chờ Magickids duyệt, lệch xưởng giao / kho đếm (LOAI_ANH),
 *     kèm MỘT dòng tổng hợp phần còn lại;
 *   - quản lý sản xuất xưởng: vải trễ, gia công trễ, phương án chờ giác / chốt, mốc lịch quá hẹn, đã duyệt chưa đặt vải
 *     (LOAI_XUONG). Lịch nhắn của phòng vận hành đọc `mk_sx_canh_bao` và lọc theo các loại này.
 */

export interface CanhBao {
  khoa: string;
  muc: "cao" | "vua" | "thap";
  doi_tuong: "anh" | "xuong";
  loai: string;
  phieu_dat_id: number | null;
  ma_hang: string | null;
  noi_dung: string;
}

const TEN_LOAI: Record<string, string> = {
  lo_tre: "Lô trễ hẹn trả",
  vai_tre: "Vải trễ hẹn về",
  gia_cong_tre: "Gia công quá hẹn",
  pa_cho_duyet: "Phương án chờ Magickids duyệt",
  pa_cho_chot: "Phương án chờ giác / chốt",
  lech_giao_nhan: "Lệch xưởng giao và kho đếm",
  lich_tre: "Mốc lịch quá hẹn",
  chua_dat_vai: "Đã duyệt phương án, chưa đặt vải",
};

/** Loại gửi chi tiết cho chủ shop; loại khác (LOAI_XUONG và loại mới chưa phân) chỉ vào dòng tổng hợp. */
export const LOAI_ANH: ReadonlySet<string> = new Set(["lo_tre", "pa_cho_duyet", "lech_giao_nhan"]);
export const LOAI_XUONG: ReadonlySet<string> = new Set(["vai_tre", "gia_cong_tre", "pa_cho_chot", "lich_tre", "chua_dat_vai"]);

/** Tin gộp cho anh (HTML Telegram): chi tiết loại của anh + một dòng tổng hợp phần xưởng xử lý. null khi không có gì. */
export function tinCanhBao(ds: CanhBao[], homNay: string): string | null {
  const cua = ds.filter((c) => LOAI_ANH.has(c.loai));
  const xuong = ds.filter((c) => !LOAI_ANH.has(c.loai));
  if (!cua.length && !xuong.length) return null;
  const nhom = new Map<string, CanhBao[]>();
  for (const c of cua) nhom.set(c.loai, [...(nhom.get(c.loai) ?? []), c]);
  const thu = (l: string) => (cua.find((c) => c.loai === l && c.muc === "cao") ? 0 : 1);
  const dong = [...nhom].sort((a, b) => thu(a[0]) - thu(b[0])).flatMap(([loai, cs]) => [
    `\n<b>${esc(TEN_LOAI[loai] ?? loai)} (${cs.length})</b>`,
    ...cs.slice(0, 8).map((c) => `${c.muc === "cao" ? "🔴" : "•"} ${esc(c.noi_dung)}`),
    ...(cs.length > 8 ? [`… và ${cs.length - 8} việc nữa (xem trang /xuong, tab Lệnh SX)`] : []),
  ]);
  const demX = new Map<string, number>();
  for (const c of xuong) demX.set(c.loai, (demX.get(c.loai) ?? 0) + 1);
  const tongHop = xuong.length
    ? [`\n<i>Xưởng đang xử lý ${xuong.length} việc: ${[...demX].map(([l, n]) => `${esc((TEN_LOAI[l] ?? l).toLowerCase())} ${n}`).join(", ")}.</i>`]
    : [];
  return [`<b>Sản xuất: ${cua.length} việc cần anh xử lý (${homNay.split("-").reverse().join("/")})</b>`, ...dong, ...tongHop].join("\n");
}

export async function docCanhBao(): Promise<CanhBao[]> {
  const { data, error } = await db().rpc("mk_sx_canh_bao", { p_agent: "job_canh_bao" });
  if (error) throw new Error(error.message);
  return (data ?? []) as CanhBao[];
}

/** Job hằng ngày: gửi một tin gộp cảnh báo cho anh (không lặp trong ngày). */
export async function canhBaoJob(homNay: string): Promise<{ anh: number; xuong: number; daGui: boolean }> {
  const ds = await docCanhBao();
  const tin = tinCanhBao(ds, homNay);
  const daGui = tin ? await sendAlertOnce(`sx-canh-bao:${homNay}`, tin, 20 * 60) : false;
  return { anh: ds.filter((c) => LOAI_ANH.has(c.loai)).length, xuong: ds.filter((c) => !LOAI_ANH.has(c.loai)).length, daGui };
}
