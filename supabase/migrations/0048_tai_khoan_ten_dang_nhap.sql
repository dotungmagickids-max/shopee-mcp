-- Đăng nhập trang kho / xưởng bằng tên đăng nhập + mật khẩu (anh Tùng đổi thiết kế 30/11/2026).
-- Mọi người bắt đầu bằng cùng một mật khẩu tạm (doi_mk_luc null) rồi tự đổi. Chỉ thêm cột, không xóa gì. Chạy lại được.

alter table tai_khoan_app add column if not exists ten_dang_nhap text;   -- chữ thường, bỏ khoảng trắng hai đầu; null = chưa đăng nhập được
alter table tai_khoan_app add column if not exists doi_mk_luc timestamptz; -- null = còn dùng mật khẩu tạm

-- Luôn lưu chữ thường, bỏ khoảng trắng hai đầu (chuỗi rỗng thành null), dù nạp bằng đường nào.
create or replace function tai_khoan_app_chuan_ten() returns trigger language plpgsql as $$
begin
  new.ten_dang_nhap := nullif(lower(btrim(new.ten_dang_nhap)), '');
  return new;
end;
$$;
drop trigger if exists tai_khoan_app_chuan_ten on tai_khoan_app;
create trigger tai_khoan_app_chuan_ten before insert or update of ten_dang_nhap on tai_khoan_app
  for each row execute function tai_khoan_app_chuan_ten();

update tai_khoan_app set ten_dang_nhap = nullif(lower(btrim(ten_dang_nhap)), '')
  where ten_dang_nhap is distinct from nullif(lower(btrim(ten_dang_nhap)), '');

-- Một tên đăng nhập chỉ một người trong mỗi app (nhiều dòng null vẫn được).
create unique index if not exists tai_khoan_app_app_ten_dang_nhap_key on tai_khoan_app (app, ten_dang_nhap);
