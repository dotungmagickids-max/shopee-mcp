/**
 * Đọc phần XML có sẵn bên trong file Optitex: file rập (.PDS, gốc <STYLE>) và file sơ đồ cắt (.MRK, gốc <MARKER>).
 * Phần hình rập là dữ liệu nhị phân riêng của Optitex, không đọc; chỉ lấy số tổng hợp mà Optitex tự ghi kèm.
 * Đơn vị theo thẻ <UNITS LINEAR="cm" SQUARE="sq.m">.
 */

export interface RapOptitex {
  loai: "rap";
  ten: string | null;
  co_goc: string | null;
  co: { ten: string; dien_tich_m2: number | null }[];
  chi_tiet: { ten: string; vai: string | null; so_luong: number | null }[];
}

export interface SoDoOptitex {
  loai: "so_do";
  ten: string | null;
  mau_tu_ten: string | null;
  vai: string | null;
  dai_cm: number | null;
  kho_cm: number | null;
  hieu_suat_pct: number | null;
  dien_tich_m2: number | null;
  so_lop: number | null;
  ty_le: Record<string, number>;
  so_ao_mot_lop: number;
}

/** Lấy đoạn XML ASCII đầu tiên trong file nhị phân. */
export function xmlTrongFile(buf: Uint8Array): string | null {
  let s = "";
  for (const b of buf) s += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : b === 0x0a || b === 0x0d || b === 0x09 ? " " : "\u0000";
  const i = s.indexOf("<?xml");
  if (i < 0) return null;
  const goc = s.slice(i).match(/<(STYLE|MARKER)>/);
  if (!goc) return null;
  const dong = `</${goc[1]}>`;
  const j = s.indexOf(dong, i);
  return s.slice(i, j < 0 ? undefined : j + dong.length).replace(/\u0000+/g, " ");
}

const the = (x: string, t: string): string | null => {
  const m = x.match(new RegExp(`<${t}>([^<]*)</${t}>`));
  return m ? m[1].trim() : null;
};
const so = (v: string | null): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const tron = (n: number | null, k = 2) => (n == null ? null : Math.round(n * 10 ** k) / 10 ** k);

export function docRap(xml: string): RapOptitex {
  const bang = xml.match(/<SIZES_TABLE>([\s\S]*?)<\/SIZES_TABLE>/)?.[1] ?? "";
  const co = [...bang.matchAll(/<SIZE>([\s\S]*?)<\/SIZE>/g)].map((m) => ({ ten: the(m[1], "NAME") ?? "", dien_tich_m2: tron(so(the(m[1], "SUM_AREA")), 4) })).filter((c) => c.ten);
  const chiTiet = [...xml.matchAll(/<PIECE>([\s\S]*?)<\/PIECE>/g)].map((m) => ({
    ten: the(m[1], "NAME") ?? "",
    vai: the(m[1], "MATERIAL") || null,
    so_luong: so(the(m[1], "QUANTITY")),
  }));
  const daCo = new Set<string>();
  return {
    loai: "rap",
    ten: the(xml, "NAME"),
    co_goc: the(bang, "BASE_SIZE"),
    co,
    chi_tiet: chiTiet.filter((c) => c.ten && !daCo.has(c.ten) && daCo.add(c.ten)),
  };
}

export function docSoDo(xml: string, tenFile = ""): SoDoOptitex {
  const kieu = xml.match(/<STYLE>([\s\S]*)<\/STYLE>/)?.[1] ?? xml;
  const tyLe: Record<string, number> = {};
  for (const m of kieu.matchAll(/<SIZE>\s*<NAME>([^<]+)<\/NAME>\s*<NB_OF_SETS>(\d+)<\/NB_OF_SETS>/g)) {
    tyLe[m[1].trim()] = (tyLe[m[1].trim()] ?? 0) + Number(m[2]);
  }
  const ten = the(xml.replace(/<NEST>[\s\S]*?<\/NEST>/, "").replace(/<STYLE>[\s\S]*<\/STYLE>/, ""), "NAME");
  const goc = (tenFile || ten || "").replace(/\.[A-Za-z0-9]+$/, "");
  const mau = goc.includes("-") ? goc.slice(goc.lastIndexOf("-") + 1).trim() || null : null;
  return {
    loai: "so_do",
    ten,
    mau_tu_ten: mau,
    vai: the(kieu, "MATERIAL"),
    dai_cm: tron(so(the(xml, "LENGTH"))),
    kho_cm: tron(so(the(xml, "WIDTH"))),
    hieu_suat_pct: tron(so(the(xml, "EFFICIENCY"))),
    dien_tich_m2: tron(so(the(xml, "SUM_AREA")), 4),
    so_lop: so(the(xml, "NB_OF_PLIES")),
    ty_le: tyLe,
    so_ao_mot_lop: Object.values(tyLe).reduce((a, b) => a + b, 0),
  };
}

/** Đọc file Optitex theo phần mở rộng. Không có XML hoặc không phải Optitex thì trả null. */
export function docOptitex(buf: Uint8Array, tenFile: string): RapOptitex | SoDoOptitex | null {
  const xml = xmlTrongFile(buf);
  if (!xml) return null;
  if (/\.pds$/i.test(tenFile)) return docRap(xml);
  if (/\.mrk$/i.test(tenFile)) return docSoDo(xml, tenFile);
  const goc = xml.match(/<(STYLE|MARKER)>/)?.[1];
  return goc === "MARKER" ? docSoDo(xml, tenFile) : goc === "STYLE" ? docRap(xml) : null;
}
