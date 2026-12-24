# Slack #_gtm-talent: Talent GTM 리포트, 답장 카드, Ashley 알림

2026-12-15 Shaun이 정한 모양이다. 채널에는 하루에 메시지가 두 개 올라온다. 아침 9시(KST)의 **Talent GTM 리포트**와, 알릴 일이 있는 날의 **Ashley 알림**이다. 여기에 **사람이 답해야 하는 답장 카드**가 한 사람에 하나씩 메시지로 올라온다(2026-12-24). 나머지는 모두 리포트와 Ashley 알림의 댓글이다.

**알림(태그)은 사람이 답해야 하는 답장에만 뜬다**(2026-12-24, Shaun). 리포트, Ashley가 답한 카드, 자동 정지·오류, A/B 결과는 아무도 태그하지 않는다. Slack은 스레드 안에서 태그된 사람을 그 스레드의 팔로워로 만들어 뒤에 달리는 댓글까지 모두 알린다. 그래서 태그가 있는 카드는 댓글로 달지 않는다.

| 무엇 | 어디에 | 코드 |
| --- | --- | --- |
| Talent GTM 리포트 | 채널 메시지 1개, 매일 09:00 KST | `src/lib/gtmPlays/agent/dailyReport.ts`, `dailyReport.server.ts` |
| 날짜별 가입, Ashley 메일, 공고별 유입 | 리포트의 댓글 3개 | 같은 파일 |
| 답장 카드 | 리포트의 댓글, 한 사람에 1개. 사람이 답해야 하는 동안은 채널 메시지(태그) | `replyCard.ts`(`cardThread`), `replyCards.server.ts` |
| Ashley 알림 | 채널 메시지 1개, 두 번째 알림부터 그 댓글 | `alerts.ts`, `alerts.server.ts` |

리포트 cron은 `/api/internal/gtm-agent/daily-report`, 답장 카드와 알림은 `/api/internal/gtm-agent/dispatch`(5분마다)가 올린다. 예전에 PC의 예약 작업이 돌리던 `growth:talent-gtm-report` 스크립트는 없앴다.

## 리포트

표는 채널마다 어제 가입, 최근 7일 가입, 그 전 7일 가입, 가입 1명당 비용, 3일 안 맡김을 보여 준다. 전일 대비 증감률은 쓰지 않는다. 하루 수치는 작아서 %가 크게 흔들린다.

| 칸 | 정의 |
| --- | --- |
| 방문 | 그날(KST) `new_visit` 또는 `new_session`이 있는 고유 `local_id` |
| 가입 | 그 기간의 `logs.type = career_signup_completed` 고유 `user_id` |
| 가입 1명당 | 최근 7일 비용 ÷ 최근 7일 가입. 비용을 모르는 채널은 `n/a` |
| 3일 안 맡김 | 가입 뒤 3일이 지난 가장 최근 7일의 가입자 중 3일 안에 맡긴 비율. 맡김은 `/ops/metrics`의 규칙(`OVERVIEW_SIGNUPS_SQL`의 `delegatedAt`) 그대로다. 가입자가 10명보다 적으면 `표본 적음` |

비용은 둘만 안다.

- **LinkedIn**: 공고 한 칸에 연 $1,600(Shaun의 가정, `LINKEDIN_SLOT_USD_A_YEAR`) × 공고 현황판의 칸 수 × 7 ÷ 365. 칸 수를 읽지 못하면 `n/a`다.
- **Ashley 메일**: `gtm_agent_spend`의 AI·주소 찾기 비용. 메일함과 MailReach 구독료는 넣지 않는다.

합계의 가입 1명당은 두 비용의 합 ÷ 모든 채널의 가입이다. 사람의 시간과 다른 비용은 들어 있지 않다.

### 댓글

1. **날짜별 가입**: 최근 7일, 채널별.
2. **Ashley 메일**: 일이 생긴 날 기준으로 보낸 메일, 페이지를 처음 연 사람, 처음 답장한 사람(새 답장), 가입, 비용. `/ops/gtm-plays`의 수치는 그 사람을 *찾은 날* 기준이라 날짜별 값이 다르다.
3. **공고별 유입**: 어제 방문이 있던 공고.

## 채널을 정하는 규칙

`src/lib/growthTalentGtmReport.ts`가 정하고, `/ops/metrics`의 채널별 가입도 같은 규칙을 쓴다.

