-- Sổ kho Magickids (bàn giao 29/11/2026, anh Tùng cho tạo bảng 30/11/2026).
-- Từ 30/11 tồn thực lấy từ sổ kho riêng; Pancake chỉ quản lý đơn, khách, danh mục mã.
-- Chỉ thêm bảng mới, không sửa bảng cũ. Bảng chỉ máy chủ dùng (service role): bật RLS, không policy. Chạy lại được.
--
-- Tồn thực của một mã = số mốc (kho_ma.so_moc: số kiểm, hoặc ảnh chụp tồn Pancake 29/11 khi chưa kiểm)
--                     + tổng kho_so.so_luong có luc sau kho_ma.moc_luc.
-- Không có tên, SĐT, địa chỉ khách, không có tiền.

-- 1. Sổ biến động: chỉ thêm dòng. Sai thì ghi dòng đảo (số âm) hoặc điều chỉnh, không sửa, không xóa.
create table if not exists kho_so (
  id text primary key,                       -- khóa chống trùng dựng từ nghiệp vụ, ví dụ 'xuat:<mã đơn>:<phiên>:<sku>'
  luc timestamptz not null,                  -- giờ hàng thật sự vào hoặc ra kệ
  ghi_luc timestamptz not null default now(),-- giờ dòng lên máy chủ
  sku text not null,
  so_luong integer not null check (so_luong <> 0),
  loai text not null check (loai in ('xuat_dong','nhap_xuong','nhap_hoan','lay_lai_huy','kiem_ke','dieu_chinh','cach_ly')),
  nguon text not null check (nguon in ('quet','kiem_dem','tam_tinh_video','xac_nhan_tay','dieu_chinh_tay')),
  chung_tu text,                             -- mã đơn, mã kiện hoàn, mã lần hàng về, mã đợt kiểm
  video text,                                -- tên file video (nếu có)
  may text,
  nguoi text,
  ghi_chu text
);
create index if not exists kho_so_sku_luc_idx on kho_so (sku, luc);
create index if not exists kho_so_chung_tu_idx on kho_so (chung_tu);
create index if not exists kho_so_luc_idx on kho_so (luc desc);

create or replace function kho_so_chi_them() returns trigger language plpgsql as $$
begin
  raise exception 'kho_so chỉ được thêm dòng; sửa bằng dòng đảo hoặc điều chỉnh';
end;
$$;
drop trigger if exists kho_so_chi_them on kho_so;
create trigger kho_so_chi_them before update or delete on kho_so
  for each row execute function kho_so_chi_them();

-- 2. Phiên đóng: mỗi đơn một dòng, giữ danh sách mã đã quét thật của lần đóng mới nhất.
--    phien tăng dần; phiên mang số cũ hơn gửi lên sau không ghi đè, mà vào danh sách chờ xác nhận.
create table if not exists kho_phien_dong (
  ma_don text primary key,
  phien integer not null default 1 check (phien >= 1),
  luc timestamptz not null,                  -- giờ kết thúc đơn trên máy kho
  ma_quet jsonb not null default '[]'::jsonb,-- [{ sku, so_luong }] đã quét thật
  soat text,                                 -- kết quả soát dạng chữ (như kho_video.soat)
  video text,
  may text,
  nguoi text,
  cho_xac_nhan jsonb not null default '[]'::jsonb, -- các phiên cũ gửi lên muộn, chờ người phụ trách xem
  cap_nhat timestamptz not null default now()
);
create index if not exists kho_phien_dong_luc_idx on kho_phien_dong (luc desc);

-- 3. Trạng thái từng mã phân loại: mốc tồn, kiểm kê, tem.
create table if not exists kho_ma (
  sku text primary key,
  kiem text not null default 'chua_kiem' check (kiem in ('chua_kiem','cho_xac_nhan','da_chuan_hoa')),
  so_moc integer,                            -- số mốc: số kiểm đã chốt, hoặc tồn ảnh chụp Pancake 29/11 khi chưa kiểm
  moc_luc timestamptz,                       -- giờ của số mốc; dòng sổ trước giờ này không tính vào tồn
  moc_nguon text check (moc_nguon in ('kiem_dem','anh_chup_pancake')),
  dot_kiem text,                             -- đợt kiểm gần nhất (YYYY-MM-DD)
  tem text not null default 'chua_tem' check (tem in ('chua_tem','dang_tem','du_tem')),
  cap_nhat timestamptz not null default now()
);

alter table kho_so enable row level security;
alter table kho_phien_dong enable row level security;
alter table kho_ma enable row level security;
