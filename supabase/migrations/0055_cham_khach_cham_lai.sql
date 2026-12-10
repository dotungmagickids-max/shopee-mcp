-- Bàn chăm khách: lịch chăm lại (trang /cham-khach/luu) và trang tổng kết (/cham-khach/tong-ket).
-- Anh Tùng yêu cầu 11/12/2026: "các trang dashboard và lịch chăm khách". Chỉ thêm bảng mới. Chạy lại được.
-- Mỗi khách (thẻ) một dòng: kết quả cuộc chat, ngày hẹn chăm lại, ghi chú, đã chăm xong chưa.
create table if not exists cham_khach_cham_lai (
  the_id text primary key check (length(the_id) between 1 and 120),
  ket_qua text check (ket_qua is null or ket_qua in ('can_nhac', 'chot', 'het_hang', 'che_gia', 'khong_tra_loi', 'khac')),
  hen date,
  ghi_chu text not null default '',
  trang_thai text not null default 'cho' check (trang_thai in ('cho', 'xong')),
  boi text not null default '',
  tao_luc timestamptz not null default now(),
  cap_nhat timestamptz not null default now()
);
create index if not exists cham_khach_cham_lai_hen on cham_khach_cham_lai (trang_thai, hen);
alter table cham_khach_cham_lai enable row level security;
