/**
 * Gợi ý phương án cắt cho một phiếu đặt: ghép thông số 3 cấp (xưởng → loại vải → mã → lô), số đặt, diện tích rập,
 * file sơ đồ cắt rồi gọi `toiUuPhuongAnCat`. Hàm thuần, không gọi database (phần đọc ở phuong-an-data.ts).
 */
import { toiUuPhuongAnCat, type DauVaoCat, type PhuongAnCat } from "./toi-uu-cat";
import type { DongDat } from "./phuong-an-cat";

export type CapCauHinh = "phieu" | "ma" | "vai" | "xuong" | "chung";
export interface DongCauHinhDu {
  pham_vi: string;
  khoa: string;
  gia_tri: number | string | null;
  trang_thai?: string | null;
  nguon?: string | null;
  nguoi_ghi?: string | null;
  sua_luc?: string | null;
}

/** Thông số sửa được trên trang (không có giá, không có ngưỡng lệch). */
export const THONG_SO_CAT = [
  { khoa: "so_lop_toi_da", ten: "Số lớp tối đa một lượt trải", donVi: "lớp", capThap: true },
  { khoa: "so_lop_toi_thieu", ten: "Số lớp tối thiểu", donVi: "lớp", capThap: true },
  { khoa: "tron_mau", ten: "Trải nhiều màu chung bàn (1 = được, 0 = không)", donVi: "", capThap: true },
  { khoa: "so_so_do_toi_da", ten: "Số sơ đồ tối đa", donVi: "sơ đồ", capThap: true },
  { khoa: "so_ao_toi_da_so_do", ten: "Số sản phẩm tối đa một sơ đồ (khi chưa có rập)", donVi: "cái", capThap: true },
  { khoa: "hieu_suat_giac_pct", ten: "Hiệu suất giác tham chiếu", donVi: "%", capThap: true },
  { khoa: "doi_ban_lay_lech", ten: "Đổi bàn lấy lệch: bớt 1 bàn được lệch thêm tối đa", donVi: "cái", capThap: true },
  { khoa: "gio_moi_ban", ten: "Giờ thợ mỗi bàn (chia sơ đồ, trải, cắt)", donVi: "giờ", capThap: false },
  { khoa: "phut_moi_lop", ten: "Phút trải thêm mỗi lớp", donVi: "phút", capThap: false },
  { khoa: "ban_moi_ngay", ten: "Số bàn cắt được một ngày", donVi: "bàn", capThap: false },
  { khoa: "ban_cat_dai", ten: "Dài bàn cắt", donVi: "m", capThap: false },
  { khoa: "ban_cat_chua_dau", ten: "Chừa đầu bàn", donVi: "m", capThap: false },
  { khoa: "ban_cat_chua_cuoi", ten: "Chừa cuối bàn", donVi: "m", capThap: false },
  { khoa: "so_lop_toi_da_vai_mong", ten: "Số lớp tối đa vải mỏng (tham khảo)", donVi: "lớp", capThap: false },
] as const;
export type KhoaCat = (typeof THONG_SO_CAT)[number]["khoa"];
/** Ngưỡng lệch: anh Tùng duyệt, chỉ đọc ở cấp xưởng / chung, không sửa trên trang. */
export const KHOA_NGUONG = ["lech_mau_pct", "lech_size_pct", "lech_size_cai"] as const;

function docNguong(rows: DongCauHinhDu[]): DauVaoCat["nguong"] {
  const lay = (k: string) => {
    const r = rows.find((x) => x.khoa === k && x.pham_vi.startsWith("xuong_") && x.gia_tri != null) ?? rows.find((x) => x.khoa === k && x.pham_vi === "chung" && x.gia_tri != null);
    return r ? Number(r.gia_tri) : undefined;
  };
  return { mauPct: lay("lech_mau_pct"), sizePct: lay("lech_size_pct"), sizeToiThieu: lay("lech_size_cai") };
}

export interface GiaTriCauHinh {
  khoa: KhoaCat;
  ten: string;
  donVi: string;
  giaTri: number | null;
  cap: CapCauHinh | null;
  phamVi: string | null;
  nguon: string | null;
  nguoi: string | null;
  suaLuc: string | null;
  /** Được đặt riêng ở cấp loại vải / mã / lô. */
  capThap: boolean;
}

export const phamViVai = (maVai: string) => `vai:${maVai.trim()}`;
export const phamViMa = (ma: string) => `ma:${ma.trim().toUpperCase()}`;
export const phamViPhieu = (id: number) => `phieu:${id}`;

