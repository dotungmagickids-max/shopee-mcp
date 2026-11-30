/**
 * Tối ưu phương án cắt: từ số đặt màu × size và giới hạn bàn cắt → đề xuất các sơ đồ (tỉ lệ size) và số lớp từng màu.
 * Thuật toán thường, không dùng AI: cùng đầu vào luôn ra cùng kết quả.
 *
 * Cách giải:
 *  1. Liệt kê mọi tỉ lệ size vừa một sơ đồ (dài ước tính ≤ dài bàn − chừa hai đầu, hoặc ≤ số sp tối đa khi chưa có rập).
 *  2. Với 1 sơ đồ: thử từng tỉ lệ. Với 2 sơ đồ: ghép cặp, giải bình phương tối thiểu để lọc nhanh, giữ các cặp tốt nhất.
 *     Với 3–4 sơ đồ: nối thêm một tỉ lệ vào các bộ tốt nhất của bước trước.
 *  3. Làm tròn số lớp, dò quanh ±1 theo từng mục tiêu; giữ số lớp mỗi lượt trải trong [tối thiểu, tối đa].
 *  4. Trả 3 phương án: ít bàn nhất, cân bằng (đề xuất), sát đơn nhất.
 *
 * Mỗi bàn (chia sơ đồ, trải, cắt) mất khoảng 3 giờ thợ, nên thứ tự ưu tiên là (1) trong ngưỡng lệch (bắt buộc),
 * (2) ít bàn, (3) ít vải, (4) ít sơ đồ. Phương án cân bằng cho đổi một bàn lấy tối đa `trongSoLuot` cái lệch
 * (mặc định 10). Một sơ đồ trải được nhiều bàn: số bàn tự chia khi tổng lớp vượt số lớp tối đa.
 *
 * Dài sơ đồ ước tính = Σ(diện tích bộ rập size × số bộ) ÷ (khổ dùng được × hiệu suất giác tham chiếu). Đây là số ước,
 * Phương giác thật mới có dài chính xác.
 */

export type UuTien = "duoc_du" | "thuong" | "khong_du";
export type KieuPhuongAn = "it_ban" | "can_bang" | "sat_don";
export type DoDayVai = "day" | "mong";

export interface DauVaoCat {
  sizes: string[];
  mau: { ten: string; dat: Record<string, number> }[];
  /** Diện tích bộ rập vải chính một sản phẩm mỗi size (m²), từ file .PDS. */
  dienTichM2?: Record<string, number>;
  khoDungCm?: number;
  /** Hiệu suất giác tham chiếu, 0–1 (vd 0.846). */
  hieuSuat?: number;
  daiBanCm?: number;
  /** Chừa đầu bàn (cm). */
  chuaDauCm?: number;
  /** Chừa cuối bàn (cm); không ghi thì bằng chừa đầu bàn. */
  chuaCuoiCm?: number;
  /** Số sản phẩm tối đa trên một sơ đồ, dùng khi chưa có diện tích rập. */
  maxSpSoDo?: number;
  lopMin?: number;
  /** Số lớp tối đa một lượt trải; không ghi thì lấy theo độ dày vải. */
  lopMax?: number;
  doDayVai?: DoDayVai;
  /** Số lớp tối đa mặc định theo độ dày vải (cấu hình xưởng). */
  lopMaxTheoDoDay?: Record<DoDayVai, number>;
  /** Trải nhiều màu chung một bàn: các màu dùng chung sơ đồ, số lớp riêng từng màu. */
  tronMau?: boolean;
  /** Số sơ đồ tối đa (mỗi màu nếu không trải chung, cả lô nếu trải chung). */
  maxSoDo?: number;
  nguong?: { mauPct?: number; sizePct?: number; sizeToiThieu?: number };
  uuTien?: Record<string, UuTien>;
  /** Hao mỗi lớp ngoài dài sơ đồ (cm). */
  haoLopCm?: number;
  /** Đổi bàn lấy lệch: bớt 1 bàn được phép lệch thêm tối đa bấy nhiêu cái (phương án cân bằng). Mặc định 10. */
  trongSoLuot?: number;
  trongSoSoDo?: number;
  /** Giờ thợ cho một bàn (chia sơ đồ, trải, cắt); có phút/lớp thì là phần cố định mỗi bàn. Mặc định 3. */
  gioMoiBan?: number;
  phutMoiLop?: number;
  banMoiNgay?: number;
}

