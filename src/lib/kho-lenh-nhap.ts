import { normSku } from "./autopilot/pancake";
import { pancakeGet } from "./kho";
import { docPhieuVe, type PhieuVe } from "./kho-xuong-ve";
import { db } from "./supabase";

/**
 * Lệnh nhập cả 2 bên cho một phiếu hàng xưởng về (anh Tùng 03/12/2026: "em tạo lệnh nhập cả 2 bên").
 *   Bên 1, sổ kho phần mềm đóng hàng (loai nhap_xuong): tự cộng khi phiếu có số kho đếm + người ký nhận
 *     (chốt trên trang kho, hoặc mk_sx_arrival_save có kho_dem + nguoi_ky). Cộng theo phần chênh nên gọi lại không cộng hai lần.
 *   Bên 2, phiếu nhập Pancake: công cụ này CHỈ ĐỌC và soạn sẵn nội dung phiếu (variation_id, số kho đếm, giá nhập gần nhất).
 *     Phòng Vận hành tạo phiếu bằng pos_purchase_write (create) theo luật duyệt hiện hành (anh chốt 02/12: Thu Hà tự nhập
 *     theo số kho đếm), rồi ghi số phiếu vào phiếu hàng về
 *     (mk_sx_arrival_save id + pancake) để lần sau công cụ báo "đã nhập".
 * Chống trùng Pancake: phiếu hàng về đã có số phiếu Pancake, hoặc trong các phiếu nhập Pancake gần nhất có ghi chú chứa
 * dấu "[hang-ve:<id>]", thì không soạn phiếu mới.
 */

export const dauPhieu = (id: number | string) => `[hang-ve:${id}]`;

export interface BienThe {
  variation_id: string;
  gia_nhap: number | null;
  kho_id: string | null;
}
export interface PhieuPancakeCu {
  display_id: string;
  ngay: string;
  ghi_chu: string;
}

export function lapLenhNhap(
  phieu: PhieuVe,
  daCong: Map<string, number>,
  bienThe: Map<string, BienThe>,
  trung: PhieuPancakeCu | null,
) {
  const daChot = phieu.trang_thai === "da_chot";
  const dong = phieu.dong
    .filter((d) => (d.kho_dem ?? 0) > 0 || (daCong.get(d.sku) ?? 0) !== 0)
    .map((d) => {
      const dem = Math.max(0, Math.round(Number(d.kho_dem ?? 0)));
      const cong = daCong.get(d.sku) ?? 0;
      return { sku: d.sku, mau: d.mau, size: d.size, xuong_giao: d.xuong_giao, kho_dem: dem, so_kho_da_cong: cong };
    });
  const tongDem = dong.reduce((s, d) => s + d.kho_dem, 0);
  const lechSo = dong.filter((d) => d.so_kho_da_cong !== d.kho_dem);

  let so_kho: { trang_thai: "da_cong_du" | "chua_chot" | "dang_lech"; ghi_chu: string };
  if (!daChot) so_kho = { trang_thai: "chua_chot", ghi_chu: "Phiếu chưa có người ký nhận: sổ kho chưa cộng. Kho chốt phiếu kiểm trên trang kho, hoặc ghi kho_dem + nguoi_ky bằng mk_sx_arrival_save (sổ kho cộng ngay)." };
  else if (lechSo.length) so_kho = { trang_thai: "dang_lech", ghi_chu: `Sổ kho chưa khớp số kho đếm ở ${lechSo.length} mã: chạy lại mk_sx_arrival_save (id, không đổi số) để đồng bộ, hoặc báo Hải.` };
  else so_kho = { trang_thai: "da_cong_du", ghi_chu: `Sổ kho đã cộng đủ ${tongDem} cái theo số kho đếm. Không cần làm gì thêm.` };

  const thieuMa = dong.filter((d) => d.kho_dem > 0 && !bienThe.get(d.sku)).map((d) => d.sku);
  const thieuGia = dong.filter((d) => d.kho_dem > 0 && bienThe.get(d.sku) && !(Number(bienThe.get(d.sku)!.gia_nhap) > 0)).map((d) => d.sku);
  const khoIds = [...new Set(dong.map((d) => bienThe.get(d.sku)?.kho_id).filter(Boolean))] as string[];

  let pancake: Record<string, unknown>;
  if (phieu.so_phieu_pancake) pancake = { trang_thai: "da_nhap", so_phieu: phieu.so_phieu_pancake, ghi_chu: "Phiếu hàng về đã có số phiếu nhập Pancake. KHÔNG tạo phiếu nữa." };
  else if (trung) pancake = { trang_thai: "nghi_trung", phieu_pancake: trung, ghi_chu: `Pancake đã có phiếu nhập #${trung.display_id} mang dấu ${dauPhieu(phieu.id)}. KHÔNG tạo phiếu nữa; ghi số phiếu đó vào phiếu hàng về (mk_sx_arrival_save id + pancake).` };
  else if (!daChot) pancake = { trang_thai: "cho_chot", ghi_chu: "Chưa tạo phiếu Pancake: chờ kho đếm và ký nhận trước, nhập theo số kho đếm." };
  else if (thieuMa.length || thieuGia.length)
    pancake = { trang_thai: "thieu_thong_tin", thieu_ma_tren_pancake: thieuMa, thieu_gia_nhap: thieuGia, ghi_chu: "Có mã chưa có trên Pancake hoặc chưa có giá nhập gần nhất: tạo mã / hỏi giá trước, chưa soạn phiếu." };
  else if (khoIds.length !== 1) pancake = { trang_thai: "thieu_thong_tin", kho_ids: khoIds, ghi_chu: "Không xác định được đúng một kho Pancake cho các mã này: báo Hải." };
  else {
    const items = dong
      .filter((d) => d.kho_dem > 0)
      .map((d, i) => ({ variation_id: bienThe.get(d.sku)!.variation_id, quantity: d.kho_dem, imported_price: Math.round(Number(bienThe.get(d.sku)!.gia_nhap)), index: i }));
    const theoMau = new Map<string, string[]>();
    for (const d of dong) if (d.kho_dem > 0) (theoMau.get(d.mau) ?? theoMau.set(d.mau, []).get(d.mau)!).push(`${d.size}:${d.kho_dem}`);
    const note =
      `Hàng xưởng về ${phieu.ngay.split("-").reverse().slice(0, 2).join("/")} - ${phieu.ma_hang} lô ${phieu.lo}: ` +
      [...theoMau.entries()].map(([m, s]) => `${m} ${s.join(", ")}`).join("; ") +
      `. Tổng ${tongDem} (số kho đếm, ${phieu.nguoi_ky} ký nhận). Giá nhập gần nhất. ${dauPhieu(phieu.id)}`;
    pancake = {
      trang_thai: "can_tao",
      ghi_chu: "Soạn sẵn phiếu nhập theo số kho đếm. Tạo bằng pos_purchase_write theo luật duyệt hiện hành, tạo xong ghi số phiếu Pancake vào phiếu hàng về.",
      tong_so_luong: tongDem,
      tong_tien_nhap: items.reduce((s, x) => s + x.quantity * x.imported_price, 0),
      lenh_pos_purchase_write: { action: "create", shop_id: 608127, purchase: { status: 1, warehouse_id: khoIds[0], note: note.slice(0, 1000), items } },
    };
  }

  return {
    phieu: { id: phieu.id, ngay: phieu.ngay, ma_hang: phieu.ma_hang, lo: phieu.lo, trang_thai: phieu.trang_thai, nguoi_ky: phieu.nguoi_ky, so_phieu_pancake: phieu.so_phieu_pancake },
    tong_kho_dem: tongDem,
    so_kho,
    pancake,
    dong,
    cac_buoc: [
      "1. Sổ kho: tự cộng khi phiếu được ký nhận (xem so_kho).",
      "2. Pancake: trang_thai 'can_tao' → gọi pos_purchase_write đúng lenh_pos_purchase_write (theo luật duyệt hiện hành của phòng Vận hành).",
      "3. Tạo xong: mk_sx_arrival_save { id, pancake: <số phiếu Pancake>, nguon } để khóa chống trùng; gọi lại mk_kho_lenh_nhap phải ra 'da_nhap'.",
    ],
  };
}

