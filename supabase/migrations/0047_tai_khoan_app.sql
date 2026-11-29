-- Mật khẩu riêng từng người cho trang kho (/kho, /quan-ly-kho) và trang xưởng (/xuong) (anh Tùng chốt 30/11/2026).
-- Chỉ thêm bảng mới, không sửa bảng cũ. Bảng chỉ máy chủ dùng (service role): bật RLS, không policy. Chạy lại được.
-- Không lưu mật khẩu thô: mk_hash dạng scrypt$N$r$p$muối$băm (scripts/dat-mat-khau.ts tạo câu lệnh).

create table if not exists tai_khoan_app (
  id bigserial primary key,
  app text not null check (app in ('kho', 'xuong')),
  ten text not null check (length(btrim(ten)) between 1 and 60),
  mk_hash text not null,
  bat boolean not null default true,       -- false: người này không đăng nhập được nữa (vé đã cấp vẫn dùng tới hạn)
  tao_luc timestamptz not null default now(),
  cap_nhat timestamptz not null default now(),
  unique (app, ten)
);
alter table tai_khoan_app enable row level security;

-- Đếm lần nhập sai mật khẩu theo IP (đã băm) và app: 5 lần sai → khóa 15 phút.
create table if not exists dang_nhap_sai (
  khoa text primary key,                   -- sha256(app|ip), không lưu IP thô
  app text not null check (app in ('kho', 'xuong')),
  so_lan integer not null default 0,
  dau_luc timestamptz not null default now(),
  khoa_den timestamptz,
  cap_nhat timestamptz not null default now()
);
alter table dang_nhap_sai enable row level security;
