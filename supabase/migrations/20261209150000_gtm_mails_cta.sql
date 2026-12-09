-- GTM plays: when the person pressed the start button (시작하기·로그인, to /career/join?gtm=<id>) on the Harper page a
-- GTM mail's button opens (/jobs/invite/<id>), for the /ops/update-metrics '메일 링크 클릭→CTA 클릭' line. The page's
-- script reports it (POST /api/gtm/opened with step 'cta'); signed-in Harper staff are not counted.
-- Written only by the server with the service role.
alter table public.gtm_mails add column if not exists first_cta_at timestamptz;

-- The first press on a mail that went out (sending or sent). Returns whether this press was the first.
create or replace function public.record_gtm_mail_cta_v1(p_mail_id uuid)
returns boolean
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update public.gtm_mails
  set first_cta_at = now()
  where id = p_mail_id and status in ('sending', 'sent') and first_cta_at is null;
  return found;
end;
$$;

revoke all on function public.record_gtm_mail_cta_v1(uuid) from public, anon, authenticated;
grant execute on function public.record_gtm_mail_cta_v1(uuid) to service_role;