/** Đọc đủ dữ liệu rồi lập lệnh. Chỉ đọc: không ghi Supabase, không ghi Pancake. */
export async function lenhNhap(id: number) {
  const phieu = await docPhieuVe(id);
  if (!phieu) throw new Error(`Không có phiếu hàng về #${id}`);

  const r = await db().from("kho_so").select("sku, so_luong").eq("loai", "nhap_xuong").eq("chung_tu", `hang-ve:${id}`);
  if (r.error) throw new Error(`kho_so: ${r.error.message}`);
  const daCong = new Map<string, number>();
  for (const x of r.data ?? []) daCong.set(x.sku, (daCong.get(x.sku) ?? 0) + Number(x.so_luong));

  const bienThe = new Map<string, BienThe>();
  const can = new Set(phieu.dong.map((d) => d.sku));
  for (let page = 1; page <= 5 && [...can].some((s) => !bienThe.has(s)); page++) {
    const body = await pancakeGet("products/variations", { search: phieu.ma_hang, page_size: 100, page_number: page });
    for (const v of body?.data ?? []) {
      for (const sku of [normSku(v?.display_id), normSku(v?.barcode)]) {
        if (sku && can.has(sku) && !bienThe.has(sku)) {
          const wh: any[] = v?.variations_warehouses ?? [];
          bienThe.set(sku, { variation_id: String(v.id), gia_nhap: Number(v.last_imported_price) || null, kho_id: wh[0]?.warehouse_id ? String(wh[0].warehouse_id) : null });
        }
      }
    }
    if (page >= Number(body?.total_pages ?? 1)) break;
  }

  let trung: PhieuPancakeCu | null = null;
  const dau = dauPhieu(id);
  for (let page = 1; page <= 2 && !trung; page++) {
    const body = await pancakeGet("purchases", { page_size: 100, page_number: page });
    const p = (body?.data ?? []).find((x: any) => String(x?.note ?? "").includes(dau));
    if (p) trung = { display_id: String(p.display_id ?? p.id), ngay: String(p.inserted_at ?? "").slice(0, 10), ghi_chu: String(p.note ?? "").slice(0, 200) };
  }
  return lapLenhNhap(phieu, daCong, bienThe, trung);
}