/** Đọc một thông số theo thứ tự lô → mã → loại vải → xưởng → chung. */
export function giaiCauHinh(rows: DongCauHinhDu[], ctx: { phieuId: number; ma: string; vai: string | null; xuong?: string }): GiaTriCauHinh[] {
  const thu: [CapCauHinh, (pv: string) => boolean][] = [
    ["phieu", (pv) => pv === phamViPhieu(ctx.phieuId)],
    ["ma", (pv) => pv === phamViMa(ctx.ma)],
    ["vai", (pv) => ctx.vai != null && pv === phamViVai(ctx.vai)],
    ["xuong", (pv) => (ctx.xuong ? pv === ctx.xuong : pv.startsWith("xuong_"))],
    ["chung", (pv) => pv === "chung"],
  ];
  return THONG_SO_CAT.map((t) => {
    for (const [cap, khop] of thu) {
      const r = rows.find((x) => x.khoa === t.khoa && khop(x.pham_vi));
      if (r && r.gia_tri != null && r.gia_tri !== "") {
        return { khoa: t.khoa, ten: t.ten, donVi: t.donVi, giaTri: Number(r.gia_tri), cap, phamVi: r.pham_vi, nguon: r.nguon ?? null, nguoi: r.nguoi_ghi ?? null, suaLuc: r.sua_luc ?? null, capThap: t.capThap };
      }
    }
    return { khoa: t.khoa, ten: t.ten, donVi: t.donVi, giaTri: null, cap: null, phamVi: null, nguon: null, nguoi: null, suaLuc: null, capThap: t.capThap };
  });
}

const boDau = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();

export interface TepThongTin {
  loai: string;
  ten_file: string;
  ghi_luc: string;
  thong_tin: Record<string, unknown> | null;
}
export interface VaiDanhMuc { maVai: string; khoCm: number | null }

export interface NhomGoiY {
  /** Mã vải chính của nhóm; null = màu chưa khai báo vải trong hồ sơ kỹ thuật. */
  vai: string | null;
  maus: string[];
  thongSo: GiaTriCauHinh[];
  dauVao: {
    dienTich: { nguon: string } | null;
    khoDungCm: number | null;
    khoNguon: string | null;
    hieuSuat: number | null;
    hieuSuatNguon: string | null;
    tronMau: boolean;
  };
  phuongAn: PhuongAnCat[];
  banToiThieu: number;
  lopMax: number;
  giaDinh: string[];
  canhBao: string[];
  thoiGianMs: number;
}

export interface DuLieuGoiY {
  phieuId: number;
  ma: string;
  dat: DongDat[];
  cauHinh: DongCauHinhDu[];
  vaiTheoMau: { mauAo: string; vaiChinh: string | null }[];
  vai: VaiDanhMuc[];
  tep: TepThongTin[];
  /** Số sơ đồ tối đa người dùng chọn trên trang (đè cấu hình). */
  maxSoDo?: number;
}

const soSize = (s: string) => (/^\d+(\.\d+)?$/.test(s) ? Number(s) : Infinity);
const giaTri = (ts: GiaTriCauHinh[], k: KhoaCat) => ts.find((t) => t.khoa === k)?.giaTri ?? null;

/** Diện tích bộ rập theo size từ file .PDS mới nhất của mã (đủ mọi size của phiếu mới dùng). */
function dienTichTuRap(tep: TepThongTin[], sizes: string[]): { dt: Record<string, number>; nguon: string } | null {
  const ds = tep.filter((t) => t.loai === "rap" && t.thong_tin).sort((a, b) => (a.ghi_luc < b.ghi_luc ? 1 : -1));
  for (const t of ds) {
    const co = (t.thong_tin!.co as { ten: string; dien_tich_m2: number | null }[] | undefined) ?? [];
    const dt: Record<string, number> = {};
    for (const c of co) if (c.dien_tich_m2 != null && c.dien_tich_m2 > 0) dt[String(c.ten).trim()] = c.dien_tich_m2;
    if (sizes.every((s) => dt[s] != null)) return { dt, nguon: `File rập ${t.ten_file}` };
  }
  return null;
}

/** File sơ đồ .MRK mới nhất của mã, ưu tiên sơ đồ có tên màu thuộc nhóm. */
function soDoThamChieu(tep: TepThongTin[], maus: string[]): TepThongTin | null {
  const ds = tep.filter((t) => t.loai === "so_do" && t.thong_tin && t.thong_tin.kho_cm != null).sort((a, b) => (a.ghi_luc < b.ghi_luc ? 1 : -1));
  const theoMau = ds.find((t) => {
    const m = t.thong_tin!.mau_tu_ten;
    return typeof m === "string" && maus.some((x) => boDau(x).replace(/ /g, "").startsWith(boDau(m).replace(/ /g, "")));
  });
  return theoMau ?? ds[0] ?? null;
}

const CAP_TEN: Record<CapCauHinh, string> = { phieu: "lô này", ma: "mã này", vai: "loại vải", xuong: "xưởng", chung: "chung" };