- 한 사람은 한 채널에만 센다.
- 가입은 로그인 기록(`login_email:<email>:<source>`)과 잇는다. 가입 전의 마지막 기록을 쓰고, 없으면 **가입 뒤 10분 안의 첫 기록**을 쓴다(`LATE_SIGN_IN_MS`). 로그인 기록이 가입 기록보다 늦게 남는 일이 있어서다(12/1~12/14 가입 774명 중 93명, 대개 37초, 가장 늦은 것이 9분 38초).
- 같은 `local_id`에서 30분 안의 가장 가까운 `utm:*`을 먼저 쓴다. 없으면 같은 Jobs 방문의 `official_job_events` 경로와 referrer를 쓴다. 이벤트가 30분 이상 떨어지면 다른 방문이라 출처를 잇지 않고, 가입 뒤의 이벤트로 채널을 바꾸지 않는다.
- Ashley가 보낸 링크로 만든 계정은 `Ashley 메일`이다.
- SEO는 검색 결과 호스트에서 들어온 referrer로만 본다. `accounts.google.com`, Gmail 같은 이동은 SEO가 아니다.
- 출처를 모르는 가입은 `출처 모름`, 출처는 있지만 위 채널이 아닌 가입은 `기타`다. 공고가 LinkedIn에 올라 있다는 것만으로 LinkedIn 가입이라고 하지 않는다.
- 내부 계정과 시험 계정은 뺀다(`listAnalyticsExcludedEmails`).

## 답장 카드

Ashley 메일에 답한 사람마다 카드가 하나다. Slack은 댓글 안에 댓글을 달 수 없어서, 한 사람의 대화를 댓글 하나에 모은다.

- 카드에는 상태(누가 답할 차례인지)와 그 사람의 메일이 시간 순서로 있다. 마지막 8통을 보여 주고 나머지는 `/ops`에 있다.
- 새 메일이 오가면 카드를 맨 아래에 다시 올리고 옛 카드를 지운다. 그래서 가장 최근 대화가 늘 마지막이고 안 읽음으로 보인다. 다른 변화(Ashley의 판단 등)는 그 자리에서 고친다.
- 사람이 답해야 하면 채널 메시지로 올리고 넘길 사람(`gtm_agent_settings.handoff_slack_user_id`)을 태그한다. 답할 때까지 다음 날 아침 리포트 뒤에 다시 올리고, 7일이 지나면 그 자리에 둔다. 답하면 채널에서 지우고 태그 없이 리포트의 댓글로 옮긴다.
- 마지막 메일이 3일보다 오래된 대화는 새로 올리지 않는다. 새 메일함을 처음 읽을 때 옛 답장이 쏟아지지 않게 한다.
- 상태는 `gtm_agent_people.reply_card`에 둔다. 올리지 못하면 다음 5분에 다시 한다.

## Ashley 알림

그날(KST)의 첫 알림이 메시지가 되고, 두 번째부터는 댓글이 되면서 메시지는 목록으로 바뀐다.

- **확인 필요**: 에이전트·메일함·채널이 멈췄거나 답장을 읽지 못하는 일. 스스로 꺼진 일도 태그하지 않으므로, 멈춘 것은 이 메시지나 `/ops`에서 본다.
- **오류**: 실행 오류, 끝까지 가지 못한 실행, 리포트를 다 올리지 못한 일.
- **보고**: A/B 결과, 메일함 한도 일정.

같은 알림은 종류마다 정한 간격(`ALERT_EVERY_MS`)에 한 번만 온다. 목록은 `gtm_agent_settings.alert_digest`에 둔다. Claude 세션이 올리는 `[gtm agent]` 보고도 새 메시지로 올리지 않고 그날의 `[Ashley 알림]` 메시지에 댓글로 단다. 그날 알림이 없으면 새 메시지로 올린다.

## 확인

```bash
# 올리지 않고 메시지만 본다 (date를 빼면 어제)
curl -H "Authorization: Bearer $CRON_SECRET" "$ORIGIN/api/internal/gtm-agent/daily-report?dryRun=1&date=2026-12-14"

node --import tsx --test src/lib/growthTalentGtmReport.test.ts src/lib/gtmPlays/agent/{dailyReport,replyCard,alerts}.test.ts
```

## 한계

- 브라우저나 앱이 referrer를 지우고 UTM도 없으면 Jobs 유입은 `Jobs`, 그 밖은 `출처 모름`에 남는다.
- 로그인 기록이 가입 10분 뒤까지 없으면 `출처 모름`이다.
- 마이그레이션 `20261215170000_gtm_slack_cards.sql` 전에는 답장 카드를 올리지 못하고, 알림은 각각 메시지로 올라온다.
