-- Bàn chăm khách: lịch chăm lại (trang /cham-khach/luu) và trang tổng kết (/cham-khach/tong-ket).
-- Anh Tùng yêu cầu 11/12/2026: "các trang dashboard và lịch chăm khách". Chỉ thêm bảng mới. Chạy lại được.
-- Lịch chăm lại = các tin nhắc lại theo quy trình anh đặt (anh nói rõ 11/12/2026): khi khách nhận hàng, khi khách lâu không phản hồi,
-- và các lịch chăm khác thêm sau. Mỗi khách mỗi LOẠI chăm một dòng. Loại là mã chữ thường (thêm loại mới không cần sửa bảng):
--   bao_gia_im (đã báo giá, khách chưa phản hồi) | nhan_hang (hỏi thăm sau khi nhận hàng) | hen_tay (người trực tự hẹn trên thẻ) | …
create table if not exists cham_khach_cham_lai (
  the_id text not null check (length(the_id) between 1 and 120),
  loai text not null default 'hen_tay' check (loai ~ '^[a-z0-9_]{1,40}$'),
  khach jsonb,                              -- tóm tắt khách khi dòng không gắn với thẻ nào trên bàn (AI ghi từ quy trình)
  ket_qua text check (ket_qua is null or ket_qua in ('can_nhac', 'chot', 'het_hang', 'che_gia', 'khong_tra_loi', 'khac')),
  hen date,
  ghi_chu text not null default '',
  trang_thai text not null default 'cho' check (trang_thai in ('cho', 'xong')),
  boi text not null default '',
  tao_luc timestamptz not null default now(),
  cap_nhat timestamptz not null default now(),
  primary key (the_id, loai)
);
create index if not exists cham_khach_cham_lai_hen on cham_khach_cham_lai (trang_thai, hen);
alter table cham_khach_cham_lai enable row level security;
