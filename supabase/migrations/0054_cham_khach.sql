-- Bàn chăm khách bản lên mạng (/cham-khach). Anh Tùng chốt 11/12/2026 ~2h05: "cho làm luôn phần mềm" (việc 862).
-- AI (phiên CSKH trên máy anh) soạn câu và ghi thẻ vào đây; người duyệt đăng nhập bằng tài khoản riêng rồi bấm Gửi / Soạn lại / Để người làm.
-- Tên khách và nội dung chat chỉ nằm trong các bảng này (máy chủ đọc bằng service role, có đăng nhập), không nằm trong repo.
-- Chỉ thêm bảng mới và nới ràng buộc app. Chạy lại được.

alter table tai_khoan_app drop constraint if exists tai_khoan_app_app_check;
alter table tai_khoan_app add constraint tai_khoan_app_app_check check (app in ('kho', 'xuong', 'mau', 'cskh'));
alter table dang_nhap_sai drop constraint if exists dang_nhap_sai_app_check;
alter table dang_nhap_sai add constraint dang_nhap_sai_app_check check (app in ('kho', 'xuong', 'mau', 'cskh'));

-- Thẻ chăm khách: mỗi khách đang chờ một thẻ. du_lieu = nội dung thẻ (câu khách hỏi, sản phẩm, câu soạn, ảnh…),
-- rev tăng mỗi lần AI soạn lại. trang_thai: cho (chờ duyệt) | soan_lai (chờ AI soạn lại) | duyet (đã duyệt, chờ gửi)
-- | bo (để người làm) | da_gui | dong (AI rút thẻ).
create table if not exists cham_khach_the (
  id text primary key check (length(id) between 1 and 120),
  rev integer not null default 0,
  kenh text,
  trang_thai text not null default 'cho' check (trang_thai in ('cho', 'soan_lai', 'duyet', 'bo', 'da_gui', 'dong')),
  du_lieu jsonb not null,
  nguon text not null default 'may-ai',      -- ai soạn: 'may-ai' (phiên CSKH) hoặc 'api' (máy chủ gọi AI, sau này)
  tao_luc timestamptz not null default now(),
  cap_nhat timestamptz not null default now()
);
create index if not exists cham_khach_the_trang_thai on cham_khach_the (trang_thai, cap_nhat desc);
alter table cham_khach_the enable row level security;

-- Quyết định của người duyệt (nhật ký ai bấm gì). hanh_dong: send | edit_send | skip | redraft.
-- edit_send (câu gửi khác câu AI soạn) và redraft là bài học. xu_ly_luc: lúc AI đã xử lý (gửi tin / soạn lại).
create table if not exists cham_khach_quyet_dinh (
  id bigserial primary key,
  the_id text not null,
  rev integer not null default 0,
  hanh_dong text not null check (hanh_dong in ('send', 'edit_send', 'skip', 'redraft')),
  noi_dung jsonb not null default '{}'::jsonb,  -- text, original, images, products, upsell, note
  boi text not null,                            -- tên người đăng nhập
  luc timestamptz not null default now(),
  xu_ly_luc timestamptz,
  ket_qua text
);
create index if not exists cham_khach_quyet_dinh_cho on cham_khach_quyet_dinh (xu_ly_luc, luc);
create index if not exists cham_khach_quyet_dinh_the on cham_khach_quyet_dinh (the_id, luc desc);
alter table cham_khach_quyet_dinh enable row level security;

-- Dữ liệu dùng chung của trang: ton (tồn theo mã/màu/size), danh_muc, combo, trang_thai (giờ quét gần nhất).
create table if not exists cham_khach_kv (
  khoa text primary key check (khoa in ('ton', 'danh_muc', 'combo', 'trang_thai')),
  du_lieu jsonb not null,
  cap_nhat timestamptz not null default now()
);
alter table cham_khach_kv enable row level security;
