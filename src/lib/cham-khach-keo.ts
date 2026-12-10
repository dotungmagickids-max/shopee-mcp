/**
 * Bàn chăm khách: máy chủ tự kéo tin khách từ Pancake thành thẻ, KHÔNG dùng AI (anh Tùng chốt 11/12/2026: "được, làm luôn").
 * Mục đích: tin khách hiện ngay trên bàn với dòng "đang soạn"; AI (phiên CSKH) chỉ thức khi có thẻ cần soạn, không phải tự quét các kênh.
 * CHỈ ĐỌC Pancake (lệnh GET qua PANCAKE_PAGE_TOKENS). Không gửi tin, không gắn thẻ Pancake.
 * Chỉ các page có khóa trong PANCAKE_PAGE_TOKENS và hội thoại INBOX; kênh khác AI vẫn tự ghi thẻ như cũ.
 */
import { db } from "./supabase";
import { boThe, gioPancake, pageTokens, type PageKhoa } from "./cskh/pancake-chat";
import type { TheRow, TrangThai } from "./cham-khach";

const BASE = "https://pages.fm/api/public_api";
/** Chỉ xét hội thoại có hoạt động trong ngần này giờ. */
export const CUA_SO_GIO = 6;
/** Mỗi lượt kéo, mỗi page đọc tin của tối đa ngần này hội thoại vừa đổi. */
const TOI_DA_MOI_PAGE = 12;
/** Hai lượt kéo cách nhau ít nhất ngần này mili giây (nhiều người mở trang cùng lúc vẫn chỉ kéo một lần). */
export const GIAN_CACH_MS = 12_000;
const SO_TIN = 12;