export interface SoDoCat {
  tyLe: Record<string, number>;
  soSp: number;
  daiM: number | null;
  lop: Record<string, number>;
  luotTrai: number;
}

export interface LechCat {
  mau: string;
  size: string | null;
  dat: number;
  cat: number;
  lech: number;
  choPhep: number;
}

export interface PhuongAnCat {
  kieu: KieuPhuongAn;
  soDo: SoDoCat[];
  cat: Record<string, Record<string, number>>;
  lech: LechCat[];
  vuotNguong: LechCat[];
  datNguong: boolean;
  soSoDo: number;
  soLuotTrai: number;
  /** Bàn vượt số bàn tối thiểu lý thuyết. */
  thuaBan: number;
  tongLech: number;
  metVai: Record<string, number> | null;
  gioCat: number;
  ngayCat: number | null;
}

export interface KetQuaToiUu {
  phuongAn: PhuongAnCat[];
  /** Số bàn tối thiểu lý thuyết = trần(số lớp cần ÷ số lớp tối đa), số lớp cần = trần(số đặt ÷ số sp tối đa một sơ đồ). */
  banToiThieu: number;
  giaDinh: string[];
  canhBao: string[];
  soTyLeThu: number;
  thoiGianMs: number;
}

interface CauHinh {
  S: number;
  sizes: string[];
  dai: (r: number[]) => number | null;
  daiToiDaM: number;
  lopMin: number;
  lopMax: number;
  tronMau: boolean;
  maxSoDo: number;
  mauPct: number;
  sizePct: number;
  sizeToiThieu: number;
  uu: UuTien[];
  haoM: number;
  wLuot: number;
  wSoDo: number;
  maxSp: number;
  /** Diện tích rập từng size (m²) và diện tích tối đa một sơ đồ đầy bàn; null khi chưa có rập. */
  dienTich: number[] | null;
  dtSoDoM2: number | null;
  gioMoiBan: number;
  phutMoiLop: number;
  banMoiNgay: number | null;
}

interface Mau { ten: string; dat: number[] }
/** Một ứng viên: các tỉ lệ (chỉ số trong danh sách tỉ lệ) và số lớp từng màu trên từng sơ đồ. */
interface UngVien { ids: number[]; L: number[][] }
interface DanhGia { vuot: number; lech: number; luot: number; soDo: number; met: number; hopLe: boolean }

const MUC = 1e6;

function diemTheoKieu(k: KieuPhuongAn, d: DanhGia, c: CauHinh): number {
  if (!d.hopLe) return Infinity;
  if (k === "it_ban") return d.vuot * MUC + d.luot * 1e5 + d.lech * 100 + d.met + d.soDo * 1e-3;
  if (k === "sat_don") return d.vuot * MUC + d.lech * 1e4 + d.luot * 100 + d.met + d.soDo * 1e-3;
  return d.vuot * MUC + (d.lech + c.wLuot * d.luot + c.wSoDo * d.soDo) * 100 + d.met + d.soDo * 1e-3;
}

const choPhepSize = (dat: number, c: CauHinh) => Math.max(Math.round((dat * c.sizePct) / 100), c.sizeToiThieu);
const choPhepMau = (tong: number, c: CauHinh) => Math.round((tong * c.mauPct) / 100);

