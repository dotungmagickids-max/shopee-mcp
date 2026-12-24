import { checkJobSecret } from "@/lib/autopilot/config";
import { fbReportJob, fbSetupJob, fbWatchJob } from "@/lib/facebook/jobs";
import { careJob, careWeeklyJob } from "@/lib/autopilot/care";
import { tasksJob } from "@/lib/tasks";
import { dongBoCskh } from "@/lib/cskh/data";
import { lookupOrder, productCatalog } from "@/lib/kho";
import { cached, lechList, nhapList } from "@/lib/kho-store";
import { homNayVN } from "@/lib/san-xuat";
import { canhBaoJob } from "@/lib/sx-canh-bao";
import { gomMaQuet, nhapTuDong, tamTinh } from "@/lib/so-kho";
import { chupLuot } from "@/lib/chuan-bi-don";
import { chupPancake } from "@/lib/so-kho-chieu";
import { chamNgay } from "@/lib/cskh/cham-data";
import { backfillJob, capsJob, collectJob, dailyJob, launchJob, lifecycleJob, morningReportJob, refreshJob, resetJob } from "@/lib/autopilot/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PARTS = ["ads", "orders", "escrow", "costs", "roas", "steps"] as const;

/**
 * Job do Supabase pg_cron gọi (xem supabase/cron.sql):
 *   POST /api/jobs/collect                              mỗi 15 phút (thu số liệu + luật trong ngày)
 *   POST /api/jobs/collect?fast=1                       mỗi 5 phút 7h–1h VN (bỏ 1h–7h từ 05/12, migration 0050), 2 phút lúc 0h (chỉ số giờ chiến dịch + luật)
 *   POST /api/jobs/reset                                00:00 (reset ngân sách, bật lại chiến dịch tool dừng)
 *   POST /api/jobs/daily?part=ads|orders|escrow|costs|roas  01:00 / 01:05 / 01:10 / 01:15 / 01:20
 *   POST /api/jobs/daily?part=steps                     01:30 (thử bậc lãi: cải tiến liên tục)
 *   POST /api/jobs/report                               08:00
 *   POST /api/jobs/lifecycle                            thứ Hai 06:40 (vòng đời sản phẩm, trang /admin/lifecycle)
 *   POST /api/jobs/launch                              thứ Hai 07:10 (đề xuất lên QC mã chưa chạy + đánh giá hàng Mới)
 *   POST /api/jobs/fb-report                            08:00 (Nhân viên Facebook: báo sáng + đề xuất tăng)
 *   POST /api/jobs/fb-setup                             chạy 1 lần: nối webhook + lệnh cho bot Kiều Trang
 *   POST /api/jobs/fb-watch                             mỗi giờ 9h–23h (Nhân viên Facebook: cảnh báo trong ngày)
 *   POST /api/jobs/tasks[?morning=1]                    10 phút: báo việc mới (bảng việc chung); 8h: việc từng người
 *   POST /api/jobs/care                                 mỗi giờ 8h–22h (đơn trễ, đánh giá; 20h cảm ơn hàng loạt; 9h sức khỏe shop)
 *   POST /api/jobs/care-weekly                          thứ Hai 08:15 (báo cáo tuần chăm shop)
 *   POST /api/jobs/backfill?date=YYYY-MM-DD             chạy tay để nạp bù lịch sử
 *   POST /api/jobs/cskh[?date=YYYY-MM-DD]               đồng bộ chat Pancake (chỉ đọc) cho trang /cskh; chạy lại được
 *   POST /api/jobs/cskh-cham[?date=…&model=…&max=…&lai=1]  AI chấm các cuộc chat của ngày (mặc định hôm qua); chạy lại được, chấm tiếp phần còn lại
 *   POST /api/jobs/so-kho-tam-tinh[?date=YYYY-MM-DD]   23:30 và 05:30: tạm tính xuất kho từ video đóng hàng "Đủ" (&thieu=1: tính cả "Thiếu"; mặc định hôm nay và hôm qua); kèm chụp tồn Pancake để so chiếu + cộng nhập xưởng, nhập hoàn; chạy lại được
 *   POST /api/jobs/chuan-bi-don                         07:31, 13:04, 15:04 thứ 2–7: chụp danh sách đơn máy lọc để so với lượt Thu Hà làm thật (chỉ đọc Shopee, Pancake)
 *   POST /api/jobs/sx-canh-bao                          06:20: tin gộp cảnh báo sản xuất cho anh (lô trễ, vải trễ, gia công trễ, phương án chờ duyệt, lệch giao nhận)
 * Header bắt buộc: Authorization: Bearer <JOB_SECRET>
 */
