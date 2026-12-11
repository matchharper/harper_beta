-- 사용자가 Career를 열 때 브라우저가 알려 준 IANA 시간대(없으면 Vercel이 IP로 추정한 시간대).
-- 정기 메일 반응을 받는 사람의 현지 시각으로 묶는 /ops/metrics/periodic-contact가 읽는다.
alter table public.talent_users add column if not exists time_zone text;

comment on column public.talent_users.time_zone is
  'Latest IANA time zone reported when the talent opened Career (browser first, Vercel IP header otherwise).';
