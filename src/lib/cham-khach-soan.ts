/**
 * Bàn chăm khách: MÁY CHỦ TỰ SOẠN CÂU bằng Claude API ngay khi tin khách vào bàn (anh Tùng 11/12/2026: AI trên máy soạn
 * ~1 phút/khách là chậm, "nếu phương án dùng API thì khả năng nhanh hơn"). Người vẫn duyệt từng câu trước khi gửi.
 *
 * TẮT mặc định. Bật bằng khối `soan_api` trong cham_khach_kv: {bat: true, model: "claude-sonnet-5-5"}.
 * Luật soạn câu lấy từ khối `luat_soan` ({text}) do phòng CSKH giữ (bản gọn của sổ tay, không có dữ liệu khách).
 * Mô hình: "gemini-…" (anh Tùng 11/12: "kết nối với api gemini"; khóa GEMINI_API_KEY trên Vercel, gói trả phí) hoặc "claude-…"
 * (khóa CSKH_AI_API_KEY / ANTHROPIC_API_KEY). Mặc định Gemini Flash.
 * Lỗi hay tắt thì thẻ vẫn ở "cần soạn" để phòng Trực chat (AI trên máy) soạn như cũ.
 */
import Anthropic from "@anthropic-ai/sdk";
import { db } from "./supabase";
import { ghiThe } from "./cham-khach";

/** Mô hình mặc định: Gemini Flash (anh Tùng 11/12/2026 chọn kết nối Gemini). Đổi bằng khối soan_api.model. */
export const MODEL_MAC_DINH = "gemini-3.6-flash";

export interface CauHinhSoan {
  bat: boolean;
  model: string;
}

/** Thẻ đang có lượt soạn API chạy trong ngần này mili giây thì lượt khác (và phòng Trực chat) bỏ qua. */
export const GIU_SOAN_MS = 90_000;
const TOI_DA_MOI_LUOT = 4;

const HUONG_DAN = `Em là nhân viên sale chat của shop quần áo trẻ em Magickids (bé 7–13 tuổi). Em soạn MỘT câu trả lời cho tin nhắn khách trên Facebook. Người của shop sẽ đọc, sửa nếu cần, rồi mới gửi.

Bắt buộc:
- Viết tiếng Việt tự nhiên như người thật nhắn tin, xưng "em", gọi khách "chị" (hoặc "anh" nếu khách là nam rõ ràng). Ngắn gọn, đọc vừa màn hình điện thoại.
- Xác định đúng mẫu khách đang hỏi theo thứ tự: (1) ẢNH KHÁCH GỬI (so với ảnh trong DANH MỤC), (2) mẫu shop đã báo giá / gửi ảnh trước đó trong đoạn chat, (3) cuối cùng mới đến quảng cáo khách bấm. Quảng cáo có thể là mẫu khác mẫu khách đang hỏi. Không chắc thì "chac": "ngo" và hỏi lại khách.
- Chỉ dùng giá, màu, size, tồn kho có trong DANH MỤC và TỒN KHO bên dưới. Không bịa số. Không hứa giảm giá, tặng quà, miễn ship ngoài chính sách.
- Khách đến từ quảng cáo mà QUẢNG CÁO KHÁCH BẤM không ghi mã hàng (ma rỗng), và ảnh khách gửi cũng không chỉ rõ mã: không đoán theo chữ (vd "vải gió"); để "chac" = "ngo" và ghi "warn": "Chưa rõ quảng cáo khách bấm là mã nào, kiểm trước khi gửi".
- Tuyệt đối không để chỗ trống chờ điền như [GIÁ], [tên], XXX. Thiếu thông tin thì hỏi khách hoặc ghi vào "warn".
- Kết thúc bằng một câu hỏi hoặc lời mời để khách trả lời tiếp.
- Ca khiếu nại, đổi trả, sỉ/cộng tác viên, câu hỏi ngoài kiến thức: không tự trả lời, để "draft" rỗng và ghi lý do vào "warn".

Trả về DUY NHẤT một khối JSON, không có chữ nào khác:
{"draft": "câu trả lời", "products": [{"ma": "mã hàng khách hỏi"}], "size": "size đề xuất hoặc rỗng", "chac": "chac|ngo|khong (mức chắc chắn về sản phẩm khách hỏi)", "can_cu": "vì sao chọn sản phẩm/size", "images": ["đường dẫn ảnh lấy đúng từ DANH MỤC, tối đa 4"], "upsell_in_draft": ["mã bán kèm có nhắc trong câu"], "warn": "điều người duyệt cần xem, hoặc rỗng", "tag_after": "thẻ Pancake nên gắn sau khi gửi, vd Quan tâm / Cho size / Đợi chốt, hoặc rỗng", "het_size": [{"ma": "mã", "mau": "màu hoặc rỗng", "size": "size"}]}
"het_size": chỉ ghi khi khách hỏi/muốn một màu × size mà TỒN bằng 0 hoặc mã không có size đó; không có thì để [].`;

