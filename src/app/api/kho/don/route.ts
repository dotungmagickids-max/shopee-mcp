import { tiktokLabels } from "@/lib/kho-tem-tiktok";
import { arrangeAllowed, cancelledRecent, checkKhoKey, giaoProblems, lookupOrder, ordersToPack, pancakePrint, pancakeStock, shopeeLabelsAny, productCatalog, returnsExpected, shopeeArrange, vtpMailPush, vtpTrangPush } from "@/lib/kho";
import { chuanBiDon, soVoiThat } from "@/lib/chuan-bi-don";
import { chuanBiBam } from "@/lib/chuan-bi-bam";
import { soChoKho } from "@/lib/kho-san-xuat";
import { tenTuVe } from "@/lib/tai-khoan";
import { chotKiem, cleanPhien, docSoNgay, docTon, dsChoChot, dsNhapQuet, duyetChotKiem, ghiNhapQuet, ghiPhien, ghiSo, xinChotKiem } from "@/lib/so-kho";
import { maHopLe, soKhoSauNhapHoan } from "@/lib/so-kho-nhap";
import { chupPancake, dsChup, soChieuDoc } from "@/lib/so-kho-chieu";
import { danhDauLenPancake, hoanChuaLenPancake } from "@/lib/hoan-pancake";
import { anhDaDung, chotKiemVe, dsPhieuVe, taoNhieuPhieuVe, taoPhieuVe, xemKiemVe } from "@/lib/kho-xuong-ve";
import { docAnhPhieuKho, docAnhVao } from "@/lib/xuong-doc-anh";
import { createHash } from "node:crypto";
import { homNayVN } from "@/lib/san-xuat";
import { docSoSanXuat } from "@/lib/san-xuat-data";
import { doiSoatGop, duocXemDoiSoat, luuVtpVanDon, xoaNhanLucSai } from "@/lib/doi-soat-don";
import { cached, dayGet, dayWrite, giaoMarkSet, huyMarkSet, kiemAdd, kiemList, lechAdd, lechList, markSet, marksGet, nhapAdd, nhapList, validDay, validKey, veAdd, videoList, videoUpsert } from "@/lib/kho-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Trang quay đóng hàng của kho mở từ file trên máy (origin "null") nên phải cho phép mọi origin; bảo vệ bằng x-mk-key.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "x-mk-key, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * Tra đơn cho bàn đóng hàng (chỉ đọc Pancake POS). Header bắt buộc: x-mk-key: <KHO_API_KEY>
 *   GET /api/kho/don?ma=<mã đơn | mã vận đơn | mã PKE>  → { found, order, items[] }
 *   GET /api/kho/don?xuat=1                              → { at, orders[], errors[] } đơn cần đóng: Shopee (API), TikTok + Facebook (Pancake)
 *   GET /api/kho/don?chuanbi=1                           → { at, nhom{}, fb{}, daSoat[], homTruoc, loi[] } máy lọc đơn của lượt theo phiếu Chuẩn bị đơn, CHỈ ĐỌC (lưu 2 phút, &moi=1 lấy mới)
 *   GET /api/kho/don?chuanbiso=YYYY-MM-DD                → { ngay, luot[] } bản máy chụp mỗi lượt so với đơn đã đưa lên Soát đơn
 *   GET /api/kho/don?hoan=1                              → { at, returns[], errors[], stale } kiện hoàn đang chờ về kho
 *   GET /api/kho/don?ngay=YYYY-MM-DD                     → { codes[], notes{}, resetAt, updatedAt } danh sách đơn cần đóng / soát đơn của ngày (lưu trên Supabase)
 *   GET /api/kho/don?doisoat=1&tu=YYYY-MM-DD               → { at, tu, rows[], khongCoSo } đối soát đơn Shopee đã đóng tới điểm kết thúc
 *   GET /api/kho/don?video=<số ngày>                     → { rows[] } sổ video (không có nội dung video)
 *   GET /api/kho/don?hoanmarks=1                         → { marks{} } tình trạng kiện hoàn
 *   Thêm &moi=1 vào ?danhmuc=1 hoặc ?hoan=1 để bỏ qua bản đã lưu (danh mục lưu 6 giờ, hàng hoàn 10 phút).
 *   GET /api/kho/don?danhmuc=1                           → { codes[], pairs[[mã vạch, mã phân loại]] } mọi mã vạch + mã phân loại
 *   GET /api/kho/don?nhaphoan=1                          → { entries[] } các lượt nhập hàng hoàn vào kho
 *   GET /api/kho/don?laylech=1                           → { entries[] } các lần lấy hàng lệch khi đóng
 *   GET /api/kho/don?kiemke=YYYY-MM-DD                   → { entries[] } các lượt đếm của đợt tổng kiểm kho bắt đầu ngày đó
 *   GET /api/kho/don?tonpancake=1                        → { at, stock[[mã phân loại, tồn thực, tên, mã hàng, đơn đang chờ hàng]], images[[mã hàng, ảnh]] } tồn Pancake (lưu 10 phút, &moi=1 lấy mới)
 *   GET /api/kho/don?huy=1                               → { at, rows[], marks{}, errors[] } đơn chuyển sang Đã hủy trên Pancake 5 ngày gần nhất (trang kho so với video đã đóng) và ghi chú lấy lại hàng
 *   GET /api/kho/don?sokho=1[&sku=<mã>]                  → { at, rows[{ sku, ton, cach_ly, kiem, tem, moc_nguon, moc_luc }] } tồn theo sổ kho
 *                                                          (có sku: { sku, ma, ton, cach_ly, dong[] } kèm mọi dòng sổ của mã). ton null = chưa xác định
 *   GET /api/kho/don?giaovtp=1                           → { at, ngay, rows[], marks{} } đơn Viettel Post giao có vấn đề (theo báo cáo mail) và kết quả xử lý đã ghi
 *   GET /api/kho/don?sochieu=1&tu=moc|<lần chụp>&den=nay|<lần chụp> → so chiếu sổ kho với Pancake giữa hai thời điểm:
 *                                                          { tu, den, rows[{ sku, kiem, so_doi, xuat, nhap, khac, pk_doi, chenh, so_nay, pk_nay }], so_ma, khong_so, lech_nay[], chups[] }
 *   GET /api/kho/don?hoanpk=1                            → { at, tu, rows[], theoSku{} } lượt nhập hàng hoàn từ 29/11 chưa lên Pancake (POST action "hoanpk" { ids[], phieu } đánh dấu đã lên)
 *   GET /api/kho/don?veds=1                             → { phieu[], lo[] } phiếu hàng xưởng về 30 ngày (chờ kiểm / đã chốt) và lô đang về
 *   GET /api/kho/don?vexem=<id phiếu>                    → { phieu, dong[{ mau, size, sku, xuong_giao, dem, lech }], ngoai[], luot[] } kết quả quét chưa chốt
 *   GET /api/kho/don?pancakechup=1                      → { chups[{ khoa, at }] } các lần chụp tồn Pancake (45 ngày)
 *   GET /api/kho/don?sanxuat=1                          → { at, homNay, tomTat, los[], ngay[], phieu[] } sổ hàng xưởng, chỉ đọc, đã bỏ giá
 */
