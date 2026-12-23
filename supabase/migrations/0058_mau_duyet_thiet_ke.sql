-- Trang /mau: bước "Duyệt thiết kế" (anh giao 23/12/2026: Danh sách mẫu → Duyệt khả thi, cho thiết kế mẫu → Test quảng cáo).
-- 1) Thêm trạng thái 'cho_duyet' (chờ quản lý duyệt khả thi) vào ràng buộc trang_thai. Các giá trị cũ giữ nguyên.
-- 2) Thêm 3 cột theo dõi khâu thiết kế mẫu (khâu đang làm, ai làm, hạn) cho tab "Đang thiết kế".
-- Chỉ thêm: không xóa, không đổi dữ liệu nào của các mẫu đang có. Chạy lại được nhiều lần.

alter table mau_ho_so drop constraint if exists mau_ho_so_trang_thai_check;
alter table mau_ho_so add constraint mau_ho_so_trang_thai_check
  check (trang_thai in ('dang_xem', 'cho_duyet', 'chon_lam', 'co_media', 'test_1', 'test_2', 'cho_san_xuat', 'dang_ban', 'bo'));

-- Khâu thiết kế mẫu: '' chưa ghi | ban_ve (bản thiết kế, rập) | may_mau | mau_ve | anh_video.
alter table mau_ho_so add column if not exists tk_khau text not null default '';
alter table mau_ho_so add column if not exists tk_nguoi text not null default '';
alter table mau_ho_so add column if not exists tk_han date;
alter table mau_ho_so drop constraint if exists mau_ho_so_tk_khau_check;
alter table mau_ho_so add constraint mau_ho_so_tk_khau_check check (tk_khau in ('', 'ban_ve', 'may_mau', 'mau_ve', 'anh_video'));

-- 3) Xóa mẫu (anh giao 23/12/2026 "cho anh cả phần xóa mẫu nữa"): xóa mềm. Mẫu đã xóa ẩn khỏi mọi danh sách,
--    công cụ AI và vai người làm / người xem; quản lý xem lại và khôi phục được. Ảnh, nhật ký giữ nguyên.
alter table mau_ho_so add column if not exists xoa_luc timestamptz;
alter table mau_ho_so add column if not exists xoa_nguoi text not null default '';
alter table mau_ho_so add column if not exists xoa_ly_do text not null default '';
