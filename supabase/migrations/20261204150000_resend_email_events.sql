-- /ops/gtm-plays 메일 현황(탭 7)이 세는 Resend 메일 기록. Resend 웹후크(src/app/api/internal/email/resend)가
-- Resend 계정으로 나가는 모든 메일(harper_beta·harper_worker, 서비스 메일·GTM 메일함·CRM 단체 메일)의
-- 보냄(email.sent)·반송(email.bounced)·스팸 신고(email.complained)를 메일 하나·종류 하나에 한 줄씩 남긴다.
-- Resend의 기준(계정 전체 반송 4% 미만, 스팸 신고 0.08% 미만)과 같은 분모로 세기 위해서다.
-- 지난 기록은 /ops 메일 현황의 '지난 30일 채우기'가 Resend 목록 API로 채운다(source = 'backfill';
-- Resend는 메일을 30일 보관한다). 받는 주소는 남기지 않고 도메인만 남긴다. 서버(service role)만 읽고 쓴다.
create table if not exists public.resend_email_events (
  email_id text not null,
  -- sent · bounced · complained
  type text not null,
  -- 보낸 주소(소문자, 이름 없이)
  from_email text,
  -- 받는 주소의 도메인(소문자): gmail.com, outlook.com, …
  to_domain text,
  -- Resend가 적은 때. 반송·신고는 보낸 날로 세므로(같은 email_id의 sent 줄), 이 값은 기록용이다.
  occurred_at timestamptz not null,
  -- 반송의 종류·이유 (짧게)
  detail text,
  -- webhook · backfill
  source text not null default 'webhook',
  received_at timestamptz not null default now(),
  primary key (email_id, type)
);

create index if not exists resend_email_events_type_occurred_at_idx
  on public.resend_email_events (type, occurred_at);

alter table public.resend_email_events enable row level security;
revoke all on public.resend_email_events from public, anon, authenticated;
grant all on public.resend_email_events to service_role;

comment on table public.resend_email_events is '/ops/gtm-plays 메일 현황: Resend 계정으로 나가는 모든 메일의 보냄·반송·스팸 신고(메일 하나·종류 하나에 한 줄). 웹후크와 30일 backfill이 쓴다. 받는 주소는 도메인만.';
