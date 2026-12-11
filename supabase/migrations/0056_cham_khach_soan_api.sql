-- 0056: Bàn chăm khách thêm 2 khối cấu hình (11/12/2026): máy chủ tự soạn câu bằng Claude API.
--   luat_soan = {text, cap_nhat}: bộ luật soạn câu gọn do phòng CSKH giữ (không có dữ liệu khách).
--   soan_api  = {bat, model}: bật/tắt và mô hình. Mặc định không có dòng nào = TẮT.
-- Idempotent.
alter table cham_khach_kv drop constraint if exists cham_khach_kv_khoa_check;
alter table cham_khach_kv add constraint cham_khach_kv_khoa_check
  check (khoa in ('ton', 'danh_muc', 'combo', 'trang_thai', 'luat_soan', 'soan_api'));
