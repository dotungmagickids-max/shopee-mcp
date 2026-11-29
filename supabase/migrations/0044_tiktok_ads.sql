-- TikTok API for Business / Marketing API (app "Magickids Ads" trên business-api.tiktok.com): đọc báo cáo quảng cáo.
-- Mỗi tài khoản quảng cáo (advertiser) đã ủy quyền là một dòng. Token dài hạn (không hết hạn), mã hóa bằng token-crypto.
-- Dùng chung tiktok_auth_requests (0042) để chống giả mạo state. Bảng chỉ máy chủ đọc: bật RLS, không policy. Chạy lại được.

create table if not exists tiktok_ads_accounts (
  advertiser_id text primary key,
  advertiser_name text,
  access_token text not null,
  scopes jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table tiktok_ads_accounts enable row level security;