function danhGia(nhom: Mau[], R: number[][], u: UngVien, c: CauHinh): DanhGia {
  let vuot = 0, lech = 0, luot = 0, met = 0, soDo = 0, hopLe = true;
  for (let i = 0; i < u.ids.length; i++) {
    const r = R[u.ids[i]];
    const daiM = c.dai(r) ?? 0;
    let tong = 0, dung = false;
    for (let m = 0; m < nhom.length; m++) {
      const l = u.L[m][i];
      if (l < 0) hopLe = false;
      if (l > 0) {
        dung = true;
        tong += l;
        met += l * (daiM + c.haoM);
        if (!c.tronMau) {
          const n = Math.ceil(l / c.lopMax);
          if (l < c.lopMin * n) hopLe = false;
          luot += n;
        }
      }
    }
    if (c.tronMau && tong > 0) {
      const n = Math.ceil(tong / c.lopMax);
      if (tong < c.lopMin * n) hopLe = false;
      luot += n;
    }
    if (dung) soDo++;
  }
  for (let m = 0; m < nhom.length; m++) {
    let tongDat = 0, tongCat = 0;
    for (let s = 0; s < c.S; s++) {
      let cat = 0;
      for (let i = 0; i < u.ids.length; i++) cat += R[u.ids[i]][s] * u.L[m][i];
      const dat = nhom[m].dat[s];
      const d = cat - dat;
      tongDat += dat;
      tongCat += cat;
      const uu = c.uu[s];
      if (uu === "khong_du" && d > 0) vuot += d;
      vuot += Math.max(0, Math.abs(d) - choPhepSize(dat, c));
      lech += d < 0 ? -d : uu === "duoc_du" ? d * 0.5 : d;
    }
    vuot += Math.max(0, Math.abs(tongCat - tongDat) - choPhepMau(tongDat, c));
  }
  return { vuot, lech, luot, soDo, met, hopLe };
}

/** Giải bình phương tối thiểu nhỏ G x = b (Gauss có chọn trụ). Trả null nếu suy biến. */
function giaiHe(G: number[][], b: number[]): number[] | null {
  const n = b.length;
  const A = G.map((h, i) => [...h, b[i]]);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > Math.abs(A[p][k])) p = i;
    if (Math.abs(A[p][k]) < 1e-9) return null;
    [A[k], A[p]] = [A[p], A[k]];
    for (let i = k + 1; i < n; i++) {
      const f = A[i][k] / A[k][k];
      for (let j = k; j <= n; j++) A[i][j] -= f * A[k][j];
    }
  }
  const x = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = A[i][n];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}

/** Lọc nhanh: số lớp liên tục và sai số bình phương của một bộ tỉ lệ. */
function locNhanh(nhom: Mau[], R: number[][], ids: number[], S: number): { x: number[][]; ss: number } | null {
  const K = ids.length;
  const G = Array.from({ length: K }, (_, i) => Array.from({ length: K }, (_, j) => {
    let t = 0;
    for (let s = 0; s < S; s++) t += R[ids[i]][s] * R[ids[j]][s];
    return t;
  }));
  const x: number[][] = [];
  let ss = 0;
  for (const m of nhom) {
    const b = ids.map((id) => { let t = 0; for (let s = 0; s < S; s++) t += R[id][s] * m.dat[s]; return t; });
    const v = giaiHe(G, b);
    if (!v) return null;
    for (let i = 0; i < K; i++) if (v[i] < -0.5) return null;
    const vv = v.map((t) => Math.max(0, t));
    for (let s = 0; s < S; s++) {
      let cat = 0;
      for (let i = 0; i < K; i++) cat += R[ids[i]][s] * vv[i];
      ss += (cat - m.dat[s]) ** 2;
    }
    x.push(vv);
  }
  return { x, ss };
}

