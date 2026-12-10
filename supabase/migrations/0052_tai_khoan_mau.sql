-- Trang Mẫu và media (/mau) đăng nhập bằng tên đăng nhập + mật khẩu thay mã truy cập chung (anh Tùng chốt 10/12/2026).
-- Dùng chung bảng tai_khoan_app / dang_nhap_sai của kho, xưởng: cho thêm app 'mau' và cột vai (quan_ly | lam | xem).
-- Chỉ nới ràng buộc và thêm cột, không xóa dữ liệu. Chạy lại được.

alter table tai_khoan_app drop constraint if exists tai_khoan_app_app_check;
alter table tai_khoan_app add constraint tai_khoan_app_app_check check (app in ('kho', 'xuong', 'mau'));

alter table dang_nhap_sai drop constraint if exists dang_nhap_sai_app_check;
alter table dang_nhap_sai add constraint dang_nhap_sai_app_check check (app in ('kho', 'xuong', 'mau'));

-- Vai trên trang /mau; app khác để null.
alter table tai_khoan_app add column if not exists vai text;
alter table tai_khoan_app drop constraint if exists tai_khoan_app_vai_check;
alter table tai_khoan_app add constraint tai_khoan_app_vai_check check (vai is null or vai in ('quan_ly', 'lam', 'xem'));
