/**
 * Nhu cầu vải của một phương án cắt (Sprint 3). Hàm thuần, không gọi database, không gọi AI.
 * Cách tính giống bảng "04 Nhu cầu vải" của Google Sheet thử nghiệm:
 *   - mỗi màu áo có vải chính và vải phối; nhu cầu cộng gộp theo mã vải;
 *   - mọi bàn dùng vải đó đều có chiều dài sơ đồ, và vải có khổ + định lượng → tính theo sơ đồ:
 *       mét = (dài + hao phí đầu bàn mỗi lớp) × số lớp; kg = mét × khổ/100 × định lượng/1000;
 *   - thiếu thì dùng định mức ước tính g/cái × số áo (ghi rõ là ước tính);
 *   - kg cần = kg dùng × (1 + dự phòng); trừ tồn; làm tròn lên nguyên cây theo kg/cây trung bình;
 *   - vải dư dự kiến = kg mua nguyên cây + tồn − kg dùng (tính ngay khi lập phương án).
 * Số chưa có (null) KHÔNG coi là 0: dòng thiếu số thì ghi "chưa đủ dữ liệu".
 */

export interface BanVai {
  mau: string;
  /** Số áo của bàn (tỉ lệ × số lớp). */
  slBan: number;
  soLop: number;
  daiChinh?: number | null;
  daiPhoi?: number | null;
}

export interface VaiTheoMau {
  mauAo: string;
  vaiChinh: string | null;
  vaiPhoi: string | null;
  /** Định mức ước tính gam/áo; null = chưa có. */
  gChinh: number | null;
  gPhoi: number | null;
}

export interface Vai {
  maVai: string;
  khoCm: number | null;
  dinhLuong: number | null;
  kgCayTb: number | null;
  giaKg: number | null;
  tonKg: number | null;
}

export interface CauHinhVai {
  /** Dự phòng khi đặt vải, % (vd 3). null = 0 (không cộng dự phòng) nhưng ghi chưa xác minh. */
  duPhongPct: number | null;
  /** Hao phí đầu bàn mỗi lớp (m). null = chưa có, tính theo sơ đồ không cộng hao phí. */
  haoPhiDauBan: number | null;
}

export interface DongNhuCau {
  maVai: string;
  /** Các màu áo dùng vải này, vd "Xanh than (chính), Trắng (phối)". */
  dung: string;
  met: number | null;
  kgSoDo: number | null;
  kgUocTinh: number | null;
  kgDung: number | null;
  cach: "so_do" | "uoc_tinh" | "chua_du";
  kgCan: number | null;
  tonKg: number;
  kgCanMua: number | null;
  kgCayTb: number | null;
  soCay: number | null;
  kgNguyenCay: number | null;
  /** Vải dư dự kiến sau cắt (kg); null khi chưa đủ dữ liệu. */
  du: number | null;
  giaKg: number | null;
  tien: number | null;
  ghiChu: string[];
}

export interface KetQuaNhuCau {
  dong: DongNhuCau[];
  /** Màu áo chưa khai báo vải chính. */
  thieuKhaiBao: string[];
  tongTien: number | null;
  chuaXacMinh: string[];
}

const km = (s: string) => s.trim().toLowerCase();

export function tinhNhuCauVai(ban: BanVai[], vaiTheoMau: VaiTheoMau[], vai: Vai[], ch: CauHinhVai): KetQuaNhuCau {
  const thieuKhaiBao: string[] = [];
  const chuaXacMinh: string[] = [];
  if (ch.duPhongPct == null) chuaXacMinh.push("dự phòng khi đặt vải");
  if (ch.haoPhiDauBan == null) chuaXacMinh.push("hao phí đầu bàn mỗi lớp");
  // Mỗi (mã vải): danh sách phần dùng (bàn × vai trò chính/phối).
  const dung = new Map<string, { ban: BanVai; vaiTro: "chinh" | "phoi"; g: number | null; mauAo: string }[]>();
  for (const b of ban) {
    const v = vaiTheoMau.find((x) => km(x.mauAo) === km(b.mau));
    if (!v || !v.vaiChinh) {
      if (!thieuKhaiBao.includes(b.mau)) thieuKhaiBao.push(b.mau);
      continue;
    }
    for (const [ma, vaiTro, g] of [[v.vaiChinh, "chinh", v.gChinh], [v.vaiPhoi, "phoi", v.gPhoi]] as const) {
      if (!ma) continue;
      const k = ma.trim().toUpperCase();
      if (!dung.has(k)) dung.set(k, []);
      dung.get(k)!.push({ ban: b, vaiTro, g, mauAo: v.mauAo });
    }
  }
  const dong: DongNhuCau[] = [...dung].map(([maVai, ds]) => {
    const tt = vai.find((x) => x.maVai.toUpperCase() === maVai);
    const ghiChu: string[] = [];
    if (!tt) ghiChu.push("mã vải chưa có trong danh mục");
    const coDai = ds.every((d) => (d.vaiTro === "chinh" ? d.ban.daiChinh : d.ban.daiPhoi) != null);
    const met = coDai
      ? ds.reduce((a, d) => a + ((d.vaiTro === "chinh" ? d.ban.daiChinh : d.ban.daiPhoi)! + (ch.haoPhiDauBan ?? 0)) * d.ban.soLop, 0)
      : null;
    const kgSoDo = met != null && tt?.khoCm != null && tt?.dinhLuong != null ? (met * tt.khoCm * tt.dinhLuong) / 100 / 1000 : null;
    const kgUocTinh = ds.every((d) => d.g != null) ? ds.reduce((a, d) => a + (d.ban.slBan * d.g!) / 1000, 0) : null;
    if (met != null && kgSoDo == null) ghiChu.push("có sơ đồ nhưng thiếu khổ hoặc định lượng vải");
    if (kgSoDo == null && kgUocTinh == null) ghiChu.push("thiếu định mức g/áo");
    const kgDung = kgSoDo ?? kgUocTinh;
    const cach = kgSoDo != null ? "so_do" : kgUocTinh != null ? "uoc_tinh" : "chua_du";
    const kgCan = kgDung == null ? null : kgDung * (1 + (ch.duPhongPct ?? 0) / 100);
    const tonKg = tt?.tonKg ?? 0;
    const kgCanMua = kgCan == null ? null : Math.max(0, kgCan - tonKg);
    const kgCayTb = tt?.kgCayTb ?? null;
    if (kgCayTb == null) ghiChu.push("thiếu kg/cây trung bình");
    const soCay = kgCanMua == null || !kgCayTb ? null : Math.ceil(kgCanMua / kgCayTb - 1e-9);
    const kgNguyenCay = soCay == null || kgCayTb == null ? null : soCay * kgCayTb;
    const du = kgNguyenCay == null || kgDung == null ? null : kgNguyenCay + tonKg - kgDung;
    const giaKg = tt?.giaKg ?? null;
    const tien = kgNguyenCay == null || giaKg == null ? null : kgNguyenCay * giaKg;
    const tenDung = [...new Set(ds.map((d) => `${d.mauAo} (${d.vaiTro === "chinh" ? "chính" : "phối"})`))].join(", ");
    return { maVai, dung: tenDung, met, kgSoDo, kgUocTinh, kgDung, cach, kgCan, tonKg, kgCanMua, kgCayTb, soCay, kgNguyenCay, du, giaKg, tien, ghiChu };
  });
  const tongTien = dong.length && dong.every((d) => d.tien != null) ? dong.reduce((a, d) => a + (d.tien ?? 0), 0) : null;
  return { dong, thieuKhaiBao, tongTien, chuaXacMinh };
}
