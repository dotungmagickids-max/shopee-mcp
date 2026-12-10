-- Trần ngân sách riêng từng chiến dịch (anh Tùng duyệt 05/12/2026, sau vụ QD26001 bị tăng quá mức anh chốt 780k).
--   budget_max: Autopilot không tăng quá mức này; ngân sách trên Shopee vượt (Shopee "Đẩy nhanh", sửa tay…) thì tự hạ về.
--   Để trống = không có trần riêng (vẫn theo trần chung trong Cài đặt).
alter table ads_campaigns add column if not exists budget_max bigint;
alter table ads_campaigns add column if not exists budget_max_note text;
alter table ads_campaigns add column if not exists budget_max_at timestamptz;

-- Nguồn của một thay đổi trong lịch sử chiến dịch:
--   'autopilot' = lệnh của tool; 'ngoai' = lần quét thấy Shopee khác bản sao mà tool không ra lệnh
--   (Shopee tự đổi như Đẩy nhanh, hoặc người sửa tay trên Kênh Người bán). Dòng cũ để trống.
alter table ads_campaign_history add column if not exists nguon text;