/** Làm tròn số lớp rồi dò ±1, ±5 theo một mục tiêu. */
function lamTron(nhom: Mau[], R: number[][], ids: number[], x: number[][], c: CauHinh, kieu: KieuPhuongAn): { u: UngVien; d: DanhGia; f: number } {
  const chuan = (l: number) => {
    const n = Math.round(l);
    if (n <= 0) return 0;
    return !c.tronMau && n < c.lopMin ? (l < c.lopMin / 2 ? 0 : c.lopMin) : n;
  };
  const goc = x.map((h) => h.map(chuan));
  // Nhiều điểm xuất phát: số lớp làm tròn, và các bản ép bớt một bàn ở từng sơ đồ (hoặc mọi sơ đồ) để dò phương án ít bàn.
  const tongCot = (L: number[][], i: number) => L.reduce((t, h) => t + h[i], 0);
  const epBot = (L: number[][], ds: number[]) => {
    const M = L.map((h) => [...h]);
    for (const i of ds) {
      if (c.tronMau) {
        const T = tongCot(M, i), n = Math.ceil(T / c.lopMax);
        if (n < 1) continue;
        const cap = (n - 1) * c.lopMax;
        const k = T > 0 ? cap / T : 0;
        for (const h of M) h[i] = cap < c.lopMin ? 0 : Math.floor(h[i] * k);
      } else {
        for (const h of M) {
          const n = Math.ceil(h[i] / c.lopMax);
          if (n >= 1) h[i] = (n - 1) * c.lopMax < c.lopMin ? 0 : (n - 1) * c.lopMax;
        }
      }
    }
    return M;
  };
  const batDau = [goc, ...ids.map((_, i) => epBot(goc, [i]))];
  if (ids.length > 1) batDau.push(epBot(goc, ids.map((_, i) => i)));
  let tot: { u: UngVien; d: DanhGia; f: number } | null = null;
  for (const L of batDau) {
    const r = doQuanh(nhom, R, { ids, L }, c, kieu);
    if (!tot || r.f < tot.f - 1e-9) tot = r;
  }
  return tot!;
}

function doQuanh(nhom: Mau[], R: number[][], u: UngVien, c: CauHinh, kieu: KieuPhuongAn): { u: UngVien; d: DanhGia; f: number } {
  const ids = u.ids;
  let d = danhGia(nhom, R, u, c);
  let f = diemTheoKieu(kieu, d, c);
  const buoc = [1, -1, 5, -5];
  for (let vong = 0; vong < 80; vong++) {
    let tot: { m: number; i: number; v: number; d: DanhGia; f: number } | null = null;
    for (let m = 0; m < u.L.length; m++)
      for (let i = 0; i < ids.length; i++) {
        const cu = u.L[m][i];
        const thu = new Set<number>();
        for (const b of buoc) thu.add(cu + b);
        if (cu > 0) thu.add(0);
        // Bước về đúng bội số lớp tối đa (bớt phần lẻ làm phát sinh thêm một bàn).
        const T = c.tronMau ? u.L.reduce((t, h) => t + h[i], 0) : cu;
        const le = T % c.lopMax;
        if (le > 0 && cu - le >= 0) thu.add(cu - le);
        if (!c.tronMau && cu === 0) thu.add(c.lopMin);
        for (const v of thu) {
          if (v < 0 || (!c.tronMau && v > 0 && v < c.lopMin)) continue;
          u.L[m][i] = v;
          const dd = danhGia(nhom, R, u, c);
          const ff = diemTheoKieu(kieu, dd, c);
          if (ff < (tot ? tot.f : f) - 1e-9) tot = { m, i, v, d: dd, f: ff };
        }
        u.L[m][i] = cu;
      }
    if (!tot) break;
    u.L[tot.m][tot.i] = tot.v;
    d = tot.d;
    f = tot.f;
  }
  return { u: { ids: [...ids], L: u.L.map((h) => [...h]) }, d, f };
}

/** Liệt kê tỉ lệ size (số bộ mỗi size, tổng 1..maxSp) có dài sơ đồ ước tính vừa bàn. */
function lietKeTyLe(c: CauHinh, maxSp: number): number[][] {
  const out: number[][] = [];
  const r = new Array<number>(c.S).fill(0);
  const di = (s: number, con: number) => {
    if (s === c.S) {
      if (con < maxSp) out.push([...r]);
      return;
    }
    for (let v = 0; v <= con; v++) {
      r[s] = v;
      const d = c.dai(r);
      if (d != null && d > c.daiToiDaM + 1e-9) break;
      di(s + 1, con - v);
    }
    r[s] = 0;
  };
  di(0, maxSp);
  return out;
}

