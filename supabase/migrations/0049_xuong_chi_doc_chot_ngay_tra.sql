-- Trang xưởng (/xuong) cho chủ xưởng: tài khoản "chỉ đọc" và "chốt ngày trả" theo lô (họp xưởng 7/12/2026).
-- Chỉ thêm cột, bảng, hàm mới; không xóa, không sửa dữ liệu cũ. Chạy lại được.
-- Bảng chỉ máy chủ dùng (service role): bật RLS, không policy.

-- 1. Vai trò tài khoản. 'day_du' = như cũ; 'chi_doc' = chỉ xem trang xưởng, ngoại lệ duy nhất là chốt ngày trả.
--    Chỉ app xưởng có 'chi_doc' (máy chủ cũng chặn: tài khoản kho chỉ đọc không đăng nhập được).
alter table tai_khoan_app add column if not exists vai_tro text not null default 'day_du';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tai_khoan_app_vai_tro_check') then
    alter table tai_khoan_app add constraint tai_khoan_app_vai_tro_check
      check (vai_tro in ('day_du', 'chi_doc') and (vai_tro = 'day_du' or app = 'xuong'));
  end if;
end;
$$;

-- 2. Chốt ngày trả: mỗi lần chốt (hoặc xác nhận lại) một dòng, không sửa không xóa.
--    Ngày chốt hiện tại của lô = dòng mới nhất. Không đổi sx_lo_cat.hen_tra (đổi hẹn vẫn qua mk_sx_lot_reschedule).
create table if not exists sx_chot_ngay_tra (
  id bigint generated always as identity primary key,
  lo_id bigint not null references sx_lo_cat (id) on delete cascade,
  ngay_tra date not null,                      -- ngày xưởng cam kết trả
  ngay_truoc date,                             -- ngày chốt của lần trước (null = lần đầu)
  hen_tra_luc_chot date,                       -- ngày hẹn trả (sx_lo_cat.hen_tra) lúc chốt, để đối chiếu
  loai text not null check (loai in ('chot', 'xac_nhan', 'doi')),  -- lần đầu / giữ nguyên ngày cũ / đổi ngày
  nguoi text not null check (length(btrim(nguoi)) between 1 and 60), -- tên tài khoản trong vé đăng nhập
  vai_tro text not null check (vai_tro in ('day_du', 'chi_doc')),
  ghi_chu text check (ghi_chu is null or length(ghi_chu) <= 300),
  chot_luc timestamptz not null default now()
);
create index if not exists sx_chot_ngay_tra_lo_idx on sx_chot_ngay_tra (lo_id, id);
alter table sx_chot_ngay_tra enable row level security;

-- Ghi một lần chốt. Khóa dòng lô để hai người chốt cùng lúc vẫn ghi đúng "ngày trước".
create or replace function public.mk_sx_chot_ngay_tra(p_lo_id bigint, p_ngay_tra date, p_nguoi text, p_vai_tro text,
  p_ghi_chu text default null, p_luc timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r sx_lo_cat; truoc date; moi sx_chot_ngay_tra;
  n text := btrim(coalesce(p_nguoi, ''));
begin
  if n = '' then raise exception 'Cần tên tài khoản người chốt'; end if;
  if p_ngay_tra is null then raise exception 'Cần ngày trả'; end if;
  select * into r from sx_lo_cat where id = p_lo_id for update;
  if r.id is null then raise exception 'Không có lô này trong sổ'; end if;
  select ngay_tra into truoc from sx_chot_ngay_tra where lo_id = p_lo_id order by id desc limit 1;
  insert into sx_chot_ngay_tra (lo_id, ngay_tra, ngay_truoc, hen_tra_luc_chot, loai, nguoi, vai_tro, ghi_chu, chot_luc)
  values (p_lo_id, p_ngay_tra, truoc, r.hen_tra,
    case when truoc is null then 'chot' when truoc = p_ngay_tra then 'xac_nhan' else 'doi' end,
    n, coalesce(p_vai_tro, 'day_du'), nullif(btrim(coalesce(p_ghi_chu, '')), ''), coalesce(p_luc, now()))
  returning * into moi;
  return to_jsonb(moi);
end;
$$;
revoke all on function public.mk_sx_chot_ngay_tra(bigint, date, text, text, text, timestamptz) from public, anon, authenticated;