export async function GET(request: Request) {
  const auth = checkKhoKey(request);
  if (auth === "unset") return json({ error: "Chưa đặt KHO_API_KEY" }, 503);
  if (auth === "bad") return json({ error: "unauthorized" }, 401);
  const sp = new URL(request.url).searchParams;
  try {
    // Hai lời gọi chậm dùng bản đã lưu (danh mục 6 giờ, hàng hoàn 10 phút); thêm &moi=1 để lấy mới ngay.
    const moi = !!sp.get("moi");
    if (sp.get("danhmuc")) return json(await cached("danhmuc2", 6 * 3600_000, productCatalog, (v) => v.codes.length > 0, moi));
    if (sp.get("xuat")) return json(await ordersToPack());
    if (sp.get("chuanbi")) return json({ ...(await cached("chuanbi", 2 * 60_000, () => chuanBiDon(), (v) => !v.loi.length, moi)), duocBam: arrangeAllowed(), nguoi: tenTuVe(request, "kho") });
    const cbSo = sp.get("chuanbiso");
    if (cbSo != null) return validDay(cbSo) ? json(await soVoiThat(cbSo)) : json({ error: "chuanbiso phải có dạng YYYY-MM-DD" }, 400);
    if (sp.get("hoan")) return json(await cached("hoan", 10 * 60_000, returnsExpected, (v) => !v.errors.length, moi));
    const ngay = sp.get("ngay");
    if (ngay != null) return validDay(ngay) ? json(await dayGet(ngay)) : json({ error: "ngay phải có dạng YYYY-MM-DD" }, 400);
    if (sp.get("video")) return json(await videoList(Number(sp.get("video")) || 30));
    if (sp.get("hoanmarks")) return json(await marksGet());
    if (sp.get("nhaphoan")) return json(await nhapList());
    if (sp.get("laylech")) return json(await lechList());
    if (sp.get("giaovtp")) return json(await giaoProblems());
    if (sp.get("sokho")) return json(await docTon(sp.get("sku") || undefined));
    if (sp.get("chotcho")) return json({ rows: await dsChoChot() });
    const sn = sp.get("sokyngay");
    if (sn != null) return validDay(sn) ? json(await docSoNgay(sn)) : json({ error: "sokyngay phải có dạng YYYY-MM-DD" }, 400);
    if (sp.get("huy")) return json(await cancelledRecent());
    if (sp.get("tonpancake")) return json(await cached("tonpancake3", 10 * 60_000, pancakeStock, (v) => v.stock.length > 0, moi));
    if (sp.get("pancakechup")) return json({ chups: await dsChup() });
    if (sp.get("veds")) return json(await dsPhieuVe());
    if (sp.get("hoanpk")) return json(await hoanChuaLenPancake());
    // Đối soát đơn tới điểm kết thúc (anh Tùng 08/12/2026), đợt 1 Shopee: ?doisoat=1&tu=YYYY-MM-DD
    if (sp.get("doisoat")) {
      if (!duocXemDoiSoat(tenTuVe(request, "kho"))) return json({ error: "Mục Đối soát đơn chỉ dành cho tài khoản riêng của anh Tùng và anh Dũng. Vào Cài đặt, đăng nhập bằng tài khoản riêng." }, 403);
      const tu = sp.get("tu") || "2026-12-01";
      if (!validDay(tu)) return json({ error: "tu phải có dạng YYYY-MM-DD" }, 400);
      return json(await doiSoatGop(tu, moi));
    }
    const nq = sp.get("nhapquet");
    if (nq != null) return validDay(nq) ? json(await dsNhapQuet(nq)) : json({ error: "nhapquet phải có dạng YYYY-MM-DD" }, 400);
    const vx = Number(sp.get("vexem"));
    if (sp.get("vexem") != null) {
      if (!Number.isInteger(vx) || vx <= 0) return json({ error: "vexem phải là id phiếu hàng về" }, 400);
      let gan: Record<string, string> = {};
      try {
        const g = JSON.parse(sp.get("gan") || "{}");
        if (g && typeof g === "object") gan = Object.fromEntries(Object.entries(g).map(([k, v]) => [String(k).toUpperCase(), String(v)]));
      } catch {
        /* gán hỏng thì bỏ qua */
      }
      return json(await xemKiemVe(vx, gan));
    }
    if (sp.get("sochieu")) {
      const tu = sp.get("tu") || "moc", den = sp.get("den") || "nay";
      return json(await soChieuDoc(tu, den, () => docTon(), () => cached("tonpancake3", 10 * 60_000, pancakeStock, (v) => v.stock.length > 0, moi)));
    }
    const dot = sp.get("kiemke");
    if (dot != null) return validDay(dot) ? json(await kiemList(dot)) : json({ error: "kiemke phải có dạng YYYY-MM-DD" }, 400);
    if (sp.get("sanxuat")) return json(soChoKho(await docSoSanXuat(), homNayVN()));
    const ma = (sp.get("ma") ?? "").replace(/\s+/g, "").toUpperCase();
    if (!/^[A-Z0-9_-]{4,40}$/.test(ma)) return json({ error: "Mã không hợp lệ" }, 400);
    return json(await lookupOrder(ma));
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
}

/**
 * Header bắt buộc: x-mk-key. Thân JSON.
 * Dữ liệu vận hành của kho (Supabase):
 *   action "ngay"     { ngay, add?: mã[], set?: mã[] (thay toàn bộ), notes?: { mã: { lyDo, xuLy } }, clearNotes?, nguon? } → danh sách ngày sau khi sửa
 *   action "video"    { may, rows: [{ fileName, code, orderId, sysId, mode, startedAt, durationSec, size, check, source, type, del? }] } → { saved, skipped }
 *   action "hoanmark" { khoa, du_lieu: { state?, note?, items?, need?, codes?, code?, gone? } } → { ok }
 *   action "nhaphoan" { rows: [{ id, sku, code, qty, kind: "nhap" | "bo", note, at, may }] } → { saved, skipped }
 *                     sổ nhập hàng hoàn của mình (chỉ thêm); không ghi gì lên Pancake
 *   action "laylech"  { rows: [{ id, don, sku, code, thay, lyDo, at, may }] } → { saved, skipped }
 *                     kho lấy mã `sku` thay cho mã `thay` của đơn `don`; chỉ ghi sổ mình, không sửa đơn
 *   action "kiemke"   { dot: YYYY-MM-DD, rows: [{ id, sku, code, qty, ke, note, at, may }] } → { saved, skipped }
 *                     số đếm tổng kiểm kho; chỉ ghi sổ mình, không chỉnh tồn Pancake
 *   action "hoanvtp"  { ngay (ngày báo cáo), rows: [{ ma, status, reason }] } → { saved, matched, notFound[] }
 *                     đơn khâu hoàn theo mail báo cáo vận hành Viettel Post; không gửi tên, SĐT, địa chỉ khách
 *   action "giaovtp"  { ngay, rows: [{ ma, status, reason }] } → { saved, matched, notFound[] }
 *                     đơn khâu giao có vấn đề theo cùng báo cáo mail; cũng không gửi tên, SĐT, địa chỉ, tiền thu hộ
 *   action "kiemvtp"  { rows: [{ ma (PKE), status (vấn đề), reason (lý do) }] } → { saved, moi, matched, notFound[] }
 *                     lượt kiểm trang Viettel Post của Vận hành: thêm/cập nhật từng đơn vào mục giao có vấn đề,
 *                     không thay danh sách báo cáo mail; tối đa 100 đơn/lần
 *   action "phiendong" { ma_don, phien (số nguyên tăng dần mỗi lần đóng lại), luc, ma_quet: [{ sku, so_luong }], soat?, video?, may?, nguoi? }
 *                     → { ket_qua: "moi" | "dong_lai" | "trung" | "cho_xac_nhan", phien, so_dong }
 *                     ghi phiên đóng và dòng sổ xuất trong một giao dịch (hàm kho_ghi_phien, migration 0046)
 *   action "soghi"    { rows: [{ id, luc, sku, so_luong, loai: "nhap_hoan" | "lay_lai_huy" | "cach_ly", nguon?, chung_tu?, video?, may?, nguoi?, ghi_chu? }] }
 *                     → { saved, skipped, errors[] } dòng sổ máy kho được ghi; id trùng thì bỏ qua
 *   action "chotkiem" { dot: YYYY-MM-DD, ma: mã hàng (QD26001), xem?: true, nguoi? } → { ma, luc, dong[{ sku, dem, truoc, chenh }], daChot }
 *                     xem = true: chỉ xem chênh. Không xem: số đếm của đợt thành mốc mới của từng phân loại (cần tên người chốt)
 *   action "xinchot"  { dot, ma, nguoi } → yêu cầu chốt kiểm chờ anh Tùng duyệt (kèm bảng chênh). GET ?chotcho=1 → { rows[] }
 *   action "duyetchot" { dot, ma, duyet } → chốt theo yêu cầu khi anh Tùng đã duyệt (Thu Hà gọi, không đặt trên trang kho)
 *   action "giaomark" { ma, du_lieu: { state?: "phat-lai" | "cho-hoan" | "sua-thong-tin" | "chua-lien-lac" | "", note? } } → { ok }
 *                     kết quả xử lý một đơn giao có vấn đề; chỉ ghi sổ mình, không bấm gì trên Viettel Post hay Pancake
 *   action "vescan"   { phieu, rows: [{ id, sku, code, qty, at, may }] } → { saved, skipped } lượt quét kiểm hàng xưởng về (qty âm = hủy lượt)
 *   action "vechot"   { phieu, gan?: { mã: "màu|size" } } → chốt phiếu kiểm: ghi số kho đếm + người ký vào phiếu, sổ kho cộng nhập ngay
 *   action "vedocanh" { anh: "data:image/…;base64,…" } → { ok, sha, phieu: { ngay, soPhieu, dong[{ ma, lo, mau, size, so }], ghiChu } } AI đọc ảnh phiếu xưởng (chưa ghi);
 *                     ảnh đã lưu phiếu trước đó → { ok: false, trung: true, error }
 *   action "vetaonhieu" { ngay, so_phieu?, sha?, nhom: [{ ma_hang, lo, dong: [{ mau, size, so }] }] } → { ok[], loi[] } lưu nhiều phiếu từ một ảnh
 *   action "nhapquet" { rows: [{ id, sku, so_luong, ly_do: "muon"|"khong-phieu"|"tim-thay"|"khac"|"huy", ghi_chu?, luc, may? }] } → { saved, skipped, errors[] }
 *                     Nhập hàng quét mã: sổ kho cộng ngay (loại điều chỉnh, có lý do và người). GET ?nhapquet=YYYY-MM-DD → { rows[] }
 *   action "vetao"    { ma_hang, lo, ngay?, so_phieu?, dong: [{ mau, size, so }] } → { id } kho tự thêm phiếu xưởng giao
 *   action "chuppancake" {} → { khoa, at, so_ma } chụp tồn Pancake bây giờ (chỉ đọc Pancake) để so chiếu với sổ kho
 *   action "huymark"  { ma, du_lieu: { state?: "lay-lai" | "da-di" | "", note? } } → { ok }
 *                     kho ghi đã lấy lại hàng của đơn hủy sau khi đóng; chỉ ghi sổ mình
 *   action "invtp"   { orders: string[] mã đơn Pancake, tối đa 8 } → { files: [{ id, pdf (base64) }], failed[] }
 *                     file in đơn theo mẫu in Pancake (đơn Viettel, vận chuyển ngoài). Chỉ đọc Pancake.
 *   action "intiktok" { orders: string[] mã đơn TikTok, tối đa 8 } → { files: [{ id, pdf (base64) }], failed[] } tem TikTok A6. Chỉ đọc TikTok.
 * Tem vận đơn Shopee: { action, shop, orders: string[] (tối đa 50) }. Với "tem", shop có thể để trống / sai: máy chủ tự tra shop của đơn.
 *   action "tem"     → { files: [{ type, carrier, orders[], pdf (base64) }], failed: [{ id, reason }] }. Không đổi trạng thái đơn.
 *   action "chuanbiluot" { orders[≤25], cach } → { done[], failed[], loiSoat }. Nút Chuẩn bị đơn ở Soát đơn: máy chủ tự kiểm đơn đi được, cần tài khoản riêng và KHO_CHUAN_BI=1.
 *   action "chuanbi" → { done[], failed[] }. Bấm "chuẩn bị hàng" trên Shopee (lệnh ghi thật); chỉ chạy khi máy chủ đặt KHO_CHUAN_BI=1.
 *                      Thêm cach: "pickup" (mặc định, hãng tới lấy) | "dropoff" (tự mang ra bưu cục).
 */
export async function POST(request: Request) {
  const auth = checkKhoKey(request);
  if (auth === "unset") return json({ error: "Chưa đặt KHO_API_KEY" }, 503);
  if (auth === "bad") return json({ error: "unauthorized" }, 401);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Thân yêu cầu không phải JSON" }, 400);
  }
  // Đăng nhập bằng mật khẩu riêng: tên trong vé là người ghi sổ (phiên đóng, dòng sổ, gửi duyệt chốt kiểm).
  const ten = tenTuVe(request, "kho");
  if (ten && body && typeof body === "object") {
    if (body.action === "phiendong" || body.action === "xinchot") body.nguoi = ten;
    if (body.action === "soghi" && Array.isArray(body.rows)) for (const r of body.rows) if (r && typeof r === "object") r.nguoi = ten;
  }
  // Dữ liệu vận hành của kho trên Supabase (không đụng Shopee / Pancake).
  try {
    if (body?.action === "ngay") {
      if (!validDay(body?.ngay)) return json({ error: "ngay phải có dạng YYYY-MM-DD" }, 400);
      return json(await dayWrite(body.ngay, body));
    }
    if (body?.action === "video") return json(await videoUpsert(body?.rows, body?.may));
    if (body?.action === "hoanpk") return json(await danhDauLenPancake(body?.ids, body?.phieu, ten || String(body?.nguoi ?? "")));   // Thu Hà đánh dấu lượt hàng hoàn đã nhập lên Pancake
    if (body?.action === "chuppancake") return json(await chupPancake());   // chụp tồn Pancake (chỉ đọc Pancake, lưu ở sổ mình)
    // Kiểm hàng xưởng về bằng máy quét (anh Tùng chốt 30/11/2026)
    if (body?.action === "vedocanh") {
      // Kho chụp phiếu xưởng gửi (viết tay hoặc ảnh Excel): AI đọc thành bảng để kho soát; chưa ghi gì.
      const anh = docAnhVao({ loai: "giao", anh: body?.anh });
      if (!anh.ok) return json({ error: anh.error }, 400);
      const sha = createHash("sha256").update(Buffer.from(anh.duLieu, "base64")).digest("hex");
      const cu = await anhDaDung(sha);
      if (cu) return json({ ok: false, trung: true, sha, error: `Ảnh phiếu này đã lưu lúc ${new Date(cu.at + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " ")}${cu.nguoi ? ` (${cu.nguoi})` : ""}, phiếu #${(cu.phieu ?? []).join(", #")}` });
      const r = await docAnhPhieuKho(anh, homNayVN());
      if (!r.ok) return json({ error: r.error }, r.status);
      return json({ ok: true, sha, phieu: r.phieu });
    }
    if (body?.action === "nhapquet") {
      if (!Array.isArray(body?.rows)) return json({ error: "thiếu rows" }, 400);
      return json(await ghiNhapQuet(body.rows, ten || String(body?.nguoi ?? "").trim(), await maHopLe()));
    }
    if (body?.action === "vetaonhieu") return json(await taoNhieuPhieuVe(body, ten || String(body?.nguoi ?? "").trim()));
    if (body?.action === "vescan" || body?.action === "vechot" || body?.action === "vetao") {
      const nguoi = ten || String(body?.nguoi ?? "").trim();
      if (body.action === "vetao") return json(await taoPhieuVe(body, nguoi));
      const phieu = Number(body?.phieu);
      if (!Number.isInteger(phieu) || phieu <= 0) return json({ error: "phieu phải là id phiếu hàng về" }, 400);
      if (body.action === "vescan") {
        const rows = (Array.isArray(body?.rows) ? body.rows : []).map((r: any) => (r && typeof r === "object" ? { ...r, nguoi: nguoi || r.nguoi } : r));
        return json(await veAdd(phieu, rows));
      }
      const gan = body?.gan && typeof body.gan === "object" ? Object.fromEntries(Object.entries(body.gan).map(([k, v]) => [String(k).toUpperCase(), String(v)])) : {};
      return json(await chotKiemVe(phieu, gan, nguoi));
    }
    if (body?.action === "hoanvtp" || body?.action === "giaovtp") {
      if (!validDay(body?.ngay)) return json({ error: "ngay phải có dạng YYYY-MM-DD" }, 400);
      if (!Array.isArray(body?.rows)) return json({ error: "thiếu rows" }, 400);
      return json(await vtpMailPush(body.ngay, body.rows, body.action === "giaovtp" ? "giao" : "hoan"));
    }
    // File danh sách vận đơn Viettel Post (trang kho đọc file, chỉ gửi cột số và trạng thái): { rows: [{ ma, tao, tt, ly_do, cod, cuoc, dsoat, luc }] }
    if (body?.action === "vtpvd") {
      // gửi file lên (số vào): mã chung của script nhập hằng ngày được; tài khoản riêng thì phải là người được xem
      if (ten != null && !duocXemDoiSoat(ten)) return json({ error: "Mục Đối soát đơn chỉ dành cho tài khoản anh Tùng và anh Dũng" }, 403);
      if (!Array.isArray(body?.rows)) return json({ error: "thiếu rows" }, 400);
      if (body?.suaNhanLuc && !duocXemDoiSoat(ten)) return json({ error: "Sửa số đối soát cần tài khoản anh Tùng hoặc anh Dũng" }, 403);
      if (body?.suaNhanLuc) return json(await xoaNhanLucSai(Number(body.suaNhanLuc.tu), Number(body.suaNhanLuc.den)));
      const kq = await luuVtpVanDon(body.rows);
      return json(kq); // trang tải lại đối soát bằng &moi=1
    }
    if (body?.action === "invtp") {
      const ids = [...new Set((Array.isArray(body?.orders) ? body.orders : []).map((x: unknown) => String(x).trim().toUpperCase()))] as string[];
      if (!ids.length || ids.length > 8 || ids.some((x) => !/^[A-Z0-9]{3,20}$/.test(x))) return json({ error: "Cần 1 đến 8 mã đơn Pancake hợp lệ" }, 400);
      return json(await pancakePrint(ids));
    }
    if (body?.action === "intiktok") {
      const ids = [...new Set((Array.isArray(body?.orders) ? body.orders : []).map((x: unknown) => String(x).trim()))] as string[];
      if (!ids.length || ids.length > 8 || ids.some((x) => !/^\d{10,22}$/.test(x))) return json({ error: "Cần 1 đến 8 mã đơn TikTok hợp lệ" }, 400);
      return json(await tiktokLabels(ids));
    }
    if (body?.action === "kiemvtp") {
      if (!Array.isArray(body?.rows)) return json({ error: "thiếu rows" }, 400);
      return json(await vtpTrangPush(body.rows));
    }
    if (body?.action === "huymark") {
      const ma = String(body?.ma ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9_-]{4,40}$/.test(ma)) return json({ error: "ma không hợp lệ" }, 400);
      await huyMarkSet(ma, body?.du_lieu);
      return json({ ok: true });
    }
    if (body?.action === "chotkiem" || body?.action === "xinchot" || body?.action === "duyetchot") {
      if (!validDay(body?.dot)) return json({ error: "dot phải có dạng YYYY-MM-DD" }, 400);
      const { entries } = await kiemList(body.dot);
      const ma = String(body?.ma ?? "");
      if (body.action === "xinchot") return json(await xinChotKiem(body.dot, ma, String(body?.nguoi ?? ""), entries));
      if (body.action === "duyetchot") {
        if (!String(body?.duyet ?? "").trim()) return json({ error: "thiếu người duyệt" }, 400);
        return json(await duyetChotKiem(body.dot, ma, String(body.duyet), entries));
      }
      // Anh Tùng chốt 30/11/2026: chốt kiểm phải có anh duyệt; trang kho chỉ xem chênh và gửi duyệt.
      if (!body?.xem) return json({ error: "chốt kiểm cần anh Tùng duyệt: dùng gửi duyệt (xinchot)" }, 403);
      return json(await chotKiem(body.dot, ma, null, true, entries));
    }
    if (body?.action === "phiendong") {
      const p = cleanPhien(body);
      if (typeof p === "string") return json({ error: p }, 400);
      return json(await ghiPhien(p));
    }
    if (body?.action === "soghi") {
      if (!Array.isArray(body?.rows)) return json({ error: "thiếu rows" }, 400);
      return json(await ghiSo(body.rows));
    }
    if (body?.action === "giaomark") {
      const ma = String(body?.ma ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9_-]{4,40}$/.test(ma)) return json({ error: "ma không hợp lệ" }, 400);
      await giaoMarkSet(ma, body?.du_lieu);
      return json({ ok: true });
    }
    if (body?.action === "nhaphoan") {
      const r = await nhapAdd(body?.rows);
      await soKhoSauNhapHoan(body?.rows); // cộng ngay vào sổ kho (anh Tùng chốt 30/11/2026)
      return json(r);
    }
    if (body?.action === "laylech") return json(await lechAdd(body?.rows));
    if (body?.action === "kiemke") return validDay(body?.dot) ? json(await kiemAdd(body.dot, body?.rows)) : json({ error: "dot phải có dạng YYYY-MM-DD" }, 400);
    if (body?.action === "hoanmark") {
      if (!validKey(body?.khoa)) return json({ error: "khoa không hợp lệ" }, 400);
      await markSet(body.khoa, body?.du_lieu);
      return json({ ok: true });
    }
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
  const shop = String(body?.shop ?? "");
  const orders = [...new Set((Array.isArray(body?.orders) ? body.orders : []).map((x: unknown) => String(x).trim().toUpperCase()))] as string[];
  if (!orders.length || orders.length > 50 || orders.some((x) => !/^[A-Z0-9]{10,20}$/.test(x))) return json({ error: "Cần 1 đến 50 mã đơn Shopee hợp lệ" }, 400);
  if (!shop && body?.action !== "tem" && body?.action !== "chuanbiluot") return json({ error: "Cần shop" }, 400);
  try {
    // tem: shop không rõ (tên nguồn Pancake, in lại theo mã) thì máy chủ tự tra đơn thuộc shop nào
    if (body?.action === "tem") return json(await shopeeLabelsAny(shop, orders));
    if (body?.action === "chuanbiluot") return json(await chuanBiBam(orders, body?.cach === "dropoff" ? "dropoff" : "pickup", ten));
    if (body?.action === "chuanbi" && !ten) return json({ error: "Chuẩn bị hàng cần đăng nhập tài khoản riêng" }, 403);
    if (body?.action === "chuanbi") return json(await shopeeArrange(shop, orders, body?.cach === "dropoff" ? "dropoff" : "pickup"));
    return json({ error: "action phải là tem hoặc chuanbi" }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
}
