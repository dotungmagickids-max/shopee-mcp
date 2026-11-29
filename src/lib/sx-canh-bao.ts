import { esc, sendAlertOnce } from "./autopilot/telegram";
import { db } from "./supabase";

/**
 * Cảnh báo sản xuất (Sprint 5). Danh sách tính bằng SQL thường (`mk_sx_canh_bao`, không AI).
 * Cảnh báo cho anh: một tin gộp mỗi ngày vào Telegram (đi qua hàng chờ để Minh Anh chuyển Zalo riêng anh).
 * Cảnh báo cho xưởng: chỉ hiện trên trang /xuong; CHƯA tự gửi nhóm Zalo xưởng (chủ shop chưa cho báo xưởng).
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

/** Tin gộp cho anh (HTML Telegram). null khi không có cảnh báo nào cho anh. */
export function tinCanhBao(ds: CanhBao[], homNay: string): string | null {
  const cua = ds.filter((c) => c.doi_tuong === "anh");
  if (!cua.length) return null;
  const nhom = new Map<string, CanhBao[]>();
  for (const c of cua) nhom.set(c.loai, [...(nhom.get(c.loai) ?? []), c]);
  const thu = (l: string) => (cua.find((c) => c.loai === l && c.muc === "cao") ? 0 : 1);
  const dong = [...nhom].sort((a, b) => thu(a[0]) - thu(b[0])).flatMap(([loai, cs]) => [
    `\n<b>${esc(TEN_LOAI[loai] ?? loai)} (${cs.length})</b>`,
    ...cs.slice(0, 8).map((c) => `${c.muc === "cao" ? "🔴" : "•"} ${esc(c.noi_dung)}`),
    ...(cs.length > 8 ? [`… và ${cs.length - 8} việc nữa (xem trang /xuong, tab Lệnh SX)`] : []),
  ]);
  return [`<b>Sản xuất: ${cua.length} việc cần xử lý (${homNay.split("-").reverse().join("/")})</b>`, ...dong].join("\n");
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
  return { anh: ds.filter((c) => c.doi_tuong === "anh").length, xuong: ds.filter((c) => c.doi_tuong === "xuong").length, daGui };
}