export async function docCauHinh(): Promise<{ cauHinh: CauHinhSoan; luat: string; danhMuc: unknown[]; combo: unknown[]; ton: Record<string, unknown> }> {
  const { data } = await db().from("cham_khach_kv").select("khoa, du_lieu").in("khoa", ["soan_api", "luat_soan", "danh_muc", "combo", "ton"]);
  const by = new Map((data ?? []).map((r) => [r.khoa as string, r.du_lieu as any]));
  const c = (by.get("soan_api") ?? {}) as Partial<CauHinhSoan>;
  return {
    cauHinh: { bat: c.bat === true, model: typeof c.model === "string" && /^(claude|gemini)-[a-z0-9.-]+$/.test(c.model) ? c.model : MODEL_MAC_DINH },
    luat: String((by.get("luat_soan") ?? {}).text ?? ""),
    danhMuc: (by.get("danh_muc") ?? []) as unknown[],
    combo: (by.get("combo") ?? []) as unknown[],
    ton: ((by.get("ton") ?? {}).ton ?? {}) as Record<string, unknown>,
  };
}

/**
 * Thẻ cần soạn này có để AI trên máy (phòng Trực chat) soạn không. Hàm thuần.
 * Không, khi: máy chủ đang soạn API (dưới 90 giây), hoặc API đang bật và tin khách còn mới (dưới 90 giây) mà API
 * chưa bỏ thẻ này — máy chủ sẽ soạn trong vài giây. Thẻ API đã bỏ (soan_api_bo = tin khách) thì để phòng soạn.
 */
export function deAiMay(du: Record<string, any>, apiBat: boolean, now = Date.now()): boolean {
  if (now - Number(du?.soan_api_dang ?? 0) <= GIU_SOAN_MS) return false;
  const tin = Date.parse(String(du?.pk_tin_cuoi ?? ""));
  if (apiBat && !Number.isNaN(tin) && now - tin <= GIU_SOAN_MS && du?.soan_api_bo !== du?.pk_tin_cuoi) return false;
  return true;
}

/** Ảnh bảng size Magickids (luật soạn câu mục bảng size). */
export const ANH_BANG_SIZE = "https://content.pancake.vn/2-2606/2026/6/2/b31b3830c424d1fde7291c745f6f3b47cc640de6.jpg";

/**
 * Gắn ảnh theo luật, không trông vào việc AI nhớ (11/12: câu Gemini nhắc ADT25002 mà không có ảnh, hỏi số đo mà
 * không kèm bảng size; chị Vân phải bấm Soạn lại). Hàm thuần.
 * - Mỗi mẫu nhắc trong câu (sản phẩm khách hỏi + mẫu bán kèm có trong câu) có ít nhất 1 ảnh của mẫu đó (luật 13r).
 * - Câu hỏi chiều cao / cân nặng / tư vấn size thì kèm ảnh bảng size, trừ khi shop đã gửi bảng size trong đoạn chat (13s).
 * Tối đa 6 ảnh, ảnh AI chọn đứng trước.
 */
export function ganAnhTheoLuat(draft: string, maNhac: string[], images: string[], danhMuc: any[], thread: any[] = []): string[] {
  const out = [...images];
  for (const ma of [...new Set(maNhac)]) {
    const anh = ((danhMuc.find((k) => k?.ma === ma)?.images ?? []) as unknown[]).map(String).filter(Boolean);
    if (anh.length && !anh.some((u) => out.includes(u))) out.push(anh[0]);
  }
  const hoiSo = /chiều cao|cân nặng|cao bao nhiêu|nặng bao nhiêu|bao nhiêu (kg|cân)|số đo|bảng size/i.test(draft);
  const daGuiBang = thread.some((t) => t?.who === "shop" && JSON.stringify(t).includes("b31b3830c424d1fde7291c745f6f3b47cc640de6"));
  if (hoiSo && !daGuiBang && !out.includes(ANH_BANG_SIZE)) out.push(ANH_BANG_SIZE);
  return [...new Set(out)].slice(0, 6);
}