function giaiNhom(nhom: Mau[], R: number[][], c: CauHinh, hetGio: () => boolean): Map<KieuPhuongAn, { u: UngVien; d: DanhGia; f: number }> {
  const KIEU: KieuPhuongAn[] = ["it_ban", "can_bang", "sat_don"];
  const tot = new Map<KieuPhuongAn, { u: UngVien; d: DanhGia; f: number }>();
  const xet = (ids: number[], x: number[][]) => {
    for (const k of KIEU) {
      const r = lamTron(nhom, R, ids, x, c, k);
      const cu = tot.get(k);
      if (!cu || r.f < cu.f - 1e-9) tot.set(k, r);
    }
  };
  const GIU = 120, CHUM = 30;
  let tang: { ids: number[]; x: number[][]; ss: number }[] = [];
  // 1 sơ đồ
  for (let i = 0; i < R.length; i++) {
    const q = locNhanh(nhom, R, [i], c.S);
    if (q) tang.push({ ids: [i], ...q });
  }
  tang.sort((a, b) => a.ss - b.ss);
  for (const t of tang.slice(0, GIU)) xet(t.ids, t.x);
  const S = c.S;
  type Tang = { ids: number[]; x: number[][]; ss: number };
  const giuTot = (ds: Tang[], t: Tang, ng: { v: number }) => {
    ds.push(t);
    if (ds.length > GIU * 4) {
      ds.sort((p, q) => p.ss - q.ss);
      ds.length = GIU;
      ng.v = ds[ds.length - 1].ss;
    }
  };
  // 2 sơ đồ: ghép mỗi tỉ lệ "gốc" (tốt nhất khi đứng một mình, hoặc gần đầy sơ đồ) với mọi tỉ lệ, giải 2×2 dạng đóng.
  if (c.maxSoDo >= 2 && !hetGio()) {
    const dot = (p: number[], q: number[]) => { let t = 0; for (let k = 0; k < S; k++) t += p[k] * q[k]; return t; };
    const tong = R.map((r) => r.reduce((p, q) => p + q, 0));
    const maxTong = tong.reduce((p, q) => Math.max(p, q), 0);
    const RR = R.map((r) => dot(r, r));
    const Rb = R.map((r) => nhom.map((m) => dot(r, m.dat)));
    const dd = nhom.map((m) => dot(m.dat, m.dat));
    const goc = new Set<number>([...tang.slice(0, CHUM).map((t) => t.ids[0]), ...R.map((_, i) => i).filter((i) => tong[i] >= maxTong - 1)]);
    const moi: Tang[] = [];
    const ng = { v: Infinity };
    for (const i of goc) {
      if (hetGio()) break;
      for (let j = 0; j < R.length; j++) {
        if (j === i || (goc.has(j) && j < i)) continue;
        const g12 = dot(R[i], R[j]), det = RR[i] * RR[j] - g12 * g12;
        if (det < 1e-9) continue;
        let ss = 0, ok = true;
        const x: number[][] = [];
        for (let m = 0; m < nhom.length; m++) {
          const b1 = Rb[i][m], b2 = Rb[j][m];
          const x1 = (RR[j] * b1 - g12 * b2) / det, x2 = (RR[i] * b2 - g12 * b1) / det;
          if (x1 < -0.5 || x2 < -0.5) { ok = false; break; }
          ss += dd[m] - x1 * b1 - x2 * b2;
          x.push([Math.max(0, x1), Math.max(0, x2)]);
        }
        if (!ok || ss > ng.v) continue;
        giuTot(moi, { ids: [i, j], x, ss }, ng);
      }
    }
    moi.sort((p, q) => p.ss - q.ss);
    tang = moi.slice(0, GIU);
    for (const t of tang) {
      if (hetGio()) break;
      xet(t.ids, t.x);
    }
  }
  // 3–4 sơ đồ: nối thêm một tỉ lệ vào các bộ tốt nhất của bước trước.
  for (let K = 3; K <= c.maxSoDo && !hetGio(); K++) {
    const daCo = new Set<string>();
    const moi: Tang[] = [];
    const ng = { v: Infinity };
    for (const g of tang.slice(0, CHUM)) {
      if (hetGio()) break;
      for (let j = 0; j < R.length; j++) {
        if (g.ids.includes(j)) continue;
        const ids = [...g.ids, j].sort((p, q) => p - q);
        const khoa = ids.join(",");
        if (daCo.has(khoa)) continue;
        daCo.add(khoa);
        const q = locNhanh(nhom, R, ids, S);
        if (!q || q.ss > ng.v) continue;
        giuTot(moi, { ids, ...q }, ng);
      }
    }
    moi.sort((p, q) => p.ss - q.ss);
    tang = moi.slice(0, GIU);
    for (const t of tang) {
      if (hetGio()) break;
      xet(t.ids, t.x);
    }
  }
  return tot;
}