async function lay(duong: string, thamSo: Record<string, string>, nhan: string): Promise<any> {
  const res = await fetch(`${BASE}${duong}?${new URLSearchParams(thamSo)}`, { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Pancake chat HTTP ${res.status} (${nhan})`);
  const body: any = await res.json();
  if (body?.success === false) throw new Error(`Pancake chat: ${String(body?.message ?? "lỗi").slice(0, 120)} (${nhan})`);
  return body;
}

export interface TinThe {
  who: "khach" | "shop";
  text: string;
  imgs: string[];
  luc: number;
}

const laHttps = (u: unknown): u is string => typeof u === "string" && /^https:\/\//i.test(u) && u.length <= 600;

/** Một tin Pancake → tin hiện trên thẻ (bong bóng). Tin đã gỡ hoặc rỗng thì null. */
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
  const text = boThe(m?.original_message ?? m?.message).slice(0, 600);
  if (!text && !imgs.length) return dk.length ? { who: laShop ? "shop" : "khach", text: "[tệp đính kèm]", imgs: [], luc } : null;
  return { who: laShop ? "shop" : "khach", text, imgs, luc };
}

export interface HoiThoaiMoi {
  id: string;
  capNhat: number;
  ten: string;
}

/** Hội thoại INBOX trong danh sách Pancake trả về: mã, giờ cập nhật, tên khách hiện trên Pancake. */
export function rutHoiThoaiMoi(c: any): HoiThoaiMoi | null {
  const id = String(c?.id ?? "");
  if (!id || id.length > 100 || String(c?.type ?? "INBOX").toUpperCase() !== "INBOX") return null;
  const ten = String(c?.from?.name ?? c?.customers?.[0]?.name ?? c?.page_customer?.name ?? "").trim().slice(0, 80);
  return { id, capNhat: gioPancake(c?.updated_at), ten: ten || `Khách …${id.slice(-4)}` };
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
export function xuLyHoiThoai(h: HoiThoaiMoi, tin: TinThe[], p: Pick<PageKhoa, "id" | "ten">, cu: (Pick<TheRow, "rev" | "trang_thai" | "du_lieu"> & { cap_nhat?: string }) | null): ViecKeo {
  const ds = [...tin].sort((a, b) => a.luc - b.luc);
  const cuoi = ds[ds.length - 1];
  if (!cuoi) return { viec: "bo_qua" };
  if (cuoi.who === "shop") return cu && (cu.trang_thai === "cho" || cu.trang_thai === "soan_lai") ? { viec: "dong" } : { viec: "bo_qua" };
  if (cu?.trang_thai === "duyet") return { viec: "bo_qua" };
  // Các tin khách liền nhau ở cuối = câu khách đang hỏi.
  const duoi: TinThe[] = [];
  for (let i = ds.length - 1; i >= 0 && ds[i].who === "khach"; i--) duoi.unshift(ds[i]);
  const customer_at = new Date(duoi[0].luc).toISOString();
  const tinCuoiLuc = new Date(cuoi.luc).toISOString();
  const old = (cu?.du_lieu ?? {}) as Record<string, unknown>;
  const moLai = !!cu && cu.trang_thai !== "cho" && cu.trang_thai !== "soan_lai";
  if (cu && !moLai && old.pk_tin_cuoi === tinCuoiLuc) return { viec: "bo_qua" };
  // Thẻ AI tự ghi trước đó (chưa qua máy chủ kéo) mà đã có câu soạn, ghi SAU tin khách cuối: coi như đã soạn cho tin này.
  const aiDaSoan = !moLai && !!cu && old.nguon_tin !== "pancake" && typeof old.draft === "string" && old.draft.trim() !== "" && Date.parse(cu.cap_nhat ?? "") >= cuoi.luc;
  const choSoan = !aiDaSoan && old.soan_cho !== tinCuoiLuc;
  const du_lieu: Record<string, unknown> = {
    ...(moLai ? {} : old),
    ...(aiDaSoan ? { soan_cho: tinCuoiLuc } : {}),
    customer: h.ten,
    channel: (!moLai && typeof old.channel === "string" && old.channel) || p.ten,
    page_id: p.id,
    conversation_id: h.id,
    nguon_tin: "pancake",
    customer_at,
    pk_tin_cuoi: tinCuoiLuc,
    ask: duoi.map((t) => t.text || "[ảnh]").join(" · ").slice(0, 600),
    customer_images: duoi.flatMap((t) => t.imgs).slice(0, 6),
    thread: ds.slice(-SO_TIN).map((t) => ({ who: t.who, text: t.text, imgs: t.imgs })),
    cho_soan: choSoan,
  };
  if (typeof du_lieu.draft !== "string") du_lieu.draft = "";
  return { viec: "ghi", trang_thai: "cho", rev: cu ? (moLai ? cu.rev + 1 : cu.rev) : 0, du_lieu };
}

/**
 * Kéo một lượt. Trả tóm tắt; không ném lỗi vì một page hỏng (ghi vào `loi`).
 * Chống kéo dồn: ghi giờ kéo vào cham_khach_kv('trang_thai') trước khi kéo; chưa đủ GIAN_CACH_MS thì bỏ qua.
 */
export async function keoTin(now: number = Date.now(), hanMs = 20_000) {
  const pages = pageTokens();
  if (!pages.length) return { bo_qua: "Chưa đặt PANCAKE_PAGE_TOKENS trên máy chủ" };
  const { data: tt } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "trang_thai").maybeSingle();
  const trangThai = ((tt?.du_lieu ?? {}) as Record<string, any>) || {};
  if (now - Number(trangThai.keo_luc ?? 0) < GIAN_CACH_MS) return { bo_qua: "vừa kéo" };
  const daXem: Record<string, number> = { ...(trangThai.da_xem ?? {}) };
  await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...trangThai, keo_luc: now }, cap_nhat: new Date(now).toISOString() });

  const tu = now - CUA_SO_GIO * 3600_000;
  const out = { moi: 0, cap_nhat: 0, dong: 0, da_doc: 0, loi: [] as string[] };
  for (const p of pages) {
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
      for (const h of doi) {
        if (Date.now() - now > hanMs) break;
        const mb = await lay(`/v1/pages/${encodeURIComponent(p.id)}/conversations/${encodeURIComponent(h.id)}/messages`, { page_access_token: p.khoa }, "tin nhắn");
        out.da_doc++;
        const tin = ((mb?.messages ?? []) as any[]).map((m) => tinChoThe(m, p.id)).filter((t): t is TinThe => !!t);
        const id = idThe(p.id, h.id);
        const v = xuLyHoiThoai(h, tin, p, cu.get(id) ?? null);
        const luc = new Date().toISOString();
        if (v.viec === "dong") {
          const r = await db().from("cham_khach_the").update({ trang_thai: "dong", cap_nhat: luc }).eq("id", id).in("trang_thai", ["cho", "soan_lai"]);
          if (r.error) throw new Error(r.error.message);
          out.dong++;
        } else if (v.viec === "ghi") {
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
  // Giữ sổ "đã xem" gọn: chỉ hội thoại còn trong cửa sổ.
  for (const k of Object.keys(daXem)) if (daXem[k] < tu) delete daXem[k];
  const luc = new Date().toISOString();
  await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...trangThai, keo_luc: now, da_xem: daXem, updated: luc, keo_loi: out.loi.length ? out.loi : undefined }, cap_nhat: luc });
  return out;
}

/** Thẻ đang chờ AI soạn câu (cho phiên CSKH): tin khách mới mà chưa có câu soạn cho tin đó. Cũ trước. */
export async function docCanSoan(toiDa = 30) {
  const { data, error } = await db().from("cham_khach_the").select("id, rev, kenh, trang_thai, du_lieu, tao_luc").eq("trang_thai", "cho").eq("du_lieu->>cho_soan", "true").order("tao_luc").limit(toiDa);
  if (error) throw error;
  return (data ?? []).map((r) => {
    const d = r.du_lieu as Record<string, unknown>;
    return {
      id: r.id, rev: r.rev, kenh: r.kenh, customer: d.customer, customer_at: d.customer_at, ask: d.ask, customer_images: d.customer_images, thread: d.thread,
      page_id: d.page_id, conversation_id: d.conversation_id, cau_soan_cu: d.draft || null, san_pham_cu: d.products ?? null,
    };
  });
}
