# Gmail 스팸률·메일 전달률 질문에 답하는 법

승현님이 "스팸률이 왜 올랐어?", "어떤 메일이 신고를 부르지?", "고친 게 효과가 있었어?", "이 메일함 한도를 올려도 돼?"처럼 물으면, agent는 Supabase 읽기 전용 SQL만으로 숫자와 근거를 들어 답한다. /ops 메일 현황 화면은 지금 그대로 둔다. 이 문서와 아래 기록으로 답한다(2026-12-07).

진짜 목적은 네 가지다. Harper가 보내는 메일 중 어느 종류가 신고를 부르는지 가린다. 고친 것(수신거부 링크, 빈도)이 효과가 있었는지 본다. 도메인이 걸러지기 시작했는지 일찍 안다. 도메인·메일함마다 GTM 메일을 늘려도 되는지 판단한다.

## 1. 답하기 전에 지킬 것

1. **날짜**: Google 숫자는 UTC 하루다. 사람과 /ops는 KST로 말한다. KST 하루로 물으면 UTC 날짜로 바꿔 읽고, 답에 기준을 적는다. 예를 들어 KST 12/2 오전 8시에 나간 메일은 UTC 12/1이다.
2. **분모**: Google 스팸률은 그날 신고된 메일 수를 그날 받은편지함에 들어간 메일 수로 나눈 값이다. 분모는 DKIM 인증을 통과하고 활동 중인 사용자에게 간 메일만 센다. 보낸 수가 아니다. 그래서 `스팸률 × Gmail로 보낸 수`(`reports_at_most`)는 그날 신고 수의 **상한(추정)**일 뿐이다.
3. **작은 분모**: Gmail로 300통이면 신고 1건이 0.33%다. 숫자 하나로 원인을 단정하지 않는다. 0.3%를 넘기는 데 필요한 신고 수(`ceil(0.003 × Gmail로 보낸 수)`)를 같이 보인다.
4. **값 없음은 0%가 아니다**: `spam_rate_state`가 `no_number`면 그날을 읽었지만 Google이 숫자를 주지 않았다. 메일이 적었거나 아직 나오지 않은 경우다. `not_read`는 그날을 읽은 기록이 없다는 뜻이다.
5. **값은 바뀐다**: Google은 며칠 안에 값을 고친다. 12/3 값은 12/6에 0.00%로 읽혔고 12/7에 약 1.14%로 읽혔다. 답에는 언제 읽은 값인지(`read_at`)를 같이 쓰고, `history`가 있으면 바뀐 사실을 말한다. 승현님이 본 /ops 숫자와 다르면 우리 쪽 기록(읽은 시각, 동기화 실패)을 먼저 의심한다.
6. **종류별로 나눌 수 없다**: 스팸률은 도메인 전체 값이다. 종류별 값은 Feedback-ID 헤더를 켠 뒤 Google이 준 `fbl_spam_rate`뿐인데, Resend로 나가는 메일(matchharper.com)은 이 헤더를 쓸 수 없다(12/7 확인, 4절). 그래서 matchharper.com은 날마다 각 종류가 Gmail 메일의 몇 %였는지(`gmail_share`)와 여러 날의 경향으로 **추정**만 한다. 추정이라고 쓰고, 표본 수와 불확실성(예: 순열검정 p값)을 함께 쓴다.
7. **Gmail 신고는 한 통씩 오지 않는다**: `resend_email_events`의 `complained`와 `gtm_mails.delivery_status = 'complained'`는 Gmail이 아닌 곳(Outlook·Yahoo 등)의 신고다. Gmail 신고는 Postmaster 비율로만 보인다.
8. **사각지대**:
   - 팀원이 Workspace에서 직접 보낸 matchharper.com 메일도 matchharper.com 스팸률에 들어가지만, 우리 기록에는 없다.
   - Gmail API로 보낸 메일(talentharper.com 메일함)은 Resend 기록이 없다. `gtm_mails`·`gtm_agent_messages`에만 있고, `gmail_daily_by_kind`는 이를 포함한다. 이 메일은 메일 단위 신고가 오지 않는다.
   - `kind_guessed = true`인 메일은 보낸 주소로만 종류를 정했다. `service-other`는 정확한 종류를 모르는 서비스 메일이다.
9. **표기**: Google이 준 값과 DB에 기록된 수는 실측이고, 합·비율은 집계값이다. 상한과 종류별 배분은 추정이다. 결론을 지탱하는 숫자는 두 출처로 맞춰 본다. 예를 들어 Gmail로 보낸 수는 `resend_email_events`와 `career_email_messages`로 맞춰 본다.

## 2. 기록

