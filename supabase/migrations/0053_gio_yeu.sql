-- Luật giờ yếu quảng cáo Shopee (anh chốt 11/12/2026: "Khóa cứng camp lỗ"; luật đầy đủ: docs Magic OS SHOPEE-LUAT-GIO-YEU.md).
-- Mỗi tuần (từ thứ Hai) Autopilot tính giờ yếu theo loại ngày từ 28 ngày gần nhất và lưu vào đây,
-- kèm chi/GMV giờ yếu của từng chiến dịch để biết chiến dịch nào dưới hòa vốn trong giờ yếu.
-- Bật luật bằng rule_params.weak_hours_enabled = 1 (mặc định tắt).
create table if not exists autopilot_weak_hours (
  shop_id bigint not null,
  week_start date not null,
  computed_at timestamptz not null default now(),
  data jsonb not null,
  primary key (shop_id, week_start)
);
alter table autopilot_weak_hours enable row level security;

-- Ngày lễ riêng của shop (dạng YYYY-MM-DD). Để trống = dùng danh sách mặc định trong code.
alter table autopilot_settings add column if not exists holiday_dates text[];
