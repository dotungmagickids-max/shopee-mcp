-- Khóa ROAS mục tiêu từng chiến dịch: luật rule:roas_target bỏ qua chiến dịch có roas_khoa = true.
-- Ngân sách (scale_up, cắt…) vẫn chạy bình thường; chỉ ROAS không bị Autopilot đổi.
-- QD26001 #199687487: anh chọn "Về 10, chặn Autopilot" (popup 20261205-ceo-qd26001-roas, 06:00 07/12/2026); Thu Hương đặt ROAS 10 tay.
alter table ads_campaigns add column if not exists roas_khoa boolean not null default false;
alter table ads_campaigns add column if not exists roas_khoa_note text;
update ads_campaigns set roas_khoa = true,
  roas_khoa_note = 'Anh chốt 07/12/2026: ROAS về 10, Autopilot không đổi ROAS (popup 20261205-ceo-qd26001-roas)'
where campaign_id = 199687487;