/** Phần hệ thống: hướng dẫn cố định + luật shop + danh mục, combo (ít đổi, đặt mốc lưu đệm). Hàm thuần. */
export function phanHeThong(luat: string, danhMuc: unknown[], combo: unknown[]): string {
  return `${HUONG_DAN}\n\nLUẬT CỦA SHOP:\n${luat || "(chưa có)"}\n\nDANH MỤC (mã, tên, giá, màu, ảnh, mã nên bán kèm):\n${JSON.stringify(danhMuc)}\n\nCOMBO:\n${JSON.stringify(combo)}`;
}

/** Phần riêng của thẻ: hội thoại, câu khách hỏi, quảng cáo khách bấm, đơn cũ, tồn các mã liên quan. Hàm thuần. */
export function phanThe(du: Record<string, any>, ton: Record<string, unknown>): string {
  const ma = new Set<string>();
  for (const m of String(du.quang_cao?.ma ?? "").split(",")) if (m.trim()) ma.add(m.trim());
  for (const p of du.products ?? []) if (p?.ma) ma.add(String(p.ma));
  const tonLienQuan = Object.fromEntries([...ma].filter((m) => ton[m]).map((m) => [m, ton[m]]));
  const dong = ((du.thread ?? []) as any[]).map((t) => `${t.who === "shop" ? "SHOP" : "KHÁCH"}${t.luc ? ` (${String(t.luc).slice(11, 16)})` : ""}: ${t.qc ? `[bấm quảng cáo ${t.qc.ten || ""} mã ${t.qc.ma || "?"}] ` : ""}${t.text || ""}${(t.imgs ?? []).length ? ` [${t.imgs.length} ảnh]` : ""}`);
  return [
    `Kênh: ${du.channel ?? ""}`,
    du.quang_cao ? `Khách bấm quảng cáo: ${du.quang_cao.ten ?? ""} (mã ${du.quang_cao.ma ?? "?"})` : "",
    du.don_cu?.so ? `Khách cũ: đã mua ${du.don_cu.so} đơn` : "Khách mới hoặc chưa có đơn từ 20/11",
    `TỒN KHO các mã liên quan (mã → màu → size → số còn bán):\n${JSON.stringify(tonLienQuan)}`,
    `ĐOẠN CHAT (cũ trước, mới sau):\n${dong.join("\n")}`,
    `KHÁCH VỪA HỎI: ${du.ask ?? ""}`,
    "Soạn câu trả lời cho tin khách vừa hỏi.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Lấy khối JSON trong câu trả lời của mô hình. Hàm thuần. */
export function docKetQuaSoan(text: string): Record<string, unknown> | null {
  const i = text.indexOf("{"), j = text.lastIndexOf("}");
  if (i < 0 || j <= i) return null;
  try {
    const o = JSON.parse(text.slice(i, j + 1));
    return o && typeof o === "object" && typeof o.draft === "string" ? o : null;
  } catch {
    return null;
  }
}

const CO_DU_PHONG = /^claude-(opus-5|sonnet-5-5|fable-5)/;
let khach: Anthropic | null = null;

/** Gọi Gemini API (REST generateContent), trả chữ JSON. Lỗi thì ném (không kèm khóa). */
/** Tải và thu nhỏ ảnh khách gửi (tối đa 3) để AI xem được. Ảnh lỗi thì bỏ. */
async function anhKhach(urls: string[]): Promise<Array<{ mime: string; b64: string }>> {
  const sharp = (await import("sharp")).default;
  const ra = await Promise.all(
    urls.filter((u) => /^https:\/\//i.test(u)).slice(-3).map(async (u) => {
      try {
        const r = await fetch(u, { signal: AbortSignal.timeout(8_000) });
        if (!r.ok) return null;
        const buf = await sharp(Buffer.from(await r.arrayBuffer())).rotate().resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 75 }).toBuffer();
        return { mime: "image/jpeg", b64: buf.toString("base64") };
      } catch {
        return null;
      }
    })
  );
  return ra.filter((x): x is { mime: string; b64: string } => !!x);
}

