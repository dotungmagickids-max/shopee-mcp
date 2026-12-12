/**
 * Bàn chăm khách: máy chủ tự kéo tin khách từ Pancake thành thẻ, KHÔNG dùng AI (anh Tùng chốt 11/12/2026: "được, làm luôn").
 * Mục đích: tin khách hiện ngay trên bàn với dòng "đang soạn"; AI (phiên CSKH) chỉ thức khi có thẻ cần soạn, không phải tự quét các kênh.
 * CHỈ ĐỌC Pancake (lệnh GET qua PANCAKE_PAGE_TOKENS). Không gửi tin, không gắn thẻ Pancake.
 * Chỉ các page có khóa trong PANCAKE_PAGE_TOKENS và hội thoại INBOX; kênh khác AI vẫn tự ghi thẻ như cũ.
 */
import { db } from "./supabase";
import { gioPancake, pageTokens, type PageKhoa } from "./cskh/pancake-chat";
import type { TheRow, TrangThai } from "./cham-khach";
import { docDonPos, HUY, ungVienHoiThoai, type DonPos } from "./cskh/data";
import { donCu } from "./cham-khach-ton";

const BASE = "https://pages.fm/api/public_api";
/** Chỉ xét hội thoại có hoạt động trong ngần này giờ. */
export const CUA_SO_GIO = 6;
/** Mỗi lượt kéo, mỗi page đọc tin của tối đa ngần này hội thoại vừa đổi. */
const TOI_DA_MOI_PAGE = 12;
/** Hai lượt kéo cách nhau ít nhất ngần này mili giây (nhiều người mở trang cùng lúc vẫn chỉ kéo một lần). */
/** 6 giây (11/12: 12 giây làm tin khách vào bàn chậm 14–32 giây). */
export const GIAN_CACH_MS = 6_000;
const SO_TIN = 12;
/** Tăng số này khi đổi cách đọc tin (vd thêm thẻ quảng cáo): máy chủ đọc lại một lượt các hội thoại đang có thẻ. */
export const PHIEN_BAN_DOC = 3;
/** Đối chiếu đơn POS để rút thẻ khách đã lên đơn: tối đa một lần mỗi ngần này mili giây. */
export const GIAN_CACH_DON_MS = 120_000;
/** Đơn tạo trước câu khách hỏi tối đa ngần này giờ vẫn tính (khách lên đơn xong nhắn "cảm ơn", "ok"). */
export const DON_TRUOC_GIO = 6;

/**
 * Thẻ đang chờ mà khách ĐÃ CÓ ĐƠN trên Pancake POS (sale lên đơn mà không nhắn lại trong hội thoại): rút khỏi bàn.
 * Khớp bằng mã hội thoại trên đơn (đơn tạo từ Pancake chat mang conversation_id). Đơn hủy không tính.
 * Mỗi đơn chỉ rút thẻ một lần (`don_rut`): khách nhắn tiếp sau khi đã rút thì thẻ mở lại và ở lại trên bàn. Hàm thuần.
 */
export function theCoDon(the: Array<{ id: string; du_lieu: Record<string, unknown> }>, dons: DonPos[]): Array<{ id: string; ma: string }> {
  const theo = new Map<string, DonPos[]>();
  for (const d of dons) {
    if (!d.hoiThoai || HUY.has(d.trangThai)) continue;
    for (const k of ungVienHoiThoai(d.hoiThoai, d.page)) theo.set(k, [...(theo.get(k) ?? []), d]);
  }
  const out: Array<{ id: string; ma: string }> = [];
  for (const t of the) {
    const hoi = Date.parse(String(t.du_lieu?.customer_at ?? ""));
    const page = String(t.du_lieu?.page_id ?? "");
    const ung = [t.id, ...(page && !t.id.startsWith(page + "_") ? [`${page}_${t.id}`] : [])];
    const ds = ung.flatMap((k) => theo.get(k) ?? []).filter((d) => !Number.isNaN(hoi) && d.taoLuc >= hoi - DON_TRUOC_GIO * 3600_000 && d.ma !== t.du_lieu?.don_rut);
    if (!ds.length) continue;
    out.push({ id: t.id, ma: ds.sort((a, b) => b.taoLuc - a.taoLuc)[0].ma });
  }
  return out;
}