export function uocDaiSoDoM(tyLe: Record<string, number>, v: Pick<DauVaoCat, "dienTichM2" | "khoDungCm" | "hieuSuat">): number | null {
  if (!v.dienTichM2 || !v.khoDungCm || !v.hieuSuat) return null;
  let dt = 0;
  for (const [s, n] of Object.entries(tyLe)) {
    const a = v.dienTichM2[s];
    if (a == null) return null;
    dt += a * n;
  }
  return dt / ((v.khoDungCm / 100) * v.hieuSuat);
}

function cauHinh(v: DauVaoCat): { c: CauHinh; giaDinh: string[]; maxSp: number; daiToiDaM: number } {
  const giaDinh: string[] = [];
  const lay = <T>(x: T | undefined, md: T, ten: string): T => {
    if (x == null) { giaDinh.push(`${ten}: ${String(md)} (giả định)`); return md; }
    return x;
  };
  const daiBan = lay(v.daiBanCm, 670, "Dài bàn (cm)");
  const chua = lay(v.chuaDauCm, 5, "Chừa đầu bàn (cm)");
  const chuaCuoi = v.chuaCuoiCm ?? chua;
  const lopMin = lay(v.lopMin, 20, "Số lớp tối thiểu");
  const theoDoDay = v.lopMaxTheoDoDay ?? { day: 70, mong: 110 };
  const lopMax = v.lopMax ?? (v.doDayVai ? theoDoDay[v.doDayVai] : lay(undefined, theoDoDay.day, "Số lớp tối đa (chưa rõ vải dày hay mỏng, lấy theo vải dày)"));
  const tronMau = lay(v.tronMau, false, "Trải nhiều màu chung bàn");
  const ng = v.nguong ?? {};
  const mauPct = lay(ng.mauPct, 5, "Ngưỡng lệch mỗi màu (%)");
  const sizePct = lay(ng.sizePct, 10, "Ngưỡng lệch mỗi size (%)");
  const sizeToiThieu = lay(ng.sizeToiThieu, 5, "Ngưỡng lệch tối thiểu mỗi size (cái)");
  const haoLop = lay(v.haoLopCm, 0, "Hao mỗi lớp ngoài sơ đồ (cm)");
  const daiToiDaM = (daiBan - chua - chuaCuoi) / 100;
  const coRap = !!(v.dienTichM2 && v.khoDungCm && v.hieuSuat);
  const S = v.sizes.length;
  const dai = (r: number[]) => (coRap ? uocDaiSoDoM(Object.fromEntries(v.sizes.map((s, i) => [s, r[i]])), v) : null);
  let maxSp: number;
  if (coRap) {
    const nho = Math.min(...v.sizes.map((s) => v.dienTichM2![s]));
    maxSp = Math.floor((daiToiDaM * (v.khoDungCm! / 100) * v.hieuSuat!) / nho);
  } else {
    maxSp = lay(v.maxSpSoDo, 8, "Số sản phẩm tối đa một sơ đồ (chưa có rập)");
  }
  return {
    c: {
      S, sizes: v.sizes, dai, daiToiDaM, lopMin, lopMax, tronMau,
      maxSoDo: Math.min(4, Math.max(1, v.maxSoDo ?? 3)),
      mauPct, sizePct, sizeToiThieu,
      uu: v.sizes.map((s) => v.uuTien?.[s] ?? "thuong"),
      haoM: haoLop / 100,
      wLuot: lay(v.trongSoLuot, 10, "Đổi bàn lấy lệch: bớt 1 bàn được lệch thêm (cái)"),
      wSoDo: v.trongSoSoDo ?? 0,
      maxSp: 0,
      dienTich: coRap ? v.sizes.map((s) => v.dienTichM2![s]) : null,
      dtSoDoM2: coRap ? daiToiDaM * (v.khoDungCm! / 100) * v.hieuSuat! : null,
      gioMoiBan: lay(v.gioMoiBan, 3, "Giờ thợ mỗi bàn"),
      phutMoiLop: v.phutMoiLop ?? 0,
      banMoiNgay: v.banMoiNgay ?? null,
    },
    giaDinh, maxSp, daiToiDaM,
  };
}

