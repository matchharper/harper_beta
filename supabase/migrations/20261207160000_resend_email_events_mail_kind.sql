-- 메일 종류(feedbackId.ts의 mail_kind)를 resend_email_events에 남긴다(2026-12-07). 보낼 때 Resend 태그
-- mail_kind로 붙이고(Feedback-ID 헤더와 같은 값), 웹후크가 읽어 적는다. Gmail 스팸 신고율을 메일 종류별
-- Gmail 발송량·Google Feedback Loop 값과 나란히 보기 위해서다(docs/agent-guidance/mail-deliverability.md). 이 배포 전에 보낸 메일은
-- scripts/email/backfill-resend-mail-kind.sql이 한 번 채운다. 값 제한은 두지 않는다: 종류 목록은 코드가 정한다.
alter table public.resend_email_events add column if not exists mail_kind text;

comment on column public.resend_email_events.mail_kind is
  '보낼 때 붙인 Resend 태그 mail_kind(career-periodic, gtm-first 등, src/lib/email/feedbackId.ts). 배포 전 메일은 scripts/email/backfill-resend-mail-kind.sql이 채운다. 비었으면 종류를 모르는 메일(gmail_daily_by_kind는 보낸 주소로 짐작한다).';
