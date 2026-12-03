-- Nhật ký chặn "chuẩn bị hàng" Shopee (logistics.ship_order / batch_ship_order / mass_ship_order) qua MCP.
-- 1/12/2026: một phiên AI chuẩn bị hàng cho đơn đặt trước mà Pancake còn "Chờ hàng"; anh Tùng chốt chặn trong phần mềm.
-- Mỗi lần gọi, mỗi đơn một dòng: cho qua hay từ chối, trạng thái Pancake lúc kiểm, ai gọi.
-- audit_log không có chỗ cho order_sn / trạng thái Pancake nên tách bảng riêng. Chỉ thêm, chạy lại được.

create table if not exists ship_order_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  endpoint text not null,
  shop_id bigint,
  order_sn text,
  package_number text,
  pancake_status integer,
  pancake_status_name text,
  result text not null check (result in ('refused', 'shopee_ok', 'shopee_error')),
  reason text,
  api_key_id uuid references api_keys (id) on delete set null,
  client text
);

create index if not exists ship_order_log_created_at_idx on ship_order_log (created_at desc);
create index if not exists ship_order_log_order_sn_idx on ship_order_log (order_sn);

alter table ship_order_log enable row level security;