function dungPhuongAn(kieu: KieuPhuongAn, nhoms: Mau[][], R: number[][], us: UngVien[], c: CauHinh, v: DauVaoCat): PhuongAnCat {
  const soDo: SoDoCat[] = [];
  const cat: Record<string, Record<string, number>> = {};
  const met: Record<string, number> = {};
  let coDai = true;
  nhoms.forEach((nhom, g) => {
    const u = us[g];
    u.ids.forEach((id, i) => {
      const r = R[id];
      const lop: Record<string, number> = {};
      let tong = 0, luot = 0;
      nhom.forEach((m, k) => {
        const l = u.L[k][i];
        if (l > 0) { lop[m.ten] = l; tong += l; if (!c.tronMau) luot += Math.ceil(l / c.lopMax); }
      });
      if (!tong) return;
      if (c.tronMau) luot = Math.ceil(tong / c.lopMax);
      const daiM = c.dai(r);
      if (daiM == null) coDai = false;
      for (const [ten, l] of Object.entries(lop)) met[ten] = (met[ten] ?? 0) + l * ((daiM ?? 0) + c.haoM);
      soDo.push({
        tyLe: Object.fromEntries(v.sizes.map((s, j) => [s, r[j]])),
        soSp: r.reduce((a, b) => a + b, 0),
        daiM: daiM == null ? null : Math.round(daiM * 100) / 100,
        lop, luotTrai: luot,
      });
    });
    nhom.forEach((m, k) => {
      cat[m.ten] = Object.fromEntries(v.sizes.map((s, j) => [s, u.ids.reduce((t, id, i) => t + R[id][j] * u.L[k][i], 0)]));
    });
  });
  const lech: LechCat[] = [];
  for (const m of v.mau) {
    let tDat = 0, tCat = 0;
    v.sizes.forEach((s) => {
      const dat = m.dat[s] ?? 0, ct = cat[m.ten]?.[s] ?? 0;
      tDat += dat; tCat += ct;
      lech.push({ mau: m.ten, size: s, dat, cat: ct, lech: ct - dat, choPhep: choPhepSize(dat, c) });
    });
    lech.push({ mau: m.ten, size: null, dat: tDat, cat: tCat, lech: tCat - tDat, choPhep: choPhepMau(tDat, c) });
  }
  const soLuot = soDo.reduce((t, s) => t + s.luotTrai, 0);
  const tongLop = soDo.reduce((t, s) => t + Object.values(s.lop).reduce((a, b) => a + b, 0), 0);
  const gioCat = Math.round((soLuot * c.gioMoiBan + (tongLop * c.phutMoiLop) / 60) * 10) / 10;
  const vuotNguong = lech.filter((l) => Math.abs(l.lech) > l.choPhep || (l.size != null && l.lech > 0 && c.uu[v.sizes.indexOf(l.size)] === "khong_du"));
  return {
    kieu, soDo, cat, lech, vuotNguong,
    datNguong: vuotNguong.length === 0,
    soSoDo: soDo.length,
    soLuotTrai: soLuot,
    thuaBan: Math.max(0, soLuot - banToiThieu(nhoms, c)),
    tongLech: lech.filter((l) => l.size != null).reduce((t, l) => t + Math.abs(l.lech), 0),
    metVai: coDai ? Object.fromEntries(Object.entries(met).map(([k, x]) => [k, Math.round(x * 10) / 10])) : null,
    gioCat,
    ngayCat: c.banMoiNgay ? Math.round((soLuot / c.banMoiNgay) * 10) / 10 : null,
  };
}