export function goiYPhuongAn(d: DuLieuGoiY, gioiHanMs = 8000): { nhom: NhomGoiY[]; sizes: string[]; canhBao: string[] } {
  const t0 = Date.now();
  const sizes = [...new Set(d.dat.map((x) => x.size.trim()))].sort((a, b) => soSize(a) - soSize(b) || a.localeCompare(b, "vi"));
  const maus = [...new Set(d.dat.map((x) => x.mau.trim()))];
  const canhBao: string[] = [];
  // Nhóm màu theo vải chính: chỉ màu cùng vải mới trải chung bàn được.
  const vaiCua = (m: string) => d.vaiTheoMau.find((v) => boDau(v.mauAo) === boDau(m))?.vaiChinh?.trim() || null;
  const nhoms = new Map<string, { vai: string | null; maus: string[] }>();
  for (const m of maus) {
    const v = vaiCua(m);
    const k = v ?? "";
    if (!nhoms.has(k)) nhoms.set(k, { vai: v, maus: [] });
    nhoms.get(k)!.maus.push(m);
  }
  const chuaKhai = nhoms.get("")?.maus ?? [];
  if (chuaKhai.length) canhBao.push(`Màu chưa khai báo vải chính trong hồ sơ kỹ thuật: ${chuaKhai.join(", ")}. Các màu này không trải chung bàn trừ khi đặt "trải chung" ở cấp mã hoặc lô.`);

  const rap = dienTichTuRap(d.tep, sizes);
  if (!rap) canhBao.push("Chưa có file rập (.PDS) đủ diện tích các size của phiếu: dài sơ đồ chỉ giới hạn theo số sản phẩm một sơ đồ, chưa ra mét vải.");

  const ds = [...nhoms.values()];
  const nhom: NhomGoiY[] = ds.map((g, i) => {
    const ts = giaiCauHinh(d.cauHinh, { phieuId: d.phieuId, ma: d.ma, vai: g.vai });
    const tronTs = ts.find((t) => t.khoa === "tron_mau")!;
    // Màu chưa rõ vải: chỉ trải chung khi người lập đặt riêng ở cấp mã / lô.
    const tronMau = g.maus.length > 1 && tronTs.giaTri === 1 && (g.vai != null || tronTs.cap === "ma" || tronTs.cap === "phieu");
    const mrk = soDoThamChieu(d.tep, g.maus);
    const vaiDm = g.vai ? d.vai.find((v) => boDau(v.maVai) === boDau(g.vai!)) : undefined;
    // File .MRK là kết quả giác SAU khi có phương án, mỗi lần cắt một file: khổ lấy theo vải của lô (danh mục vải);
    // file sơ đồ lần cắt trước chỉ dùng tham khảo khi chưa có khổ vải.
    const khoMrk = mrk ? Number(mrk.thong_tin!.kho_cm) : null;
    const khoDungCm = vaiDm?.khoCm ?? khoMrk ?? null;
    const khoNguon = vaiDm?.khoCm != null ? `Danh mục vải ${g.vai}` : khoMrk != null ? `tạm theo file sơ đồ lần cắt trước ${mrk!.ten_file}` : null;
    const canhBaoNhom: string[] = [];
    if (vaiDm?.khoCm == null)
      canhBaoNhom.push(khoMrk != null
        ? `Chưa có khổ vải ${g.vai ?? "của nhóm này"} trong danh mục vải: đang tạm dùng khổ ${khoMrk} cm của lần cắt trước. Ghi khổ vải lô này để máy tính đúng.`
        : `Chưa có khổ vải ${g.vai ?? "của nhóm này"}: chưa ước được dài sơ đồ. Ghi khổ trong danh mục vải.`);
    // Hiệu suất giác: trung bình các file sơ đồ đã giác của mã (cùng bộ rập), dùng làm tham chiếu.
    const hsDs = d.tep.filter((t) => t.loai === "so_do" && t.thong_tin && t.thong_tin.hieu_suat_pct != null).map((t) => Number(t.thong_tin!.hieu_suat_pct));
    const hsMrk = hsDs.length ? Math.round((hsDs.reduce((a, b) => a + b, 0) / hsDs.length) * 10) / 10 : null;
    const hsTs = ts.find((t) => t.khoa === "hieu_suat_giac_pct")!;
    // Đặt riêng ở cấp lô / mã thì đè file sơ đồ; không thì ưu tiên số thật của file sơ đồ.
    const hsRieng = hsTs.giaTri != null && (hsTs.cap === "phieu" || hsTs.cap === "ma");
    const hieuSuat = hsRieng ? hsTs.giaTri : hsMrk ?? hsTs.giaTri;
    const hieuSuatNguon = hieuSuat == null ? null : hsRieng || hsMrk == null ? `Thông số ${CAP_TEN[hsTs.cap!]}` : `trung bình ${hsDs.length} file sơ đồ đã giác của mã`;
    const m = (cm: number | null) => (cm == null ? undefined : Math.round(cm * 10000) / 100);
    const chuaDau = giaTri(ts, "ban_cat_chua_dau");
    const chuaCuoi = giaTri(ts, "ban_cat_chua_cuoi");
    const v: DauVaoCat = {
      sizes,
      mau: g.maus.map((ten) => ({ ten, dat: Object.fromEntries(sizes.map((s) => [s, d.dat.filter((x) => x.mau.trim() === ten && x.size.trim() === s).reduce((a, x) => a + x.so, 0)])) })),
      dienTichM2: rap?.dt,
      khoDungCm: khoDungCm ?? undefined,
      hieuSuat: hieuSuat == null ? undefined : hieuSuat / 100,
      daiBanCm: m(giaTri(ts, "ban_cat_dai")),
      chuaDauCm: m(chuaDau),
      chuaCuoiCm: m(chuaCuoi),
      maxSpSoDo: giaTri(ts, "so_ao_toi_da_so_do") ?? undefined,
      lopMin: giaTri(ts, "so_lop_toi_thieu") ?? undefined,
      lopMax: giaTri(ts, "so_lop_toi_da") ?? undefined,
      tronMau,
      nguong: docNguong(d.cauHinh),
      maxSoDo: d.maxSoDo ?? giaTri(ts, "so_so_do_toi_da") ?? undefined,
      haoLopCm: m((chuaDau ?? 0) + (chuaCuoi ?? 0)),
      trongSoLuot: giaTri(ts, "doi_ban_lay_lech") ?? undefined,
      gioMoiBan: giaTri(ts, "gio_moi_ban") ?? undefined,
      phutMoiLop: giaTri(ts, "phut_moi_lop") ?? undefined,
      banMoiNgay: giaTri(ts, "ban_moi_ngay") ?? undefined,
    };
    const conLai = Math.max(1000, (gioiHanMs - (Date.now() - t0)) / (ds.length - i));
    const kq = toiUuPhuongAnCat(v, conLai);
    return {
      vai: g.vai, maus: g.maus, thongSo: ts,
      dauVao: { dienTich: rap ? { nguon: rap.nguon } : null, khoDungCm, khoNguon, hieuSuat, hieuSuatNguon, tronMau },
      phuongAn: kq.phuongAn,
      banToiThieu: kq.banToiThieu,
      lopMax: v.lopMax ?? 70,
      giaDinh: kq.giaDinh.filter((x) => !x.startsWith("Hao mỗi lớp")),
      canhBao: [...canhBaoNhom, ...kq.canhBao],
      thoiGianMs: kq.thoiGianMs,
    };
  });
  return { nhom, sizes, canhBao };
}

