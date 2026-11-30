/**
 * Hồ sơ kỹ thuật theo mã hàng (bảng sx_ky_thuat, hàm mk_sx_ky_thuat_save ở migration 0064, repo sao lưu).
 * Kiểm và chuẩn hóa đầu vào từ trang /xuong: tên, link thư mục rập/tài liệu, vải chính/phối theo màu áo, định mức g/áo, ghi chú.
 */

export interface VaiTheoMauNhap {
  mau_ao: string;
  vai_chinh: string | null;
  vai_phoi: string | null;
  phoi_o: string | null;
  g_chinh: number | null;
  g_phoi: number | null;
}

class Sai extends Error {}
const chuTuy = (v: unknown, ten: string, max: number): string | null => {
  if (v == null || v === "") return null;
  if (typeof v !== "string") throw new Sai(`${ten} không hợp lệ`);
  const s = v.replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (s.length > max || /[\u0000-\u001f]/.test(s)) throw new Sai(`${ten} không hợp lệ`);
  return s;
};
const maVai = (v: unknown, ten: string): string | null => {
  const s = chuTuy(v, ten, 20);
  if (s == null) return null;
  const m = s.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(m)) throw new Sai(`${ten} không hợp lệ`);
  return m;
};
const gam = (v: unknown, ten: string): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 5000) throw new Sai(`${ten} không hợp lệ (g/áo)`);
  return Math.round(n * 10) / 10;
};

export function docKyThuat(v: unknown):
  | { ok: true; v: { ma_hang: string; ten: string | null; thu_muc_drive: string | null; vai_theo_mau: VaiTheoMauNhap[]; ghi_chu: string | null } }
  | { ok: false; error: string } {
  try {
    const b = (v ?? {}) as Record<string, unknown>;
    const ma = typeof b.ma_hang === "string" ? b.ma_hang.replace(/\s/g, "").toUpperCase() : "";
    if (!/^[A-Z]{2,4}[0-9]{5}$/.test(ma)) throw new Sai("Mã hàng không hợp lệ");
    const link = chuTuy(b.thu_muc_drive, "Link thư mục rập, tài liệu", 500);
    if (link && /^[a-z]+:/i.test(link) && !/^https:\/\//i.test(link)) throw new Sai("Link phải bắt đầu bằng https://");
    const ds = Array.isArray(b.vai_theo_mau) ? b.vai_theo_mau : [];
    if (ds.length > 20) throw new Sai("Tối đa 20 màu áo");
    const da = new Set<string>();
    const vai_theo_mau = ds
      .map((x, i) => {
        const d = (x ?? {}) as Record<string, unknown>;
        const mau = chuTuy(d.mau_ao, `Dòng ${i + 1}: màu áo`, 40);
        const r = {
          mau_ao: mau ?? "",
          vai_chinh: maVai(d.vai_chinh, `Dòng ${i + 1}: vải chính`),
          vai_phoi: maVai(d.vai_phoi, `Dòng ${i + 1}: vải phối`),
          phoi_o: chuTuy(d.phoi_o, `Dòng ${i + 1}: phối ở đâu`, 80),
          g_chinh: gam(d.g_chinh, `Dòng ${i + 1}: định mức vải chính`),
          g_phoi: gam(d.g_phoi, `Dòng ${i + 1}: định mức vải phối`),
        };
        return r;
      })
      .filter((r) => r.mau_ao || r.vai_chinh || r.vai_phoi || r.phoi_o || r.g_chinh || r.g_phoi);
    for (const [i, r] of vai_theo_mau.entries()) {
      if (!r.mau_ao) throw new Sai(`Dòng ${i + 1}: thiếu màu áo`);
      if (da.has(r.mau_ao.toLowerCase())) throw new Sai(`Màu áo "${r.mau_ao}" bị trùng`);
      da.add(r.mau_ao.toLowerCase());
    }
    return { ok: true, v: { ma_hang: ma, ten: chuTuy(b.ten, "Tên sản phẩm", 120), thu_muc_drive: link, vai_theo_mau, ghi_chu: chuTuy(b.ghi_chu, "Ghi chú", 1000) } };
  } catch (e) {
    if (e instanceof Sai) return { ok: false, error: e.message };
    throw e;
  }
}