/**
 * Số bàn tối thiểu lý thuyết. Số lớp cần mỗi màu: có rập = trần(diện tích rập cả màu ÷ diện tích một sơ đồ dài
 * bằng bàn), chưa có rập = trần(số đặt ÷ số sp tối đa một sơ đồ). Mức này coi mọi sơ đồ đều đầy bàn, thực tế
 * thường phải hơn.
 */
function banToiThieu(nhoms: Mau[][], c: CauHinh): number {
  if (!c.maxSp && !c.dtSoDoM2) return 0;
  return nhoms.reduce((t, n) => {
    const lop = n.map((m) =>
      c.dienTich && c.dtSoDoM2
        ? Math.ceil(m.dat.reduce((a, d, i) => a + d * c.dienTich![i], 0) / c.dtSoDoM2 - 1e-9)
        : Math.ceil(m.dat.reduce((a, b) => a + b, 0) / c.maxSp));
    return t + (c.tronMau ? Math.ceil(lop.reduce((a, b) => a + b, 0) / c.lopMax) : lop.reduce((a, l) => a + Math.ceil(l / c.lopMax), 0));
  }, 0);
}

export function toiUuPhuongAnCat(v: DauVaoCat, gioiHanMs = 4000): KetQuaToiUu {
  const t0 = Date.now();
  const hetGio = () => Date.now() - t0 > gioiHanMs;
  const { c, giaDinh, maxSp } = cauHinh(v);
  c.maxSp = maxSp;
  const canhBao: string[] = [];
  const R = lietKeTyLe(c, maxSp);
  if (!R.length) canhBao.push("Không có tỉ lệ nào vừa bàn: kiểm lại dài bàn, khổ vải, diện tích rập.");
  const mau: Mau[] = v.mau.map((m) => ({ ten: m.ten, dat: v.sizes.map((s) => Math.max(0, Math.round(m.dat[s] ?? 0))) }));
  const nhoms = c.tronMau ? [mau] : mau.map((m) => [m]);
  const kq = nhoms.map((n) => giaiNhom(n, R, c, hetGio));
  if (hetGio()) canhBao.push("Hết thời gian tính, kết quả có thể chưa tốt nhất.");
  const KIEU: KieuPhuongAn[] = ["it_ban", "can_bang", "sat_don"];
  const phuongAn = KIEU.filter((k) => kq.every((m) => m.get(k))).map((k) => dungPhuongAn(k, nhoms, R, kq.map((m) => m.get(k)!.u), c, v));
  if (!c.dai(new Array(c.S).fill(1))) canhBao.push("Chưa có diện tích rập, khổ dùng được hoặc hiệu suất: chưa ước được dài sơ đồ và mét vải.");
  return { phuongAn, banToiThieu: banToiThieu(nhoms, c), giaDinh, canhBao, soTyLeThu: R.length, thoiGianMs: Date.now() - t0 };
}

/** Kiểm một phương án có sẵn (vd phương án trên Sheet) theo cùng ngưỡng. */
export function kiemPhuongAn(v: DauVaoCat, soDo: { mau: string; tyLe: Record<string, number>; lop: number }[]): PhuongAnCat {
  const { c, maxSp } = cauHinh(v);
  c.maxSp = maxSp;
  const R: number[][] = soDo.map((b) => v.sizes.map((s) => b.tyLe[s] ?? 0));
  const mau: Mau[] = v.mau.map((m) => ({ ten: m.ten, dat: v.sizes.map((s) => m.dat[s] ?? 0) }));
  const nhoms = mau.map((m) => [m]);
  const us = nhoms.map((n) => ({ ids: soDo.map((_, i) => i), L: [soDo.map((b) => (b.mau === n[0].ten ? b.lop : 0))] }));
  return dungPhuongAn("sat_don", nhoms, R, us, { ...c, tronMau: false }, v);
}
