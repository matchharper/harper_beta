-- AI 헤드헌터: 보낸 메일을 처음 연 때(Resend의 email.opened). 점검 화면의 첫 메일 열람률이 읽는다.
-- 메일 앱이 이미지를 미리 받거나(Apple Mail 개인정보 보호) 막으면 실제와 다를 수 있다.
alter table public.headhunter_messages add column if not exists opened_at timestamptz;
