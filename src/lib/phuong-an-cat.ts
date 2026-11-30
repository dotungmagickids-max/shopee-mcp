/**
 * Phương án cắt (Sprint 2): tính sản lượng từng bàn và độ lệch so với số đặt gốc, kiểm ngưỡng.
 * Hàm thuần, không gọi database, không gọi AI. Cách tính giống Google Sheet thử nghiệm "Phương án cắt và nhu cầu vải":
 *   - mỗi bàn: áo/sơ đồ = tổng tỉ lệ; số cắt size = tỉ lệ × số lớp;
 *   - lệch = cắt − đặt; ngưỡng mỗi size = max(đặt × lệch_size_pct, lệch_size_cai); mỗi màu ±lech_mau_pct;
 *   - màu hoặc size cắt mà phiếu không đặt: bắt buộc Magickids duyệt.
 * Thông số bàn cắt (số lớp, dài bàn…) chưa xác minh thì KHÔNG kiểm, chỉ ghi là chưa kiểm được.
 */

export interface BanCat {
  mau: string;
  /** Tên bàn, vd "A", "B". */
  ten: string;
  /** Tỉ lệ size trên sơ đồ: { "130": 2, "140": 0, … }. */
  tyLe: Record<string, number>;
  soLop: number;
  /** Chiều dài sơ đồ vải chính / vải phối (m); trống = chưa có sơ đồ. */
  daiChinh?: number | null;
  daiPhoi?: number | null;
}

/** Số đặt gốc một màu × size. */
export interface DongDat {
  mau: string;
  size: string;
  so: number;
}

/** Ngưỡng và giới hạn; null = chưa xác minh (không kiểm). */
export interface CauHinhCat {
  lechMauPct: number | null;
  lechSizePct: number | null;
  lechSizeCai: number | null;
  soLopToiDa: number | null;
  soLopToiThieu: number | null;
  banDai: number | null;
  chuaDau: number | null;
  /** Chừa cuối bàn (m); không có thì chỉ trừ chừa đầu bàn. */
  chuaCuoi?: number | null;
  soAoToiDa: number | null;
}

export interface KetQuaBan {
  mau: string;
  ten: string;
  aoSoDo: number;
  soLop: number;
  slBan: number;
  soCat: Record<string, number>;
  canhBao: string[];
}

export interface KetQuaMau {
  mau: string;
  dat: number;
  cat: number;
  lech: number;
  /** Lệch % so với đặt; null khi màu không có trong phiếu đặt. */
  lechPct: number | null;
  /** Theo size: đặt, cắt, lệch, ngưỡng cho phép, vượt hay không. */
  sizes: { size: string; dat: number; cat: number; lech: number; nguong: number | null; vuot: boolean; ngoaiPhieu: boolean }[];
  soSizeVuot: number;
  vuotMau: boolean;
  ngoaiPhieu: boolean;
  soBan: number;
  du: number;
  thieu: number;
  datNguong: boolean;
}

export interface KetQuaPhuongAn {
  ban: KetQuaBan[];
  mau: KetQuaMau[];
  tong: { dat: number; cat: number; lech: number; du: number; thieu: number; soBan: number };
  /** true khi mọi màu đều trong ngưỡng: quản lý xưởng tự chốt được. false: Magickids phải duyệt. */
  datNguong: boolean;
  /** Lý do phải Magickids duyệt (rỗng khi đạt ngưỡng). */
  lyDo: string[];
  /** Giới hạn chưa kiểm được vì thông số chưa xác minh. */
  chuaKiem: string[];
}

const soSize = (s: string) => (/^\d+(\.\d+)?$/.test(s) ? Number(s) : Number.POSITIVE_INFINITY);
const khoaMau = (m: string) => m.trim().toLowerCase();
const fmt = (n: number) => n.toLocaleString("vi-VN");

