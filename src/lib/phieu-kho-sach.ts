/**
 * Làm sạch phiếu xưởng gửi kho do AI đọc từ ảnh (anh Tùng 30/11/2026). Hàm thuần, không gọi AI, để test được.
 */
const gon = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const chiSo = (v: unknown) => gon(v, 12).replace(/[^\d]/g, "").replace(/^0+(?=\d)/, "").slice(0, 7);
const ngayIso = (v: unknown) => {
  const s = gon(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : "";
};

export interface PhieuKhoDoc {
  ngay: string;
  soPhieu: string;
  dong: { ma: string; lo: string; mau: string; size: string; so: number }[];
  ghiChu: string;
}

const loGon = (v: unknown) => {
  const s = gon(v, 30);
  const m = /^(?:l\s*ô|lo|l)\s*\.?\s*(\d{1,3})$/i.exec(s);
  return m ? `L${Number(m[1])}` : s;
};

/** Làm sạch phiếu AI trả về: mã viết hoa liền, lô dạng L1, size chỉ số, bỏ dòng không có số; gộp dòng trùng. */
export function lamSachPhieuKho(r: { ngay: string; so_phieu: string; ghi_chu: string; dong: Array<{ ma_hang: string; lo: string; mau: string; size: string; so: string }> }): PhieuKhoDoc {
  const m = new Map<string, { ma: string; lo: string; mau: string; size: string; so: number }>();
  for (const d of r.dong.slice(0, 300)) {
    const so = Number(chiSo(d.so));
    const ma = gon(d.ma_hang, 30).toUpperCase().replace(/\s+/g, "");
    const size = gon(d.size, 12).replace(/[^\dA-Za-z]/g, "").replace(/^SIZE/i, "");
    const mau = gon(d.mau, 30);
    if (!so || !ma || !size || !mau) continue;
    const lo = loGon(d.lo);
    const k = `${ma}|${lo}|${mau.toLowerCase()}|${size}`;
    const cu = m.get(k);
    if (cu) cu.so += so;
    else m.set(k, { ma, lo, mau, size, so });
  }
  return { ngay: ngayIso(r.ngay), soPhieu: gon(r.so_phieu, 40), dong: [...m.values()], ghiChu: gon(r.ghi_chu, 400) };
}