| 기록 | 내용 | 갱신 |
| --- | --- | --- |
| `gmail_postmaster_stats` | 보내는 도메인의 하루(UTC) 값. 지표(`metric`)는 `spam_rate`, `fbl_ids`·`fbl_spam_rate`(Feedback-ID별), `delivery_error_rate`·`delivery_error_count`, `auth_success_rate`. `value`, 처음 읽은 때·확인한 때, 바뀌기 전 값(`history`)이 함께 있다 | 크론 `/api/internal/email/postmaster-sync`가 05:17·17:17 KST에 최근 14일을 다시 읽는다. 도메인의 첫 읽기는 120일을 읽는다 |
| `gmail_postmaster_syncs` | 크론 한 번 × 도메인 하나: 읽은 날짜, 묶음별 결과, 실패 이유 | 위와 같음 |
| `gmail_daily_by_kind(from, to)` | 하루(UTC) × 보내는 도메인 × 메일 종류: 보낸 수, Gmail로 보낸 수, 반송, 신고, 그날 도메인 스팸률, 신고 수 상한, Feedback-ID 값 | 함수. 읽을 때 계산한다 |
| `resend_email_events` | Resend로 나간 모든 메일의 보냄·반송·신고. `mail_kind`는 발송 태그(12/7부터)이거나 [backfill](../../scripts/email/backfill-resend-mail-kind.sql)로 채운 값이다. Resend가 30일을 보관해서 11/6부터 있다 | 웹후크 |
| `career_email_messages` | 제품 메일(`mail_type`, `metadata.resendEmailId`, 열람 `metadata.resendFirstOpenedAt`) | 발송 때 |
| `gtm_mails`, `gtm_agent_messages` | GTM 메일(첫 메일·후속 메일·회사 메일)과 Ashley 답장. 열람은 `first_opened_at`, 수신거부는 `unsubscribed_at`에 있다 | 발송 때 |
| `talent_setting` | 제품 메일 수신거부(`career_email_unsubscribed_at`, 12/1부터), 단체 메일 수신거부(`crm_broadcast_unsubscribed_at`, 11/25부터) | 수신거부 때 |

메일 종류(`mail_kind`)와 묶음(`stream`) 목록은 [feedbackId.ts](../../src/lib/email/feedbackId.ts)에 있다. 묶음은 career, reply, service, crm, gtm, auth다.

## 3. 질문별 SQL

### 3.1 도메인의 하루 스팸률

```sql
select day, value as spam_rate, read_at, number_at, jsonb_array_length(history) as revisions
from public.gmail_postmaster_stats
where domain = 'matchharper.com' and metric = 'spam_rate' and key = ''
  and day between date '2026-11-01' and date '2026-12-06'
order by day;
```

`value`가 비어 있는 줄은 숫자 없음이다. 그 날짜의 줄이 아예 없으면 읽은 적이 없는 날이다.

### 3.2 하루 × 메일 종류

```sql
select * from public.gmail_daily_by_kind(date '2026-11-29', date '2026-12-05')
where domain = 'matchharper.com';
```

### 3.3 튄 날 하나

```sql
select mail_kind, sent_gmail, round((100 * gmail_share)::numeric, 1) as share_pct,
  spam_rate, spam_rate_state, spam_rate_read_at, reports_at_most,
  ceil(0.003 * domain_sent_gmail) as reports_for_0_3pct
from public.gmail_daily_by_kind(date '2026-12-02', date '2026-12-02')
where domain = 'matchharper.com'
order by sent_gmail desc;
```

그날 Gmail로 보낸 수(분모의 상한), 신고 수 상한, 0.3%에 필요한 신고 수, 종류별 비중을 함께 말한다. 한 종류를 원인으로 말하려면 여러 날에 걸친 근거가 필요하다. 그 종류가 많은 날마다 값이 오르는지 보고, 날짜별 종류별 Gmail 수와 신고 상한으로 Poisson 회귀(종류별 신고율 추정)를 돌린다. 12/7 분석에서는 11/8~12/5 28일로 제품 메일 약 0.07%, GTM 메일 약 2%가 나왔다. 둘 다 추정이고, 튄 날에 GTM 비중이 높았는지는 순열검정에서 p≈0.24라 유의하지 않았다.

### 3.4 종류별 Google 값 (Feedback-ID, 헤더를 켠 경로만: 지금은 없음)

```sql
-- Google이 그날 따로 보여 준 Feedback-ID 값
select day, value_list from public.gmail_postmaster_stats
where domain = 'matchharper.com' and metric = 'fbl_ids' order by day;
-- 값별 스팸률(gtm-first, career-periodic, career, harper …)
select day, key as feedback_id, value as spam_rate, read_at
from public.gmail_postmaster_stats
where domain = 'matchharper.com' and metric = 'fbl_spam_rate' and value is not null
order by day, value desc;
```

Google은 양이 많고 신고가 눈에 띄는 값만 준다. 값이 없다고 그 종류가 괜찮다는 뜻은 아니다.

### 3.5 걸러지기 시작했나

```sql
select day, metric, key, value
from public.gmail_postmaster_stats
where domain = 'matchharper.com'
  and metric in ('delivery_error_rate', 'delivery_error_count', 'auth_success_rate')
  and day >= current_date - 30 and value is not null
order by day, metric, key;
```

`reject:low_domain_reputation`, `reject:spammy_content`, `temp_fail:anomalous_traffic_pattern`이 오르면 평판이 떨어진다는 이른 신호다. `auth_success_rate`(spf·dkim·dmarc)가 1보다 낮으면 인증 문제다.