export async function POST(request: Request, ctx: { params: Promise<{ job: string }> }) {
  if (!checkJobSecret(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { job } = await ctx.params;
  const sp = new URL(request.url).searchParams;
  const part = sp.get("part") as (typeof PARTS)[number] | null;
  try {
    let result: unknown;
    if (job === "collect") result = await collectJob(sp.get("fast") === "1");
    else if (job === "reset") result = await resetJob();
    else if (job === "daily" && part && PARTS.includes(part)) result = await dailyJob(part);
    else if (job === "report") result = await morningReportJob();
    else if (job === "caps") result = await capsJob();
    else if (job === "refresh") result = await refreshJob();
    else if (job === "launch") result = await launchJob();
    else if (job === "fb-report") result = await fbReportJob(/^\d{4}-\d{2}-\d{2}$/.test(sp.get("date") ?? "") ? sp.get("date")! : undefined);
    else if (job === "fb-watch") result = await fbWatchJob();
    else if (job === "fb-setup") result = await fbSetupJob();
    else if (job === "tasks") result = await tasksJob(sp.get("morning") === "1");
    else if (job === "care") result = await careJob();
    else if (job === "care-weekly") result = await careWeeklyJob();
    else if (job === "lifecycle") result = await lifecycleJob();
    else if (job === "backfill" && /^\d{4}-\d{2}-\d{2}$/.test(sp.get("date") ?? "")) result = await backfillJob(sp.get("date")!);
    else if (job === "chuan-bi-don") result = await chupLuot();
    else if (job === "sx-canh-bao") result = await canhBaoJob(homNayVN());
    else if (job === "cskh-cham") result = await chamNgay(/^\d{4}-\d{2}-\d{2}$/.test(sp.get("date") ?? "") ? sp.get("date")! : undefined, { model: sp.get("model") ?? undefined, toiDa: Number(sp.get("max")) || undefined, lai: sp.get("lai") === "1" });
    else if (job === "so-kho-tam-tinh") {
      const d = sp.get("date") ?? "";
      const ngays = /^\d{4}-\d{2}-\d{2}$/.test(d) ? [d] : [homNayVN(new Date(Date.now() - 86400_000)), homNayVN()];
      const { entries } = await lechList();
      const xuat = await tamTinh(ngays, async (ma) => {
        const o = await lookupOrder(ma);
        if (!("order" in o) || o.order.cancelled) return null;
        return gomMaQuet(o.items.map((it) => ({ sku: it.display_id || it.barcode, so_luong: it.quantity })));
      }, entries, 250, sp.get("thieu") === "1");
      // Cộng hàng nhập (xưởng về, nhập hoàn) vào sổ kho; chỉ ghi mã có trong danh mục Pancake.
      const cat = await cached("danhmuc2", 6 * 3600_000, productCatalog, (v) => v.codes.length > 0);
      const valid = new Set<string>([...cat.codes, ...cat.pairs.map((p) => p[1])]);
      const nhap = await nhapTuDong((sku) => valid.has(sku), (await nhapList()).entries);
      // Chụp tồn Pancake (chỉ đọc) để so chiếu sổ kho với Pancake giữa các lần chạy; lỗi chụp không làm hỏng phần trên.
      let chup: unknown;
      try {
        chup = await chupPancake();
      } catch (e) {
        chup = { error: e instanceof Error ? e.message : String(e) };
      }
      result = { xuat, nhap, chup };
    } else if (job === "cskh") result = await dongBoCskh(/^\d{4}-\d{2}-\d{2}$/.test(sp.get("date") ?? "") ? sp.get("date")! : undefined);
    else return Response.json({ error: "unknown job" }, { status: 404 });
    return Response.json({ ok: true, result });
  } catch (err) {
    return Response.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