/** Rút các thẻ đang chờ mà khách đã có đơn POS. Ghi `don_rut` (mã đơn) vào thẻ. Lỗi thì trả chuỗi, không ném. */
async function rutTheCoDon(now: number): Promise<{ rut: number; loi?: string }> {
  try {
    const { data, error } = await db().from("cham_khach_the").select("id, du_lieu").in("trang_thai", ["cho", "soan_lai"]).limit(300);
    if (error) throw new Error(error.message);
    const the = (data ?? []) as Array<{ id: string; du_lieu: Record<string, unknown> }>;
    const gio = the.map((t) => Date.parse(String(t.du_lieu?.customer_at ?? ""))).filter((x) => !Number.isNaN(x));
    if (!gio.length) return { rut: 0 };
    const tu = Math.max(Math.min(...gio) - DON_TRUOC_GIO * 3600_000, now - 3 * 86400_000);
    const rut = theCoDon(the, await docDonPos(tu, now + 60_000));
    const luc = new Date(now).toISOString();
    for (const r of rut) {
      const t = the.find((x) => x.id === r.id)!;
      const u = await db().from("cham_khach_the").update({ trang_thai: "dong", du_lieu: { ...t.du_lieu, don_rut: r.ma, dong_vi: "co_don" }, cap_nhat: luc }).eq("id", r.id).in("trang_thai", ["cho", "soan_lai"]);
      if (u.error) throw new Error(u.error.message);
    }
    return { rut: rut.length };
  } catch (err) {
    return { rut: 0, loi: `đối chiếu đơn: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200) };
  }
}

async function lay(duong: string, thamSo: Record<string, string>, nhan: string): Promise<any> {
  const res = await fetch(`${BASE}${duong}?${new URLSearchParams(thamSo)}`, { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Pancake chat HTTP ${res.status} (${nhan})`);
  const body: any = await res.json();
  if (body?.success === false) throw new Error(`Pancake chat: ${String(body?.message ?? "lỗi").slice(0, 120)} (${nhan})`);
  return body;
}

/** Thẻ quảng cáo / bài đăng khách bấm vào (Pancake hiện thành một khung có ảnh và tên quảng cáo). */
export interface TheQc {
  url: string;
  ad_id: string;
  ten: string; // tên quảng cáo (vd QD26036-P01-A01), điền sau khi tra bảng fb_ad_daily
  ma: string; // mã sản phẩm của quảng cáo
  anh: string;
}

export interface TinThe {
  who: "khach" | "shop";
  text: string;
  imgs: string[];
  luc: number;
  qc?: TheQc;
  /** Tin khách chỉ có sticker / nút like / thả cảm xúc, không chữ: hiện trong đoạn chat nhưng không coi là câu hỏi cần trả lời. */
  cam_xuc?: boolean;
}

/** Bỏ thẻ HTML nhưng GIỮ xuống dòng (Pancake hiện tin nhiều dòng; trang dùng white-space: pre-line). */
export function chuTin(s: unknown): string {
  return String(s ?? "")
    .replace(/<br\s*\/?>(?!\n)/gi, "\n")
    .replace(/<\/(p|div)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const LA_QC = /ad_click|ad_preview|^ad$|post|link|template|fallback|share/i;
const chuoiDau = (...xs: unknown[]) => xs.find((x): x is string => typeof x === "string" && x.trim() !== "")?.trim() ?? "";

const laHttps = (u: unknown): u is string => typeof u === "string" && /^https:\/\//i.test(u) && u.length <= 600;

/** Một tin Pancake → tin hiện trên thẻ (bong bóng). Tin đã gỡ hoặc rỗng thì null. */
/** Nút like của Messenger là một ảnh cố định trên máy chủ ảnh Facebook. */
const ANH_LIKE = /39178562_1505197616293642/;
function laCamXuc(a: any): boolean {
  const k = String(a?.type ?? "").toLowerCase();
  if (/sticker|reaction|like/.test(k)) return true;
  return /photo|image/.test(k) && ANH_LIKE.test(String(a?.url ?? a?.preview_url ?? a?.payload?.url ?? ""));
}

export function tinChoThe(m: any, page: string): TinThe | null {
  const luc = gioPancake(m?.inserted_at);
  if (!m?.id || !luc || m?.is_removed) return null;
  const f = m?.from ?? {};
  const laShop = String(f.id ?? "") === page || !!String(f.admin_name ?? "").trim() || !!f.uid || !!f.is_automated || !!f.ai_generated;
  const dk: any[] = Array.isArray(m?.attachments) ? m.attachments : [];
  const imgs = dk
    .filter((a) => /photo|image|sticker/i.test(String(a?.type ?? "")))
    .map((a) => a?.url ?? a?.preview_url ?? a?.payload?.url)
    .filter(laHttps)
    .slice(0, 6);
  const text = chuTin(m?.original_message ?? m?.message).slice(0, 1200);
  const who = laShop ? "shop" : "khach";
  // Quảng cáo / bài đăng khách bấm: giữ đường dẫn, mã quảng cáo, tên và ảnh nếu Pancake có trả.
  const a = dk.find((x) => LA_QC.test(String(x?.type ?? "")) && !/photo|image|sticker|video|audio|file/i.test(String(x?.type ?? "")));
  if (a || String(m.id).startsWith("ad-")) {
    const url = chuoiDau(a?.url, a?.link, a?.payload?.url, a?.post_url);
    const qc: TheQc = {
      url: laHttps(url) ? url : "",
      ad_id: chuoiDau(a?.ad_id, a?.payload?.ad_id, m?.ad_id).replace(/\D/g, "").slice(0, 30),
      ten: chuoiDau(a?.name, a?.title, a?.ad_name, a?.payload?.title).slice(0, 120),
      ma: "",
      anh: [a?.image_url, a?.picture, a?.thumbnail_url, a?.preview_url, a?.payload?.image_url, a?.post_attachments?.[0]?.url].find(laHttps) ?? "",
    };
    return { who: "shop", text, imgs, luc, qc };
  }
  // Khách chỉ gửi sticker / like / thả cảm xúc (thường sau khi chốt đơn): không phải câu hỏi.
  if (!laShop && !text && dk.length && dk.every(laCamXuc)) return { who, text: "👍", imgs: [], luc, cam_xuc: true };
  if (!text && !imgs.length) {
    if (!dk.length) return null;
    const kieu = String(dk[0]?.type ?? "").toLowerCase();
    return { who, text: /video/.test(kieu) ? "[video]" : /audio/.test(kieu) ? "[ghi âm]" : "[tệp đính kèm]", imgs: [], luc };
  }
  return { who, text, imgs, luc };
}

export interface HoiThoaiMoi {
  id: string;
  capNhat: number;
  ten: string;
  /** Mã các quảng cáo khách đã bấm (Pancake ghi ở hội thoại), mới nhất cuối. */
  adIds: string[];
}

export interface TenQc {
  ten: string;
  ma: string;
}

/** Hội thoại INBOX trong danh sách Pancake trả về: mã, giờ cập nhật, tên khách hiện trên Pancake. */
export function rutHoiThoaiMoi(c: any): HoiThoaiMoi | null {
  const id = String(c?.id ?? "");
  if (!id || id.length > 100 || String(c?.type ?? "INBOX").toUpperCase() !== "INBOX") return null;
  const ten = String(c?.from?.name ?? c?.customers?.[0]?.name ?? c?.page_customer?.name ?? "").trim().slice(0, 80);
  const adIds = (Array.isArray(c?.ad_ids) ? c.ad_ids : []).map((x: unknown) => String(x).replace(/\D/g, "")).filter(Boolean).slice(-10);
  return { id, capNhat: gioPancake(c?.updated_at), ten: ten || `Khách …${id.slice(-4)}`, adIds };
}

/** Mã thẻ = mã hội thoại Pancake, trùng cách phiên CSKH đặt mã thẻ, để máy chủ và AI ghi chung một thẻ. */
export const idThe = (_page: string, hoiThoai: string) => hoiThoai.slice(0, 120);

export type ViecKeo =
  | { viec: "bo_qua" }
  | { viec: "dong" }
  | { viec: "ghi"; trang_thai: TrangThai; rev: number; du_lieu: Record<string, unknown> };

/**
 * Quyết định làm gì với một hội thoại vừa đổi. Hàm thuần.
 * - Tin cuối của shop: khách đã được trả lời ở nơi khác → rút thẻ đang chờ (không đụng thẻ đã duyệt chờ gửi).
 * - Tin cuối của khách: tạo thẻ, hoặc cập nhật hội thoại của thẻ đang chờ; thẻ đã xong mà khách nhắn tiếp thì mở lại (rev + 1).
 * - `cho_soan` = AI chưa soạn cho tin khách mới nhất (so `soan_cho` AI ghi lúc soạn với giờ tin khách cuối).
 */
export function xuLyHoiThoai(
  h: HoiThoaiMoi,
  tin: TinThe[],
  p: Pick<PageKhoa, "id" | "ten">,
  cu: (Pick<TheRow, "rev" | "trang_thai" | "du_lieu"> & { cap_nhat?: string }) | null,
  tenQc: Map<string, TenQc> = new Map()
): ViecKeo {
  const ds = [...tin].sort((a, b) => a.luc - b.luc);
  // Điền tên quảng cáo và mã sản phẩm cho các thẻ quảng cáo trong đoạn chat. Thẻ không có mã quảng cáo thì lấy theo thứ tự
  // các quảng cáo khách đã bấm ở hội thoại (thẻ cuối ứng với quảng cáo mới nhất).
  const theQc = ds.filter((t) => t.qc);
  theQc.forEach((t, i) => {
    const q = t.qc!;
    if (!q.ad_id) q.ad_id = h.adIds[h.adIds.length - (theQc.length - i)] ?? "";
    const n = tenQc.get(q.ad_id);
    if (n) {
      q.ten = q.ten || n.ten;
      q.ma = n.ma;
    }
  });
  const qcCuoi = theQc[theQc.length - 1]?.qc ?? null;
  // Quyết định theo tin thật: bỏ qua tin khách chỉ có sticker / like ở cuối (vẫn hiện trong đoạn chat).
  const that = ds.filter((t) => !t.cam_xuc);
  const cuoi = that[that.length - 1];
  if (!cuoi) return { viec: "bo_qua" };
  if (cuoi.who === "shop") return cu && (cu.trang_thai === "cho" || cu.trang_thai === "soan_lai") ? { viec: "dong" } : { viec: "bo_qua" };
  if (cu?.trang_thai === "duyet") return { viec: "bo_qua" };
  // Các tin khách liền nhau ở cuối = câu khách đang hỏi.
  const duoi: TinThe[] = [];
  for (let i = that.length - 1; i >= 0 && that[i].who === "khach"; i--) duoi.unshift(that[i]);
  const customer_at = new Date(duoi[0].luc).toISOString();
  const tinCuoiLuc = new Date(cuoi.luc).toISOString();
  const old = (cu?.du_lieu ?? {}) as Record<string, unknown>;
  const moLai = !!cu && cu.trang_thai !== "cho" && cu.trang_thai !== "soan_lai";
  if (cu && !moLai && old.pk_tin_cuoi === tinCuoiLuc && old.pk_v === PHIEN_BAN_DOC) return { viec: "bo_qua" };
  // Thẻ AI tự ghi trước đó (chưa qua máy chủ kéo) mà đã có câu soạn, ghi SAU tin khách cuối: coi như đã soạn cho tin này.
  const aiDaSoan = !moLai && !!cu && old.nguon_tin !== "pancake" && typeof old.draft === "string" && old.draft.trim() !== "" && Date.parse(cu.cap_nhat ?? "") >= cuoi.luc;
  const choSoan = !aiDaSoan && old.soan_cho !== tinCuoiLuc;
  const du_lieu: Record<string, unknown> = {
    ...(moLai ? {} : old),
    ...(aiDaSoan ? { soan_cho: tinCuoiLuc } : {}),
    // Đơn đã dùng để rút thẻ: giữ khi thẻ mở lại, để khách nhắn tiếp thì thẻ ở lại trên bàn.
    ...(old.don_rut ? { don_rut: old.don_rut } : {}),
    customer: h.ten,
    channel: (!moLai && typeof old.channel === "string" && old.channel) || p.ten,
    page_id: p.id,
    conversation_id: h.id,
    nguon_tin: "pancake",
    customer_at,
    pk_tin_cuoi: tinCuoiLuc,
    pk_v: PHIEN_BAN_DOC,
    ask: duoi.map((t) => t.text || "[ảnh]").join(" · ").slice(0, 600),
    customer_images: duoi.flatMap((t) => t.imgs).slice(0, 6),
    thread: ds.slice(-SO_TIN).map((t) => ({ who: t.who, text: t.text, imgs: t.imgs, luc: new Date(t.luc).toISOString(), ...(t.qc ? { qc: t.qc } : {}) })),
    // Quảng cáo khách bấm gần nhất (để người duyệt và AI biết khách đang hỏi mẫu nào).
    quang_cao: qcCuoi && (qcCuoi.ten || qcCuoi.ma || qcCuoi.url) ? qcCuoi : dienQcCu(old.quang_cao, tenQc),
    cho_soan: choSoan,
  };
  if (typeof du_lieu.draft !== "string") du_lieu.draft = "";
  return { viec: "ghi", trang_thai: "cho", rev: cu ? (moLai ? cu.rev + 1 : cu.rev) : 0, du_lieu };
}

/**
 * Kéo một lượt. Trả tóm tắt; không ném lỗi vì một page hỏng (ghi vào `loi`).
 * Chống kéo dồn: ghi giờ kéo vào cham_khach_kv('trang_thai') trước khi kéo; chưa đủ GIAN_CACH_MS thì bỏ qua.
 */
/**
 * Bàn chăm khách tạm dừng (anh Tùng chốt 12/12/2026): khối soan_api có tam_dung = true thì máy chủ không kéo tin
 * từ Pancake (cả đường 6 giây lẫn webhook) và không soạn câu. Bật lại: đặt tam_dung = false.
 */
export async function banTamDung(): Promise<boolean> {
  const { data } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "soan_api").maybeSingle();
  return (data?.du_lieu as any)?.tam_dung === true;
}

export async function keoTin(now: number = Date.now(), hanMs = 20_000) {
  if (await banTamDung()) return { bo_qua: "Bàn chăm khách đang tạm dừng" };
  const pages = pageTokens();
  if (!pages.length) return { bo_qua: "Chưa đặt PANCAKE_PAGE_TOKENS trên máy chủ" };
  const { data: tt } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "trang_thai").maybeSingle();
  const trangThai = ((tt?.du_lieu ?? {}) as Record<string, any>) || {};
  if (now - Number(trangThai.keo_luc ?? 0) < GIAN_CACH_MS) return { bo_qua: "vừa kéo" };
  const daXem: Record<string, number> = trangThai.da_xem_v === PHIEN_BAN_DOC ? { ...(trangThai.da_xem ?? {}) } : {};
  await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...trangThai, keo_luc: now }, cap_nhat: new Date(now).toISOString() });

  const tu = now - CUA_SO_GIO * 3600_000;
  const out = { moi: 0, cap_nhat: 0, dong: 0, da_doc: 0, loi: [] as string[], dinh_kem_la: {} as Record<string, string[]> };
  // Luân phiên page đọc trước: page đông khách (Magic Kids) không ăn hết thời gian của lượt, page sau vẫn tới lượt.
  const vong = (Number(trangThai.vong ?? 0) || 0) % pages.length;
  const thuTu = [...pages.slice(vong), ...pages.slice(0, vong)];
  for (const p of thuTu) {
    if (Date.now() - now > hanMs) break;
    try {
      const body = await lay(`/v2/pages/${encodeURIComponent(p.id)}/conversations`, { page_access_token: p.khoa, since: String(Math.floor(tu / 1000)), until: String(Math.ceil(now / 1000) + 60), order_by: "updated_at" }, `hội thoại ${p.ten}`);
      const ds = ((body?.conversations ?? []) as any[]).map(rutHoiThoaiMoi).filter((h): h is HoiThoaiMoi => !!h && h.capNhat >= tu);
      const doi = ds.filter((h) => daXem[`${p.id}|${h.id}`] !== h.capNhat).sort((a, b) => b.capNhat - a.capNhat).slice(0, TOI_DA_MOI_PAGE);
      if (!doi.length) continue;
      const ids = doi.map((h) => idThe(p.id, h.id));
      const { data: cuRows, error } = await db().from("cham_khach_the").select("id, rev, trang_thai, du_lieu, cap_nhat").in("id", ids);
      if (error) throw new Error(error.message);
      const cu = new Map((cuRows ?? []).map((r) => [r.id, r as Pick<TheRow, "rev" | "trang_thai" | "du_lieu"> & { id: string; cap_nhat: string }]));
      const tenQc = await docTenQc(doi.flatMap((h) => h.adIds));
      // Số đơn cũ của khách (đơn POS khớp hội thoại), gắn sẵn vào thẻ để AI không phải tra.
      const dc = await donCu(ids);
      for (const h of doi) {
        if (Date.now() - now > hanMs) break;
        const mb = await lay(`/v1/pages/${encodeURIComponent(p.id)}/conversations/${encodeURIComponent(h.id)}/messages`, { page_access_token: p.khoa }, "tin nhắn");
        out.da_doc++;
        const tin = ((mb?.messages ?? []) as any[]).map((m) => tinChoThe(m, p.id)).filter((t): t is TinThe => !!t);
        // Ghi lại TÊN TRƯỜNG (không ghi giá trị) của các tệp đính kèm không phải ảnh, để biết Pancake trả gì cho thẻ quảng cáo / sản phẩm.
        for (const m of (mb?.messages ?? []) as any[])
          for (const a of Array.isArray(m?.attachments) ? m.attachments : []) {
            const k = String(a?.type ?? "?").slice(0, 30);
            if (/^(photo|image|sticker)$/i.test(k) || out.dinh_kem_la[k]) continue;
            out.dinh_kem_la[k] = [...Object.keys(a ?? {}), ...Object.keys(a?.payload ?? {}).map((x) => `payload.${x}`)].slice(0, 40);
          }
        const id = idThe(p.id, h.id);
        const v = xuLyHoiThoai(h, tin, p, cu.get(id) ?? null, await boSungTenQc(tenQc, tin));
        const luc = new Date().toISOString();
        if (v.viec === "dong") {
          const r = await db().from("cham_khach_the").update({ trang_thai: "dong", cap_nhat: luc }).eq("id", id).in("trang_thai", ["cho", "soan_lai"]);
          if (r.error) throw new Error(r.error.message);
          out.dong++;
        } else if (v.viec === "ghi") {
          const d = dc.get(id);
          v.du_lieu.don_cu = d ? { so: d.so, gan_nhat: d.gan_nhat, tu: "2026-11-20" } : { so: 0, tu: "2026-11-20" };
          const r = await db().from("cham_khach_the").upsert({ id, rev: v.rev, kenh: String(v.du_lieu.channel ?? p.ten), trang_thai: v.trang_thai, du_lieu: v.du_lieu, nguon: "pancake", cap_nhat: luc });
          if (r.error) throw new Error(r.error.message);
          if (cu.has(id)) out.cap_nhat++;
          else out.moi++;
        }
        daXem[`${p.id}|${h.id}`] = h.capNhat;
      }
    } catch (err) {
      out.loi.push(`${p.ten}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
    }
  }
  // Khách đã có đơn trên Pancake POS (sale lên đơn không nhắn lại): rút thẻ. Tối đa 2 phút một lần.
  let donLuc = Number(trangThai.don_luc ?? 0);
  if (now - donLuc >= GIAN_CACH_DON_MS && Date.now() - now < hanMs) {
    donLuc = now;
    const r = await rutTheCoDon(now);
    out.dong += r.rut;
    (out as Record<string, unknown>).co_don = r.rut;
    if (r.loi) out.loi.push(r.loi);
  }
  // Giữ sổ "đã xem" gọn: chỉ hội thoại còn trong cửa sổ.
  for (const k of Object.keys(daXem)) if (daXem[k] < tu) delete daXem[k];
  const luc = new Date().toISOString();
  await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...trangThai, keo_luc: now, vong: vong + 1, don_luc: donLuc, da_xem: daXem, da_xem_v: PHIEN_BAN_DOC, updated: luc, keo_loi: out.loi.length ? out.loi : undefined }, cap_nhat: luc });
  return out;
}

/**
 * Mã sản phẩm của một quảng cáo. Ưu tiên mã ở đầu TÊN quảng cáo (quy ước đặt tên QD26036-P01-A01): đó là mẫu quảng cáo đang chạy.
 * Cột product_code của fb_ad_daily là mã BÁN NHIỀU NHẤT qua quảng cáo (khách bấm quảng cáo quần nhưng mua áo thì ra mã áo),
 * nên chỉ dùng khi tên quảng cáo không có mã.
 */
export function maCuaQuangCao(ten: string, maBanNhieu: string): string {
  // Quảng cáo nhiều mẫu ghi các mã nối bằng dấu chấm / cộng / phẩy ở đầu tên, vd "ADT26001.ADT26002-P01-A01"
  // (Ngọc Anh đề nghị 12/12): lấy đủ các mã, nối bằng dấu phẩy.
  const dau = /^[A-Z]{2,4}\d{5}(?![0-9])(?:\s*[.+,]\s*[A-Z]{2,4}\d{5}(?![0-9]))*/.exec(ten.trim().toUpperCase())?.[0];
  return dau ? [...new Set(dau.split(/\s*[.+,]\s*/))].join(",") : maBanNhieu;
}

/** Tên quảng cáo và mã sản phẩm theo mã quảng cáo, từ bảng số quảng cáo Facebook (fb_ad_daily). Lỗi thì trả rỗng. */
/**
 * Bổ sung tên quảng cáo cho các mã quảng cáo nằm trong tin nhắn (thẻ quảng cáo) mà chưa có trong bảng tra.
 * Hội thoại đến qua webhook thường không kèm ad_ids ở cấp hội thoại, nên trước đây máy không biết khách đến từ mã nào
 * (Ngọc Anh báo 12/12: khách từ QC QD26036 bị soạn QD26001 + QD26002).
 */
async function boSungTenQc(tenQc: Map<string, TenQc>, tin: TinThe[], them: string[] = []): Promise<Map<string, TenQc>> {
  const thieu = [...new Set([...tin.map((t) => t.qc?.ad_id ?? ""), ...them].filter((x) => x && !tenQc.has(x)))];
  if (!thieu.length) return tenQc;
  const moi = await docTenQc(thieu);
  return new Map([...tenQc, ...moi]);
}

async function docTenQc(adIds: string[]): Promise<Map<string, TenQc>> {
  const out = new Map<string, TenQc>();
  const ids = [...new Set(adIds.filter(Boolean))].slice(0, 200);
  if (!ids.length) return out;
  const { data, error } = await db().from("fb_ad_daily").select("ad_id, ad_name, product_code, ngay").in("ad_id", ids).order("ngay", { ascending: false }).limit(2000);
  if (error) return out;
  for (const r of data ?? []) {
    const cu = out.get(r.ad_id);
    if (!cu) out.set(r.ad_id, { ten: String(r.ad_name ?? ""), ma: String(r.product_code ?? "") });
    else if (!cu.ma && r.product_code) cu.ma = String(r.product_code);
  }
  for (const v of out.values()) v.ma = maCuaQuangCao(v.ten, v.ma);
  return out;
}

/** Quảng cáo đã lưu trên thẻ mà còn thiếu tên/mã: điền theo bảng tra nếu có. Hàm thuần. */
export function dienQcCu(qc: any, tenQc: Map<string, TenQc>): any {
  if (!qc || typeof qc !== "object") return qc ?? null;
  const n = qc.ad_id ? tenQc.get(String(qc.ad_id)) : undefined;
  if (!n || (qc.ma && qc.ten)) return qc;
  return { ...qc, ten: qc.ten || n.ten, ma: qc.ma || n.ma };
}

/** Thẻ đang chờ AI soạn câu (cho phiên CSKH): tin khách mới mà chưa có câu soạn cho tin đó. Cũ trước. */
export async function docCanSoan(toiDa = 30) {
  const { data, error } = await db().from("cham_khach_the").select("id, rev, kenh, trang_thai, du_lieu, tao_luc").eq("trang_thai", "cho").eq("du_lieu->>cho_soan", "true").order("tao_luc").limit(toiDa);
  if (error) throw error;
  // Thẻ máy chủ đang / sắp soạn bằng API thì để máy chủ làm, AI trên máy không soạn trùng.
  const { deAiMay, docCauHinh } = await import("./cham-khach-soan");
  const apiBat = (await docCauHinh()).cauHinh.bat;
  return (data ?? []).filter((r) => deAiMay(r.du_lieu as Record<string, any>, apiBat)).map((r) => {
    const d = r.du_lieu as Record<string, unknown>;
    return {
      id: r.id, rev: r.rev, kenh: r.kenh, customer: d.customer, customer_at: d.customer_at, ask: d.ask, customer_images: d.customer_images, thread: d.thread,
      page_id: d.page_id, conversation_id: d.conversation_id, quang_cao: d.quang_cao ?? null, cau_soan_cu: d.draft || null, san_pham_cu: d.products ?? null, don_cu: d.don_cu ?? null,
    };
  });
}

/**
 * Webhook Pancake (anh Tùng 11/12/2026: "thử làm webhook pancake"): khi Pancake báo có tin mới trong một hội thoại INBOX,
 * đọc ngay hội thoại đó thành thẻ (giống một vòng của keoTin cho đúng 1 hội thoại), không chờ lượt kéo.
 * Trả việc đã làm. Ném lỗi để route ghi lại; route luôn trả 200 cho Pancake.
 */
export async function keoMotHoiThoai(pageId: string, hoiThoai: any): Promise<{ viec: string; id?: string }> {
  if (await banTamDung()) return { viec: "bo_qua: Bàn chăm khách đang tạm dừng" };
  const p = pageTokens().find((x) => x.id === pageId);
  if (!p) return { viec: "bo_qua: page chưa có khóa" };
  const h0 = rutHoiThoaiMoi(hoiThoai);
  if (!h0) return { viec: "bo_qua: không phải hội thoại inbox" };
  const h = { ...h0, capNhat: h0.capNhat || Date.now() };
  const id = idThe(p.id, h.id);
  const [{ data: cuRow, error }, mb, tenQc, dc] = await Promise.all([
    db().from("cham_khach_the").select("id, rev, trang_thai, du_lieu, cap_nhat").eq("id", id).maybeSingle(),
    lay(`/v1/pages/${encodeURIComponent(p.id)}/conversations/${encodeURIComponent(h.id)}/messages`, { page_access_token: p.khoa }, "tin nhắn"),
    docTenQc(h.adIds),
    donCu([id]),
  ]);
  if (error) throw new Error(error.message);
  const cu = (cuRow ?? null) as (Pick<TheRow, "rev" | "trang_thai" | "du_lieu"> & { cap_nhat?: string }) | null;
  // Hội thoại webhook có thể không kèm ad_ids: giữ quảng cáo đã biết của thẻ.
  const tin = ((mb?.messages ?? []) as any[]).map((m) => tinChoThe(m, p.id)).filter((t): t is TinThe => !!t);
  // Hội thoại trong webhook có thể thiếu tên khách: lấy tên từ tin của khách, không có thì giữ tên trên thẻ.
  if (!String(hoiThoai?.from?.name ?? "").trim()) {
    const tenTin = ((mb?.messages ?? []) as any[]).map((m) => m?.from).find((f) => f && String(f.id ?? "") !== p.id && !f.admin_name && String(f.name ?? "").trim())?.name;
    const ten = String(tenTin ?? (cu?.du_lieu as any)?.customer ?? "").trim();
    if (ten) h.ten = ten.slice(0, 80);
  }
  const qcCu = String(((cu?.du_lieu as any)?.quang_cao?.ad_id) ?? "");
  const v = xuLyHoiThoai(h, tin, p, cu, await boSungTenQc(tenQc, tin, qcCu ? [qcCu] : []));
  const luc = new Date().toISOString();
  if (v.viec === "dong") {
    const r = await db().from("cham_khach_the").update({ trang_thai: "dong", cap_nhat: luc }).eq("id", id).in("trang_thai", ["cho", "soan_lai"]);
    if (r.error) throw new Error(r.error.message);
    return { viec: "dong", id };
  }
  if (v.viec === "ghi") {
    const d = dc.get(id);
    v.du_lieu.don_cu = d ? { so: d.so, gan_nhat: d.gan_nhat, tu: "2026-11-20" } : { so: 0, tu: "2026-11-20" };
    if (!v.du_lieu.quang_cao && (cu?.du_lieu as any)?.quang_cao) v.du_lieu.quang_cao = (cu?.du_lieu as any).quang_cao;
    const r = await db().from("cham_khach_the").upsert({ id, rev: v.rev, kenh: String(v.du_lieu.channel ?? p.ten), trang_thai: v.trang_thai, du_lieu: v.du_lieu, nguon: "pancake", cap_nhat: luc });
    if (r.error) throw new Error(r.error.message);
    return { viec: cu ? "cap_nhat" : "moi", id };
  }
  return { viec: "bo_qua", id };
}
