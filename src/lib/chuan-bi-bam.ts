import { normSku } from "./autopilot/pancake";
import { chuanBiDon, type CbdDon, type CbdLuot } from "./chuan-bi-don";
import { arrangeAllowed, shopeeArrange, type Failed } from "./kho";
import { vnDay } from "./kho-doc";
import { cached, dayWrite } from "./kho-store";
import { db } from "./supabase";

/**
 * Nút "Chuẩn bị đơn" ở Soát đơn (anh Tùng 25/12/2026: kho tự chuẩn bị đơn). LỆNH GHI THẬT lên Shopee (ship_order), không hoàn lại được.
 * Khóa: máy chủ phải đặt KHO_CHUAN_BI=1; người bấm phải đăng nhập tài khoản riêng (mã chung không bấm được);
 * chỉ nhận đơn chính máy chủ vừa lọc là đi được, không tin danh sách trang gửi lên.
 */

/** Danh sách máy lọc cũ hơn mức này thì không cho bấm: tồn và trạng thái đơn có thể đã đổi. */
export const HAN_LOC_MS = 10 * 60_000;
export const TOI_DA_MOI_LAN = 25;
/** Đang có người bấm cùng đơn: giữ chỗ tối đa 3 phút (máy chủ chạy tối đa 60 giây), sau đó cho bấm lại. */
const GIU_CHO_MS = 3 * 60_000;

/** Giờ Việt Nam. Hỏa tốc chỉ chuẩn bị từ 8h (phiếu quy trình, bước 1). */
const gioVn = (now: number) => new Date(now + 7 * 3600_000).getUTCHours();

/** Chọn đơn được phép chuẩn bị trong các mã người dùng bấm. Hàm thuần. */
export function chonDuocBam(luot: CbdLuot, ma: string[], now: number): { lam: CbdDon[]; khong: Failed[] } {
  const lam: CbdDon[] = [];
  const khong: Failed[] = [];
  if (now - luot.at > HAN_LOC_MS) return { lam, khong: ma.map((id) => ({ id, reason: "Danh sách lọc đã quá 10 phút, lọc lại rồi bấm" })) };
  const duoc = new Map([...luot.nhom.hoaToc, ...luot.nhom.shopee].filter((d) => d.kenh === "Shopee").map((d) => [normSku(d.id), d]));
  const giu = new Map([...luot.nhom.choChi, ...luot.nhom.giu].map((d) => [normSku(d.id), d.lyDo]));
  for (const id of new Set(ma.map(normSku))) {
    const d = duoc.get(id);
    if (!d) khong.push({ id, reason: giu.has(id) ? `Máy không cho đi: ${giu.get(id)}` : "Không còn trong danh sách đi được" });
    else if (d.hang === "Hỏa tốc" && gioVn(now) < 8) khong.push({ id, reason: "Hỏa tốc chỉ chuẩn bị từ 8h" });
    else lam.push(d);
  }
  return { lam, khong };
}

const vungBam = (ngay: string) => `chuan-bi-bam:${ngay}`;

/** Giữ chỗ từng đơn để hai người bấm cùng lúc không gửi hai lệnh. Trả các mã giữ được. */
async function giuCho(ngay: string, ma: string[], nguoi: string, now: number): Promise<Set<string>> {
  const cu = new Date(now - GIU_CHO_MS).toISOString();
  const xoa = await db().from("kho_ghi_chu").delete().eq("pham_vi", vungBam(ngay)).in("khoa", ma).neq("du_lieu->>kq", "xong").lt("cap_nhat", cu);
  if (xoa.error) throw new Error(`kho_ghi_chu: ${xoa.error.message}`);
  const { data, error } = await db()
    .from("kho_ghi_chu")
    .upsert(ma.map((khoa) => ({ pham_vi: vungBam(ngay), khoa, du_lieu: { nguoi, luc: now, kq: "dang" }, cap_nhat: new Date(now).toISOString() })), { onConflict: "pham_vi,khoa", ignoreDuplicates: true })
    .select("khoa");
  if (error) throw new Error(`kho_ghi_chu: ${error.message}`);
  return new Set((data ?? []).map((r: { khoa: string }) => r.khoa));
}

export interface KetQuaBam {
  done: string[];
  failed: Failed[];
  /** Đơn đã chuẩn bị trên Shopee nhưng chưa đưa được lên Soát đơn: trang phải báo để đưa tay. */
  loiSoat: string;
}

export async function chuanBiBam(ma: string[], cach: "pickup" | "dropoff", nguoi: string | null, now = Date.now()): Promise<KetQuaBam> {
  if (!nguoi) throw new Error("Nút này cần đăng nhập tài khoản riêng để ghi ai bấm. Vào Cài đặt, đăng nhập bằng tên của mình.");
  if (!arrangeAllowed()) throw new Error("Nút chuẩn bị đơn chưa được mở khóa trên máy chủ (chờ anh Tùng bật).");
  if (!ma.length || ma.length > TOI_DA_MOI_LAN) throw new Error(`Mỗi lần 1 đến ${TOI_DA_MOI_LAN} đơn`);
  const luot = await cached("chuanbi", HAN_LOC_MS, () => chuanBiDon(), (v) => !v.loi.length);
  if (luot.loi.length) throw new Error(`Chưa đọc đủ dữ liệu nên không chuẩn bị đơn: ${luot.loi[0]}`);
  const { lam, khong } = chonDuocBam(luot, ma, now);
  const failed = [...khong];
  const done: string[] = [];
  if (!lam.length) return { done, failed, loiSoat: "" };

  const ngay = vnDay(now);
  const duoc = await giuCho(ngay, lam.map((d) => d.id), nguoi, now);
  for (const d of lam) if (!duoc.has(d.id)) failed.push({ id: d.id, reason: "Đơn này vừa có người bấm chuẩn bị, tải lại để xem" });
  const theoShop = new Map<string, string[]>();
  for (const d of lam) if (duoc.has(d.id)) theoShop.set(d.shop, [...(theoShop.get(d.shop) ?? []), d.id]);
  for (const [shop, ids] of theoShop) {
    try {
      const r = await shopeeArrange(shop, ids, cach);
      done.push(...r.done);
      failed.push(...r.failed);
    } catch (e) {
      failed.push(...ids.map((id) => ({ id, reason: e instanceof Error ? e.message : String(e) })));
    }
  }

  // Đơn lỗi giữ dòng ghi lý do (sau 3 phút bấm lại được); đơn xong khóa hẳn trong ngày.
  const loi = new Map(failed.map((f) => [f.id, f.reason]));
  const ghi = [...duoc].map((khoa) => ({ pham_vi: vungBam(ngay), khoa, du_lieu: { nguoi, luc: now, cach, kq: done.includes(khoa) ? "xong" : "loi", lyDo: loi.get(khoa) ?? "" }, cap_nhat: new Date().toISOString() }));
  await db().from("kho_ghi_chu").upsert(ghi).then(undefined, () => undefined);
  let loiSoat = "";
  if (done.length) {
    try {
      await dayWrite(ngay, { add: done, nguon: "nut-chuan-bi" });
    } catch (e) {
      loiSoat = e instanceof Error ? e.message : String(e);
    }
  }
  return { done, failed, loiSoat };
}
