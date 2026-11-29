-- Sổ kho: hàm ghi phiên đóng và dòng sổ xuất trong một giao dịch (bàn giao Sổ kho 29/11/2026, tuần 1 bước 2).
-- Gọi từ máy chủ (service role) qua supabase.rpc('kho_ghi_phien', ...). Chạy lại được.
--
-- Luật (thiết kế đã chốt):
--   * Mỗi đơn một phiên đóng (kho_phien_dong). Đóng lại đơn thì chỉ ghi phần chênh so với phiên trước.
--   * Khóa theo mã đơn (advisory lock) để hai máy đóng cùng đơn không ghi chồng.
--   * Phiên mang số cũ hơn hoặc bằng phiên đang lưu: không ghi đè, đưa vào cho_xac_nhan (trùng y hệt thì bỏ qua).
--   * Lần đầu có phiên quét thật: đảo các dòng tạm tính (nguon 'tam_tinh_video') của đơn đó rồi ghi dòng thật.
--   * Dòng sổ có id cố định theo nghiệp vụ, on conflict do nothing: gửi lại sau khi mất mạng không làm thêm dòng.
-- Xuất ghi số âm (so_luong = -số cái).

create or replace function kho_ghi_phien(
  p_ma_don text,
  p_phien integer,
  p_luc timestamptz,
  p_ma_quet jsonb,
  p_soat text default null,
  p_video text default null,
  p_may text default null,
  p_nguoi text default null
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  cu kho_phien_dong%rowtype;
  co_cu boolean;
  cu_quet jsonb := '[]'::jsonb;
  r record;
  n_so integer := 0;
  n integer;
begin
  if p_ma_don is null or length(p_ma_don) = 0 then raise exception 'thiếu mã đơn'; end if;
  if p_phien is null or p_phien < 1 then raise exception 'số phiên không hợp lệ'; end if;
  if p_luc is null then raise exception 'thiếu giờ đóng'; end if;
  if p_ma_quet is null or jsonb_typeof(p_ma_quet) <> 'array' then raise exception 'ma_quet phải là mảng'; end if;

  perform pg_advisory_xact_lock(hashtext('kho_phien_dong:' || p_ma_don));

  select * into cu from kho_phien_dong where ma_don = p_ma_don;
  co_cu := found;

  if co_cu and p_phien <= cu.phien then
    if p_phien = cu.phien and cu.ma_quet = p_ma_quet then
      return jsonb_build_object('ket_qua', 'trung', 'phien', cu.phien, 'so_dong', 0);
    end if;
    update kho_phien_dong
       set cho_xac_nhan = cho_xac_nhan || jsonb_build_array(jsonb_build_object(
             'phien', p_phien, 'luc', p_luc, 'ma_quet', p_ma_quet, 'soat', p_soat,
             'video', p_video, 'may', p_may, 'nguoi', p_nguoi, 'nhan_luc', now())),
           cap_nhat = now()
     where ma_don = p_ma_don;
    return jsonb_build_object('ket_qua', 'cho_xac_nhan', 'phien', cu.phien, 'so_dong', 0);
  end if;

  if co_cu then cu_quet := cu.ma_quet; end if;

  -- Lần đầu có phiên quét thật: đảo tạm tính của đơn này.
  if not co_cu then
    for r in
      select sku, sum(so_luong)::integer as sl
        from kho_so
       where chung_tu = p_ma_don and nguon = 'tam_tinh_video' and loai = 'xuat_dong'
       group by sku
      having sum(so_luong) <> 0
    loop
      insert into kho_so (id, luc, sku, so_luong, loai, nguon, chung_tu, may, nguoi, ghi_chu)
      values ('dao-tam:' || p_ma_don || ':' || r.sku, p_luc, r.sku, -r.sl, 'xuat_dong', 'tam_tinh_video',
              p_ma_don, p_may, p_nguoi, 'đảo tạm tính khi có phiên quét thật')
      on conflict (id) do nothing;
      get diagnostics n = row_count; n_so := n_so + n;
    end loop;
  end if;

  -- Phần chênh giữa phiên mới và phiên cũ, theo từng mã.
  for r in
    with moi as (
      select e->>'sku' as sku, sum((e->>'so_luong')::integer) as sl from jsonb_array_elements(p_ma_quet) e group by 1
    ), truoc as (
      select e->>'sku' as sku, sum((e->>'so_luong')::integer) as sl from jsonb_array_elements(cu_quet) e group by 1
    )
    select coalesce(moi.sku, truoc.sku) as sku, coalesce(moi.sl, 0) - coalesce(truoc.sl, 0) as d
      from moi full join truoc on moi.sku = truoc.sku
  loop
    if r.d <> 0 then
      insert into kho_so (id, luc, sku, so_luong, loai, nguon, chung_tu, video, may, nguoi, ghi_chu)
      values ('xuat:' || p_ma_don || ':' || p_phien || ':' || r.sku, p_luc, r.sku, -r.d, 'xuat_dong', 'quet',
              p_ma_don, p_video, p_may, p_nguoi,
              case when co_cu then 'đóng lại: phần chênh so với phiên ' || cu.phien end)
      on conflict (id) do nothing;
      get diagnostics n = row_count; n_so := n_so + n;
    end if;
  end loop;

  insert into kho_phien_dong (ma_don, phien, luc, ma_quet, soat, video, may, nguoi, cap_nhat)
  values (p_ma_don, p_phien, p_luc, p_ma_quet, p_soat, p_video, p_may, p_nguoi, now())
  on conflict (ma_don) do update
     set phien = excluded.phien, luc = excluded.luc, ma_quet = excluded.ma_quet, soat = excluded.soat,
         video = excluded.video, may = excluded.may, nguoi = excluded.nguoi, cap_nhat = now();

  return jsonb_build_object('ket_qua', case when co_cu then 'dong_lai' else 'moi' end, 'phien', p_phien, 'so_dong', n_so);
end;
$$;

-- Chỉ máy chủ (service role) được gọi.
revoke all on function kho_ghi_phien(text, integer, timestamptz, jsonb, text, text, text, text) from public;
revoke all on function kho_ghi_phien(text, integer, timestamptz, jsonb, text, text, text, text) from anon, authenticated;
grant execute on function kho_ghi_phien(text, integer, timestamptz, jsonb, text, text, text, text) to service_role;
