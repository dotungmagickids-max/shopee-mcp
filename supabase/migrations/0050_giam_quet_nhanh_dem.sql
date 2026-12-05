-- Giảm CPU Vercel (gói miễn phí đã dùng 3h05/4h CPU trong 30 ngày, anh duyệt "Làm PR giảm CPU" 05/12/2026).
-- Quét nhanh (chỉ số giờ chiến dịch + luật) mỗi 5 phút: bỏ khung 1h–6h59 giờ VN (18h–23h59 UTC), ít đơn, ngân sách tiêu chậm.
--   Giữ nguyên: quét đầy đủ 15 phút cả ngày (autopilot-collect), và quét 2 phút lúc 0h–0h59 VN (autopilot-collect-fast-0h).
--   Bớt 48 lần gọi Vercel mỗi ngày (192 → 144).
-- Muốn quay lại như cũ: chạy lại khối cron.schedule trong 0013_fast_scan.sql.
select cron.schedule(
  'autopilot-collect-fast',
  '5,10,20,25,35,40,50,55 0-17 * * *',
  $$select public.autopilot_call('/api/jobs/collect?fast=1')$$
);