export function tinhPhuongAn(datGoc: DongDat[], ban: BanCat[], ch: CauHinhCat): KetQuaPhuongAn {
  const chuaKiem: string[] = [];
  if (ch.soLopToiDa == null) chuaKiem.push("số lớp tối đa");
  if (ch.soLopToiThieu == null) chuaKiem.push("số lớp tối thiểu");
  if (ch.banDai == null || ch.chuaDau == null) chuaKiem.push("chiều dài sơ đồ so với bàn cắt (thiếu phần chừa đầu bàn)");
  if (ch.soAoToiDa == null) chuaKiem.push("số áo tối đa trên sơ đồ");

  const kqBan: KetQuaBan[] = ban.map((b) => {
    const soCat: Record<string, number> = {};
    let ao = 0;
    for (const [s, t] of Object.entries(b.tyLe)) {
      const n = Math.max(0, Math.round(Number(t) || 0));
      ao += n;
      soCat[s] = n * b.soLop;
    }
    const canhBao: string[] = [];
    if (ch.soLopToiDa != null && b.soLop > ch.soLopToiDa) canhBao.push(`số lớp ${b.soLop} vượt tối đa ${ch.soLopToiDa}`);
    if (ch.soLopToiThieu != null && b.soLop < ch.soLopToiThieu) canhBao.push(`số lớp ${b.soLop} dưới tối thiểu ${ch.soLopToiThieu}`);
    if (ch.soAoToiDa != null && ao > ch.soAoToiDa) canhBao.push(`${ao} áo/sơ đồ vượt tối đa ${ch.soAoToiDa}`);
    if (ch.banDai != null && ch.chuaDau != null) {
      const dai = Math.round((ch.banDai - ch.chuaDau - (ch.chuaCuoi ?? 0)) * 100) / 100;
      if (b.daiChinh != null && b.daiChinh > dai) canhBao.push(`sơ đồ vải chính ${b.daiChinh} m dài hơn bàn (${dai} m)`);
      if (b.daiPhoi != null && b.daiPhoi > dai) canhBao.push(`sơ đồ vải phối ${b.daiPhoi} m dài hơn bàn (${dai} m)`);
    }
    if (ao === 0) canhBao.push("bàn không có áo nào");
    if (b.soLop <= 0) canhBao.push("số lớp phải lớn hơn 0");
    return { mau: b.mau.trim(), ten: b.ten.trim(), aoSoDo: ao, soLop: b.soLop, slBan: ao * b.soLop, soCat, canhBao };
  });

  const mauDs: string[] = [];
  for (const m of [...datGoc.map((d) => d.mau), ...kqBan.map((b) => b.mau)]) if (!mauDs.some((x) => khoaMau(x) === khoaMau(m))) mauDs.push(m.trim());

  const lyDo: string[] = [];
  const kqMau: KetQuaMau[] = mauDs.map((m) => {
    const datM = datGoc.filter((d) => khoaMau(d.mau) === khoaMau(m));
    const banM = kqBan.filter((b) => khoaMau(b.mau) === khoaMau(m));
    const sizeDs = [...new Set([...datM.map((d) => d.size.trim()), ...banM.flatMap((b) => Object.keys(b.soCat).filter((s) => b.soCat[s] > 0))])].sort(
      (a, b) => soSize(a) - soSize(b) || a.localeCompare(b, "vi")
    );
    const sizes = sizeDs.map((s) => {
      const dat = datM.filter((d) => d.size.trim() === s).reduce((a, d) => a + d.so, 0);
      const cat = banM.reduce((a, b) => a + (b.soCat[s] ?? 0), 0);
      const lech = cat - dat;
      const ngoaiPhieu = dat === 0 && cat > 0;
      const nguong = ch.lechSizePct == null && ch.lechSizeCai == null ? null : Math.max((dat * (ch.lechSizePct ?? 0)) / 100, ch.lechSizeCai ?? 0);
      return { size: s, dat, cat, lech, nguong, vuot: ngoaiPhieu || (nguong != null && Math.abs(lech) > nguong), ngoaiPhieu };
    });
    const dat = sizes.reduce((a, x) => a + x.dat, 0);
    const cat = sizes.reduce((a, x) => a + x.cat, 0);
    const lech = cat - dat;
    const lechPct = dat > 0 ? (lech * 100) / dat : null;
    const ngoaiPhieu = datM.length === 0 && cat > 0;
    const vuotMau = ngoaiPhieu || (ch.lechMauPct != null && lechPct != null && Math.abs(lechPct) > ch.lechMauPct);
    const soSizeVuot = sizes.filter((x) => x.vuot).length;
    const datNguong = !vuotMau && soSizeVuot === 0 && banM.length > 0;
    if (ngoaiPhieu) lyDo.push(`${m}: màu không có trong phiếu đặt`);
    else if (!banM.length) lyDo.push(`${m}: chưa có bàn cắt nào`);
    else {
      if (vuotMau) lyDo.push(`${m}: lệch tổng ${lech > 0 ? "+" : ""}${fmt(lech)} (${lechPct!.toFixed(1)}%) vượt ±${ch.lechMauPct}%`);
      for (const x of sizes.filter((y) => y.vuot)) {
        lyDo.push(
          x.ngoaiPhieu
            ? `${m} size ${x.size}: cắt ${fmt(x.cat)} nhưng phiếu không đặt`
            : `${m} size ${x.size}: lệch ${x.lech > 0 ? "+" : ""}${fmt(x.lech)} vượt ngưỡng ±${fmt(Math.round(x.nguong! * 10) / 10)}`
        );
      }
    }
    return {
      mau: m,
      dat,
      cat,
      lech,
      lechPct,
      sizes,
      soSizeVuot,
      vuotMau,
      ngoaiPhieu,
      soBan: banM.length,
      du: sizes.reduce((a, x) => a + Math.max(0, x.lech), 0),
      thieu: sizes.reduce((a, x) => a + Math.max(0, -x.lech), 0),
      datNguong,
    };
  });
  for (const b of kqBan) for (const c of b.canhBao) lyDo.push(`${b.mau} bàn ${b.ten}: ${c}`);

  const tong = {
    dat: kqMau.reduce((a, x) => a + x.dat, 0),
    cat: kqMau.reduce((a, x) => a + x.cat, 0),
    lech: 0,
    du: kqMau.reduce((a, x) => a + x.du, 0),
    thieu: kqMau.reduce((a, x) => a + x.thieu, 0),
    soBan: kqBan.length,
  };
  tong.lech = tong.cat - tong.dat;
  return { ban: kqBan, mau: kqMau, tong, datNguong: lyDo.length === 0 && kqBan.length > 0, lyDo, chuaKiem };
}

/** Số cắt dự kiến của phương án theo màu × size (để ghi mốc cat_du_kien / duyet_cat). */
export function soCatTheoO(kq: KetQuaPhuongAn): DongDat[] {
  return kq.mau.flatMap((m) => m.sizes.filter((s) => s.cat > 0).map((s) => ({ mau: m.mau, size: s.size, so: s.cat })));
}
