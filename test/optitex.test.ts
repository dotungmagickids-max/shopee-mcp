/** Đọc phần XML trong file Optitex (.PDS rập, .MRK sơ đồ cắt). Số liệu giả, dựng theo cấu trúc file Optitex. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { docOptitex } from "../src/lib/optitex";

const nhiPhan = (xml: string) => {
  const dau = Uint8Array.from([0xdc, 0x54, 0xef, 0x12, 0x15, 0x00, 0x00, 0x00, 0x8e]);
  const giua = new TextEncoder().encode(xml);
  const duoi = Uint8Array.from([0x00, 0x9f, 0xe2, 0x01, 0x45]);
  const b = new Uint8Array(dau.length + giua.length + duoi.length);
  b.set(dau);
  b.set(giua, dau.length);
  b.set(duoi, dau.length + giua.length);
  return b;
};

const RAP = `<?xml version="1.0" standalone="no"?>
<STYLE><OPTITEX>15.3</OPTITEX><UNITS LINEAR="cm" SQUARE="sq.m" /><NAME>MA 26001</NAME><SIZES>2</SIZES>
<SIZES_TABLE><SIZE><NAME>130</NAME><SUM_AREA>0.9012</SUM_AREA></SIZE><SIZE><NAME>140</NAME><SUM_AREA>1.0034</SUM_AREA></SIZE><BASE_SIZE>130</BASE_SIZE></SIZES_TABLE>
<PIECE><NAME>THAN TRUOC</NAME><MATERIAL>VC</MATERIAL><QUANTITY>2</QUANTITY></PIECE>
<PIECE><NAME>CO</NAME><MATERIAL>VP</MATERIAL><QUANTITY>1</QUANTITY></PIECE></STYLE>`;

const SO_DO = `<?xml version="1.0" standalone="no"?>
<MARKER><UNITS LINEAR="cm" SQUARE="sq.m" /><NAME>MA26001_A-DO</NAME><LENGTH>480.1234</LENGTH><WIDTH>160.0000</WIDTH>
<EFFICIENCY>82.4567</EFFICIENCY><SUM_AREA>6.3300</SUM_AREA><NB_OF_PLIES>1</NB_OF_PLIES>
<STYLE><NAME>MA 26001</NAME><MATERIAL>VC</MATERIAL>
<SIZE><NAME>130</NAME><NB_OF_SETS>2</NB_OF_SETS><SUM_AREA>1.8</SUM_AREA><PIECE><NAME>THAN TRUOC</NAME></PIECE></SIZE>
<SIZE><NAME>140</NAME><NB_OF_SETS>1</NB_OF_SETS><SUM_AREA>1.0</SUM_AREA></SIZE>
<SIZE><NAME>150</NAME><NB_OF_SETS>3</NB_OF_SETS><SUM_AREA>3.5</SUM_AREA></SIZE></STYLE></MARKER>`;

describe("docOptitex", () => {
  it("file rập: cỡ, diện tích, cỡ gốc, chi tiết và vải", () => {
    const r = docOptitex(nhiPhan(RAP), "MA26001_A.PDS");
    assert.ok(r && r.loai === "rap");
    assert.equal(r.co_goc, "130");
    assert.deepEqual(r.co, [{ ten: "130", dien_tich_m2: 0.9012 }, { ten: "140", dien_tich_m2: 1.0034 }]);
    assert.deepEqual(r.chi_tiet, [{ ten: "THAN TRUOC", vai: "VC", so_luong: 2 }, { ten: "CO", vai: "VP", so_luong: 1 }]);
  });
  it("file sơ đồ: dài, khổ, hiệu suất, tỉ lệ cỡ một lớp, màu lấy từ tên file", () => {
    const r = docOptitex(nhiPhan(SO_DO), "MA26001_A-DO.MRK");
    assert.ok(r && r.loai === "so_do");
    assert.equal(r.dai_cm, 480.12);
    assert.equal(r.kho_cm, 160);
    assert.equal(r.hieu_suat_pct, 82.46);
    assert.deepEqual(r.ty_le, { "130": 2, "140": 1, "150": 3 });
    assert.equal(r.so_ao_mot_lop, 6);
    assert.equal(r.mau_tu_ten, "DO");
    assert.equal(r.vai, "VC");
  });
  it("file không có XML Optitex thì trả null", () => {
    assert.equal(docOptitex(Uint8Array.from([1, 2, 3, 4]), "x.PDS"), null);
    assert.equal(docOptitex(new TextEncoder().encode("%PDF-1.4 ..."), "a.pdf"), null);
  });
});