async function goiGemini(model: string, he: string, the: string, anh: Array<{ mime: string; b64: string }> = []): Promise<{ text: string; vao: number; ra: number }> {
  const khoa = process.env.GEMINI_API_KEY?.trim();
  if (!khoa) throw new Error("Máy chủ chưa có khóa Gemini (GEMINI_API_KEY)");
  // Suy nghĩ mức thấp: đo 11/12 22:42–22:57 Gemini mất 22–24 giây/câu, phần lớn là suy nghĩ (~2.000 token ra).
  // Mô hình không nhận tham số này (400) thì gọi lại không có nó.
  const goi = (thapNghi: boolean) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": khoa },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: he }] },
      contents: [{ role: "user", parts: [...anh.map((a) => ({ inlineData: { mimeType: a.mime, data: a.b64 } })), { text: anh.length ? `(${anh.length} ảnh đầu là ẢNH KHÁCH GỬI)

${the}` : the }] }],
      // Phần suy nghĩ của Gemini tính vào maxOutputTokens: 4000 từng làm cụt JSON (11/12 18:03).
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8192, ...(thapNghi ? { thinkingConfig: { thinkingLevel: "low" } } : {}) },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  let res = await goi(true);
  if (res.status === 400) res = await goi(false);
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${String(body?.error?.message ?? "").slice(0, 120)}`);
  const c = body?.candidates?.[0];
  if (!c) throw new Error(`Gemini không trả câu (${String(body?.promptFeedback?.blockReason ?? "không rõ")})`);
  const text = ((c.content?.parts ?? []) as any[]).map((x) => String(x?.text ?? "")).join("");
  const u = body?.usageMetadata ?? {};
  return { text, vao: Number(u.promptTokenCount ?? 0) || 0, ra: (Number(u.candidatesTokenCount ?? 0) || 0) + (Number(u.thoughtsTokenCount ?? 0) || 0) };
}

const goiAI = (model: string, he: string, the: string, anh: Array<{ mime: string; b64: string }>) => (model.startsWith("gemini-") ? goiGemini(model, he, the, anh) : goiClaude(model, he, the));

async function goiClaude(model: string, he: string, the: string): Promise<{ text: string; vao: number; ra: number }> {
  const khoa = process.env.CSKH_AI_API_KEY?.trim() || process.env.ANTHROPIC_API_KEY?.trim();
  if (!khoa) throw new Error("Máy chủ chưa có khóa Claude");
  khach ??= new Anthropic({ apiKey: khoa });
  const chung = {
    model,
    max_tokens: 4000,
    output_config: { effort: "low" as const },
    system: [{ type: "text" as const, text: he, cache_control: { type: "ephemeral" as const } }],
    messages: [{ role: "user" as const, content: the }],
  };
  const msg = CO_DU_PHONG.test(model) ? await khach.beta.messages.create({ ...chung, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }) : await khach.messages.create(chung);
  if (msg.stop_reason === "refusal") throw new Error("Claude từ chối soạn câu này");
  let text = "";
  for (const b of msg.content) if (b.type === "text") text += b.text;
  const u = msg.usage;
  return { text, vao: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), ra: u.output_tokens ?? 0 };
}

/**
 * Soạn các thẻ đang cần soạn (tối đa 4 một lượt). Không ném lỗi. Trả số thẻ đã soạn, lỗi nếu có.
 * Giữ thẻ bằng `soan_api_dang` trong du_lieu để hai lượt cùng lúc không soạn trùng.
 */
export async function soanCacThe(now = Date.now()): Promise<{ da_soan: number; loi?: string; bo_qua?: string }> {
  try {
    const { cauHinh, luat, danhMuc, combo, ton } = await docCauHinh();
    if (!cauHinh.bat) return { da_soan: 0, bo_qua: "chưa bật soạn bằng API" };
    const { data, error } = await db().from("cham_khach_the").select("id, rev, du_lieu").eq("trang_thai", "cho").eq("du_lieu->>cho_soan", "true").order("tao_luc").limit(20);
    if (error) throw new Error(error.message);
    // Bỏ thẻ API đã từ chối soạn cho đúng tin khách này (để phòng Trực chat làm), không gọi lại tốn tiền.
    const can = (data ?? [])
      .filter((t) => now - Number((t.du_lieu as any)?.soan_api_dang ?? 0) > GIU_SOAN_MS && (t.du_lieu as any)?.soan_api_bo !== (t.du_lieu as any)?.pk_tin_cuoi)
      .slice(0, TOI_DA_MOI_LUOT);
    if (!can.length) return { da_soan: 0 };
    for (const t of can) await db().from("cham_khach_the").update({ du_lieu: { ...(t.du_lieu as object), soan_api_dang: now } }).eq("id", t.id).eq("rev", t.rev);
    const he = phanHeThong(luat, danhMuc, combo);
    const kq = await Promise.all(
      can.map(async (t) => {
        const du = t.du_lieu as Record<string, any>;
        // Ảnh khách gửi trong mấy tin gần nhất (để nhận đúng mẫu khi khách gửi ảnh mẫu khác quảng cáo).
        const urlAnh = [...((du.customer_images ?? []) as string[]), ...((du.thread ?? []) as any[]).filter((x) => x.who === "khach").flatMap((x) => x.imgs ?? [])];
        const anh = cauHinh.model.startsWith("gemini-") ? await anhKhach([...new Set(urlAnh.map(String))]) : [];
        const t0 = Date.now();
        let r = await goiAI(cauHinh.model, he, phanThe(du, ton), anh);
        let o = docKetQuaSoan(r.text);
        if (!o) {
          // Trả hỏng khuôn (thường do bị cắt): thử lại một lần rồi mới chuyển phòng Trực chat.
          r = await goiAI(cauHinh.model, he, phanThe(du, ton), anh);
          o = docKetQuaSoan(r.text);
        }
        if (!o) throw new Error(`AI trả không đúng khuôn (${r.ra} token ra, cuối: ${r.text.slice(-60).replace(/\s+/g, " ")})`);
        const draft = String(o.draft ?? "").trim();
        if (!draft) {
          // AI không soạn được (thiếu thông tin, ca khó): để thẻ vẫn "cần soạn" cho phòng Trực chat, ghi lý do, bỏ giữ thẻ.
          const { data: cu } = await db().from("cham_khach_the").select("du_lieu").eq("id", t.id).maybeSingle();
          const d0 = (cu?.du_lieu ?? du) as Record<string, unknown>;
          await db().from("cham_khach_the").update({ du_lieu: { ...d0, soan_api_dang: 0, soan_api_bo: d0.pk_tin_cuoi ?? null, warn: String(o.warn ?? "").slice(0, 400), soan_api: { model: cauHinh.model, luc: new Date().toISOString(), token_vao: r.vao, token_ra: r.ra, ms: Date.now() - t0, bo: true } } }).eq("id", t.id).eq("rev", t.rev).eq("trang_thai", "cho");
          return 0;
        }
        // Sản phẩm và ảnh chỉ nhận những gì có trong danh mục (không để mô hình bịa mã, bịa đường dẫn).
        const dm = new Map((danhMuc as any[]).map((k) => [String(k?.ma ?? ""), k]));
        const anhHopLe = new Set((danhMuc as any[]).flatMap((k) => (Array.isArray(k?.images) ? k.images : []).map(String)));
        const products = ((o.products ?? []) as any[]).map((p) => dm.get(String(p?.ma ?? ""))).filter(Boolean).map((k: any) => ({ ma: k.ma, ten: k.ten, gia: k.gia }));
        const chon = ((o.images ?? []) as unknown[]).map(String).filter((u) => anhHopLe.has(u) || u === ANH_BANG_SIZE).slice(0, 4);
        const maNhac = [...products.map((p) => p.ma), ...((o.upsell_in_draft ?? []) as unknown[]).map(String).filter((m) => dm.has(m))];
        const images = ganAnhTheoLuat(draft, maNhac, chon, danhMuc as any[], (du.thread ?? []) as any[]);
        await ghiThe(
          [{ id: t.id, rev: t.rev, ...o, products, images, draft, warn: String(o.warn ?? ""), soan_api: { model: cauHinh.model, luc: new Date().toISOString(), token_vao: r.vao, token_ra: r.ra, ms: Date.now() - t0 } }],
          [],
          "may-api"
        );
        return 1;
      }).map((p) => p.catch((err) => (err instanceof Error ? err.message : String(err))))
    );
    const loi = kq.filter((x) => typeof x === "string") as string[];
    const out = { da_soan: kq.filter((x) => x === 1).length, ...(loi.length ? { loi: loi[0].slice(0, 200) } : {}) };
    // Ghi kết quả lượt gần nhất vào trang_thai (soan_api_kq) để kiểm khi mới bật: có khóa chưa, lỗi gì.
    const { data: tt } = await db().from("cham_khach_kv").select("du_lieu").eq("khoa", "trang_thai").maybeSingle();
    await db().from("cham_khach_kv").upsert({ khoa: "trang_thai", du_lieu: { ...((tt?.du_lieu ?? {}) as object), soan_api_kq: { ...out, model: cauHinh.model, luc: new Date().toISOString() } }, cap_nhat: new Date().toISOString() });
    return out;
  } catch (err) {
    return { da_soan: 0, loi: (err instanceof Error ? err.message : String(err)).slice(0, 200) };
  }
}