export interface BanGoiY {
  mau: string;
  ten: string;
  tyLe: Record<string, number>;
  soLop: number;
  daiChinh: number | null;
  daiPhoi: null;
}

/**
 * Đổi các sơ đồ của phương án gợi ý thành bàn cắt cho trang (mỗi màu trên mỗi bàn một dòng).
 * Sơ đồ trải nhiều bàn thì tách A1, A2… và chia đều số lớp từng màu. Dài sơ đồ là số ước, Phương giác thật thì sửa lại.
 */
export function banTuGoiY(ds: { maus: string[]; phuongAn: PhuongAnCat; lopMax: number; tronMau: boolean }[]): { ban: BanGoiY[]; ghiChu: string[] } {
  const ban: BanGoiY[] = [];
  const ghiChu: string[] = [];
  let thu = 0;
  for (const g of ds) {
    for (const s of g.phuongAn.soDo) {
      const ten = String.fromCharCode(65 + (thu++ % 26));
      const lop = Object.entries(s.lop).filter(([, l]) => l > 0);
      for (const [mau, l] of lop) {
        const n = g.tronMau ? Math.max(1, s.luotTrai) : Math.max(1, Math.ceil(l / g.lopMax));
        const co = Math.floor(l / n), du = l % n;
        for (let k = 0; k < n; k++) ban.push({ mau, ten: n > 1 ? `${ten}${k + 1}` : ten, tyLe: { ...s.tyLe }, soLop: co + (k < du ? 1 : 0), daiChinh: s.daiM, daiPhoi: null });
      }
      if (g.tronMau && lop.length > 1)
        ghiChu.push(`Sơ đồ ${ten} trải chung ${lop.map(([m, l]) => `${m} ${l}`).join(" + ")} lớp: ${s.luotTrai} bàn`);
    }
  }
  return { ban, ghiChu };
}