### 3.6 고친 것의 효과 (전후)

```sql
with d as (
  select day, max(spam_rate) as rate, max(domain_sent_gmail) as gmail
  from public.gmail_daily_by_kind(date '2026-11-17', date '2026-12-14')
  where domain = 'matchharper.com'
  group by day
)
select day >= date '2026-12-01' as after,
  count(*) filter (where rate is not null) as days_with_rate,
  sum(gmail) filter (where rate is not null) as gmail_sent,
  sum(rate * gmail) as reports_at_most,
  sum(rate * gmail) / nullif(sum(gmail) filter (where rate is not null), 0) as weighted_rate
from d group by 1;
```

전후 기간의 메일 양과 종류 구성이 같은지 먼저 본다. 수신거부 수는 `talent_setting`의 두 시각으로 날마다 센다.

### 3.7 한 사람이 너무 많이 받나

```sql
select n_mails, count(*) as people from (
  select email, count(*) as n_mails from (
    select lower(btrim(to_email)) as email from public.career_email_messages
    where direction = 'outbound' and status = 'sent' and occurred_at >= now() - interval '7 days'
    union all
    select lower(btrim(to_email)) from public.gtm_mails
    where campaign = 'agent' and status = 'sent' and created_at >= now() - interval '7 days'
  ) m group by 1
) x group by 1 order by 1;
```

### 3.8 열람과 수신거부

제품 메일의 열람은 `career_email_messages.metadata->>'resendFirstOpenedAt'`에, GTM 메일의 열람은 `gtm_mails.first_opened_at`에 있다. Apple 메일은 열지 않아도 열람으로 잡을 수 있다. 그래서 열람률은 같은 종류의 기간 비교에만 쓴다.

### 3.9 기록이 쌓이고 있나

```sql
select domain, started_at, status, from_day, to_day, rows_written, detail, groups
from public.gmail_postmaster_syncs
order by started_at desc
limit 10;
```

`setup`이면 Postmaster 설정 단계가 빠졌다(`detail`에 어느 단계인지 있다). `partial`이면 스팸률은 읽었지만 다른 묶음 일부가 실패했다. 실패한 묶음이 `delivery`나 `fbl_rates`이고 오류가 400이면, 필터 문법을 Google 문서와 맞춰 본다.

## 4. 지금 상태 (2026-12-07 19:22 KST 배포, release #613)

- **발송 표시**: Resend 메일은 `mail_kind`·`mail_stream` 태그(CRM은 `mail_campaign`도)를 늘 단다. 웹후크가 `resend_email_events.mail_kind`에 적는다. migration 전에는 이 칸 없이 저장한다.
- **Feedback-ID 헤더**: 꺼져 있다. `EMAIL_FEEDBACK_ID_HEADER`가 `resend`, `gmail`, `on`(둘 다) 중 무엇을 담는지에 따라 그 경로에만 단다. 켜기 전에 [확인 스크립트](../../scripts/email/feedbackIdCheck.ts)로 한 통 보내 Gmail 원본에서 확인한다. 우리 값이 그대로 남는지, 도메인 DKIM 서명의 `h=`에 `feedback-id`가 있는지, dkim=pass인지 본다.
  - **Resend 경로(12/7 확인, 켜지 않는다)**: 승현님 Gmail로 보낸 확인 메일(Resend id `01a24fea-92bc-73b3-9d56-d24ed1bf2876`)에는 Amazon SES의 `Feedback-ID`(`…:AmazonSES`) 하나만 있었다. 우리 값은 SES가 바꿨다. matchharper.com 서명(`s=resend`)의 `h=`는 From·To·Subject·Message-ID·Date·MIME-Version·Content-Type이고, Feedback-ID는 amazonses.com 서명만 덮는다. dkim·spf·dmarc는 pass였다. 그래서 `resend`를 켜도 Google이 matchharper.com에 종류별 값을 주지 않는다. Resend 설정이나 보내는 방식이 바뀌지 않는 한 다시 시험하지 않는다.
  - **Gmail API 경로(talentharper.com)**: 확인하지 않았다. 켜려면 `gmail`을 켠 뒤 Ashley 메일 한 통의 원본으로 같은 것을 본다.
- **같은 멱등 키의 재시도**: 태그·헤더가 붙기 전에 한 요청을 다시 보내면 Resend가 409(`invalid_idempotent_request`)를 준다. 그때 `send.ts`는 같은 키를 전의 본문으로 다시 보내 첫 응답을 돌려받는다. 새로 보내지 않는다.
- **적용 순서**: migration `20261207160000`, `20261207170000`(12/7 운영 DB에 먼저 적용, [운영 적용 기록](rollout-history.md)) → 배포(12/7 19:22 KST) → 12/8 05:17 KST 첫 크론 뒤 `gmail_postmaster_syncs` 확인 → 새벽 backfill 한 번(배포 뒤라 한 번이면 된다). 헤더 확인 메일은 12/7에 보냈고 Resend 경로는 통과하지 못했다(위).
