-- 0057: Trần chi THẬT mỗi ngày của Autopilot Shopee (anh chốt 05/12/2026: "khung chi QC Shopee phải do máy giữ").
--   daily_spend_cap = số đồng chi thật/ngày (chi Shopee báo × (1 + ad_fee_pct%), mặc định × 1,08).
--   null = tắt. Chi thật hôm nay (giờ VN) ≥ trần thì Autopilot KHÔNG tăng ngân sách nữa (không tự hạ camp).
--   Migration chỉ thêm cột, KHÔNG đặt giá trị: mức trần đặt sau khi anh duyệt.
-- Idempotent.
alter table autopilot_settings add column if not exists daily_spend_cap numeric;

comment on column autopilot_settings.daily_spend_cap is
  'Trần chi thật/ngày (đ, đã × 1,08). Chạm trần thì Autopilot không tăng ngân sách nữa. null = tắt.';
