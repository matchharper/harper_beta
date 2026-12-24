# 운영 적용 기록

기존 AGENTS.md에 있던 날짜별 기록을 원문 그대로 옮겼다. 각 항목은 작성 당시의 관측·로컬 변경·DB 적용·배포 범위를 뜻하며 현재 운영 상태를 자동으로 보증하지 않는다. 기존 후속 기록의 우선순위와 재적용·재발송 금지는 유지한다. 배포·migration·관련 정책 작업에서 해당 항목과 현재 코드·운영 근거를 대조한다. 기록 안의 상대 경로는 출처 AGENTS.md가 있던 디렉토리 기준이다.

## 2026-12-24 오후 Slack GTM 알림(태그)은 사람이 답해야 하는 답장 카드에만 (웹 release #721, DB 변경 없음)

사용자(Shaun)가 "지금 슬랙알림 gtm 관련해서는 내가 답장해야하는것만 알림뜨도록해줘", "배포까지 진행해"라고 했다.

- **원인**: 사람이 답해야 하는 카드가 매일 리포트의 댓글로 올라가면서 담당자를 태그했다. Slack은 스레드 안에서 태그된 사람을 그 스레드의 팔로워로 만들어 뒤의 댓글을 모두 알린다. 12/24 09:01에 카드 1개가 태그한 뒤 13:46까지 태그 없는 카드 17개가 같은 스레드에 달렸다.
- **웹**: #720을 `dev`에 머지(`be26acca`)하고, 그 커밋 하나만 `main` 위에 cherry-pick해 #721로 `main`에 올렸다(머지 커밋 `164e57ce`). `dev`의 미배포 Career 변경(#711, #713, #714)은 올리지 않았다. Vercel production은 14:20 KST에 success였다.
- **바뀐 것**: 사람이 답해야 하는 카드는 채널 메시지로 올리고 태그한다(`cardThread`). 답하면 지우고 태그 없이 리포트의 댓글로 다시 올린다. 답할 때까지 매일 아침 한 번 다시 올리는 것과 7일 한도는 그대로다. 자동 정지·조기 감속·주소 출처 알림과 A/B 결과는 글은 그대로 두고 태그만 뺐다. 배포 때 이미 올라가 있던 카드는 옮기지 않았다.
- **확인한 것**: agent 테스트 951개와 `tsc` 통과(`dev`와 `main` 위 각각). 최근 16일에 사람에게 넘긴 답장은 14건, 많은 날 4건이다.
- **확인하지 못한 것**: 배포 뒤 아직 사람에게 넘긴 답장이 없어, 채널 메시지로 올라가 태그되는 것은 운영에서 보지 못했다.
- **Notion**: 'GTM 플레이 — Ops 화면 사용법과 기준'의 Slack 설명과 변경 이력을 고쳤다.
- **되돌리기**: Vercel에서 `ca3eb690`(#718)으로 되돌린다.

## 2026-12-24 오전 GTM #5 자동 정지는 우연이 아닐 때만, 보내기 실행은 시간 안에, 첫 메일은 콜드 한도로 나눠 (웹 release #716·#718, 스키마 변경 없음, 운영 설정 1건)

사용자(Shaun)가 구직 글 채널이 저절로 꺼져 12/22부터 첫 메일이 0통이라는 보고를 보고 "너의 판단에 맞게 수정해서 배포하자. 도메인의 안정성도 고려하고, 동시에 지금 설정된 수량을 모두 보낼수있도록 잘 설계해서 오늘부터 매일이 발송될수 있도록하자. 배포까지 진행해"라고 했다.

- **원인**: ① 채널 품질 점검이 100통부터 수신 거부 비율만 보고 2%를 넘으면 껐다. 12/17 지원자 파일(3/120), 12/21 구직 글(3/111)이 이렇게 꺼졌다. 구직 글의 11/27~12/21 수신 거부는 18/1,691(1.1%), 12/15 이후 48시간 답장은 20/111(18%)이었다. ② 보내기 실행이 12/21~12/23에 48번 300초 한도에 죽었고, lease를 잡은 때부터 290초로 두어 그 다음 실행 50번이 아무것도 보내지 못했다. 죽은 것은 모두 회사 메일 훑기가 도는 실행이었다. 회사가 답하지 않은 질문 52개 스레드의 공고를 하나씩, Ashley 단계와 회사 메일 단계가 같은 실행에서 두 번 읽던 것이 원인으로 보인다(Vercel 로그는 보지 못했다).
- **운영 설정**: 10:31 KST에 `gtm_agent_settings` v55 → v56(`where version = 55`). `channels.job.enabled` true, `channel_brakes.job`의 `since`를 그 시각으로(/ops에서 다시 켤 때와 같다). 지원자 파일(`applicant`)은 한 달 수신 거부가 6/256(2.3%)이라 꺼 두었다.
- **웹**: #715를 `dev`에 머지(`eddd716f`)하고, 그 커밋 하나만 `main` 위에 cherry-pick해 #716으로 `main`에 올렸다(머지 커밋 `2d1b5971`). `dev`에 이번 요청과 상관없는 미배포 Career 변경(#711, #713, #714)이 있어 `dev` 전체를 올리지 않았다. Vercel production은 10:58 KST에 success였고, agent 실행 기록의 `code_version`이 `2d1b59711cbc`로 바뀐 것을 확인했다.
- **웹 두 번째(같은 날)**: 채널을 켠 뒤 11:32~11:43에 첫 메일 50통이 실행 세 번에 몰려 나가는 것을 보고 고쳤다. 나눠 보내기가 오늘 남은 양을 메일함 하루 최대(6개 × 150통)로 세어 콜드 한도(메일함당 22통, 합 110통)보다 약 8배 빨랐다(12/15에도 7분에 50통). #717을 `dev`에 머지(`99c9f4b4`)하고 그 커밋 하나만 #718로 `main`에 올렸다(머지 커밋 `ca3eb690`). Vercel production은 12:03 KST에 success, `code_version` `ca3eb6904c9b` 확인.
- **바뀐 것**: 채널 수신 거부 2%, 메일함 수신 거부 3%·페이지 방문율 절반·답장률 1/3은 숫자를 그대로 두고 한쪽 95%로 확실할 때만 멈춘다(`rateEvidence.ts`). 채널은 100통 중 5명, 300통 중 10명, 1,000통 중 28명부터다. 시드 스팸, 반송, 스팸 신고, 조기 감속, 도메인 하루 1.3배, 한도를 올리는 건강 기준은 그대로다. 회사 메일 훑기는 15분·45분에 돌고(Ashley는 정각·30분), 스레드를 3개씩 읽고, 210초 뒤에는 새 공고를 시작하지 않고 285초에 그만둔다. lease는 그 실행의 300초 한도까지만 잡는다. 하루 첫 메일은 콜드 한도와 도메인 1.3배에서 남은 양을 나눠 보내고, 뒤에 나갈 후속 메일은 그 메일함 몫에서만 뺀다(`firstRoomTotal`).
- **확인한 것**: agent 테스트 949개(#717 뒤 950개)와 `tsc` 통과(`dev`와 `main` 위 각각). 모의실험(하루 110통, 4주): 실제 수신 거부 1.5%인 채널이 꺼질 확률 68% → 8%, 3%인 채널은 100% → 99.7%. 배포 뒤 11:00(Ashley 훑기)과 11:15(회사 메일 훑기) 실행이 모두 죽지 않고 끝났고, 11:20 실행이 바로 이어 돌았다. 12:12까지 `killed_send_ticks`는 4에서 늘지 않았다. 12:12 기준 talentharper.com 메일함 5곳에서 88통(첫 메일 84통, 후속 4통, 한도 110통), 반송·수신 거부·신고 0건. 두 번째 배포 뒤에는 실행마다 1~3통이다.
- **되돌리기**: Vercel에서 `2d1b5971`(#716)이나 `b717a526`(release #710)으로 되돌린다. 채널은 /ops에서 끈다.

## 2026-12-21 저녁 Decisions 대체 모델을 jev-1.16으로 (웹 release #710, Worker `b70bf9a`, DB 변경 없음)

사용자가 기본 Decisions 모델(`perplexity/pplx-decider-v1.3:free`)이 실패할 때 쓰는 대체 모델을 `gpt-6-luna`에서 OpenRouter `typesafe/jev-1.16`(입력 100만 토큰당 $0.021)으로 바꾸라고 했고, "이 부분만 커밋해서 배포해"라고 했다. 한도를 건 정기 실행 검색과 원티드 연차 추정은 따로 `pplx-decider-flash-v1.2`로 넘어가며 그대로다.

- **바꾸기 전**: 12/14~12/21 외부 공고 채점 행(`talent_external_evaluations.input_snapshot.evaluator`) 3% 표본 약 2.76만 행에서 pplx 96.3%, gpt-6-luna 2.0%, flash 1.7%. 대체는 몰려 일어난다(12/17 21:07 UTC 한 실행 344개 전부 luna).
- **웹**: #709를 `dev`에 머지하고 release #710을 머지해(`b717a526`) 운영 Production 배포가 18:23 KST에 Ready였고, `matchharper.com`이 그 커밋을 서비스한다. #708(문서)이 함께 나갔다.
- **Worker**: #82를 `main`에 머지해(`b70bf9a`) release를 만들고 `opportunity-current`를 바꿔 scheduler만 재시작했다. `decisions_api`를 불러오는 company-first scheduler·worker와 external-sourcing worker는 진행 중 작업 0건을 확인하고 `release.conf`를 옮겨 하나씩 재시작했다. 메일 답장·Slack Worker, found-items-expiry, role-start-refresh(12/18부터 실패 상태, 별개)는 이 모듈을 쓰지 않아 그대로 뒀다. 서버 기록은 `deployment-records/20261221/worker-b70bf9a/`.
- **확인한 것**: 12/17 luna가 채점한 실제 묶음 10개를 pplx는 429로 막고 다시 보내 jev-1.16이 10/10 답했고 형식도 읽혔다(묶음당 $0.00024, OpenRouter가 비용을 보고). 같은 10개에서 pplx와의 상관은 jev 0.91~0.95, luna 0.38~0.56. 전환 뒤 Worker 서비스 모두 새 release로 active, 재시작 0회, Career 탐색 18건 완료·실패 0.
- **확인하지 못한 것**: 배포 뒤 아직 pplx가 실패하지 않아 운영에서 jev가 답한 기록은 없다. 생기면 `llm_logs`의 `source='career_tool'`, `model like 'typesafe/jev-1.16%'`로 보인다.
- **Notion**: 관련 동작을 적은 페이지가 없어 고치지 않았다.
- **되돌리기**: 웹은 Vercel에서 `65b7355e`(release #707)로, Worker는 `opportunity-current`와 세 서비스의 `release.conf.bak-20261221`을 `950bc11`로 되돌린다.

## 2026-12-21 오후 GTM #5 보낼 대기열이 실제로 나갈 메일만 셈 (웹 release #707, DB 변경 없음)

사용자(Shaun)가 원인과 검토한 해결책을 보고 "구현하고 오늘 배포까지 하자"고 했다. 사건은 matchharper/harper_incidents#186이다.

- **원인**: 12/15 다시 켠 뒤 일하기 실행이 매번 '보낼 대기열이 찼다'(`throttled_queue`)로 새 사람을 다루지 않아, 12/14 02:43 뒤 새 사람이 0명이었다. 12/14 전에 써 둔 첫 메일이 다 나간 12/18부터는 첫 메일도 0통이었다. 대기열이 후속 메일을 모두 셌기 때문이다. 12/14부터 반응하지 않은 사람에게는 후속 메일이 가지 않고, 꺼진 채널의 후속 메일은 후속 메일 단계가 읽지도 않는다. 12/21에 446건을 셌는데 실제로 나갈 것은 53건이었고, 기준은 140건이었다.
- **웹**: #706을 `dev`에 머지하고 release #707을 머지해(`65b7355e`) 운영 Production 배포가 14:00 KST에 success였다. #705(문서)가 함께 나갔다.
- **바뀐 것**: 대기열은 켜진 길의 써 둔 첫 메일과, 반응했고·아직 후속을 보내지 않았고·7일 넘게 늦지 않았고·첫 메일 메일함이 은퇴하지 않은 후속 메일만 센다(`followupQueueScope`). 고객사 공고 몫 20통은 구매 DB 채널이 켜졌을 때만 기준에서 빼서, 기준이 140건에서 180건이 됐다.
- **확인한 것**: 배포 전 운영 DB에서 새 조건으로 세어 446건 → 53건(9ms). `tsc --noEmit` 오류 0, `src/lib/gtmPlays/agent/*.test.ts` 943개 통과. 배포 뒤 14:02부터 `throttled_queue`가 더 늘지 않았다(84에서 멈춤). 링크드인 새 글 검색이 12/14 뒤 처음 돌아 44명을 찾았고, 14:16까지 12명을 다뤄 7명은 공고를 골랐고 5명은 맞는 공고가 없었다.
- **되돌리기**: Vercel에서 `4e7275d8`(release #704)로 되돌린다.

## 2026-12-21 테마 B 공고 가입 직후 채팅 함께 열기, 테마 A/B 집계 추가 (웹 release #704, DB 변경 없음)

사용자가 테마 A/B에서 B의 추천 반응이 낮은 원인을 묻고, 고친 뒤 "현재 로컬의 모든 코드들 커밋하고 배포해. A/B 집계는 기존꺼는 그대로 두고, 그냥 새로 하나를 추가해."라고 했다. Worker는 미커밋 변경이 없어 내보내지 않았다.

- **웹**: 로컬 변경 전부를 `release/1221-theme-b-entry`에 일곱 커밋으로 나눠 #703으로 `dev`에 머지했다. release #704를 머지해(`4e7275d8`) 운영 Production 배포가 12:54 KST에 success였고, `matchharper.com`이 그 커밋을 서비스하는 것을 확인했다.
- **원인과 수정**: PC에서 공고 카드로 가입하면 `/career/history?historyTab=new`로 가는데, 테마 B는 주소로 바로 연 화면을 전체 폭으로 열어 Harper의 첫 질문이 가려졌다. 주소에 `start=chat`을 붙이고 테마 B가 이 값이 있으면 채팅을 옆에 연다. 12/21 오전까지 PC 공고 가입자의 추천 반응은 A 15/19, B 9/21이었다.
- **A/B 집계**: 노출 기록(`logs.type='career_theme_ab_exposure'`)에 `round=2`가 붙는다. `/ops/debugging/ab-tests`의 새 카드는 2회차 기록만 읽어 이번 배포 뒤 가입한 사람만 센다. 기존 카드는 전체를 계속 센다. 한쪽 화면을 크게 고치면 `CAREER_THEME_AB_ROUND`를 올리고 카드를 하나 더한다.
- **함께 나간 변경**: 채팅이 크기가 바뀌어도 맨 아래를 유지, 이력서 도구의 내용 필드 설명과 같은 저장 반복 때의 거절 수정, 브라우저 첨부 설명, 회사 공고 목록의 빈 근무 형태 열 숨김, 헤드헌터의 연락 중단 확인, 회사 중복 병합 스크립트.
- **확인한 것**: 소스 타입 오류 0, 관련 시험 39개 파일에서 변경 전과 비교해 새 실패 없음(전부터 실패하던 29건은 그대로), 로컬 미리보기에서 A·B 배치, 운영 파일에 새 이동 주소와 새 카드가 있음, 새 집계 SQL을 운영 DB에서 읽기 전용으로 실행(기존 카드 A 37명·B 32명, 새 카드 0명).
- **확인하지 못한 것**: 운영에서 실제 가입을 끝까지 해 보지 않았다. 첫 `round=2` 기록은 배포 뒤 신규 가입자가 들어와야 생긴다.
- **Notion**: 'Career Harper — 현재 가능한 기능과 한계'에 12/21 절과 변경 이력 한 줄.
- **되돌리기**: Vercel에서 `4e9d1693`(release #700)로 되돌린다.

## 2026-12-18 저녁 GTM 리포트 인자 수정, matchharper.com 첫 메일 끝냄, 시드 조기 감속 (웹 release #700, 운영 설정 1건)

사용자(Shaun)가 gtm agent의 시드 점검 결론 보고를 보고 "matchharper.com 콜드메일 종료", "조기 감속 규칙 넣고 배포"를 정했고, 같은 날 Talent GTM 리포트 오류도 이 대화에서 고치라고 했다. 리포트 오류는 matchharper/harper_incidents#187이다.

- **웹**: #697(리포트가 `OVERVIEW_SIGNUPS_SQL`에 인자 8개를 넘기게 `overviewPeriodParams` 공유)과 #698(첫 메일 끝냄·조기 감속)을 `dev`에 머지하고 release #700을 머지해(`4e9d1693`) 운영 Production 배포가 16:53 KST에 success였다. #695는 16:04 release #696으로 먼저 나가 이번에는 이 두 PR과 #699(문서)만 나갔다.
- **운영 설정**: 16:53 KST `gtm_agent_settings.senders`의 `ashley@matchharper.com` `coldPlan`에 `endedOn: "2026-12-18"`을 넣었다(version 53→54, `start`는 null 그대로). 이 메일함은 다시 시작하지 않고 시드 점검도 하지 않는다. 회사 메일·동의한 후보 메일·Ashley 답장은 그대로 이 메일함에서 나가고, 첫 메일에 반응한 사람의 후속 메일(12/18 기준 85명, 18명은 때가 됨)은 첫 주 한도(하루 40통) 안에서 나간다. 되돌리려면 /ops 메일함 줄의 콜드 한도 일정을 '줄이기'로 고른다(시드 대기부터 다시).
- **조기 감속**: 실제 메일 형식이 바뀐 뒤(`REAL_MAIL_FORM_SINCE`, 12/15 18:00 KST)의 기준 시드 점검만 센다. 배포 시점에 그런 점검은 ashleyk@ 12/18 6/6 하나라 감속된 메일함은 없다. 첫 판단은 다음 기준 점검(12/21 월)부터다.
- **확인한 것**: `tsc --noEmit` 오류 0, `src/lib/gtmPlays/agent/*.test.ts` 942개 통과, dev 미리보기(`6403681c`)·Production 빌드 success, 설정 저장 뒤 메일함 6개와 순서 그대로.
- **확인하지 못한 것**: 리포트는 운영에서 미리 만들어 보지 못했다(`CRON_SECRET` 없음). 12/19 09:00 KST `logs` type `gtm_agent_daily_report` 기록으로 확인한다. 12/18 리포트(12/17 숫자)는 다시 올리지 않았다.
- **되돌리기**: Vercel에서 `ea44d27d`(release #696)로 되돌린다. 설정은 위처럼 /ops에서.

## 2026-12-18 오후 Gemini 캐시 표시·Haiku 실패 대체 DeepSeek, 지원 제출 확인, 인재 지표 (웹 release #696, DB 변경 없음)

사용자가 "전체 배포해. 커밋하고."라고 했다. 웹 PR #695 본문에 matchharper/harper_incidents#179(인재 채팅 캐시)를 연결했다. Worker는 미커밋 변경이 없고 origin/main `950bc11`이 이미 서버에 반영돼 있어 내보내지 않았다.

- **웹**: 로컬 변경 전부를 `release/1218-gemini-cache`에 네 커밋으로 나눠(Career LLM, Career 폼, /ops 인재 지표, 다른 세션의 AI 헤드헌터) #695로 `dev`에 머지했다. release #696을 머지해(`ea44d27d`) 운영 Production 배포가 16:19 KST에 success였다.
- **Gemini 캐시**: OpenRouter Gemini 호출의 system 캐시 표시를 도구 루프 첫 호출에만 붙인다. 뒤 호출은 Gemini 자동 캐시가 직전 호출까지 앞부분을 읽는다(로컬 실제 루프에서 92%, 12번 중 2번은 못 읽음). 12/17 Gemini 청구는 $47.35였고 기대 절감은 약 29%다.
- **실패 대체 모델**: 호출자가 모델 설정을 넘기지 않으면 대체 모델이 실행 모델을 따른다. Haiku(정기 실행·메일 알림·밤 돌아보기)는 `deepseek/deepseek-v4.1-flash-1214`(high), 나머지는 대화 기본(Gemini 3.8 Flash low). 12/18 04:50~12:00 KST Anthropic 크레딧 부족 때 Haiku 일이 Gemini로 넘어간 것이 계기다. 대체 요청은 대체 모델 ID가 정한 추론 강도를 싣는다.
- **함께 나간 것**: 지원서를 제출하는 승인 폼을 Harper가 `form_submits`로 표시하고 화면이 한 번 더 확인한다(`CareerSubmitConfirmModal`). /ops 인재 지표 연결 추이에 기간별 외부 연결된 사람 수 선. AI 헤드헌터 desk 단계·guard·store·render.
- **확인한 것**: `tsc --noEmit` 오류 0, 미리보기·Production 빌드 success. 배포 전 로컬에서 잘못된 Anthropic 키로 Haiku 실패 → DeepSeek 대체 실제 호출 성공.
- **되돌리기**: Vercel에서 `f6f7758f`(release #692)로 되돌린다.

## 2026-12-18 신규 가입자 절반 테마 B, 연락 설정 통합, 회사 가중치 (웹 release #692, DB 백필·표 1개·함수 2개)

사용자가 "전부 커밋하고, 필요한건 운영 DB에도 반영해", "배포해"라고 했다. harper_incidents 사건에는 연결하지 않았다.

- **웹**: 로컬 변경 전부를 `career/theme-ab-1217`에 커밋하고 #691로 `dev`에 머지했다. 첫 미리보기 빌드가 `src/lib/email/runtime/model.ts`의 `EMAIL_ASSISTANT_MODEL: string` 때문에 타입 검사에서 실패했다(로컬 `tsc`는 통과). `CareerTextChatModelId`로 고쳤다(`d271cf61`). release #692를 머지해(`f6f7758f`) 운영 Production 배포가 12/18 00:38 KST에 success였다. `/api/internal/debug/ab-tests/career-theme`가 401(인증 필요)로 응답한다.
- **테마 A/B**: `CAREER_THEME_AB_START`(12/17 23:30 KST) 이후 계정 중 id 마지막 자리가 홀수면 테마 B. 팀원은 개발 메뉴 선택 그대로. 노출은 `logs.type='career_theme_ab_exposure'`(meta `arm`), 집계는 /ops/debugging/ab-tests 맨 위 카드(`careerThemeExperiment.sql.ts`). 첫 노출 시각보다 먼저 만든 계정은 세지 않는다.
- **먼저 적용한 DB 변경(12/17 23:3x KST, 배포 전)**: `20261216210000_talent_company_weights`(MCP `apply_migration`). `20261217120000_unify_career_contact_settings`의 백필 두 개만 실행: 추천 끄기·수신 거부·Stopped의 정기 실행 정지(`write_career_schedule`, request_id `career_contact_settings_unify:v1`, 활성 421명 → 0), 내부 추천을 끈 10명 `profile_visibility='dont_share'`(회사 알림 트리거는 그동안 껐다 켬). 번역 `pnpm translation:sync` 56행.
- **배포 직후 DB 변경**: 같은 migration의 `count_crm_email_broadcast_recipients`·`queue_crm_email_broadcast`(정기 실행이 멈춘 사람 제외)와 백필 재실행(`career_contact_crm_recipients_by_periodic_run`). 확인: 옵트아웃 활성 0, 단체 메일 수신자 4,299명.
- **Worker 반영(12/18 00:38~00:43 KST)**: 사용자가 "Worker도 배포"라고 했다. `harper_worker` #81을 `main`에 머지(`950bc11`)하고 서버에 release를 만들어 `opportunity-current`를 옮긴 뒤 scheduler를 재시작했다. email-reply·company-first scheduler/worker·external-sourcing·slack-agent는 `release.conf`를 옮기고(이전 파일 `release.conf.bak-20261218`) 하나씩 재시작했다. found-items-expiry(timer)도 옮겼다. role-start-refresh는 지운 열을 읽지 않는다고 보고 그대로 뒀다. 이 판단은 틀렸다(12/18 저녁 확인): `chunks` 단계가 `opp/matching/inputs.py`의 `load_profiles`를 거쳐 옛 `get_internal_recommendation` 조건을 읽어, 12/18 04:00 KST 실행이 실패했다(Slack #x-internal-notification "failed: chunks"). 이 timer도 `950bc11`로 옮겨야 한다. 전환 때 처리 중인 작업은 없었고(discovery는 queued·웹 인계뿐), 전환 뒤 모든 프로세스가 `950bc11`이며 실패 0. 기록은 서버 `deployment-records/20261218/worker-950bc11/`, harper_incidents #1에 `배포 worker` 댓글.
- **migration 나머지(Worker 반영 직후)**: `set_career_periodic_contact`를 먼저 `apply_migration`으로 넣고, 서버 전환을 확인한 뒤 `20261217120000_unify_career_contact_settings.sql` 전체를 psql 한 트랜잭션으로 적용해 `schema_migrations`에 기록했다. 옛 열 여섯 개·`sync_career_external_discovery_setting`이 사라졌고, 옛 열을 참조하는 함수·뷰 0개, DB 로그에 열 없음 오류 없음. 백필이 건너뛴 21명은 모두 탈퇴한 계정이다. harper_eval의 오프라인 재생 코드 일부는 아직 옛 열 이름을 쓴다.
- **Notion**: 'Career Harper — 현재 가능한 기능과 한계'에 12/18 절과 변경 이력 한 줄.
- **되돌리기**: Vercel에서 `8ee40bd3`(release #689)로 되돌린다. 정지한 정기 실행은 되돌리지 않는다(사람의 선택을 옮긴 것).

## 2026-12-16 저녁 가입 첫 인사 표시, 첫 메시지 예시, AI 헤드헌터 문서·통화 (웹 release #689, DB 변경 없음)

사용자가 "로컬 전체 코드 커밋해서 배포해"라고 했다. harper_incidents 사건에는 연결하지 않았다. Worker는 미커밋 변경이 없고 origin/main과 같아 내보내지 않았다.

- **웹**: 로컬 변경 전부를 `claude/local-release-1216b`에 커밋하고(`969ac537`, 다른 세션의 AI 헤드헌터·Career·org 화면 변경 포함) #688로 `dev`에 머지했다. release #689를 머지해(`8ee40bd3`) 운영 Production 배포가 18:35 KST에 success였다. 운영에서 새 화면 `/doc/[key]`가 200으로 응답한다.
- **Career**: 타임라인이 `profile_submit`을 숨기던 11/24 필터를 지웠다. 12/10부터 이 메시지는 가입 화면이 대신 보내는 인사("안녕하세요.")다. 기존 정보로 이어 시작하는 가입(`kickoff.ts`)도 같은 인사를 쓴다. first-conversation skill의 첫 예시(이력서만, 공고 없음)를 Notion 정답지 순서로 바꿨다. 배포 전 재생 1번(sonnet-5-5)에서 찾는 방향·맡길 일·선택지 버튼이 나왔다.
- **DB**: `20261216140000_headhunter_docs_calls`는 이미 운영에 있다. `20261216180000_headhunter_message_opened`(`headhunter_messages.opened_at`)와 `20261216200000_headhunter_scores`(`headhunter_scores`)는 적용하지 않았다. 웹은 칸·표가 없으면 넘어가고(42703/42P01), `headhunter_scores`는 CLI만 쓴다. 메일 열람률과 점수 기록은 적용 전까지 쌓이지 않는다.
- **확인한 것**: `tsc` 저장소 코드 오류 0, 변경 파일 eslint 오류 0, 로컬 `next build` 컴파일 성공(타입 검사 단계는 로컬 메모리 부족), 운영 프로젝트 미리보기 빌드와 Production 빌드 success.
- **번역**: `pnpm translation:sync`는 돌리지 않았다.
- **Notion**: 'Career Harper — 현재 가능한 기능과 한계'에 가입 직후 첫 화면 절과 변경 이력 한 줄.
- **포함되지 않은 것**: 커밋 뒤 다른 세션이 고친 파일(`AGENTS.md`, 헤드헌터 desk 문서 등)은 이번 배포에 없다.
- **되돌리기**: Vercel에서 `d72ad5c2`(release #686)로 되돌린다.

## 2026-12-16 Career 테마 B 진행 상황·내 선호 정리, 회사 팔로우 즉시 반영, AI 헤드헌터 기록표 (웹 release #686, 새 표 2개·뷰 2개)

사용자가 "전부 로컬의 것들 커밋하고 배포해"라고 했고, 운영에 헤드헌터 기록표가 없다는 보고에 "migration 적용하고 배포"로 따로 승인했다. harper_incidents 사건에는 연결하지 않았다.

- **웹**: 로컬 변경 전부를 `claude/local-release-1216`에 커밋하고(`88343d79` 다른 세션의 AI 헤드헌터, `68ddff72` Career), origin/dev를 merge해 `AGENTS.md` 지침 이력 충돌은 양쪽 항목을 모두 남겼다. #685로 `dev`에 머지하고 release #686을 머지해(`d72ad5c2`) 운영 Production 배포가 12:25 KST에 success였다. 운영에서 `/api/feedback/career`가 404(이번에 지운 경로), `/hire`가 200이다. Worker는 로컬 변경이 없고 서버가 이미 origin/main(`78d77e0`)이라 내보내지 않았다.
- **먼저 적용한 DB 변경(12/16)**: `20261215160000_headhunter_ledger`(`headhunter_ledger`, `headhunter_team_threads`, 뷰 `headhunter_connections`·`headhunter_connection_counts`, RLS 켜짐, service_role만). 기존 표는 바꾸지 않는다. MCP `apply_migration`으로 적용한 뒤 `schema_migrations` 버전을 파일 버전으로 고쳐 기록했다.
- **번역**: `pnpm translation:sync`(DB push)는 돌리지 않았다. 한국어는 코드 원문으로 새 문구가 보인다. 영어 화면은 바뀐 키 일부가 옛 영어(넘긴 기회 제목이 "Archive")이고, 새 키(만료된 공고, 관심 회사 목록)는 한국어로 나온다. 테마 B는 팀원 계정에만 보인다.
- **Notion**: 확인했지만 고칠 곳이 없었다. 테마 B는 팀원 전용이고, 'Career Harper — 현재 가능한 기능과 한계'에는 문의 입구 설명이 없다.
- **포함되지 않은 것**: 커밋 뒤 다른 세션이 고친 파일(텍스트 모델 선택, `modelConfig`·`pricing`, 기회 상세 등)은 이번 배포에 없다.
- **되돌리기**: Vercel에서 `c959e4fd`(release #683)로 되돌린다. 새 표·뷰는 이전 코드가 읽지 않으므로 둬도 된다.

## 2026-12-15 Slack GTM: Talent GTM 리포트, 답장 카드, Ashley 알림 하루 하나 (웹 release #681·#683, 새 칸 2개)

사용자가 "지금까지 수정사항 모두 반영해서 배포하자"라고 했고, 마이그레이션은 "적용하고 배포"로 따로 승인했다. 수정분(#683)은 "배포까지 진행해"로 승인했다. harper_incidents 사건에는 연결하지 않았다. 동작은 [문서](../talent-gtm-daily-slack-report-ko.md)에 있다.

- **웹**: #677(가입 채널 규칙, 예전 리포트 스크립트 빼기)은 `dev`에 먼저 합쳐져 있다가 다른 세션의 release #680(17:47, #678과 함께)으로 나갔다. #679는 release #681(`a5f8b5b4`)로 18:10 KST에 Ready가 됐다. #682는 release #683(`c959e4fd`)으로 나갔다. 사용자는 #678을 이번 배포에서 빼 달라고 했는데, 묻는 사이 #680으로 이미 나가 있어 되돌리지 않고 알렸다.
- **먼저 적용한 DB 변경(12/15)**: `20261215170000_gtm_slack_cards`를 한 transaction(`lock_timeout` 3초)에서 적용하고 `schema_migrations`에 파일 버전으로 기록했다. `gtm_agent_people.reply_card`, `gtm_agent_settings.alert_digest`(비어도 되는 jsonb).
- **배포 뒤 고친 것(#682)**: #681의 첫 실행(18:15)에서 답장 카드가 한 장도 올라오지 않았다. 카드가 필요 없는 옛 대화 76명을 매번 한 명씩 먼저 읽느라(서버 iad1에서 DB 뭄바이까지 한 사람에 1초쯤) 20초 한도가 끝났다. 로컬 DB로만 시험해 놓쳤다. 왕복 200ms로 늦춘 DB에서 재현해 고쳤다. 앞으로 한 건씩 DB를 읽는 cron은 이 지연을 넣고 시험한다.
- **확인한 것**: #683이 18:45 KST에 Ready가 된 뒤 18:50·18:55 실행에서 답장 카드 18장(대상 전부)이 12/15 리포트 아래에 올라왔고, 사람이 답해야 하는 2장이 담당자를 태그했다. 18:42의 첫 알림이 `[Ashley 알림]` 메시지로 올라왔다(두 번째부터 댓글이 되는 것은 운영에서 아직 보지 못했다). 프리뷰 빌드 성공, 타입 검사 오류 없음, GTM 테스트 951개 통과
- **확인하지 못한 것**: 새 리포트의 첫 발송은 12/16 09:00 KST다. 운영 환경에서 리포트 전체를 미리 만들어 보지는 못했다(`CRON_SECRET` 없음). 같은 양을 읽는 데 12/15 15:56에는 약 23초가 걸렸다(한도 300초).
- **따로 남은 문제**: '보내기 실행이 끝까지 가지 못하고 멈췄어요'가 12/15 18:56까지 10번 있었다(12/14에도 있었다). 이번 변경과 무관하게 전부터 있던 일이고, 원인은 아직 확인하지 않았다.
- **Notion**: 'GTM 플레이 — Ops 화면 사용법과 기준'의 Slack #gtm-talent 설명과 변경 이력.
- **되돌리기**: Vercel에서 `e7353f10`(#680)으로 되돌린다. 새 칸 2개는 이전 코드가 읽지 않으므로 둬도 된다.

## 2026-12-15 Career 테마 B(Muse 기반) 미리보기, AI 헤드헌터 /hire, 영어 문구 279개 (웹 release #675, 새 표 13개)

사용자가 "전체 점검하고, 다시 전체 로컬 커밋 후 배포까지 해줘"라고 했고, 운영에 헤드헌터 표가 없다는 보고에 "적용하고 배포해"로 승인했다. harper_incidents 사건에는 연결하지 않았다.

- **웹**: 로컬 변경을 `claude/local-release-1215`에 커밋하고(`7016c9da` 테마 B 수정, `4a0c0dc4` 다른 세션의 헤드헌터·테스트 변경), origin/dev를 merge해 `AGENTS.md` 지침 이력 충돌은 양쪽 항목을 모두 남겼다. #670으로 `dev`에 머지(`d1462f9d`)하고 release #675를 머지해(`c714e6cf`) 운영 Production 배포가 success였다. `https://matchharper.com/hire`가 200을 돌려준다. Worker는 서버 `opportunity-current`가 이미 origin/main(`78d77e0`)이라 내보내지 않았다.
- **먼저 적용한 DB 변경(12/15)**
  - `20261214120500_headhunter`, `20261214121000_headhunter_researcher_role`: 한 transaction(`lock_timeout` 3초)에서 적용하고 `schema_migrations`에 기록했다. `headhunter_*` 표 13개(RLS 켜짐, anon 읽기 없음)와 `headhunter_researcher` 역할. 원래 파일 버전 `20261214120000`이 운영에 있는 `gtm_agent_switches`와 겹쳐 `20261214120500`으로 바꿨다(`41ffb97c`). 조사자 로그인 사용자(`headhunter_research_login`)는 만들지 않았다.
  - `career_explore_cards` `more_opportunities` 제목: "지금 바로 보실만한 곳을 추천해드릴게요"(en "I'll recommend places worth a look right now"). 파일 `20261215120000_career_explore_more_opportunities_title.sql`은 `schema_migrations`에 기록하지 않았다.
  - `translation_entries`: `pnpm translation:sync`로 Career 문구 279개(558줄). 테마 B 문구가 en.ts에 아예 없어 영어 화면에 한국어가 나오던 것이다. 번역은 직접 썼다(`47863c1d`).
- **바뀐 것**
  - 테마 B(Dev controls "B. Muse 기반")를 운영에서 팀원 계정이 고를 수 있다(`canUseCareerDevControls`). 일반 사용자 화면은 그대로 테마 A다.
  - 테마 B 기회 상세: 뒤로가기는 어디서 열었든 그 기회의 목록(추천·진행 상황·보관)으로 간다. "Harper가 추천한 이유" 아래에 추정 연봉을 보인다. 추천 목록의 저장·넘기기는 아이콘과 툴팁, "질문하기"는 "질문".
  - 테마 B 지금 할 일: 닫기 누름 영역을 넓히고 실행은 검은 버튼에서만, 펼친 카드에 배경. 채팅 칸이 가로로 스크롤되던 것(말풍선 옆 버튼·답장 인용).
  - AI 헤드헌터 `/hire`·`/ops/headhunter`·`/api/headhunter/*`. 깨우기를 돌리는 실행기는 운영에서 돌지 않는다.
  - Career 피드 코드는 들어갔지만 탭·예약 실행은 꺼 둔 상태다.
- **확인한 것**: `tsc --noEmit`에서 빌드 산출물 폴더와 git이 무시하는 `NewOpportunityCard.feedback.test.tsx` 말고는 오류가 없다. 바뀐 파일 eslint 오류 0. harper-108ca378 프리뷰 빌드 성공. 로컬 3000에서 테마 B 뒤로가기·툴팁·할 일 닫기·가로 넘침을 브라우저로 확인했다.
- **확인하지 못한 것**: 바꾼 화면의 컴포넌트 테스트 3개는 이 컴퓨터에서 끝나지 않아 결과가 없다. 추정 연봉은 테스트 계정에 값이 있는 기회가 없어 화면으로 보지 못했다. 운영 화면은 로그인해 보지 않았다.
- **Notion**: 'Career Harper — 현재 가능한 기능과 한계'는 일반 사용자 화면(테마 A)을 다루고 이번 변경은 팀원만 쓰는 테마 B라 바꾸지 않았다. AI 헤드헌터는 운영 실행기가 돌지 않아 문서를 만들지 않았다.
- **되돌리기**: Vercel에서 이전 Production 배포로 되돌린다. 헤드헌터 표는 비어 있고 다른 기능이 쓰지 않는다.

## 2026-12-13 둘러보기 카드 정리, 재방문 메시지 만료 공고 안내 제거 (웹 release #659)

사용자가 "커밋하고, 현재 로컬의 커밋들 다 같이 배포해"라고 했다가 둘러보기 클릭 범위 수정을 끼워 넣은 뒤 "배포해"로 승인했다. harper_incidents 사건에는 연결하지 않았다.

- **웹**: 둘러보기 변경을 로컬 `dev`에 커밋하고(`00f988c1`), 로컬 커밋 4개(`0737175e`, `46d5af6a`, `532a52fc`, `a2112751`)와 함께 `release/local-1213-b`로 올려 #658로 `dev`에 머지했다(`60412b47`). origin/dev와 충돌은 없었다. release PR #659를 머지해 운영이 `71a3c809`에서 `ed5f1f66`으로 바뀌었다. Vercel 운영 배포(`harper-108ca378/harper-beta`, GitHub deployment `8512234622`)는 21:10 KST에 시작해 21:19 KST에 Ready가 됐다. #656·#657(12/13 release #655 운영 적용 기록, 문서만)이 함께 나갔다. 다른 세션의 미커밋 변경(`/ops` 가입 퍼널 3개 파일)과 `.next-metrics-3840/`은 커밋하지 않았다.
- **먼저 적용한 DB 변경**: 없음. 둘러보기는 `career_explore_card_stats`를 더 이상 읽지 않는다. 이 뷰는 `/ops`가 계속 쓰므로 그대로 뒀다.
- **바뀐 것**
  - 둘러보기 카드 아래에 "N명이 맡겼어요"가 나오지 않고 카테고리만 보인다. 12/11 로컬에서 뺐다가 release #648의 충돌 해결로 되살아난 문구다(12/11 항목). 번역 키와 카드별 인원 조회도 지웠다.
  - 둘러보기 카드는 줄 어디를 눌러도 펼쳐진다(카테고리 줄, 빈 곳, 위아래 여백). 클릭을 카드 줄에서 받는다. 제목 버튼의 `::after`로 줄을 덮는 방식은 쓰지 않았다. Career 테마는 누르는 동안 버튼을 1px 내리는데(`translate`), 그러면 덮개가 버튼 크기로 줄어 손을 뗀 곳이 버튼 밖이 되고 클릭이 빠졌다. 시작 버튼과 키보드 Enter는 전처럼 펼친다.
  - 재방문 메시지 앞에 붙던 "만료된 포지션 N개를 목록에서 제외했어요."와 Harper 런타임 재방문 사건의 같은 사실 줄을 지웠다(`a2112751`). 만료 공고를 숨기는 동작과 목록 새로고침은 그대로다.
- **확인한 것**: `tsc --noEmit`에서 빌드 산출물 폴더와 git이 무시하는 `NewOpportunityCard.feedback.test.tsx` 말고는 오류가 없었다. 바뀐 파일 eslint 오류는 0이다. 로컬 홈에서 테스트 계정으로 카테고리 글자, 빈 곳, 아래 여백, 제목, 시작 버튼, Enter를 눌러 볼 때마다 `aria-expanded`가 바뀌었다. `dev` 머지 커밋의 미리보기 빌드가 성공했다(21:10 KST). 배포 뒤 운영 `/api/talent/explore` 응답 카드 44개에 인원 값이 없다.
- **확인하지 못한 것**: 운영 화면을 로그인한 채 눌러 보지는 않았다. 재방문 메시지는 배포 뒤 실제로 나간 것을 읽지 않았다.
- **Notion**: 관리 문서 'Career Harper — 현재 가능한 기능과 한계'에는 두 변경을 다룬 곳이 없어 바꾸지 않았다. 사용자의 기획 문서 '둘러보기'(Documents)에는 "'N명이 맡겼어요'는 실제 수를 셀 수 있는 카드에만 붙입니다"가 남아 있다. 사용자 문장이라 고치지 않았다.
- **되돌리기**: Vercel에서 `71a3c809`로 되돌린다. DB 변경은 없다.

## 2026-12-13 트리거가 꺼진 Gmail 연결도 만료·해제·재연결되게 (DB 함수 교체만)

사용자가 "운영 DB에 적용해"로 승인했다. 관련 사건은 harper_incidents에 올리지 않았다.

- **원인**: 메일 동기화가 Composio 트리거를 끄면 `career_mail_sync`에 `"trigger_id": null`을 남긴다. `career_cleanup_mail_trigger_v1`은 키가 있는지만 봐서, 이 행의 상태나 계정을 바꾸면 `idempotency_key`가 NULL인 정리 기록을 넣으려다 not-null 제약에 걸려 갱신 전체가 롤백됐다. 12/13 기준 Gmail active 335명 중 140명이 이 값을 가졌고, 그중 Composio에서 만료된 2명(`996a6d2d…`, `3117bd4e…`)이 agent의 Gmail 읽기마다 만료 표시에 실패했다(12/11 1건, 12/13 3건). 설정 화면도 이 DB 오류를 일시 장애로 처리해 '연결됨'으로 보여 줬다.
- **운영 DB(12/13, 웹 배포 없음)**: `20261213150000_career_gmail_cleanup_without_trigger`를 한 transaction에서 적용하고(`lock_timeout` 3초), 같은 transaction에서 `schema_migrations`에 파일 version으로 기록했다. 트리거 ID 값이 있을 때만 정리 기록을 만든다. 함수 소유자·권한(postgres·service_role)은 그대로다. 운영에서 트리거가 설치된 Gmail 연결과 정리 기록은 0건이라 정리를 건너뛰어 남는 Composio 트리거는 없다.
- **확인한 것**: 로컬 PGlite 테스트가 고치기 전에는 운영과 같은 오류로 실패하고 고친 뒤 통과했다(`e59a399a`). 운영에서 `3117bd4e…`의 `status='expired'` 갱신을 되돌리는 transaction 안에서 실행해 1행 갱신·정리 기록 0건을 확인했다. 두 사람의 연결은 아직 active이며, 다음 Gmail 읽기나 설정 화면의 상태 확인 때 앱이 만료로 바꾼다(`3117bd4e…`는 12/14 10:00 KST 예약 재확인이 있다).
- **되돌리기**: `20261113155626_career_mail_events.sql`의 함수 정의(`old.career_mail_sync ? 'trigger_id'`)로 다시 만든다. 되돌리면 같은 오류가 다시 난다.

## 2026-12-13 정기 실행의 최근 공고 검색·예측 채점, 로컬 작업 묶음 (웹 release #655, 새 표 1개)

사용자가 12/13에 "전부 다시 점검하고, 에러 문제 없으면 현재 로컬 모든 코드 커밋하고 배포까지 진행해"로 승인했다. 새 표 migration은 같은 대화에서 "적용해"로 먼저 승인받았다. harper_incidents 사건에는 연결하지 않았다.

- **웹**: 로컬 `dev`의 미커밋 변경을 두 커밋으로 올리고(`854c33b1` 정기 실행 검색, `f42b4499` 다른 세션의 작업 묶음) 로컬 커밋 3개(`3bb872a6`, `494eb093`, `e59a399a`)와 함께 origin/dev 위에 합쳐(`2fb82c84`) #654로 `dev`에 머지했다(`e7a3cd75`). release PR #655를 머지해 운영이 `ef79e22e`에서 `71a3c809`로 바뀌었다. Vercel 운영 배포(`harper-108ca378/harper-beta`, GitHub deployment `8508676460`)는 16:01 KST에 시작해 16:09 KST에 Ready가 됐다. #652(12/11 운영 적용 기록, 문서만)가 함께 나갔다.
- **충돌 해결**: origin/dev와 `AGENTS.md`의 '사용자 지침 이력' 한 곳이 충돌했다. 양쪽이 서로 다른 줄을 더한 것이라 모두 남겼다.
- **먼저 적용한 DB 변경**: 15:26 KST에 psql로 한 transaction에서 `20261211120000_talent_role_scores`를 실행했다(`lock_timeout` 3초, 같은 transaction에서 `schema_migrations` 기록). 새 표 `talent_role_scores`(사람·공고별 첫 수준 점수)와 `talent_external_evaluations` insert 트리거 `talent_external_evaluations_keep_score`다. 트리거 함수는 오류를 삼켜 평가 저장을 막지 않는다. 적용 뒤 표·트리거·RLS·권한을 읽어 확인했고, 운영 평가가 들어오며 행이 쌓이는 것을 봤다. 이전 점수는 `scripts/backfillTalentRoleScores.ts --parallel 4`로 옮겼다(15:27~15:52 KST, 4,927명, 2,023,048행. 표는 4,374명 2,025,222행). 채워진 표에서 예측 조회는 공고 300개에 약 1초였다(3명).
- **이 배포가 적용하지 않은 DB 변경**: `20261213150000_career_gmail_cleanup_without_trigger`(`e59a399a`, Gmail 정리 트리거 함수 교체)는 이 배포에서 파일만 나갔다. 같은 날 다른 작업이 사용자 승인을 받아 따로 적용했다(같은 날의 'Gmail 연결' 항목). 웹 코드는 이 교체에 기대지 않는다.
- **Worker**: 내보낼 것이 없었다. 로컬 `main`과 `origin/main`이 같고 미커밋 변경도 없었다.
- **바뀐 것**
  - 정기 실행(기본 실행)은 입력을 만들 때 후보가 나온 matching의 최근 검색 조건으로 올라온 지 14일 이내 공고 300개를 찾고, 점수 없는 것 가운데 30개를 채점해, 기본 후보 10개에 없는 것을 점수 높은 순으로 5개 덧붙인다. 공고마다 게시일이 나간다. 공개 공고 추천을 끈 사람, 탐색을 멈춘 사람, 검색 조건이 없는 matching에는 돌리지 않는다. 회사로 좁힌 검색과 실패·취소된 검색의 조건은 다시 쓰지 않는다. 검색은 90초까지 기다린다. 이 시작 검색(operation `periodic-recent:<실행 id>`)은 '최근 검색·끝나지 않은 검색' 줄과 matching 검색 이력에 넣지 않는다.
  - 정기 실행 안에서 Harper가 부르는 `search_opportunities`는 점수 없는 공고 가운데 예측 점수가 높은 100개만 채점한다. 본인 점수가 50개 미만이거나 예측을 읽지 못하면 전부 채점한다. 고른 공고는 `request.scoreChosen`에 남아, 그 검색을 이어 돌려도 그 공고만 채점한다. 이 경로의 대체 채점 모델은 `perplexity/pplx-decider-flash-v1.2`다. 채팅 검색은 그대로다.
  - 사람마다 목표 연차·연봉을 Decisions 한 번으로 추정해 검색 기록(`request.wantedLevel`)에 남기고 다시 쓴다. Harper가 연봉 기준을 주지 않은 한도 검색은 이 추정 연봉을 검색 기준으로 쓴다. 추정은 8초 안에 답이 없으면 건너뛴다.
  - 정기 실행은 추천 전에 공고 사이트에 마감을 묻는다(`494eb093`): 후보 상위 15개를 물어 닫히지 않은 10개를 넘기고, 정기·예약 실행이 한 검색의 결과도 한 번 묻는다. Greenhouse·Lever·Ashby·Wanted·Workday·Workable만 묻는다.
  - `contact_company`로 Harper 연결 공고의 소개를 수락하면 `#hiring`에 다시 알린다(`3bb872a6`).
  - 추천의 일반 참고 자료는 Role이 있는 추천에서만 읽는다(검색 도구와 회사 기회 도구). `/ops` 가입 퍼널은 단계 조회를 한 번에 하나씩 돌린다. 랜딩 닫는 구역의 영어 문구가 바뀌었다. 국민연금 동기화 스크립트(`scripts/nps`)가 함께 들어갔다(운영에서 돌지 않는다).
- **배포 전 점검에서 고친 것**: 한도가 걸린 검색을 이어 돌리면 한도 없이 남은 공고를 전부 채점하던 것, 시작 검색이 검색 이력과 '끝나지 않은 검색' 줄에 쌓이던 것, 회사로 좁힌 검색의 조건을 모든 회사에 다시 쓰던 것, 목표 수준 추정이 최대 60초를 기다리던 것, 트리거에 예외 처리가 없던 것, 옮기기 스크립트의 SQL에 LIMIT이 두 번 붙던 것.
- **확인한 것**: `tsc --noEmit`에 이 변경으로 생긴 오류가 없다(git이 무시하는 `NewOpportunityCard.feedback.test.tsx`의 3건만 남는다). 바뀐 파일 eslint 오류 없음. predictedFit·wantedLevel·decisions·periodicInput·searchOutput·formatters·tools·store 테스트가 통과했다. `externalSearch.test.ts`의 5개(#6·#17·#20·#21·#29)와 `reengagementOpportunities.test.ts` 4번은 이 변경 전에도 실패했다. 로컬 `next build`는 컴파일까지 성공하고 타입 검사 단계에서 메모리가 모자라 끝나지 않았다. 운영 팀 프로젝트의 미리보기 빌드(`e7a3cd75`)와 운영 빌드(`71a3c809`)가 성공했다.
- **배포 뒤 운영에서 본 것(16:12 KST)**: 배포 뒤 시작된 정기 실행 3건이 모두 시작 검색을 돌렸다. 셋 다 공고 300개를 찾아 점수 없는 247~300개 가운데 30개를 예측으로 골라 채점했고(예측 조회 1.0~2.1초, 검색 전체 7.6~9.7초, completed), 실행 입력에 후보 10개와 최근 공고 5개가 붙었다(`candidates.recentShown: 5`). 정기 실행 안의 `search_opportunities` 2건은 100개씩 채점했다.
- **확인하지 못한 것**: Haiku가 덧붙은 5개와 게시일을 실제 메일에서 어떻게 쓰는지는 읽지 않았다.
- **Notion**: '추천 방식 — 외부 공고와 내부 연결'에 12/13 절과 변경 이력을 더했다. `#hiring` 알림 복구는 기존 동작을 되살린 것이라 문서를 바꾸지 않았다.
- **되돌리기**: Vercel에서 `ef79e22e`로 되돌린다. 새 표와 트리거는 이전 코드가 읽지 않으므로 둬도 된다. 지우려면 `drop trigger talent_external_evaluations_keep_score on public.talent_external_evaluations; drop function public.keep_talent_role_score(); drop table public.talent_role_scores;`와 `schema_migrations`의 `20261211120000` 줄을 지운다.

## 2026-12-11 회사 후속 메일을 관심 메일보다 먼저, Ashley는 1시간 안 후보 메일부터, 답장 기록에 본 첨부 (웹, release #651)

사용자가 15:34 KST에 12/11 오전 점검의 결정 목록에 답했다: "(가) 받은 지 1시간 안 된 후보 메일을 먼저 처리해요"에 "ㅇㅇ 이대로 진행하자", "Ashley가 본 첨부 목록을 남길지"에 "그래". 회사 후속 메일 수정은 같은 때 물은 카드에서 "Ashley 수정과 함께 배포"를 골랐다. 관련 사건은 harper_incidents#175(밤사이 Ashley 답 지연)이다. 회사 후속 메일이 안 나간 것은 사건으로 올리지 않았다.

- **웹**: #650을 `dev`에 머지하고(`2c4f99d5`) release PR #651을 머지해 운영이 `84c6bd78`에서 `ef79e22e`로 바뀌었다. Vercel 운영 배포(`harper-108ca378/harper-beta`, GitHub deployment `8464724393`)는 16:04 KST에 시작해 16:19 KST에 Ready가 됐다. #649(12/11 #648 운영 적용 기록, 문서만)가 함께 나갔다. 같은 커밋의 `baekbeans-projects` 배포 실패는 Harper 운영과 무관하다.
- **먼저 적용한 DB 변경**: 없음.
- **바뀐 것**
  - 회사 메일 틱: 회사가 답하지 않은 질문의 후속 메일(12/10 #640)을 관심 메일보다 먼저 보낸다(틱당 2통, 하루 10통, 틱 전체 3통 안, 회사마다 하루 한 통 그대로). 관심 메일 단계가 동의된 공고를 모두 읽는 백스톱이라 매 틱 보내기 마감(240초)까지 돌고 멈춰, 12/10 20:36 배포 뒤 후속이 한 통도 나가지 않았다(보낼 때가 된 스레드 7개).
  - Ashley 틱: 받은 지 1시간(`REPLY_FRESH_MS`) 안 된 후보 메일을 먼저 처리하고, 나머지는 예전처럼 오래된 순서로 본다. 회사가 보낸 메일은 자리 그대로다. 주소마다 가장 오래된 판단 전 메일 한 줄로 순서를 정하므로, 이미 열린 옛 메일이 있는 주소는 새 메일이 와도 앞으로 오지 않는다.
  - Ashley 답장의 기록(후보 메일 줄의 `decision_reason`) 끝에 그 답장을 쓸 때 본 첨부·LinkedIn 목록을 `본 첨부: …`로 남긴다(Gmail에서 읽지 못했으면 `본 첨부: 메일을 읽지 못함`, 읽었는데 없으면 `본 첨부: 없음`). 사람에게 넘김·답 안 함·멈춤의 이유에는 붙이지 않는다(그 이유가 Slack '이유:' 줄과 멈춤 메모로도 쓰인다).
- **확인한 것**: `tsc --noEmit` 통과, GTM 테스트 77개 파일 903개 통과(새로 넣거나 바꾼 6개는 고치기 전 코드에서 실패), 바뀐 파일 eslint 0, #650 머리 커밋(`b8bd9129`)의 미리보기 빌드 성공(`dev` 머지 커밋은 같은 tree). 배포 뒤 `gtm_agent_runs.code_version`이 `ef79e22ee73c`로 바뀌었고, 16:32 KST 회사 메일 틱이 후속 2통을 보냈다(10일 마감이 12/12 09:54로 가장 이른 스레드와 다음 스레드, 둘 다 같은 스레드의 `Re:` 메일). 밤사이 답 시간(#175)은 12/12 0~8시 KST 메일로 다시 재야 한다. Ashley 답장은 실제 모델로 다시 돌려 보지 않았다.
- **되돌리기**: Vercel에서 `84c6bd78`로 되돌린다. DB 변경은 없다. 이미 나간 후속 메일은 스레드에 표시돼 있어 다시 나가지 않는다.

## 2026-12-11 로컬 작업 묶음: 정기 실행 개선, /network 전용 Harper, 정기 연락 지표, 공유 자료 보기 (웹 release #648, DB 함수 교체 2건)

사용자가 12/11 오후에 "현재 로컬 코드들 전부 커밋하고 배포해. 배포 전에 당연히 pull하고, harper_beta는 dev -> main 으로"로 승인했다. 운영 DB 적용은 같은 대화에서 "둘 다 적용"으로, 충돌 해결은 "현재 git main을 더 주요하게 사용해"로 정했다. harper_incidents 사건에는 연결하지 않았다.

- **웹**: 로컬 `dev`의 미커밋 변경(171개 파일)을 `release/local-1211`에 커밋하고(`37be3612`), 로컬 커밋 2개(`99730151`, `351bc33b`)와 함께 origin/dev 위에 합쳐(`3cef5547`, `b459e5bb`) #647로 `dev`에 머지했다(`dd2026fd`). release PR #648을 머지해 운영이 `118ae38f`에서 `84c6bd78`로 바뀌었다. Vercel 운영 배포(`harper-108ca378/harper-beta`, GitHub deployment `8463002198`)는 14:14 KST에 시작해 14:30 KST에 Ready가 됐다. #646(12/10 밤 #645 운영 적용 기록, 문서만)이 함께 나갔다. 같은 커밋의 `baekbeans-projects` 배포 실패는 Harper 운영과 무관하다. 빌드 산출물 폴더 `.next-deploycheck/`, `.next-metrics-3840/`는 커밋하지 않았다.
- **충돌 해결**: origin/dev와 10개 파일이 충돌했고, 충돌한 곳은 origin 것을 썼다. 그래서 로컬의 세 가지는 나가지 않았다: /jobs 가입 주소 함수의 이름 바꾸기(`buildOfficialJobsJoinHref`, 동작은 origin과 같다), `/career/join` 첫 화면에 공고 이름을 넣은 설명, 둘러보기 카드에서 "N명이 맡겼어요"를 빼는 변경. `/ops/update-metrics`의 캐시 키는 v12로 올렸다(v9~v11 결과는 양쪽 행 중 한쪽만 가진다). `AGENTS.md`, `career-agent-harness-ko.md`, `updateMetrics.test.ts`는 양쪽이 더한 줄을 모두 뒀다.
- **먼저 적용한 DB 변경**: 14:03경 KST에 psql로 파일마다 한 transaction에서 실행했다(`lock_timeout` 3초, 같은 transaction에서 `schema_migrations`에 파일 version으로 기록). 둘 다 함수 교체뿐이고 테이블과 데이터는 바꾸지 않았다.
  - `20261210150000_candidate_request_beside_company_ready`: `guard_candidate_first_against_company_intro_v1`과 `ensure_requested_internal_role_v1`. 회사 쪽에 아직 정하지 않은 ready 카드가 있어도, 본인이 요청한 내부 Role은 추천으로 만들어진다.
  - `20261210220000_career_default_run_contact_rules`: `list_career_processing_candidates`와 `enqueue_career_processing`. Harper 메일을 수신 거부한 사람의 기본 실행을 만들지 않고, 24시간 안에 예정된 기본 실행이 지금 나가는 하루 확인에 합쳐질 수 있다.
  - 적용 전에 운영 함수 넷이 migration이 전제한 내용과 같은지 읽었고, 적용 뒤 함수 내용·권한(`service_role`, 수집 함수 둘은 `harper_worker`도)·이력을 읽기 전용으로 확인했다. 12/10에 먼저 적용한 `20261210120000`(시간대 칸), `network_outreach`, `network_team_next`를 쓰는 웹 코드도 이번에 나갔다.
- **Worker**: 내보낼 것이 없었다. 로컬 `main`, `origin/main`, 운영 `opportunity-current`의 `REVISION`이 모두 `78d77e0`이고 미커밋 변경도 없었다. 서버는 읽기만 했다.
- **바뀐 것**
  - 정기 실행(기본 실행): 받는 사람의 현지 08~20시에만 시작한다(밤에 걸리면 12시간 뒤). Career에 접속할 때 브라우저 시간대(없으면 Vercel이 알려 준 IP 시간대)를 `talent_users.time_zone`에 저장한다. 저장된 값이 없으면 위치에서 추정하고, 그것도 없으면 서울로 본다. 하루 확인이 나갈 때 24시간 안의 기본 실행을 같은 실행에 합친다. 수신 거부한 사람의 기본 실행은 만들지 않는다. 입력에 가입일, 마지막 방문·채팅·메일 답장·추천 반응 시각, 그 뒤 보낸 메일 수가 들어가고, 후보 줄에 요구 연차와 게시일이 붙는다. '지난 메일에 답이 없다'는 이유로 메일을 거르게 하던 지침 문장을 고치거나 지웠다. 오래(약 4주) 반응이 없을 때는 먼저 알리고 묻고, 주기는 다음 실행이 바꾼다. 프로필이 30일 넘게 그대로면 treg로 LinkedIn을 읽어 입력에 싣는다. 자세한 내용은 [Career harness](../career-agent-harness-ko.md) 2.7에 있다.
  - 주기: 그 사람의 메시지 없이 Harper가 바꾼 기본 실행 주기는 예약 간격만 바꾸고 그 사람의 설정(`periodic_interval_days`)은 그대로 둔다. 밤 돌아보기가 `update_settings`의 `every_days`로 늘린 주기를 되돌릴 수 있다.
  - 채팅: 사용자가 누른 Stop이 입력에 '그 답장만 끝냈다'는 사실로 들어간다. 단계 글을 보여 줄 채널이 없는 실행에서는 다음 단계에 '보였다'고 알리지 않는다. Claude 요청은 답장을 시작한 메시지 끝에도 캐시 지점을 둔다.
  - 문서: 사용자가 문서를 지우면 `document_deleted` 사건이 남는다. 회사에 고정 자료로 간 문서도 지우면 회사 화면에서 빠진다. 기회 상세에서 그 회사가 지금 갖고 있는 내 자료를 볼 수 있다(`/api/talent/role-materials`).
  - 지원 브라우저: 결과를 알 수 없게 끝난 발송이 세션 닫기를 막지 않는다. 요청이 Browser Use에 닿지 않았거나 클라이언트 오류로 거절된 실행은 실패로 남겨 그 지원을 풀어 준다.
  - Harper 자체 공고: Harper의 /jobs 페이지와 Harper 회사 페이지의 LinkedIn 공고는 외부 공고로 들이지 않고 그 뒤의 Role로 읽는다(`harperPostings.ts`).
  - /network: 요청 제출과 답장에 /network 전용 Harper(`gpt-6.1-terra` low)가 답한다. 답장은 대화마다 다른 `network+<토큰>@reply.matchharper.com`으로 받고, 이 주소로 온 메일은 Career가 아니라 /network Harper가 처리한다. 수신 거부 경로와, 메일 속 링크로 들어온 방문·요청 버튼을 적는 경로가 생겼고, 기록은 Slack `C0CR3R23F8V`에 남는다. /ops GTM 플레이에 'Part-time 테스트' 탭이 생겼다. 연결 방식 구역을 어둡게 하고 푸터를 회사 푸터로 바꿨다.
  - 회사 정기 작업: `proactive_recruiting_review`와 `scheduled_matching_review`의 모델이 `gpt-6.1-sol` high에서 `gpt-6.1-terra` medium으로 바뀌었다.
  - /ops: `/ops/metrics/periodic-contact`가 생겼다(문제 상황, 주기 조절, 연락 구성, 메일 선택지, 미발송 후보). `/ops/update-metrics`의 둘러보기 줄은 단계별 비율 대신 시작하기를 누른 사람과 전체 보기에 들어온 사람을 센다. 랜딩 방문 기록(`landing_stats_exposure`)을 다시 남긴다(12/10 배포 뒤 끊겼다).
  - 랜딩: 닫는 구역에 하늘 이미지를 넣었다.
- **확인한 것**: 합친 브랜치에서 `tsc --noEmit`에 이 변경으로 생긴 오류가 없다(`NewOpportunityCard.feedback.test.tsx`의 3건은 origin/dev에도 있던 오류다). 충돌이 났던 `updateMetrics.test.ts`와 `officialJobs/index.test.ts` 41개가 통과했다. 새 코드가 읽는 테이블·함수·칼럼이 운영 DB에 모두 있다. 운영 팀 프로젝트의 미리보기 빌드(`b459e5bb`)가 성공했고, `dev`의 내용은 그 커밋과 같다. 배포 뒤 운영 도메인에서 새 경로 네 개(`/api/talent/role-materials` 등)가 404에서 401·405·200·401로 바뀐 것을 봤다. 배포 14분 뒤(14:36 KST)에 운영 DB를 읽으니 Career 실행과 메일이 배포 전과 같은 속도로 이어졌고, 비어 있던 `time_zone`이 6명에게 저장돼 있었다. 전체 테스트는 돌리지 않았고, 배포 뒤 실제 모델로 정기 실행을 다시 돌려 보지 않았다.
- **Notion**: 배포가 성공한 뒤 여섯 페이지를 고쳤다. 'Career Harper — 현재 가능한 기능과 한계'(12/11 절, 문서 기준, 변경 이력), '역할·후속 연락·인재 상태가 바뀌는 기준'(정기 실행 시간대·합치기·수신 거부·주기), '회사 Workspace — 언어와 후보자 공개 범위'(지운 문서가 회사 화면에서 빠짐), '후보자 수락부터 회사 미팅까지'(본인 요청과 검토 후보 공존, 지운 문서), '회사 제품 — 동작·판단 기준·요금 및 운영 정책'(같은 두 가지), 'GTM 플레이 — Ops 화면 사용법과 기준'(#8 Part-time 테스트 탭). '추천 방식 — 외부 공고와 내부 연결'은 읽었고 이번 변경과 어긋나는 문장이 없어 고치지 않았다. 회사 정기 작업의 모델은 어느 페이지에도 적혀 있지 않아 Notion에 옮기지 않았다.
- **되돌리기**: Vercel에서 `118ae38f`로 되돌린다. 바뀐 DB 함수 넷은 이전 웹 코드와도 맞으므로 그대로 둬도 된다(이전 코드는 아직 때가 안 된 기본 실행을 넘기지 않는다). 다만 수신 거부한 사람의 기본 실행이 만들어지지 않는 것과 본인 요청이 ready 카드와 함께 서는 것은 DB 쪽 동작이라 웹을 되돌려도 남는다.

## 2026-12-10 밤 후속: 휴대폰 일시중지·마감 안내, 카드 문구, Ashley는 사실만, 가입 퍼널 새 단계 (웹, release #645)

사용자가 22:44 KST에 "고치고 배포도"·"배포까지해", 22:47에 "배포까지 모두 진행하고나서, 최종 화면흐름 보고해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다.

- **웹**: #644를 `dev`에 머지하고(7a7c279c) release PR #645를 머지해 운영이 `b4adaaa2`에서 `118ae38f`로 바뀌었다. Vercel 운영 배포(`harper-108ca378/harper-beta`, GitHub deployment `8444335650`)는 23:50 KST에 시작해 12/11 00:05 KST에 Ready가 됐다. #642(12/10 #640 운영 적용 기록, 문서만)가 함께 나갔다. 같은 커밋의 `baekbeans-projects` 배포 실패는 Harper 운영과 무관하다.
- **먼저 적용한 DB 변경**: 없음.
- **바뀐 것**
  - 휴대폰·태블릿(lg 미만)에서 일시중지·마감 Role 공고를 열면 첫 화면 버튼 바로 위에 카드와 같은 안내가 보인다(`RoleStateNotice`). 전에는 버튼을 눌러 카드를 열어야 보였다. PC는 전과 같이 오른쪽 카드 위에 보인다. 공고 맨 아래 회사 정보 상자의 같은 버튼 위에는 넣지 않았다.
  - 비슷한 자리가 없는 공고 카드의 버튼 위 줄을 "아직 비슷한 자리를 찾지 못했어요."만 남겼다. 가입하면 하는 일은 제목 아래 줄이 이미 말해 같은 말이 두 번 나왔다.
  - Ashley 후보 답장: 맥락에 "What they sent"(답하는 메일과 같은 스레드의 앞선 후보 메일 최대 5통에서 모은 Gmail 첨부 목록(이름·종류·크기만)과 LinkedIn 주소)를 넣었다. 이력서·LinkedIn을 받았다는 말은 목록에 있을 때만 하고, 빠졌다고는 하지 않으며, 가입 화면에 채워진다·이미 읽었다·다시 올리지 않아도 된다는 말은 하지 않는다. Gmail을 못 읽으면 블록을 빼고 받은 것에 대해서는 말하지 않는다.
  - `/career/join`이 계정이 생긴 뒤의 단계를 남긴다(`career_join_name_done`, `career_join_material_done`, `career_click_join_start`). `/admin/career`의 두 가입 퍼널(Overview 'Landing to Career Funnel', UTM 'Source funnel')은 12/10부터 가입한 사람의 가운데 단계를 이름 → 이력서·LinkedIn으로 센다. 고른 범위에 12/10 전 가입자가 있으면 가입 단계는 '가입 단계 · 가입 시기별'에 가입 시기별로 따로 보인다. `career_click_join_start`는 기록만 하고 퍼널 계산에는 쓰지 않는다.
- **배포 전에 한 것**: 22:45 KST에 사용자가 Vercel에서 `prepared-roles` cron을 수동으로 돌려 일시중지 공고 9개의 비슷한 자리를 채웠다(읽기 전용 확인 9/9, 공고마다 비슷한 공개 공고 20개, 그중 4개 공고는 Harper 자리 1개도 함께).
- **확인한 것**: 배포 전 통합 브랜치에서 `tsc --noEmit` 통과, 바뀐·관련 테스트 86개 파일 925개 모두 통과, 바뀐 파일 eslint 0 errors(경고 7개는 손대지 않은 줄의 기존 경고), 공고·가입·관리 페이지 번들에 server-only 모듈이 닿지 않음. 새 퍼널 계산을 운영 DB에 읽기 전용으로 돌리면 12/10 가입자는 73 → 이름 67 → 이력서·LinkedIn 61 → 완료 60이다. 배포 뒤 운영에서 Harper 자체 일시중지 공고를 폭 500px로 열어 버튼 바로 위 안내를, 1280px로 열어 오른쪽 카드 위 안내와 첫 화면 안내가 숨는 것을 봤다(확인용 조회 1건이 남았다). Ashley 답장은 실제 모델로 다시 돌려 보지 않았다.
- **Notion**: 'Career Harper — 현재 가능한 기능과 한계', 'GTM 플레이 — Ops 화면 사용법과 기준', 'UTM 유입 분석 운영 가이드'에 이번 배포 내용과 변경 이력 한 줄을 더했다.
- **되돌리기**: Vercel에서 `b4adaaa2`로 되돌린다. DB 변경은 없다. 이미 남은 `career_join_*` 기록은 그대로 둬도 된다(옛 퍼널은 읽지 않는다).

## 2026-12-10 /jobs 공고 카드 가입·Ashley 하루 3통과 회사 무응답 팔로업·가입 미완료 메일 /jobs 판 (웹, release #640)

사용자가 "검토 완료되면 일단 배포도 진행해 모든걸 허용할께"로 승인했다. 같은 원인의 harper_incidents 사건은 없다.

- **웹**: 작업 브랜치를 #635로 `dev`에 머지하고 release PR #640을 머지해 운영이 `3479f7b9`에서 `b4adaaa2`로 바뀌었다. Vercel 운영 배포(`harper-108ca378/harper-beta`, `dpl_8z9LMDDdWftxajNEe6jq4yZn7NWh`)는 20:36 KST에 Ready가 됐다. 같은 커밋에 GitHub deployment 실패가 하나 더 찍혔는데, 다른 Vercel 팀(`baekbeans-projects`)의 같은 이름 프로젝트 배포라 Harper 운영과 무관하다. 머지 직전 `dev`에 들어온 #641(문서)도 함께 나갔다.
- **먼저 적용한 DB 변경**: 없음. migration이 없고, 코드가 쓰는 테이블·칼럼은 운영 DB에서 읽기 전용으로 확인했다.
- **바뀐 것**
  - /jobs 공개 공고는 모두 그 페이지의 카드로 가입한다(1:1 실명·별칭·익명, 1:N, 일시중지, 마감). 공고 페이지의 다른 버튼도 카드 글자로 카드를 연다. 공고 한 화면 A/B는 코드에서 지웠다.
  - 카드는 인증 순간 계정을 열어 떠난 사람도 가입 미완료 메일(/jobs 판)을 받고, 메일의 '가입 이어 하기'는 그 공고 카드로 돌아온다. 공유 기본값 'Harper가 먼저 공유해요'는 `signup_default`로 기록한다.
  - Ashley는 후보의 답하지 않은 메일에 하루 3통까지 답하고, 고른 공고를 가입 링크에 넣는다. 회사가 답하지 않으면 72시간(주말이면 월요일) 뒤 한 번 다시 묻고 후보에게 알리고 마무리한다(/ops 스위치 `signals.askFollowup`, 하루 최대 10통).
  - 일시중지·마감 공고로 온 사람의 첫 메시지에 그 자리는 지금 받지 않는다는 사실을 준다.
  - /ops/update-metrics '/jobs 공고 카드 가입' 줄(배포일 2026-12-10), 저장 결과 키 v9.
- **배포 직전 고친 것**: 공고 페이지(Pages Router)의 getServerSideProps가 저장용 모듈을 불러 "server-only"·`after` 모듈이 번들에 닿아 Vercel 미리보기 빌드가 실패했다. 읽기 함수만 `entrySimilarRead.ts`로 옮겼다. 개발 서버에서는 드러나지 않았다.
- **배포 뒤 DB**: `scripts/career/restore-card-signup-stage-2026-12-10.sql`을 배포가 Ready가 된 뒤 실행해 카드에서 계정만 만들고 떠난 5개 계정의 대화를 'profile'로 되돌렸다(미리보기 5줄, 실행 뒤 다시 세면 0줄). 그중 한 명은 [2/2]가 12/12 03:21 KST에 /jobs 판으로 간다. 일시중지 공고의 비슷한 자리는 03:00 KST 정기 실행이 새 규칙으로 채운다(그 전에는 '가입하고 비슷한 공고 추천받기' 카드).
- **확인한 것**: 운영 공고 페이지가 카드('Sign up and apply')와 새 FAQ 문구를 보여 준다. 배포 전 로컬에서 `tsc --noEmit` 통과, 바뀐 테스트 파일 59개 669개 중 667개 통과(실패 2개 `useCareerRefresh.test.tsx`·`harper/tools/wrappers.test.ts`는 깨끗한 `dev`에서도 같은 실패), 바뀐 파일 eslint 0 errors, 휴대폰·PC 화면 217장을 다시 찍어 확인했다.
- **되돌리기**: Vercel에서 `3479f7b9`로 되돌린다. 5개 계정의 대화 단계는 기록한 conversation id를 'chat'으로 되돌린다.

## 2026-12-10 대신 지원 1~3차: 승인 폼 하나로, 로그인과 승인을 한 자리에서, Gmail 카드 A/B 종료 (웹 release #639, DB 미적용 2개)

사용자가 "ㅇㅇ 그럼 지금까지 나왔던것중에서 내가 승인한것 그리고 너가 판단하기에 필요한것들을 모두 배포까지 진행하자. 그리고 옵스페이지에도 필요한 부분에 실선으로 표시하고"로 승인했다. 관련 사건: harper_incidents#164(결과를 모르는 지원 브라우저가 닫히지 않음), #128(지원 브라우저가 빈 화면에서 시작).

- **웹**: #637을 `dev`에 머지하고(d0ef361c) release PR #639를 머지해 운영이 `9b43eaba`에서 `3479f7b9`로 바뀌었다. #638(12/10 #636 배포 기록, 문서만)이 함께 나갔다. Vercel 운영 배포(GitHub deployment `8438248251`)는 19:43 KST에 시작해 19:58 KST에 Ready가 됐다. 같은 커밋의 `baekbeans-projects` 배포 실패는 Harper 운영과 무관하다. 운영 도메인은 응답했지만 첫 화면에 빌드 번호가 없어, 서비스 중인 커밋은 GitHub 배포 상태로만 확인했다.
- **DB**: 적용하지 않았다. 웹 배포 뒤 Shaun이 적용한다.
  - `20261210150000_career_unanswered_form_mail_after_leaving.sql`: 답 없는 폼 메일이 Harper를 닫은 뒤 온 폼에도 간다. 적용 전에는 지금처럼 본 폼에만 가고, 웹 코드는 `shown`이 없는 목록을 모두 본 폼으로 읽는다.
  - `20261210160000_linkedin_job_snapshots_rls.sql`: `linkedin_job_snapshots`에 RLS(정책 없음, service_role만). 적용 전에 data_sc·worker가 anon·authenticated 키로 이 표를 읽지 않는지 확인한다.
  - 레포 파일 번호는 dev의 `20261210120000_career_explore_more_opportunities.sql`과 겹쳐 15·16시로 바꿨다. 운영 기록에 두 번호는 없다(읽기 전용 확인). 코드가 부르는 DB 함수(`read_open_career_forms`, `admit_career_unanswered_forms_v1`, `career_reply_shows_form_v1`)는 운영에 있다.
- **바뀐 것** (설계 `docs/career-background-apply-and-resume-tailoring-design-ko.md` 11~13절)
  - application skill: 다 보지 못한 양식도 준비 폼 대신 승인 폼을 먼저 내고, 승인이 나머지를 덮는다. 로그인 사이트는 승인 폼을 로그인과 함께 받는다. 양식이 공고와 함께 오면 첫 답장에서 승인 폼을 낸다. 공식 경로가 없는 플랫폼 공고는 Harper 브라우저에서 로그인받아 대신 지원한다. 마감 공고는 비슷한 열린 공고를 가져온다.
  - 지원 브라우저: 로그인·계정 화면에서 끝난 지원 실행을 코드가 사람에게 넘긴다. 제출 실행에 승인 답과 시작 페이지를 붙인다. 결과를 모르는 실행은 4시간 뒤 정리한다. 폼 답은 사람이 쥔 브라우저를 가져가지 않고(채팅·메일·통화만), 돌려준 브라우저의 사건에 아직 쓰이지 않은 승인을 사실로 싣는다.
  - 폼: 기다리는 지원 폼과 놓이지 않은 검토 폼을 다음 답에 다시 보인다. 질문과 action 항목이 섞인 폼은 거절하지 않고 저장한다.
  - 지원 준비 중 Gmail 카드 A/B(`career_gmail_wait_offer_v1`)를 카드 쪽으로 끝냈다. 조건이 맞는 모든 사람에게 보이고 노출 기록은 남기지 않는다. /ops A/B는 12/10 KST까지 센 종료된 실험으로 남는다.
  - /ops: 지원 퍼널은 '로그인 필요'라고 말하는 폼만 승인 폼에서 뺀다(11/9~12/10 판정 변화 없음). 이 배포의 표시는 실선(`OpsTrackedRelease.line`)이고, 대신지원 성공률·지원 퍼널, '지원 소요시간 줄이기' 두 줄, 'Gmail 연결' 줄에 그었다.
- **확인한 것**: PR 머리 커밋의 Vercel 미리보기 빌드가 성공했다. 배포 뒤 20분 동안 Harper 도구 실패 로그는 늘지 않았다(`get_role_context` 1건, 이번 변경과 무관). 관련 테스트 57개 파일의 실패 목록은 base와 같다. 실제 모델 재생은 하지 않았다.
- **Notion**: 'Career Harper — 현재 가능한 기능과 한계'에 이번 배포 절, 지원 확인·로그인·Gmail 카드·Ops 지표 문장, 변경 이력 한 줄을 더했다.
- **되돌리기**: Vercel에서 `9b43eaba`로 되돌린다. Gmail 카드는 코드로 끝냈으므로 되돌리면 50:50 실험과 노출 기록이 다시 돈다.

## 2026-12-10 Career 화면 정리·휴지통 하위 탭·둘러보기 '기회 더 찾아줘' (웹 release #636, DB 카드 한 줄)

사용자가 "이작업까지 완료한다음에 검토한번하고 배포까지 진행해", "모든권한을 허용할께"로 승인했다. 같은 원인의 harper_incidents 사건은 없다.

- **웹**: #634를 `dev`에 머지하고(edce0a61) release PR #636을 머지해 운영이 `c88ab166`에서 `9b43eaba`로 바뀌었다. Vercel 운영 배포(GitHub deployment `8437642372`)는 19:17 KST에 시작해 19:26 KST에 Ready가 됐다. 같은 커밋의 `baekbeans-projects` 배포 실패는 매 커밋 나는 것으로 Harper 운영과 무관하다.
- **DB**: 배포가 Ready가 된 뒤 `supabase/migrations/20261210120000_career_explore_more_opportunities.sql`을 MCP `apply_migration`으로 적용했다(19:27 KST, `career_explore_cards` 한 줄 `more_opportunities`와 `screen` 열 주석). 운영 기록의 version은 `20261210102725`다. 파일 이름의 `20261210120000`은 운영에 이미 다른 migration(`talent_users_time_zone`, 레포에 파일 없음)으로 기록돼 있어 같은 번호를 쓰지 않았다. 그 파일이 레포에 들어오면 번호가 겹치니 이름을 바꿔야 한다.
- **바뀐 것**: 입력창 위 '기회 더 찾아줘' 칩과 + 메뉴의 커리어 상담·회사 추천을 없앴다. 톱니바퀴 대신 프로필 메뉴 '관심 회사' 아래 '설정'. 휴지통은 종료/보관/싫어요 하위 탭. 둘러보기 기회 찾기 맨 위와 홈 둘러보기 맨 위(하루 추천 3장 위, 숨기기·시작 체크 없음)에 '기회 더 찾아줘' 카드. 카드는 칩과 같은 `open_position_recommendation_request` 메시지를 보내고, 온보딩을 마친 사람에게만 보이며 가입 화면과 첫 메시지 카드 목록에는 없다.
- **확인한 것**: 운영 `GET /api/talent/explore?locale=ko`의 카드 목록 맨 위에 새 카드가 나온다. 로그인한 운영 화면은 보지 못했다(미리보기는 맥 로컬 `/career/preview`에서 사용자가 확인).
- **되돌리기**: Vercel에서 `c88ab166`으로 되돌리고, 카드는 `update public.career_explore_cards set status = 'archived' where id = 'more_opportunities'`로 내린다.

## 2026-12-10 /ops/metrics 개요의 'Harper와 지원하기' 퍼널 쿼리 수정 (웹, release #632)

#629 배포 뒤 오류를 살펴보라는 요청에서 찾았고, 사용자가 "고치고 배포해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. 운영 DB는 바꾸지 않았다.

- **원인**: #628 머지에서 대신 지원 CTE의 이름이 `application_runs`로 바뀌었다(12/6 d6e94573). 그런데 로컬에서 새로 만든 'Harper와 지원하기' 퍼널 쿼리는 옛 이름 `application_attempts`를 읽었다. 이 쿼리가 개요의 다른 쿼리와 함께 돌아서, 05:00·06:01 KST 개요 갱신이 모두 `relation "application_attempts" does not exist`로 실패했다(3번).
- **웹**: #631을 `dev`에 머지하고 release PR #632를 머지해 운영이 `366e14a1`에서 `c88ab166`으로 바뀌었다. Vercel 운영 배포 `dpl_2JymWKYNgzMHB3rr3CmMLk411sGi`는 09:41 KST에 Ready가 됐다. 같은 커밋에 GitHub deployment 실패가 하나 더 찍혔는데, 이것은 다른 Vercel 팀(`melonn`) 프로젝트의 배포라 Harper 운영과 무관하다.
- **고친 것**: 퍼널이 `application_runs`를 읽는다. 시작은 제출을 시도한 실행만 센다.
- **확인한 것**: 운영 DB에서 읽기 전용으로 실행했다(최근 30일 1,764 → 1,594 → 603 → 344 → 201). `talentMetricsOverview.test.ts` 7개도 통과했다.
- **되돌리기**: Vercel에서 `366e14a1`로 되돌린다.

## 2026-12-10 가입 미완료 고정 메일·Welcome·/career/join 로딩·경로별 첫 메시지·둘러보기·회사 연락·/network (웹, release #629)

사용자가 "아까 문제라고 나온 것들 중에 부작용 없고 최소한의 구현으로 고칠 수 있는 것들 고쳐. 운영 DB 반영 다 하고 … 그리고 나서 배포하자"로 승인했다. 같은 원인의 harper_incidents 사건은 없다.

- **웹**: 로컬 `dev`의 미커밋 작업 전체를 `origin/dev`에 합쳐 #628로 `dev`에 머지했다. 이어 release PR #629(dev → main)를 머지해 운영이 `fa25d226`에서 `366e14a1`로 바뀌었다. Vercel 운영 배포(GitHub deployment `8419519810`)는 03:51 KST에 시작해 04:00 KST에 Ready가 됐다. `/career/join`과 `/network`가 200을 돌려주는 것을 확인했다.
- **먼저 적용한 DB 변경**: `20261210090000_career_signup_fixed_mails`를 MCP `apply_migration`으로 적용했다(파일의 `begin;`·`commit;`만 뺌).
  - 바꾸기 전에 운영 `ensure_career_check_in` 본문을 읽었다. 로컬 `20261202200000`과는 첫 실행 시각 줄만 달랐다.
  - 기록에 없는 나머지 migration은 실제 운영 상태를 읽기 전용으로 확인했다. `20261127120000`·`20261128103000`·`20261201120000`·`20261202120000`·`20261202130000`·`20261202190000`·`20261203020000`은 이미 수동으로 반영돼 있었다.
  - `20261130072841_career_public_source_index_lookup`은 운영에 있는 후속 정의(`20261130170000_career_public_source_capture_without_index`)가 대체하므로 적용하지 않았다.
- **바뀐 것**
  - 가입 미완료자에게 고정 메일 2통을 보낸다. 다음 날 08:30 KST에 첫 통, 3일 뒤에 둘째 통이 간다. 어느 메일에든 답하면 가입이 끝나고, Harper 답장에 Welcome 내용이 담긴다. Ashley로 가입한 사람은 내용이 다르다.
  - `/career/join`을 마치면 Welcome 메일을 보낸다.
  - 첫 메시지가 들어온 경로(랜딩 자료 있음·없음, Ashley, 공고 1:1·1:N)에 맞게 시작한다. 랜딩 가입자에게는 둘러보기 카드가 보이지 않는 맥락으로 들어간다. 첫 질문 강제를 걷었다.
  - 첫날 정기 메일은 첫 추천을 보지 않았고 페이지도 닫혔으며 그 전 추천이 없을 때만 간다.
  - `/career/join` 로그인 직후 로더가 바뀌고 화면이 다시 그려지던 문제를 없앴다. 새 사용자 bootstrap의 부수 작업은 응답 뒤로 미뤘다.
  - 둘러보기 카드, 회사 연락하기(CEO·CTO 메일), `/network`, `/ops` 정기 메일 지표, 공개 페이지가 함께 나갔다.
- **배포 직전 고친 것**
  - Harper가 가입 때 고른 카드 문구 속 예시 회사(당근·토스)를 사용자가 고른 회사로 읽었다. 이제 그 줄이 카드 문구라고 입력에 밝힌다.
  - 답하지 않고 넘어간 질문을 다시 묻지 않게 first-conversation 한 문장을 고쳤다. 재생에서는 연봉 질문이 여전히 되풀이됐다.
  - 고정 메일이 복구 스캔에서 'sending'으로 멈추지 않게 했다.
  - 인증번호 시도 횟수를 비교 전에 조건부로 올린다.
  - `/api/network/request`에 크기 상한과 10분 20건 상한을 두었다.
  - 빌드를 깨던 테스트·페이지 3곳을 고쳤다.
- **충돌**: `origin/dev`와 10개 파일이 충돌했다. Ashley 메일 공고 페이지는 사용자가 12/9에 정한 디자인과 문구를 기준으로 하고, Shaun의 공고 상세(`?item=`)와 `gtm_invite_step` 기록을 얹었다.
- **추적**: `/ops/update-metrics`의 Userflow 다섯 줄과 회사 연락하기 줄에 배포일 2026-12-10을 넣었다. 앱 안 브라우저 줄은 이번 배포에 코드가 없어 그대로 뒀다.
- **확인한 것**
  - `tsc` 전체: 로컬 전용 파일 외 오류 0.
  - 관련 테스트 통과, #628·#629 미리보기 빌드 통과.
  - 새 사용자 가입 재생(`scenarios-signup-1210b`, 이력서와 카드 2개 / 자료 없음). 재생 하네스에 `career_model_messages` 뷰가 없어 그 전 재생은 모델이 앞선 대화를 보지 못했다. 이번에 뷰를 넣었다.
- **확인하지 않은 것**: 실제 계정으로 운영 가입을 해 보지 않았다. 고정 메일은 다음 날 08:30 첫 발송 뒤 `opportunity_discovery_run.coverage.fixedMail`로 확인한다.
- **되돌리기**
  - 웹: Vercel에서 `fa25d226`로 되돌린다.
  - DB: `ensure_career_check_in`은 `20261202200000` 정의로 되돌리면 된다. `complete_career_fixed_mail_run`은 옛 코드가 부르지 않는다.

## 2026-12-09 GTM #5 받는 사람 현지 시간 발송, A/B 실험과 Slack 보고, Ashley 답 시각, 메일 링크 페이지 공고 상세 (웹, release #626)

사용자가 "나머지는 너의 제안대로 구현과 배포까지 진행해줘"로 맡기고, 바뀌는 정책을 다시 확인한 뒤 "배포해", "배포까지 알아서 진행해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. 이 배포로 운영 DB를 바꾸지 않았다(새로 읽는 칸은 이미 있고, 단계 기록은 기존 `logs` 표에 쌓는다).

- **웹**: #625를 `dev`에 머지하고 release PR #626(dev → main)을 머지해 운영이 `cd129382`에서 `fa25d226`로 바뀌었다(#620~#623 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8408669852`)는 21:01 KST에 시작해 21:21 KST에 Ready가 됐다(같은 시각 dev 미리보기 빌드가 먼저 돌아 평소보다 길었다). 21:22 KST에 운영 `gtm_agent_runs.code_version`이 `fa25d226dd48`이었고 실행 오류는 없었다. 배포 때 12/9 하루 한도를 이미 채워서, 새 시간대로 나가는 첫 메일은 12/10 0시(한국)부터다.
- **보내는 시간**: 첫 메일은 받는 사람이 있는 곳의 평일에 보낸다. 해외에서 시간대를 아는 사람은 현지 오전 8~11시(80%) 또는 오후 3~7시(20%, 비교군), 한국과 위치를 모르는 사람은 지금처럼 한국 평일 9~21시다. 후속 메일은 첫 메일 페이지를 연 시각부터 2시간(해외는 현지 8~21시 안), 열지 않았으면 첫 메일과 같은 시간대에 간다. 하루 한도는 그대로 메일함마다 한국 날짜 기준이고, 그날 남은 한도를 보낼 순서대로 그날 시간대가 남은 사람에게 나눠 쓴다. 한 실행 최대는 6통에서 30통으로 올렸다(짧은 현지 시간대도 하루 몫을 채우게). 그래서 한국 토요일 새벽에도 현지가 금요일인 미주로 첫 메일이 나간다.
- **A/B와 보고**: 첫 메일 문구(12/10부터 2주, 외부 공고 메일만), 현지 시간 비교(12/10부터 2주), 공고 모양(12/24부터 2주). 결과는 매일 보고 크론이 12/28, 1/11 아침에 #gtm-talent에 사용자를 태그해 한 번씩 올린다. 첫 메일 "sent" 줄에 실험 칸(`ab`, 실험 기간에만)과 맞춘 시간대(`tz`)를 남긴다.
- **Ashley**: 후보 메일에 2~10분 뒤 답하고, 받은 지 1시간 안이면 밤·주말에도 답한다(더 늦으면 그 사람 현지 8~21시). 회사 쪽 일과 한 주소 하루 한 통(한국 날짜)은 그대로다. "AI냐, 사람이냐"는 지금처럼 사람에게 넘기고, Ashley가 스스로 AI·봇이라고 쓰거나 사람이 아니라고 쓴 메일은 보내기 전 점검이 붙잡아 사람에게 넘긴다(사용자: Ashley가 AI라고 답하는 일은 절대 없어야 함). "주소를 어떻게 알았냐"는 12/1 규칙 그대로다(본인이 공개 글에 적은 주소만 Ashley가 답함). 답장에 LinkedIn 주소를 보낸 사람이 받은 주소로 가입하면 LinkedIn 칸을 채운다.
- **대상과 순서**: 탈퇴한 회원에게는 첫 메일·후속 메일을 보내지 않는다. 이름 조각 규칙이 이름과 성을 붙인 꼴(liwei, jdoe)도 받고, treg 메일함 확인을 통과한 이름 없는 개인 주소를 하루 10통 시험으로 쓴다. open-to-work 프로필은 글(신호)이 있는 사람 뒤 순위다. 날짜가 있는 신호의 초안은 기한이 지나도 세 번까지 다시 쓴다(대기열 앞쪽만).
- **메일 링크 페이지**: 공고가 여럿이면 가입 버튼을 맨 위에 두고, 공고를 누르면 Harper 안 공고 상세(공고 전문과 "이 공고 Harper에 맡기기", 원문 링크는 맨 아래)가 열린다. 페이지·로그인 단계를 `logs`(`gtm_invite_step`)에 남긴다.
- **배포 전에 빼거나 되돌린 것(사용자 확인)**: 정체 질문에 Ashley가 "AI 리크루팅 에이전트"라고 답하는 고정 문구, 연락처 찾기 서비스·웹 검색으로 찾은 주소에 대한 Ashley 고정 답, 지금 회사 도메인 주소를 순서 맨 뒤로 보내기('회사 주소 쓰기'를 켜 둔 설정과 부딪힘). 밤에 사람에게 넘기는 Slack 태그는 아침으로 미루지 않는다.
- **확인한 것**: GTM 테스트 828개, `tsc`(`tsconfig.gtm.json`), 바꾼 파일 eslint, #625와 release 미리보기 빌드. 작업을 보지 않은 별도 에이전트가 두 번 검토했다(부작용과 하루 보낼 수 있는 양). 하루 양 시뮬레이션(12/9 대기 줄 373명의 위치 분포를 같은 비율로 채움): 한도 280·300·500은 수정 전후 모두 평일마다 한도를 채우고, 1000은 수정 전 864통(한 실행 6통)에서 수정 후 1000통이 되며, 수정 후엔 한국 토요일에도 한도만큼 나간다. 5분 한 번에 13통 넘게 몰리는 때는 토요일 0시대뿐이다.
- **확인하지 않은 것**: 실제 모델로 Ashley 답과 첫 메일을 재생하지 않았다. 현지 시간 발송과 문구가 반응을 바꾸는지는 12/28·1/11 보고로 본다.
- **Notion**: GTM 플레이 문서 #5 메일·답장·운영 한도와 변경 이력.
- **되돌리기**: Vercel에서 `cd129382`로 되돌린다. 남는 데이터는 첫 메일 "sent" 줄의 `ab`·`tz`, `email_lookup.vendor.asks[].nameless`, `logs`의 `gtm_invite_step` 줄뿐이고 옛 코드는 읽지 않는다.

## 2026-12-07 Gmail 카드 되살리기: Harper 채팅의 Gmail 안내가 로그인 주소를 읽고, Sonnet도 첫 대화에서 카드를 한 번 보임 (웹, release #619)

사용자가 Gmail 카드 스레드에서 PR 계획 카드의 "계획대로 올리기"를 고르고 "배포까지 너가 모두 진행해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. 이 배포로 운영 DB를 바꾸지 않았다.

- **웹**: #617, #618을 `dev`에 머지하고 release PR #619(dev → main)를 머지해 운영이 `543f4b58`에서 `cd129382`로 바뀌었다(#614~#616 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8346533395`)는 20:36 KST에 시작해 20:42 KST에 Ready가 됐고, 20:47 KST에 운영 `gtm_agent_runs.code_version`이 `cd1293825ab0`이었다.
- **원인**: (1) 12/3 release #557(8057d38)부터 Harper 채팅 턴은 옛 런타임용 프로필을 읽지 않는데, Gmail 안내 사실은 그 프로필의 이메일을 읽었다. 주소가 비어 `gmailOffer.ts`가 모두를 "Google 메일 아님"으로 판단했고, gmail.com 가입자도 "연결할 수 없다"는 답을 받았다(12/3 뒤 7명, 그 전 9일 1명). (2) 같은 배포의 첫 질문 블록(`first-questions.md`, "한 답장에 질문 하나, 무엇보다 먼저")을 Sonnet이 Gmail 카드까지 미루라는 뜻으로 읽었다. 버그를 고친 복사본에서 같은 첫 대화 3종 × 4번: GPT 12/12, Sonnet 5/12.
- **바뀐 것**: (#617) Gmail 안내 사실이 옛 프로필이 없으면 캐시된 `fetchTalentUserProfile`로 로그인 주소를 읽는다. (#618) 첫 대화 skill의 Gmail 단락: 카드는 가입 직후 첫 메시지와 추천을 담은 메시지가 아닌 첫 맞는 답장에 질문이 있어도 한 번 넣는다, 카드는 질문이 아니다, 채용 메일이 아직 없는 사람에게도 보인다(지원한 회사의 답장이 그 메일함으로 온다), 이미 보였으면 다시 꺼내지 않는다, 연결할 수 없는 메일함이면 묻기 전에는 Gmail 이야기를 하지 않는다. 첫 질문 블록에 "카드는 이 답장에도 간다, 질문이 아니다" 한 줄.
- **추적**: `/ops/update-metrics` 'Gmail 연결' 줄에 12/07 later 배포(#617·#618)를 더했다. 줄은 최근 배포 순이라 맨 위로 왔고, 그 줄과 `/ops/metrics` Gmail 연동률 그래프에 그날 점선과 설명이 생긴다.
- **확인한 것**: 비교 실험(`scripts/evalHarperRedesign.ts`, 모델만 실제로 부름, 운영 DB 없음, 버그를 고친 코드, 앞 대화 포함, 사례마다 4번): 문구를 맞춘 사례 Sonnet 5/12 → 12/12, 처음 보는 사례 6/12 → 12/12(GPT 12/12), Google 메일이 아닌 사람 카드 0/8·묻지 않은 Gmail 언급 0/8, 가입 직후 첫 메시지 카드 0. 테스트 50개 중 49개(나머지 1개 `adapters` home.md 테스트는 base에서도 같은 날짜 문제로 실패), `tsc`, 바꾼 파일 eslint, PR·release 미리보기 빌드. 배포 뒤 첫 사례: 배포 13분 전에 가입한 gmail.com 가입자 1명이 배포 뒤 20:45 KST 지원서 검토 답장에서 질문과 함께 Gmail 읽기 카드를 한 번 받았다("지원한 회사의 답장이 메일로 오니 연결하면 챙길 수 있다, 읽기만 한다, 선택이다"). 배포 전 같은 대화의 답장 2개에는 카드가 없었다. 배포 뒤 "Google 메일이 아니라 연결할 수 없다"는 답장은 0.
- **확인하지 않은 것**: 운영에서 카드를 보이는 비율. 배포 뒤 사흘 동안 'Gmail 제안 (말 건 사람)'을 GPT 때(11/24~12/1 가입, 73%)와 비교한다. 실험 대화는 만든 것이다.
- **되돌리기**: Vercel에서 `543f4b58`로 되돌린다. 남는 데이터는 없다(바뀐 것은 판단과 문구뿐).

## 2026-12-07 Ashley 조건부 회사 질문 제안, 메일 종류 표시 웹 (웹, release #613)

사용자가 GTM #5 스레드와 스팸률 스레드에서 각각 "배포해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. 이 배포로 운영 DB를 바꾸지 않았다. #610의 migration 2개는 바로 아래 항목대로 먼저 적용됐고, 배포 전 읽기 전용으로 `resend_email_events.mail_kind`, `gmail_postmaster_syncs`, `gmail_daily_by_kind`가 있는 것을 확인했다.

- **웹**: #611을 `dev`에 머지하고 release PR #613(dev → main)을 머지해 운영이 `75250b4d`에서 `543f4b58`로 바뀌었다(#610, #612, #609 함께). Vercel 운영 배포(GitHub deployment `8344641049`)는 19:13 KST에 시작해 19:22 KST에 Ready가 됐다.
- **바뀐 것(#611)**: Ashley는 채용 담당자 주소를 모르는 하퍼 밖 공고도 바로 "회사 채용 담당자에게 직접 연락할 수 있는지 확인해 보고, 연락할 수 있으면 이름 없이 물어보겠다"고 제안한다(12/1의 제안 전 최대 25분 주소 대기를 없앰). 유료 주소 찾기는 동의한 뒤에만 시작하고, 동의를 담은 답장은 찾는 동안 모델 호출 없이 기다렸다가 "물어봤다" 또는 "연락할 방법을 찾지 못해 물어볼 수 없었다"고 답한다. 동의 상태를 읽지 못한 실행은 계속 기다리고, 주소 찾기 시작이 실패하면 다음 실행에서 다시 시작하며, 오늘 비용 한도일 때만 바로 "물어볼 수 없었다"가 된다.
- **바뀐 것(#610, #612)**: 바로 아래 항목과 `docs/agent-guidance/mail-deliverability.md`에 있다. 배포 뒤 첫 크론의 `gmail_postmaster_syncs` 확인과 backfill은 그 항목의 남은 일이다.
- **확인한 것**: GTM agent 테스트 753개, `tsc`, 바꾼 파일 eslint, release 미리보기 빌드. 작업을 보지 않은 별도 에이전트가 #611을 두 번 검토했다(1차 지적 3건: 일시 오류가 동의를 영구 회수, 동의 없는 질문에도 유료 주소 찾기, 재생 스크립트의 없어진 분기. 고친 뒤 2차에서 문제 없음).
- **확인하지 않은 것**: 실제 모델로 조건부 제안 문구를 재생하지 않았다. 주소를 못 찾는 공고(12/1 기준 약 절반)는 동의 뒤 "물어볼 수 없었다" 답장과 Slack 알림이 늘어난다.
- **Notion**: GTM 플레이 문서의 #5 회사 쪽 1번과 변경 이력을 고쳤다.
- **되돌리기**: Vercel에서 `75250b4d`로 되돌린다. 남는 데이터는 없다(바뀐 것은 판단과 문구뿐).

## 2026-12-07 메일 종류 표시와 Gmail Postmaster 기록 (운영 DB 먼저 적용, 웹은 release #613)

사용자가 "모두 너가 진행해"로 dev PR, migration 2개 적용, 지난 30일 backfill(새벽), 헤더 확인 메일을 맡겼다. 웹은 아직 배포하지 않았다(배포는 따로 "배포해"를 받는다). 코드는 `feat/mail-feedback-id`(dev 대상 PR)에 있다.

- **운영 DB(웹 배포 전, 17:55 KST 무렵)**: `20261207160000_resend_email_events_mail_kind`(`resend_email_events.mail_kind` 칸)와 `20261207170000_gmail_postmaster_history`(`gmail_postmaster_stats`·`gmail_postmaster_syncs` 테이블, `gmail_daily_by_kind(date, date)` 함수)를 파일마다 한 transaction에서 적용하고(`lock_timeout` 3초), 같은 transaction에서 `schema_migrations`에 파일 version으로 기록했다. 기존 객체는 `resend_email_events`에 비어 있는 칸 하나를 더한 것 말고 바꾸지 않았다. 지금 운영 웹은 새 칸·테이블·함수를 읽지도 쓰지도 않는다.
- **확인한 것**: 적용 뒤 칸과 설명, 두 테이블의 RLS와 권한(`service_role`만), 함수 실행 권한(anon·authenticated 없음), 함수 본문이 파일과 같은지(md5), 이력 두 줄을 읽었다. 함수를 UTC 12/5 하루로 돌려 봤다: matchharper.com 1,669통, Gmail로 1,501통, 종류는 모두 보낸 주소로 짐작(`kind_guessed`), 스팸률은 아직 읽은 적 없음(`not_read`, 크론은 배포 뒤에 돈다).
- **헤더 확인 메일(18:51 KST)**: 승현님이 자기 맥에서 `scripts/email/feedbackIdCheck.ts`로 자기 Gmail에 한 통 보냈다(이 작업 환경은 api.resend.com 연결이 막혀 있다). 원본에는 Amazon SES의 `Feedback-ID` 하나만 있었고(우리 값은 SES가 바꿈), matchharper.com 서명(`s=resend`)은 Feedback-ID를 덮지 않았다. dkim·spf·dmarc는 pass였다. 그래서 Resend 경로의 헤더는 켜지 않는다. 승현님이 그 전에 Vercel Production에 넣은 `EMAIL_FEEDBACK_ID_HEADER`는 지우도록 안내했다(배포 전이라 영향 없음). 배포할 때 지워졌는지 먼저 확인한다.
- **배포(19:22 KST, release #613, `543f4b58`)**: 위 항목. 19:27 KST에 운영 `gtm_agent_runs.code_version`이 `543f4b583f9e`였다. 배포 뒤 Resend로 나간 5통(정기 추천 3, 맡긴 일 1, GTM 후속 1)은 모두 웹후크가 `mail_kind`를 적었고(빈 칸 0), 그 시간 `career_email_messages`·`gtm_mails` 발송은 모두 `sent`였다. 배포 전에 승현님이 Vercel Production의 `EMAIL_FEEDBACK_ID_HEADER`를 지웠다(18:56 KST, 승현님 확인). Notion: GTM 플레이 문서 #7 '숫자는 어디서 오나'·'현재 제한'과 변경 이력.
- **첫 동기화(19:34 KST, 승현님이 Vercel 크론을 손으로 Run)**: 두 도메인 모두 `ok`, 8/9~12/6(120일)을 읽었다. matchharper.com은 2,160줄(스팸률 120, 전달 오류 1,680, 인증 360)이고 120일 모두 스팸률 숫자가 있었다. 12/3은 1.15%(12/7 /ops에서 읽은 약 1.14%와 같은 값), 11/28 0.99%, 12/2 0.95%이고, 기간 최고는 3.85%다. 전달 오류율은 최고 0.37%, 인증 성공률은 spf·dkim·dmarc 모두 1이다. talentharper.com은 120줄 모두 숫자 없음(양이 적음)이다. Feedback-ID 값은 없다(헤더를 켜지 않음).
- **backfill(12/8 04:40 KST, 운영 DB 쓰기)**: `scripts/email/backfill-resend-mail-kind.sql`을 한 transaction에서 한 번 돌려 빈 `mail_kind` 19,324줄을 모두 채웠다(sent 19,264, bounced 59, complained 1, 남은 빈 칸 0). sent 상위는 career-periodic 14,096, career-delegated 1,302, gtm-first 1,149, crm-broadcast 1,000, reply-auto 960이다. 시작 전 10초 넘게 도는 쿼리는 없었다.
- **정기 크론(12/8 05:17 KST)**: Vercel 크론이 스스로 돌았다. 두 도메인 `ok`, 최근 14일(11/23~12/6)을 다시 읽어 matchharper.com 252줄을 저장했다. Google이 12/4 스팸률을 0.00%에서 0.46%로 고쳤고, 고치기 전 값은 `history`에 남았다(12/3이 0%로 읽혔다가 1.14%로 바뀐 것과 같은 일). 남은 확인은 없다.
- **되돌리기**: `drop function public.gmail_daily_by_kind(date, date)`, `drop table public.gmail_postmaster_syncs, public.gmail_postmaster_stats`, `alter table public.resend_email_events drop column mail_kind`, 그리고 `schema_migrations`의 두 줄을 지운다. 새 웹을 배포하기 전이면 쓰는 곳이 없다. 배포한 뒤에 지우면 웹후크는 칸 없이 다시 저장하고, 크론은 `not_migrated`로 끝난다.

## 2026-12-07 GTM #5: 후보가 동의한 회사 질문을 그 자리에서 보내고, 못 보내면 그대로 말하기 (웹, 두 번)

사용자가 "너의 제안대로 진행하자"(구현과 제3자 검토), "ㅇㅇ 배포까지 진행해"로 승인했다. 같은 원인의 harper_incidents 사건은 열지 못했다(이슈 생성이 이 세션의 권한 검사에서 거절됨). 그래서 PR에 '관련 사건' 줄이 없다. DB 변경은 없다(`askClosedAt`은 기존 JSON 신호 안의 선택 필드).

- **웹**: #605를 `dev`에 머지하고 release PR #606(dev → main)을 머지해 운영이 `5cc8e26f`에서 `492e6fc2`로 바뀌었다(#604 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8341157602`)는 16:16 KST에 시작해 16:23 KST에 Ready가 됐고, `gtm_agent_runs.code_version`이 `492e6fc2fb75`로 바뀐 것으로 운영이 이 커밋을 도는 것을 확인했다.
- **원인**: 12/2 09:54 이후 회사 메일이 한 통도 나가지 않았다. 회사 메일 단계가 30일 안의 동의를 오래된 순으로 보면서, 주소가 없거나 질문에 이름이 든 공고에도 Harper 회원 검색(실행당 2번)을 먼저 써서 보낼 수 있는 공고까지 차례가 오지 않았다. 그사이 동의 8건(12/2~12/7)은 2시간 기다린 뒤 "회사에 전달하고 있어요"(askPending)를 받았다.
- **바뀐 것**: 동의를 읽은 Ashley 실행이 그 공고의 회사 메일을 바로 보낸다(같은 보내기 lease, 메일함별 하루 한도, 회사마다 하루 한 통). 영영 갈 수 없는 이유면 바로 "물어볼 수 없었다", 풀리는 이유면 실행마다 다시 보내고 2시간 뒤 Slack 한 번, 24시간이 지나면 회수(`askClosedAt`)하고 그렇게 답한다. 회원 검색은 1시간 기다린 뒤엔 회원 없이 보낸다. 회사 메일 단계는 기다리는 공고부터, 주소·질문·수신거부·막은 회사를 회원 검색 전에 본다. askPending 문구는 없앴다. 첫 회사 메일(S0·S1·S2)의 링크 앞 문장을 "Harper에서 회사 이메일로 시작하시면 이분들을 보고 바로 연결을 요청하실 수 있어요"로 바꿨다(사용자: 가입을 자연스럽게 이끌되 어색하면 말하지 말 것). 요금·플랜은 말하지 않고, S3와 스레드 메일은 그대로다.
- **배포 뒤 확인한 것**: 주소가 있는데 막혀 있던 옛 동의(11/23 1건, 12/2~12/7 7건)는 회사 메일 단계(30분마다)에서 나가야 했지만(사용자 승인, 후보에게 정정 메일은 보내지 않음), 16:30·17:00 두 번 돌고도 한 통도 나가지 않았고 회원 검색도 저장되지 않았다. 최근 30일 관심 공고 97개 중 동의가 있는 공고는 20개인데, 단계가 동의 없는 공고까지 오래된 순으로 읽다 시간을 다 쓰고, 늦게 시작한 회원 검색은 300초 제한에 끊긴 것으로 판단했다(예전 회원 검색도 실행 시작 뒤 265~275초에만 저장됐고 14:00 뒤로는 0건). 후속 #607(동의한 공고만 읽기, 회원 검색은 150초 안에만 시작, 동의가 1시간 기다리면 전에 센 회원 또는 회원 없이 보냄)을 별도 에이전트 검토 뒤 `dev`에 머지하고, 사용자 승인("진행해")으로 release PR #608을 머지해 운영이 `75250b4d`가 됐다(17:35 KST 시작, 17:46 KST Ready). 17:44~18:04에 7통이 나갔다(Cloudflare 회원 2명, Billennium·Autodesk·Tessera Labs·WRITER·alchemy·clickhouse는 회원 없이). 8건으로 셌던 나머지 하나(11/23 Visa 공고)는 질문에 회사 이름이 들어 있어 11/24에 사람에게 넘긴 건이라 원래 나갈 수 없는 것이었다.
- **확인한 것**: GTM agent 테스트 748개, `tsc`, 바꾼 파일 eslint, PR·release 미리보기 빌드. 작업을 보지 않은 별도 에이전트가 두 번 검토했고 지적한 것을 고쳤다.
- **확인하지 않은 것**: 실제 모델로 Ashley의 회수 답장 문구를 재생하지 않았다. 시작된 집중 발송 안의 회원 검색은 시간으로 끊지 않는다. 모델·발송 오류가 이어지면 24시간 동안 실행마다 다시 시도한다.
- **Notion**: GTM 플레이 문서의 #5 회사 쪽 절과 변경 이력을 고쳤다.
- **되돌리기**: Vercel에서 `492e6fc2`(후속만) 또는 `5cc8e26f`(둘 다)로 되돌린다. 남는 `askClosedAt`은 예전 코드가 읽지 않는다(그 동의는 다시 회사 메일 대상이 된다).

## 2026-12-06 /jobs 공고의 Google 채용 검색 마크업과 유입 추적 (웹)

사용자가 "ㅇㅋ 그럼 배포해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. DB 변경은 없다(새 지표 쿼리는 `official_job_events`·`logs`만 읽는다).

- **웹**: #599를 `dev`에 머지하고 release PR #600(dev → main)을 머지해 운영이 `880933a8`에서 `c3f7cd83`으로 바뀌었다(#598 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8322606562`)는 16:35 KST에 시작해 16:43 KST에 Ready가 됐다.
- **바뀐 것**: `/jobs/[slug]`의 JobPosting은 진행 중(`active`) Role에 연결되고 나라를 하나로 정할 수 있는 공고에만, Role마다 가장 먼저 게시된 공고 하나에만 넣는다(`jobPosting.ts`). 익명 Role이나 회사 웹사이트가 없는 공고는 `hiringOrganization`을 `confidential`로 쓰고 `sameAs`를 넣지 않는다(예전에는 익명 Role에도 웹사이트가 들어갔다). `addressCountry`와 HTML `description`을 넣고, 마감일·연봉·간편 지원은 넣지 않는다. 대상이 아닌 공고와 마크업 생성 실패는 breadcrumbs만 둔다. 화면·URL·sitemap은 그대로다. 배포 전 운영 데이터로 센 대상은 게시 중 Role 37개 중 33개(한국 17, 해외 16)이고, 한국은 Google 채용 검색 제공 지역이 아니다.
- **추적**: `/ops/update-metrics` 맨 위 'Google 채용 검색 노출' 줄(배포일 12/06)이 `utm_source=google_jobs_apply`로 들어온 공고 페이지 방문, 그 방문의 가입, 전환율을 보인다. 스냅샷 키는 v6이다. 데일리 Slack 리포트 분류는 바꾸지 않아 이 유입은 '기타'에 소스명 그대로 보인다.
- **확인한 것**: `jobPosting`·`seo`·`updateMetrics`(PGlite 포함) 테스트 40개, `tsc`, PR·release 미리보기 빌드. 배포 뒤 운영 페이지 5개의 JSON-LD: 도쿄·방콕 익명 공고는 `confidential`과 JP·TH, 실명 공고는 회사명·`sameAs`와 US, 서울 공고는 KR, Remote 공고는 BreadcrumbList만.
- **확인하지 않은 것**: Google 리치 결과 테스트(Google 로그인이 필요해 하지 않음)와 Google이 다시 크롤링해 채용 검색에 실제로 띄우는 시점. `/ops/update-metrics`의 새 줄은 화면을 열어 보지 않았다.
- **Notion**: `/jobs` 공개 페이지나 `/ops/update-metrics`를 다루는 관리 문서가 없고, 팀이 운영할 상태·판단 규칙이 바뀐 것이 아니라 쓰지 않았다.
- **배포 뒤 확인 (12/7~12/8)**: Search Console에 도메인 속성 `matchharper.com`을 만들고(GoDaddy에 인증 TXT 추가) 리치 결과 테스트로 새 JobPosting이 유효한 것을 확인했다. 해외 대상 공고 16개를 URL 검사의 색인 요청으로 다시 읽게 했고(하루 요청 한도는 약 11건에서 걸렸다), 16개 모두 요청이 들어간 것을 `official_job_events`의 `Google-InspectionTool` 방문으로 확인했다. 그중 13개는 배포 뒤 Googlebot 크롤링을 확인했다. Googlebot이 렌더링 없이 가져가면 이 기록에 남지 않으므로(홍콩 FDE는 기록 없이 Last crawl 12/7 12:24) 크롤링 여부는 URL 검사의 Last crawl로 본다. sitemap 처리 상태는 Success다.
- **정정 (12/7)**: PR #599에 적은 "이전 마크업은 노출 대상이 0건"은 틀렸다. 배포 전 마크업으로도 Job Postings Valid가 7개였고(12/2 크롤링된 해외 공고 포함), 9/5~12/5 Job listing 노출은 2회·클릭 0회, `utm_source=google_jobs_apply` 유입은 전체 기간 0건이다. 병목은 형식이 아니라 Google이 거의 띄우지 않은 것이며, 이번 변경은 그 병목을 직접 풀지 않는다. 12/28쯤 Search Console 실적 → Search appearance → Job listing 노출이 두 자릿수가 안 되면 이 채널에 더 투자하지 않는다(Indexing API 자동화 보류).
- **되돌리기**: Vercel에서 `880933a8` 배포로 되돌린다. 남는 데이터는 없다.

## 2026-12-06 링크드인 공고 현황: TL;DR 답 잘림 수정 (웹)

바로 아래 배포 뒤 16:01 KST 첫 버튼에서 숫자는 저장됐지만 TL;DR이 `Unexpected end of JSON input`으로 실패했다(사용자가 화면 오류 문구를 보냄). 사용자가 "배포해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. DB 변경은 없다.

- **웹**: #602를 `dev`에 머지하고 release PR #603(dev → main)을 머지해 운영이 `5cc8e26f`가 됐다(#601 문서 커밋 포함). Vercel 운영 배포는 16:53 KST에 시작해 17:07 KST에 Ready가 됐다.
- **원인(추정)**: 답 길이 한도 8,000토큰이 공고 31개의 한국어 TL;DR과 대체 모델(gpt-6-luna, OpenAI Responses는 추론도 같은 한도)에 모자라 JSON이 잘렸다. 예전 코드는 마지막 대체 모델의 오류만 남겨 첫 모델(Claude Sonnet)의 실패 이유는 확인하지 못했다.
- **바뀐 것**: 한도를 32,000토큰으로 올렸다. 두 모델을 따로 시도해 모델마다 실패 이유(답 글자 수, 끝난 이유)를 모아 `ops_linkedin_job_board`의 `advice_failure` 행에 남기고 버튼 옆에 바로 보인다.
- **확인한 것**: 테스트 43개, `tsc`, eslint. 16:01 업데이트의 운영 현황판 복사본으로 사실(5.2만 자)을 만들어 봄. 같은 업데이트에서 열린 공고 31개 본문을 모두 읽었고, 기존 26개에서 잘못된 표현 수정·보류는 0건, 재게시한 5개는 '다시 올림(내용 같음)'으로 다시 열렸다. 리포트 2개(묶음 공고 1개, 가린 이름 공고 1개)는 네 번 열어도 못 읽어 14:21 기준으로 남았다.
- **되돌리기**: Vercel에서 `880933a8`로 되돌린다. `advice_failure` 행은 예전 코드가 읽지 않는다.

## 2026-12-06 링크드인 공고 현황: 업데이트마다 전체 읽기, 버튼을 누르면 TL;DR 새로 쓰기 (웹·확장 1.2.1)

사용자가 "속도는 상관없어. 모든 수치의 정합성 및 최신으로 업데이트 되는게 더 중요해", "업데이트 버튼을 누르는 경우에는 tldr 까지 업데이트 해주도록 해줘", 본문 읽기 질문 뒤 "배포해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. DB 변경은 없다(`ops_linkedin_job_board` JSON에 선택 필드 `postReadAt`·`cutRead`·`advice.asOf`만 추가).

- **웹**: #593을 `dev`에 머지하고 release PR #597(dev → main)을 머지해 운영이 `b65983c6`에서 `880933a8`로 바뀌었다(#594·#595·#596 문서 커밋 포함). Vercel 운영 배포는 15:38 KST에 시작해 15:54 KST에 Ready가 됐고, 배포 뒤 `gtm_agent_runs.code_version`이 `880933a8229e`다. 함께 뜨는 baekbeans-projects 배포는 늘 실패하는 중복이다.
- **바뀐 것**: 업데이트 하기와 자동 업데이트 모두 모든 공고 본문까지 읽는다(아침에만 읽던 조건 제거). 버튼을 누르면 숫자를 저장한 뒤 `linkedinBoard.writeAdvice`가 저장된 현황판으로 사실을 만들고(`adviceFacts.ts`, 합계는 화면 '처음부터'와 같음, 하루 평균은 집계가 끝난 날만) Claude Sonnet(안 되면 gpt-6-luna)이 TL;DR을 쓴다. 자동 업데이트는 TL;DR을 쓰지 않는다. 화면은 TL;DR을 쓴 시각과, 그 뒤 업데이트가 있으면 '반영 전'을 보인다.
- **링크드인 숫자 수정**: 12/4·12/5에 읽은 31개 프로젝트를 12/6에 다시 읽어 비교하니 읽은 날 하루 전 −12%, 이틀 전 −18%, 사흘 전 −4%였고 나흘 넘은 날 831개 값은 그대로였다(늘어난 값 없음). 그래프에 '링크드인이 며칠 안에 줄여 고칠 수 있음'을, TL;DR 사실에 '확정 전'을 붙이고, 닫은 지 나흘이 안 된 공고는 계속 다시 읽는다. 매 업데이트가 지난 30일을 덮어쓰므로 업데이트가 없던 날 뒤에도 숫자가 쌓이지 않는다.
- **본문 읽기(확장 1.2.1)**: 본문 글자가 1.5초 동안 바뀌지 않을 때 읽고, 25초 안에 멈추지 않으면 실패로 쳐서 3초씩 쉬며 두 번 더 읽는다. 저장본의 앞부분만 읽힌 본문은 한 번 보류하고(`cutRead`) 다음 읽기에서 같은 짧은 글이면 '본문 뒷부분 지움'으로 기록한다. 게시 중 편집은 본문을 마지막으로 읽은 날과 본 날 사이로 적는다. 사용자가 15:38 KST에 1.2.1을 로드했다.
- **확인한 것**: 링크드인 현황 테스트 43개, `tsc`, eslint, PR 미리보기 빌드. headless Chrome에서 확장의 본문 대기(세 번에 걸쳐 그려지는 글을 끝까지 기다림, 계속 바뀌는 글은 실패 처리)와 다시 읽기(가짜 화면). 운영 현황판 복사본으로 TL;DR 사실을 만들어 봄(약 4.5만 자).
- **확인하지 않은 것**: 실제 TL;DR 모델 호출(이 작업 환경에 키가 없음). 배포 뒤 첫 버튼에서 확인한다.
- **되돌리기**: Vercel에서 `b65983c6` 배포로 되돌린다. 새 필드는 예전 코드가 읽지 않으므로 지우지 않아도 된다. 확장은 1.2.0 폴더로 다시 로드한다.

## 2026-12-06 대신 지원: 인증 화면에서 같은 브라우저로 잇기와 지원 집계 (웹·운영 데이터)

사용자가 대신 지원 실패 분석(12/4 아침 회의 안건) 뒤 "1~3번은 코드로 바로 고칠 수 있어요. PR로 만들까요?"에 "ㅇㅇ 수정하고 배포까지 진행해"로 승인했다. 같은 원인의 harper_incidents 사건은 없다. 운영 DB 구조는 바꾸지 않았고, 운영 데이터는 배포 뒤 따로 승인받아 지원함 7건만 바꿨다(아래).

- **웹**: #589(지표)·#590(지원 실행)을 `dev`에 머지하고 release PR #592(dev → main)를 머지해 운영이 `edae687d`에서 `b65983c6`로 바뀌었다(#588·#591 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8321526867`)는 14:50 KST에 시작해 15:00 KST에 Ready가 됐고, 배포 뒤 `gtm_agent_runs.code_version`이 `b65983c6d583`이다. 함께 뜨는 baekbeans-projects 쪽 배포 실패는 이전 배포들과 같은 중복 프로젝트다.
- **바뀐 것 (지원 실행)**: 세션을 잇는 브라우저 실행이 공고(`role_refs`)를 적지 않으면 그 브라우저의 앞선 실행이 적은 공고, 없으면 세션이 연 공고를 물려받아 저장한다. 제출 뒤 인증 화면에서 `unclear`로 끝난 시도를, 그 화면이 열린 같은 브라우저(멈추지 않음, 마지막 실행 30분 안)에서 이어 제출하면 `<effect_key>#verification:<run id>` 키로 따로 예약·확인·바인딩해 진행한다. 그 사이 같은 브라우저에서 접수가 확인됐으면 그 영수증으로 거절하고, 브라우저가 닫혔거나 바뀌었으면 예전처럼 거절한다. 인증 화면을 연 채 끝난 실행의 결과에는 사이트가 무엇을 어디로 보냈는지와 이 세션의 제출이 그것을 넣는다는 사실을 붙이고, 대화의 지원이 인증 화면에서 기다리면(35분 안에 갱신된 실행) 다음 턴에 application skill을 미리 싣는다. browser 설명은 "QR codes" → "QR scans"만 바꿨다(12/01 지침).
- **바뀐 것 (지표)**: '인증 코드 필요'는 `verificationCode`가 `email`·`email_link`·`phone`일 때만 센다. 실행마다 공고를 위 규칙으로 정하고(`ROLE_RUN_CTES`), 지원은 시도가 있을 때만 생기며, 제출은 그 지원의 어느 실행이든 사이트의 접수 확인(`completed`·`submitted = yes`)이다. 사용자가 냈다고 말만 한 것은 세지 않는다. 배포 전 운영 DB 읽기 전용 재계산: 11/27~12/04 시작 172건 → 174건, 제출 124 → 134(72% → 77%), 미제출 48 → 40, 그중 인증 코드 필요 43 → 17.
- **확인한 것**: 새 테스트(`ops/applicationRuns.database` 2개는 고치기 전 SQL에서 실패, `browser/verificationContinuation` 5개는 `executeUseBrowser` 경로 포함). browser·ops·chat turn·skills·harper 테스트의 실패 목록이 dev와 같다(API 키 등 환경). tsc·ESLint, `scripts/harperInputSnapshot.ts` 입력 계약. 운영 데이터 대조: 30일 공고 없는 제출 30건에 공고를 물려줘도 준비 실행 거절에 걸리는 것은 0건, 새 health SQL 0.5초(이전 1.6초).
- **Notion**: 「Career Harper — 현재 가능한 기능과 한계」에 12/6 변경 절(인증 화면에서 이어 가기, 코드는 Harper가 넣음, 지원함 이동), 대신 지원 지표 한 줄, '제출 안 된 지원' 줄의 예외, 문서 기준일과 변경 이력 한 줄을 반영했다. 코드를 사람에게 넘기지 않는 것은 모델의 답이라 아직 확인하지 못했다고 적었다.
- **배포 뒤 본 것**: 15:17 KST에 새 빌드가 `/ops/metrics` 18주 보기를 다시 계산해, '대신 지원이 제출되지 않은 이유(지난 7일)'가 제출 전 멈춤 22, 인증 코드 필요 20, 취소됨 4, 제출 확인 안 됨 2, 사람 확인 필요 1이 됐다(예전 빌드의 14:50 KST 값은 인증 코드 필요 53, 취소됨 4, 제출 전 멈춤 1). 같은 SQL을 읽기 전용으로 돌려 같은 값을 확인했다. 다른 보기는 다음 조회 때 다시 계산된다.
- **운영 데이터(15:33 KST)**: 사용자가 "ㅇㅇ 확인하고, 옮기는게 정확한것들은 옮겨"로 승인했다. 이어 간 실행이 사이트 접수를 받았지만 공고를 적지 않아 지원함으로 옮겨지지 않은 과거 지원은 30일에 9건이다. Grammarly는 다른 경로로 이미 지원함이었고 Asana는 옮길 기회 행이 없어, 나머지 7건(12/2~12/4: xAI, Prelude, Fever, Sendbird, PathAI, Sequence, Feltsense)을 옮겼다. 건마다 실행이 끝난 페이지의 공고 번호가 그 공고 주소와 같은지 확인했다(xAI는 같은 브라우저의 앞선 실행이 연 같은 Greenhouse 공고). 한 transaction에서 단계가 비었거나 '저장'이고 실행의 접수 확인이 그대로인 것만 앱과 같은 `move_talent_role_saved_stage_v2(..., 'applied', true, 'harper_submission')`로 옮겼다. 활동 기록과 결정 기록은 실제 제출일이 아니라 12/6 15:33 KST로 남는다. Sendbird 공고 이름은 채용 페이지 문구로 잘못 저장돼 있다(공고 번호는 같다).
- **확인하지 않은 것**: 배포 뒤 15:07 KST까지 브라우저 실행이 없어, 실제 사이트에서 같은 브라우저로 코드를 넣은 지원, 물려받은 공고, 새 결과 문장과 skill 싣기가 모델의 답("브라우저에 직접 넣어 달라")을 바꾸는지는 보지 못했다. GTM #1의 '대신 지원'은 지원함이 아니라 실행이 직접 적은 공고의 접수 확인을 세므로(`applyFunnel.server.ts`), 공고를 적지 않은 과거 이어 간 실행(위 7건 포함)은 계속 세지 않는다. 배포 뒤의 이어 간 실행은 물려받은 공고가 실행에 저장되어 센다. 접수 화면을 보고도 `no`로 보고한 실행(1건 확인)은 여전히 세지 못한다.
- **되돌리기**: Vercel에서 `edae687d` 배포로 되돌린다. 새 코드가 남긴 것(`#verification:` 효과 행, 이어 간 실행에 물려준 `role_refs`)은 예전 코드가 원래 키로만 찾고 공고가 있는 실행으로 읽으므로 지우지 않아도 된다. 지원함으로 옮긴 7건은 `saved_stage`를 원래 값(Sendbird·Feltsense는 `saved`, 나머지는 비움)으로 직접 돌리고, 12/6 15:33 KST에 생긴 `saved_stage_changed` 활동 기록과 결정 기록을 지운다.

## 2026-12-06 링크드인 공고 현황: 닫은 날을 LinkedIn 날짜로, 자동 업데이트를 Chrome 확장으로 (웹·예약 작업)

사용자가 닫은 날 수정은 "ㅇㅇ 이부분은 수정해야되는거같은데"(수정·배포 여부를 물은 데 대한 답)로, 자동 업데이트 이전은 "한거번에 배포하자", "배포까지 모두 진행하고"로 승인했다. DB 변경은 없다(`ops_linkedin_job_board` JSON에 선택 필드 `closeChecked`, 동기화 입력 `closedReads`만 추가).

- **웹 1 (닫은 날)**: #584를 `dev`에 머지하고 release PR #585로 운영이 `a92b64a1`에서 `f325fc97`로 바뀌었다(#583 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8320774022`)는 13:33 KST에 시작해 13:48 KST에 Ready가 됐다. 목록에서 빠진 공고는 리포트의 Closed 날로 닫고, 리포트로 확인하지 않은 닫힘은 14일 안의 다음 버튼이 고친다. 1.1.1보다 옛 확장은 버튼이 바꾸라고 안내한다.
- **웹 2 (자동 업데이트)**: #586을 `dev`에 머지하고 release PR #587로 운영이 `edae687d`가 됐다. Vercel 운영 배포(`8320994469`)는 13:56 KST에 시작해 14:12 KST에 Ready가 됐다. 확장 1.2.0을 쓴 Chrome에서 Ops의 '이 Chrome에서 하루 두 번 자동 업데이트'를 켜면 08:47·20:47 KST에 확장이 Ops 페이지를 뒤 탭으로 열어 업데이트 하기를 스스로 누른다(Chrome이 꺼져 있었으면 다음 시작 때, 아침에는 모든 공고 본문).
- **예약 작업**: Chrome 없이 운영 DB를 읽어 TL;DR만 쓰는 클라우드 예약 작업 '링크드인 공고 현황 TL;DR'(`trig_019Zt7Bx1nAaDBhDuu3jFYLH`, 09:17·21:17 KST)을 만들었다. 쓰기는 `advice` 행 upsert 하나뿐이다. 12/4에 만든 예전 예약 작업 '링크드인 공고 현황 업데이트'(`trig_013JKCj3J5gFDxVZWB7VZgSw`)는 한 번도 저장하지 못했다. 끄려 했지만 권한에서 막혀 사용자에게 끄도록 부탁했다.
- **운영 데이터에서 본 것**: 12/6 13:04 KST에 사용자가 확장 1.1.0으로 누른 업데이트는 열린 공고 26개를 모두 읽었고(못 읽음 0), 닫힌 공고 5개를 그날(12/6)로 닫았다. 그중 한 공고는 LinkedIn에서 12/4에 닫혔다. 이 5개는 `closeChecked`가 없어 다음 버튼이나 첫 자동 업데이트가 리포트로 고친다.
- **확인한 것**: 링크드인 현황 테스트 34개, `tsc`, eslint. Chrome for Testing 158에서 확장 1.2.0을 띄워 가짜 Ops 페이지로 자동 업데이트를 돌렸다: 켜기 → 2분 뒤 따라잡기 예약, 뒤 탭 열림 → 페이지가 끝을 알림 → 결과 저장·탭 닫힘, 탭을 사람이 닫으면 실패로 기록, 끄면 예약 지움. 오늘 운영 현황판 사본으로 1.1.1 버튼을 재생해 5개 닫힘이 리포트 날짜로 바뀌는 것을 확인했다.
- **확인하지 않은 것**: 실제 Recruiter에서 1.2.0으로 누른 결과와 첫 자동 업데이트, 새 TL;DR 예약 작업의 첫 실행(Supabase 커넥터가 매번 승인을 요구하면 멈출 수 있음).
- **되돌리기**: 웹은 Vercel에서 `a92b64a1`(둘 다) 또는 `f325fc97`(자동 업데이트만)로 되돌린다. 확장은 1.1.1 폴더로 다시 로드한다. 새 예약 작업은 끈다.

## 2026-12-06 끝난 작업의 브라우저 돌려주기 (운영 DB)

사용자가 12/5 배포 보고의 질문 "migration 20261205180000을 운영 DB에 적용할까요?"에 "적용해"로 답했다. 사건은 harper_incidents #155다. 웹은 바꾸지 않았다(12/5 배포 `aff0d9eb` 그대로).

- **운영 DB(12/06 14:35 KST 무렵)**: `20261205180000_career_browser_return_after_finished_work`를 한 transaction에서 적용하고(`lock_timeout` 3초), 같은 transaction에서 `schema_migrations`에 파일 version으로 기록했다. 적용 전 운영 `return_career_browser_control`은 이 migration이 바꾸는 두 곳을 빼면 본문이 같았다. 바뀐 것은 둘이다. 'Work is closed'는 취소된 작업에만 낸다. 끝난 작업의 돌려주기는 맡긴 대화의 `browser_control` 사건으로 넘긴다. 권한은 그대로 `service_role`만 있다.
- **확인한 것**: 적용 뒤 함수 본문·권한·이력 행을 읽었다. 끝난 작업에 붙은 채 사람이 조작 중인 세션은 22개다(11/29~12/5 17개, 그 전 legacy 5개). 그중 하나(12/5 세션 `9d0a3b6b`)로 함수를 실행해 본 뒤, 마지막에 일부러 오류를 내 모두 되돌렸다. 실행 결과 세션은 `idle`이 됐고, 대화 수준의 `career_invocation`(parent 없음)이 `browser_control` 사건으로 `ready`가 됐으며, 작업은 `completed` 그대로였다. 되돌린 뒤 세션은 `human`·revision 9이고 시험으로 만든 행은 남지 않았다. 함수와 관련 트리거에는 pg_net·dblink·notify 호출이 없다. 12/5 18:25 배포 뒤 넘겨진 브라우저 10개는 모두 작업이 `waiting_on`을 두고 기다린다. 배포 뒤 끝난 작업에 붙은 세션은 새로 생기지 않았다.
- **확인하지 않은 것**: 배포 뒤 '완료'를 실제로 누른 사례가 아직 없어서, 대화가 이어받아 답한 결과는 보지 못했다.
- **Notion**: 「Career Harper — 현재 가능한 기능과 한계」의 12/5 절 '로그인하라고 넘긴 브라우저'에 적용 사실을 반영했다.
- **되돌리기**: 이 migration에서 바꾼 두 곳을 되돌린 정의(`work.status in ('cancelled','completed')`이면 'Work is closed', 끝난 작업을 대화로 넘기는 줄 없음)로 다시 만든다. 적용 전 운영 정의가 그것이다. 그러면 끝난 작업의 '완료'가 다시 거절된다.

## 2026-12-05 채팅의 폼 표시·무응답 턴의 호출 옆 글·넘긴 브라우저 돌려주기 (웹)

사용자가 "다 고쳤으면 배포까지 바로 해봐. pull부터 하고."로 웹 배포를 승인했다. 사건은 harper_incidents #160(채팅에 폼 대신 오류 상자·같은 답 두 번·내부 메모)과 #155(넘긴 브라우저의 '완료'가 "Work is closed"로 실패)다. 운영 DB는 바꾸지 않았다.

- **웹**: #581을 `dev`에 머지하고 release PR #582(dev → main)를 머지해 운영이 `a92b64a1`에서 `aff0d9eb`로 바뀌었다(#580 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8306909368`, 프로젝트 harper-108ca378)는 18:09 KST에 시작해 18:25 KST에 Ready가 됐고, matchharper.com이 이 배포를 서비스한다. 함께 뜨는 baekbeans-projects 쪽 배포 실패는 이전 배포들과 같은 중복 프로젝트다.
- **바뀐 것**: 웹 채팅에서 폼 저장(`message`의 `form_items`·`form`)도 답을 닫는 호출이다(맡긴 실행 제외). 이번 답이 새로 저장한 폼은 코드가 답 끝에 `[[form:id]]`로 붙이고, 저장된 폼을 가리키지 않는 폼 표식은 그리지 않는다(이미 저장된 답 포함). 답을 기다리지 않는 사건은 호출 옆 글을 저장하지 않고 마지막 글만 보이며, 끝이 무응답 표식이면 숨긴다. 답하기 전 확인 블록은 `turn_start`로 옮겼다. 맡긴 실행이 사람에게 넘긴 브라우저가 있으면 일을 끝내지 않고 `waiting_on: browser_control`로 기다린다.
- **적용하지 않은 것**: `20261205180000_career_browser_return_after_finished_work`(끝난 일의 돌려주기를 대화의 `browser_control` 사건으로 넘김). 적용하려면 별도 승인이 필요하다. 적용하지 않으면 이미 끝난 일에 넘겨진 17세션(11/29~12/5)의 '완료'는 계속 "Work is closed"로 거절된다.
- **확인한 것**: 새 테스트(`harper/runtime`, `llm.closingStep`, `forms/replyFormMarkers`, `inlineUi`, `work/output`, `noMessageContent`)와 `scripts/harperInputSnapshot.ts` 입력 계약이 통과했다. 12/5 지원 턴(메시지 575027)의 첫 요청을 Sonnet medium으로 다시 보내, 옛 문장은 3번 중 3번 `[[form:pending]]`, 새 문장은 4번 중 0번이었다(1번은 빈 묶음 `[[forms:[]]]`, 이제 그리지 않음). preview 빌드와 운영 배포가 성공했다.
- **Notion**: 「Career Harper — 현재 가능한 기능과 한계」에 12/5 변경 절(채팅의 폼, 답을 기다리지 않는 일, 로그인하라고 넘긴 브라우저)과 변경 이력 한 줄을 더했다.
- **확인하지 않은 것**: 배포된 채팅에서 실제 폼 저장 턴, 답을 기다리지 않는 턴과 브라우저 돌려주기를 실제 모델·DB로 돌린 결과. 넘긴 브라우저 세션이 만료되면 기다리는 일을 깨우는 장치는 없다(이전 런타임과 같음). 없는 폼을 올렸다고 말한 답(메시지 571363·572761)은 다루지 않았다.
- **되돌리기**: Vercel에서 `a92b64a1` 배포로 되돌린다. 새 코드가 `wait`로 남긴 일은 사람이 '완료'를 누르면 이어지고, 예전 코드로 되돌려도 그대로 기다린다.

## 2026-12-05 링크드인 공고 현황 수치 정확도와 버튼 전체 동기화 (웹)

사용자가 "1~7 모두 진행하고 배포까지 알아서하자"로 구현과 운영 배포를 승인했다. DB 변경은 없다(`ops_linkedin_job_board` JSON에 선택 필드만 더하고, 이전 행은 읽을 때 그대로 해석한다).

- **웹**: #578을 `dev`에 머지하고 release PR #579(dev → main)를 머지해 운영이 `1f16ad04`에서 `a92b64a1`로 바뀌었다(#577 문서 커밋 포함). Vercel 운영 배포(GitHub deployment `8306096054`, 프로젝트 harper-108ca378)는 16:53 KST에 시작해 17:08 KST에 Ready가 됐다. 함께 뜨는 baekbeans-projects 쪽 배포 실패는 이전 배포들과 같은 중복 프로젝트다.
- **바뀐 것**: 맡김 %는 가입 3일 미만 사람을 분자·분모에서 함께 뺀다(Harper SQL의 `multi_signups`에 recent 값 추가). 리포트가 빠진 날은 저장 뒤 현황판 전체로 판정하고, 이미 0으로 저장된 날은 읽을 때 바로잡는다. 빠진 날 조회는 obs에 저장한 그날 조회로 채운다(옛 기록은 UTC 04시 전 읽기만 비율 모형). 지원 클릭률은 조회만 채운 날을 분모에서 뺀다. 공고마다 읽은 시각(`readAt`)을 저장하고 늦은 공고·오래된 목록을 한 줄로 알린다. D-day는 오늘 날짜로 센다. '업데이트 하기'는 확장 1.1.0에서 공고 목록·리포트·필요한 공고 내용까지 읽는 전체 동기화다.
- **확인한 것**: 배포 전에 운영 현황판 사본으로 옛 모델과 새 모델을 재생했다(묶음 1:N 클릭률 9.5% → 9.8%, 맡김 28% → 27%, 7일 창의 불가능한 클릭률 940%·104% → 70%·49%). Harper SQL은 운영 DB에서 읽기 전용으로 실행했다. 브랜치 preview 빌드와 운영 배포가 성공했다.
- **확인하지 않은 것**: 배포된 화면(사용자 컴퓨터가 브리지에 연결되지 않아 열지 못함)과, 확장 1.1.0으로 실제 Recruiter 로그인에서 누른 첫 전체 동기화. 확장은 팀원마다 chrome://extensions에서 새로 고쳐야 1.1.0이 된다(예전 확장은 리포트만 저장하는 방식으로 계속 동작). 정기 업데이트 예약 작업은 12/4 10:40 KST 뒤로 저장하지 못했고, 실행 기록은 이 세션에서 읽을 수 없다.
- **되돌리기**: Vercel에서 `1f16ad04` 배포로 되돌린다. 새 버전이 쓴 행(`readAt`, obs 네 번째 값, meta `listAt`·`missed`)은 예전 코드가 무시하므로 지우지 않아도 된다.

## 2026-12-05 지워진 talent의 회사 후속 연락이 정기 실행 전체를 막던 장애 (운영 데이터·운영 DB)

사용자가 "이거 빠르게 고쳐서 배포해"로 승인했다. 사건은 harper_incidents #162다. 12/5 00:00 KST부터 `collect_career_daily_sources`가 talent 계정이 없는 회사 후속 연락 1건을 `career_daily_sources`에 넣다가 외래 키 오류로 통째로 실패해, 정기 run(`career_schedule_due`·`career_daily_due`)과 하루 메모 검토 run이 하나도 만들어지지 않았다.

- **운영 데이터(12:16 KST)**: 막던 후속 연락 `302bc445-2b4c-4db9-8b71-261c31df07dd`를 `pending`에서 `cancelled`로 바꾸고 revision을 2로 올렸다. `record_company_followup_event_v1`은 `talent_progress`에 같은 지워진 talent로 기록하려다 외래 키에 걸려 부르지 않았다. 1분 뒤 정기 run이 다시 만들어졌다.
- **운영 DB(12:18 KST, 웹 배포 전)**: `20261205120000_career_daily_sources_skip_deleted_talent`를 한 transaction에서 적용하고 같은 transaction에서 `schema_migrations`에 파일 version으로 기록했다. 후속 연락 반복에 `talent_users`가 있고 `deleted_at`이 비었는지 조건만 더했고, 나머지 본문은 운영 함수(= `20261201130000`)와 같다. 웹 코드는 바뀌지 않았다.
- **밀린 예약 우선 처리**: 12/6 23:59 마감 확인 예약(Raewoo Kang, schedule `f69af8d8`, 12/5 09:00 예정)은 다른 경로로 처리된 흔적이 없어, 웹과 같은 `enqueue_career_processing`으로 바로 넣었다(run `2268d752`). 나머지 밀린 예약은 평소 순서(talent_id 순)대로 돈다.
- **정하지 않은 것**: 일일 자료 모으기가 실패해도 예약 점검 run은 계속 만들지(사건 "조치"의 정할 것). 이번에는 바꾸지 않았다.
- **되돌리기**: `20261201130000`의 함수 정의로 다시 만든다. 그러면 지워진 talent의 후속 연락이 다시 전체를 막을 수 있다.

## 2026-12-05 메일 현황 탭과 링크드인 공고 현황 '업데이트 하기' (웹·Resend 웹후크·운영 데이터)

사용자가 "위 너가 모두 진행해"로 두 PR의 `dev` 머지, 운영 배포, 배포 직후 '지난 30일 채우기' 한 번을 승인했다. Resend 웹후크에 `email.sent`를 켜는 것은 12/4에 승인받았다(아래 12/4 항목). DB 변경은 12/4에 이미 적용했다.

- **웹**: #569(메일 현황 탭 7)와 #570(링크드인 공고 현황 '업데이트 하기' 버튼, Chrome 확장 `tools/linkedin-board-updater`)을 `dev`에 머지하고, release PR #574(dev → main)를 머지해 운영이 `d6beb6d3`에서 `7fc5590a`로 바뀌었다. Vercel 운영 배포(GitHub deployment `8302046071`)는 10:48 KST에 시작해 11:03 KST에 Ready가 됐다. 12:20 KST에 #576(#575)이 이어 배포돼 지금 운영은 `1f16ad04`이고 이 변경을 그대로 담고 있다.
- **지난 30일 채우기(운영 데이터, 13:40 KST 무렵)**: 운영 `/ops/gtm-plays?tab=7`에서 버튼을 한 번 눌렀다. 첫 호출이 Resend API로 `matchharper.com/api/internal/email/resend` 웹후크에 `email.sent`를 더했고(화면에 웹후크 오류 없음, 13:41 KST부터 `source = webhook`인 `sent` 줄이 들어옴), 이어서 Resend 메일 목록을 읽어 `resend_email_events`에 `source = backfill`로 넣었다. 들어간 범위는 11/6~12/5(Resend가 보관한 30일)이고, 보냄 16,638 · 반송 50 · 스팸 신고 1이다. 끝나자 채우기 안내가 사라지고 기준 점검에 숫자가 나왔다.
- **확인한 것**: 운영 화면에서 탭 7의 기준 점검·날짜별 추이가 보이고, 최근 30일로 바꿔도 읽힌다. talentharper.com의 Gmail 스팸 신고율은 '읽지 못함'(Google Cloud에서 Gmail Postmaster Tools API를 켜야 함)으로 보인다.
- **확인하지 않은 것**: '업데이트 하기' 버튼을 실제 Recruiter 로그인으로 누른 결과(확장 설치가 필요해 사용자가 처음 누를 때 확인된다).
- **되돌리기**: 웹은 Vercel에서 `d6beb6d3` 배포로 되돌린다(그러면 #576의 장애 수정도 함께 빠지므로 `1f16ad04`에서 #569·#570만 되돌리는 쪽이 낫다). 웹후크의 `email.sent`는 Resend 대시보드에서 끈다. 채운 줄은 `delete from resend_email_events where source = 'backfill'`로 지운다.

## 2026-12-04 수집 실행 결과 보관 기간 변경 (수집 서버 정리와 수집 release)

사용자가 "네, 진행"으로 서버 정리와 runner 수정을, "배포해"로 수집 runner 배포를 승인했다. 웹·Worker 배포 승인은 아니다.

- **서버 정리(17:20 KST)**: 수집 서버 디스크 여유가 3.82GiB였다(시작 기준 3GiB). 7일 지난 실행 28개에서 VC `collected.sqlite`·`companies/`와 LinkedIn `raw_*.json` 46개(11.60GiB)를 지웠고, 여유가 16.19GiB가 됐다. 상태·로그·요약 파일은 남겼다.
- **수집**: 17:49 KST에 수집 release `26e0303-collection-20261204b-86b8d8e87642`로 `collection-current`만 바꿨다. `deploy/run_collection.py`가 자원 확인 전에 정리하고, 7일 지난 실행의 위 큰 파일을 지운다. 실행 폴더는 지금처럼 30일 둔다. timer와 service는 바꾸지 않았고 코드는 commit하지 않았다. 수치, 서버 기록, 되돌리는 법은 workspace의 `data_sc/deploy/README.md`에 있다.
- **확인하지 않은 것**: 새 release로 도는 첫 예약 실행(12/5 00:00 직행)의 정리 결과.
- **Notion**: 「채용 공고 수집 — 직행·LinkedIn·VC 사이트」의 '수집 실행과 복구'에 저장 공간 대기와 실행 기록 보관 기간(큰 중간 파일 7일, 수동 복구는 7일 안)을 더하고 변경 이력을 남겼다.

## 2026-12-04 메일 현황 탭의 Resend 메일 기록 테이블 (운영 DB)

사용자가 "새 표를 만드는 DB 마이그레이션 … 너가 알아서해 승인함"으로 migration 적용을, "Resend 대시보드 Webhooks … 이것도 너가 알아서해 승인함"으로 Resend 웹후크에 `email.sent`를 켜는 것을 승인했다. 화면은 `/ops/gtm-plays?tab=7`(메일 현황)이다. 웹은 아직 배포하지 않았다.

- **운영 DB(웹 배포 전, 14:45 KST 무렵)**: `20261204150000_resend_email_events`를 Supabase migration으로 적용했다(이력 version `20261204054558 resend_email_events`, `lock_timeout` 3초). 새 테이블 `resend_email_events`(email_id·type 기본 키, `(type, occurred_at)` 인덱스, RLS 켬, `service_role`만)만 만들고 기존 객체는 바꾸지 않았다. 적용 뒤 칼럼·RLS·인덱스를 읽기 전용으로 확인했다.
- **Resend 웹후크**: 사용자의 컴퓨터가 꺼져 있어 대시보드를 열 수 없었다. 대신 메일 현황의 '지난 30일 채우기'가 처음 돌 때 서버가 Resend API로 `matchharper.com/api/internal/email/resend`로 가는 웹후크에 `email.sent`가 없으면 더한다(다른 이벤트와 주소는 그대로). 웹 배포 뒤 이 버튼을 처음 누를 때 켜진다.
- **되돌리기**: 테이블은 다른 곳에서 쓰지 않으므로 `drop table public.resend_email_events`로 지운다. 웹후크의 `email.sent`는 Resend 대시보드에서 끈다(웹이 배포돼 있지 않으면 지금 운영 코드는 이 이벤트를 받아도 무시한다).

## 2026-12-04 공고 요구 연차를 `seniority_level`에 저장 (수집 release와 운영 데이터)

사용자가 "파서를 수집기에도 넣어"로 수집기 변경과 일괄 반영을, "배포해"로 수집기 배포를 승인했다. 웹 배포 승인은 아니다.

- **운영 데이터(배포 전, 11:53~13:54 KST)**: data_sc `jobpostings/seniority_backfill.py`로 열린 외부 공고 38,172건의 `seniority_level`을 수집기와 같은 규칙으로 바꿨다. 계획한 38,195건 중 23건은 VC가 주 출처인 회사의 LinkedIn 공고라 바뀌지 않았다. 바꾼 행의 이전 값은 로컬 `data_sc/output/jobpostings/seniority_backfill/applied_*.jsonl`에 있다. 같은 날 `scripts/backfillRoleSummaries.ts --by-location`으로 열린 직행·VC 공고의 공고 요약을 위치에 맞는 언어 하나로 채웠다(~18:20 KST). 한국어 22,068건과 영어 62,303건이 비어 있었고, 끝난 뒤 대상 122,927건이 모두 그 언어의 요약을 가졌다. 이 요약은 로컬 프롬프트(연차 절 포함)로 만들었다. 채우는 동안 두 가지가 막았다. 이 Mac의 연결이 끊기면 남은 묶음이 한꺼번에 실패해서, 스크립트가 기다렸다가 다시 하도록 고쳤다. 또 공고 본문을 자르는 코드가 이모지를 반으로 잘라 모델 API가 그 묶음 10건을 400으로 거절했다. 이 문제는 `jobPostingFullJdScoring.ts`가 기존 `safeSlice`를 쓰도록 로컬에서 고쳤고, 같은 입력을 쓰는 운영 적합성 평가에도 해당하지만 배포하지 않았다.
- **수집**: 14:07 KST에 수집 release `26e0303-collection-20261204-cf3a4478d05f`로 `collection-current`만 바꿨다. 새 `jobpostings/seniority_years.py`와 그 시험, LinkedIn·VC(두 곳)·직행 저장 코드 4개 파일이 바뀌었고 timer와 service는 바꾸지 않았다. 코드는 아직 commit하지 않았다. 서버 기록, 확인 범위, 되돌리는 법은 workspace의 `data_sc/deploy/README.md`에 있다.
- **웹·Worker**: 바꾸지 않았다. 공고 요약 프롬프트의 연차 절과 후보 줄의 연차 표시는 로컬 dev에만 있다.
- **확인하지 않은 것**: 새 release로 도는 첫 예약 실행(12/5 00:00 직행, 00:30 VC, 06:00 LinkedIn).
- **Notion**: 「채용 공고 수집 — 직행·LinkedIn·VC 사이트」에 '요구 연차 정리' 절과 변경 이력을 더했다.

## 2026-12-03 링크드인 공고 현황 탭 (운영 DB·웹)

사용자가 "완료되면 배포까지 진행하자"로 배포를, "모두 승인"으로 새 테이블 migration과 하루 두 번 도는 예약 작업을 승인했다. 화면은 `/ops/gtm-plays?tab=6`, 동기화 계약은 [linkedin-jobs-board-sync-ko.md](../scheduled/linkedin-jobs-board-sync-ko.md)다.

- **운영 DB(웹 배포 전, 18:40 KST 무렵)**: `20261203190000_ops_linkedin_job_board`를 Supabase migration으로 적용했다. 새 테이블 `ops_linkedin_job_board`(key + JSON, RLS 켬, `service_role`만)만 만들고 기존 객체는 바꾸지 않았다. 적용 뒤 anon 읽기 권한이 없음을 확인했다.
- **웹**: release PR #566(dev → main, #565·#564)을 머지해 운영이 `b3044f9b`에서 `03a9778a`로 바뀌었다. Vercel 운영 배포 `dpl_EkRRs4a1dPSZ2Mn5aibaZaaNGMm6`는 18:53 KST에 시작해 19:10 KST에 Ready가 됐다. 운영 도메인에서 탭을 연 확인은 사용자의 Chrome이 연결되지 않아 다음 동기화 때 한다.
- **첫 데이터(운영 데이터, 19:15 KST 무렵)**: Chrome이 연결되지 않아 동기화 API 대신 SQL로 넣었다. 12/3 16:05 KST에 Recruiter에서 읽은 열린 프로젝트 31개(칸 31/31)의 날짜별 조회·지원 클릭한 횟수와 공고 목록, `linkedin_job_snapshots`(9/28~11/19)의 누적 조회와 직함 기록, TL;DR을 넣었다. 프로젝트 행은 서버와 같은 병합 규칙(`sync.ts`)을 로컬에서 돌려 만들었고, Harper 숫자는 `harper.sql.ts`와 같은 SQL을 16:05 KST까지로 운영 DB에서 계산해 넣었다. 같은 이름의 다른 프로젝트가 섞여 직함이 날마다 오간 게시 5건은 직함 기록을 넣지 않았다. 과거에 닫힌 프로젝트는 넣지 않았다(다음 동기화부터 닫히는 것이 '닫힌 공고'로 쌓인다).
- **후속(#567)**: 링크드인에 보이는 이름을 공고 직함의 `… at {이름}`에서 읽고, 그 이름으로 실명/가린 이름을 나눈다. 역할이 익명으로 설정됐어도 직함이 회사 이름을 그대로 쓰면 실명이다. 첫 데이터는 이 규칙으로 넣었다.
- **예약 작업**: Claude 앱의 "링크드인 공고 현황 업데이트"가 매일 08:47·20:47 KST에 사용자의 Chrome에서 Recruiter를 읽어 `linkedinBoard.sync`로 보낸다. LinkedIn에서는 읽기만 한다.
- **되돌리기**: 웹은 Vercel에서 `b3044f9b` 배포로 되돌린다. 테이블은 다른 곳에서 쓰지 않으므로 그대로 두거나 `drop table public.ops_linkedin_job_board`로 지운다.
- **Notion**: 「GTM plays (Ops /ops/gtm-plays)」에 탭 6을 더했다.

## 2026-12-03 origin 작업이 대화를 1분마다 깨우던 고리 제거 · 이미지 스트림 400 (운영 DB·웹)

사용자가 "지금 멈추고 원인도 고쳐"로 멈춤을, "전부 배포까지 하자"로 배포와 migration 적용을 승인했다. 원인과 수정은 [harness](../career-agent-harness-ko.md)의 12/3 기록과 #559에 있다. 관련 사건은 harper_incidents #137이다.

- **멈춤(운영 데이터, 14:55:41 KST)**: 11/30부터 1분마다 대화를 깨우던 origin 작업 6개(`245280e8`, `6c3b333d`, `7bfeb4e6`, `87b77961`, `8a783f52`, `dc4db396`, 대화 5개)를 `ready`에서 `waiting`으로 바꾸고 revision을 1 올렸다. 15:04에 다시 보니 그 뒤 `work_update` 사건은 0건이고, 운영 전체에 `ready`·`running`인 origin 작업도 0건이었다.
- **운영 DB(15:22 KST)**: `20261203160000_career_drop_origin_work_recovery`를 psql 한 transaction에서 적용하고(잠금 대기 5초), 같은 transaction에서 `schema_migrations`에 파일 version으로 기록했다. 적용 전 트리거 `career_recover_origin_work`는 켜져 있었고, 함수 `career_recover_origin_work_v1`의 공백 정규화 md5는 `0c52e0cd…`였다. 적용 뒤 둘 다 없다. 운영 웹 코드는 이 트리거를 쓰지 않아 웹보다 먼저 적용했다.
- **웹**: release PR #563(dev → main)을 머지해 운영이 `b3c82e1b`에서 `b3044f9b`로 바뀌었다. Vercel 운영 배포 `dpl_3a1HyqZ8UJhfcsrDZdw3hPFJNoYS`는 15:27 KST에 시작해 15:40 KST에 Ready가 됐다. 담긴 PR은 다음과 같다.
  - #559: 트리거 삭제 migration, Harper 런타임에 보내던 wait·finish 안내 삭제, PGlite 재현 테스트
  - #560: 사진이 붙은 메시지의 Anthropic 스트림 요청이 400으로 실패하던 문제
  - #561: 뒤에서 하는 일 탭에서 끝나거나 중단한 작업을 '끝난 작업' 목록 하나로 접음
  - #562: `/ops/update-metrics`에 '랜딩→온보딩 완료' 줄 추가, '랜딩 전환율'을 '랜딩→가입'으로 바꿈
  - #558: 앞 배포의 운영 적용 기록
- **Worker**: 바뀐 것이 없어 반영하지 않았다(`main` `78d77e0` 그대로).
- **남은 한계**: Harper 런타임에서는 origin 작업을 닫을 수 없다. `replaces`로 고쳐진 예전 origin 작업은 `ready`로 목록에 남지만, 대화를 반복해서 깨우지는 않는다.
- **되돌리기**: 웹은 Vercel에서 `b3c82e1b` 배포로 되돌린다. 트리거는 `20261113155021`의 정의로 다시 만들 수 있지만, 그러면 `ready`인 origin 작업이 있는 대화가 다시 1분마다 돈다. Harper 런타임을 쓰는 동안에는 되살리지 않는다.
- **Notion**: 「Career Harper — 현재 가능한 기능과 한계」의 12/03 백그라운드 탭 설명에 '끝난 작업' 목록을 더했다. origin 작업 고리와 이미지 400은 버그 수정이고, 랜딩→온보딩 지표는 내부 운영 화면이라 Notion에 넣지 않았다.

## 2026-12-03 로컬 dev 정리 배포 · Career 기본 모델 Sonnet medium (웹·Worker·운영 DB)

사용자가 "로컬 전체 커밋해. 그리고 배포까지 가자"와 "전부 배포애 운영 DB에도"로 승인했다. 두 checkout의 미커밋·미푸시 변경을 모두 커밋해 내보냈다.

- **웹**: release PR #557(dev → main, #554·#555·#556)을 머지해 운영이 `3f019835`에서 `b3c82e1b`로 바뀌었다. Vercel 운영 배포 `dpl_8JphPH56FoLXNk6ou5xeJpyDxKC3`는 11:51 KST에 시작해 12:12 KST에 Ready가 됐다. 11/30~12/03 로컬 dev 작업(추천을 두세 단계로 줄이기, 브라우저 없이 공개 지원 양식 읽기 포함)과 Career 기본 대화 모델 변경이 함께 나갔다.
- **Career 기본 모델**: GPT에서 Claude Sonnet 5.5(effort medium)로 바꿨다. `NEXT_PUBLIC_CAREER_TEXT_CHAT_MODEL`이 비어 있으면 이 모델을 쓰고, 값을 바꾸면 다시 배포해야 반영된다. 위임 작업 모델(`gpt-6.1-terra-medium`)은 그대로다. Anthropic이 과부하면 GPT 6.1 terra로 넘긴다. 새 사용자 메시지는 요청할 때 모델을 기록하고, 폼 응답과 서버 이벤트는 그 대화에서 마지막으로 기록된 사용자 메시지의 모델을 따른다(`chatTurn.ts`, `conversationTextChatModel.server.ts`). 그래서 기존 대화는 그 사람이 다음 메시지를 보낼 때 Sonnet으로 바뀐다. 배포 뒤 8분 동안 새 사용자 메시지 5건은 모두 Sonnet으로 돌았고, 배포 전에 시작된 턴 7개와 폼 응답 4건은 `gpt-6.1-terra`로 돌았다(llm_logs). 캐싱 현황판(harper_incidents #49)의 Career 대화 기준이 바뀌므로, `[cache-chat]` 사건이 열리면 `의도한 변경`으로 답한다.
- **Worker**: PR #80을 머지한 `main` `78d77e0`으로 release를 만들어 Opportunity scheduler와 Slack agent worker를 옮겼다. Slack 답장은 스레드마다 동시에 처리한다. 다른 상시 서비스는 바뀐 것이 임베딩 `::halfvec` 캐스트뿐이라 이전 release에 두었다(12/02 halfvec migration 뒤로는 같은 동작). 서버 기록은 `/home/ec2-user/deployment-records/20261203/worker-78d77e0`에 있고, harper_incidents #1에 `배포 worker 78d77e0` 댓글을 남겼다.
- **운영 DB(웹 배포 뒤)**: 12:15 KST에 아래 3개를 psql로 파일마다 한 transaction에서 적용하고, 같은 transaction에서 `schema_migrations`에 파일 version으로 기록했다. 이전 웹은 새 실패 기록 결과(`deferred`, `recovered`)를 모르고, 새 웹은 새 객체가 없으면 이전 경로로 돌아가므로 웹을 먼저 냈다.
  - `20261130072855_career_invocation_failure_and_model_history`: 모델이 읽는 대화 기록을 view `career_model_messages`(화면용 실행 이벤트를 뺀 payload)에서 읽는다. 실행 실패 기록은 시도 시각을 받아 `deferred`·`recovered`를 돌려준다. 이전 4인자 호출은 5인자 함수로 넘기는 wrapper로 남겼다.
  - `20261130160000_career_chat_roundtrips`: 대화 입력 받기·가져가기·답장 저장을 각각 한 번에 하는 함수 3개(`admit_career_chat_input`, `claim_career_chat_inputs`, `commit_career_chat_reply`).
  - `20261201120000_career_memory_review_person_days`: 밤 돌아보기는 그 사람이 메시지를 보냈거나 기회에 반응한 날에만 돈다. Harper만 메시지를 보낸 날은 돌지 않는다. 파일의 `begin;`·`commit;` 줄만 빼고 적용했다. 같은 version을 쓰는 `20261201120000_career_email_unsubscribe.sql`을 나중에 기록하면 version이 겹친다.
- **인덱스 삭제**: 12:16 KST에 `llm_logs_user_key_created_idx`(96MB)를 `DROP INDEX CONCURRENTLY`로 지우고 `20261130140000`으로 기록했다. 마지막으로 읽힌 때는 11:04 KST이고, 이전 배포의 /ops 업데이트 지표가 읽었다. 새 배포에는 이 식으로 읽는 코드가 없다.
- **적용 전 확인**: 바꾼 함수 4개의 운영 본문 md5가 저장소의 직전 정의와 같았다(`read_career_chat_inputs` 20261111095048, `read_career_inbox` 20261106075716, `claim_career_agent_turn` 20261029163255, `record_career_invocation_failure` 20261126230000). `enqueue_career_memory_reviews`는 20261125200000 정의였다. 새 함수가 부르는 함수는 모두 운영에 있었다.
- **적용 뒤 확인**: 함수 본문 md5가 모두 파일과 같고, 실행 권한은 `service_role`에만 있다. view는 `security_invoker`이고 `service_role`만 읽는다. 적용 뒤 4분 동안 대화 답장 20건이 저장됐고 그 사이 들어온 사용자 메시지 1건에도 답했다. 실패 기록이 남은 실행 요청, 실패한 턴과 실행은 없었다. 배포 뒤 Vercel 오류는 전부터 있던 묶음(브라우저 세션 없음, 진행 중인 답장 있음)뿐이다.
- **되돌리기**: 웹을 먼저 되돌린다. 4인자 `record_career_invocation_failure`를 `20261126230000` 정의로 다시 만든 뒤 5인자 함수를 지운다. 나머지 세 함수는 위 직전 migration 정의로 다시 만들고, 새 함수 3개와 view `career_model_messages`를 지운다. `enqueue_career_memory_reviews`는 `20261125200000` 정의로 다시 만든다. 인덱스는 `20261121120000`의 `CREATE INDEX`를 `CONCURRENTLY`로 실행한다.
- **업데이트 지표**: `OPS_TRACKED_CHANGES`의 '추천 소요시간 줄이기'와 '지원 소요시간 줄이기' 배포일을 2026-12-03으로 채웠다. 이 기록과 함께 dev에 들어가 다음 배포에 나간다.
- **Notion**: 「Career Harper — 현재 가능한 기능과 한계」, 「추천 방식」, 「Slack Harper」, 「후보자 수락부터 회사 미팅까지」, 「회사 제품 종합」, 「회사 Workspace」를 이번 배포 기준으로 고쳤다(기본 모델, 두세 단계 추천, 새 지원 흐름, 확인 없이 실행하는 회사 결정, 소개 메일 모양, /org 이메일 코드 로그인, 활동한 날만 도는 밤 돌아보기 등). 「추천 방식」의 예약 점검 모델(GPT-6 Luna)과 Career 페이지(Haiku 5.5)가 서로 다른 것은 이번 배포와 무관해 그대로 두었다.

## 2026-12-03 매칭 안 된 회사는 넣은 사람만 본다 · 회사 참조 인덱스 (운영 DB)

사용자가 "Apply to production DB"로 승인해, 로컬 정본 `supabase/migrations/20261203030000_career_unmatched_company_private.sql`을 운영 DB에 적용했다(version `20261203030000`, psql 한 transaction, 같은 transaction에서 `schema_migrations`에 기록). 웹·수집기 코드는 아직 배포하지 않았다.

- **먼저 한 것**: `private_to_talent_id` 칼럼은 잠금 대기 3초로 다섯 번째에 추가됐다. `career_company_domain_key_v1`와 두 인덱스(`company_workspace_private_to_talent_idx`, `company_workspace_homepage_domain_idx`)는 `CONCURRENTLY`로 먼저 만들었다. 나머지 파일 전체는 한 번에 적용됐다.
- **확인**: 되돌린 transaction에서 `careers.upstage.ai`가 기존 Upstage를 찾고, 없는 회사 이름은 넣은 사람만 보는 줄 하나를 만들었다. 적용 뒤 `private_to_talent_id`가 있는 줄은 0개다.
- **배포 전까지**: 운영 웹은 옛 경로(주소 등록 insert, 공고 RPC의 workspace 생성, `career_write_company_datum_v1`)를 그대로 써서 공유 줄을 만든다. 이번 함수들은 옛 코드와 함께 돌아도 된다. 바뀐 공유 함수(`career_company_workspace_public_v1`, `career_company_home_v1`, `career_resolve_public_company_v1`, `career_company_blocked_v1`, `career_search_companies_v1`, `career_company_coflow_v1`, `role_search_row_eligible`, `role_search_fill`)는 비공개 줄이 없는 동안 결과가 같고, 주소 해석만 같은 도메인으로도 찾는다.
- **되돌리기**: 웹을 먼저 되돌린 뒤, 바꾼 공유 함수를 이전 migration(`20261117160000`, `20261118110000`, `20261118120000`, `20261117190000`, `20261130190000`)의 정의로 다시 만들고, 새 함수 5개와 트리거 `company_workspace_sync_role_search`를 지운다. 칼럼은 남겨도 된다.
- **함께 적용**: `20261203020000_company_workspace_reference_indexes.sql`의 인덱스 4개를 `CONCURRENTLY`로 만들었다(`schema_migrations`에는 기록하지 않음). 첫 시도에서 큰 테이블 인덱스 연결이 끊겨 나머지를 하나씩 다시 만들었다.

## 2026-12-02 가입을 마치지 않은 사람에게 기본 실행 두 번 (운영 DB)

**수정(21:18 KST, version `20261202121822`, 정본 `supabase/migrations/20261202211500_career_signup_second_run_stays_current.sql`).** 처음 적용한 버전은 두 번째 실행을 만들자마자 예약을 멈추면서 `directive_revision`을 올렸다. 실행은 시작할 때 자기 예약의 `directive_revision`이 만들 때와 같은지 확인하므로(`assertCareerSourceEventsCurrent`), 첫 두 번째 실행(21:09 KST, run `8bc560c7`)이 14초 만에 취소됐고 메일은 가지 않았다. 적용 전 3일 동안 같은 대상의 실행 356건은 모두 완료됐다. 고친 버전은 두 번째 실행을 만들 때 예약을 건드리지 않고, 다음 예정 시각에 실행 없이 멈춘다. 운영 `enqueue_career_processing` 본문 md5가 수정 파일과 같다(`2deb77ea…`). 취소된 그 한 명의 예약은 다시 켜서 원래 시각(12/05 21:09 KST)에 두 번째 실행이 돈다. 테스트에 '두 번째 실행의 예약이 만든 때와 같은가'를 넣었고, 실제 확인 함수로 첫 버전은 거절되고 수정 버전은 통과하는 것을 PGlite에서 확인했다.

사용자가 "응, 적용해"로 승인해, 로컬 정본 `supabase/migrations/20261202200000_career_signup_two_default_runs.sql`을 20:51 KST에 운영 DB에 적용했다(MCP `apply_migration`, version `20261202115137`). 파일의 `begin;`·`commit;` 줄만 빼고 같은 본문이다. 실행마다 몇 번째인지 알려 주는 웹 코드(`src/lib/career/background/prompt.ts`의 `formatSignupContact`)는 배포하지 않았다. 그래서 운영 실행 입력에는 아직 그 문장이 없고, 횟수와 멈춤은 DB가 정한다.

- **바뀐 동작**: 가입 완료 표시가 없고 그 사람이 쓴 메시지(가입 영수증 포함, 답장 멈춤·온보딩 상태 행 제외)가 없는 사람에게 기본 실행(`career_check_in`)이 두 번만 돈다. 두 번째 실행 뒤 다음 예정 시각에 실행 없이 예약을 멈추고 `target_refs.signupContactsDone`을 남긴다(`enqueue_career_processing`, 아래 수정 뒤 기준). 그 사람의 메시지가 생기면 트리거 `resume_career_check_in_on_their_message`가 예약을 다시 켜고, 다음 실행은 그때부터 주기 뒤다. 가입을 마치면 하루 뒤 정기 실행이 된다(`ensure_career_check_in`, 멈춤 표시를 지움). 근거와 기준은 [harness 3.2](../career-agent-harness-ko.md) '가입 전에 생긴 예약'에 있다.
- **적용 전**: 운영 `ensure_career_check_in` 본문은 `20261201130000`과 같았다(공백 정규화 md5). 운영 `enqueue_career_processing`은 주석이 없을 뿐, 주석을 빼면 `20261125100000`과 같았다.
- **적용 뒤**: 두 함수 본문의 md5가 새 파일과 같다. 새 함수 `career_signup_contact_runs`는 `postgres`·`service_role`만 실행한다. 트리거 함수는 `security definer`다. Worker(`harper_worker`)는 메시지를 쓰지만 예약을 고칠 권한이 없어서, invoker로 두면 Worker의 메시지 저장이 실패한다(PGlite에서 확인). 기존 계정 정리로 예약 937개가 멈췄다(이미 두 번 돈 789개, 가입한 지 일주일이 넘은 148개). 일주일 안에 가입한 26명은 남은 횟수만큼 실행이 돈다.
- **적용 중 잠금**: 적용 트랜잭션은 18초 걸렸다. 그동안 `talent_messages`에 트리거를 붙이는 잠금 때문에 Worker(`harper_opportunity_worker`)의 실행 가져가기 조회 6건이 `lock timeout`으로 취소됐다(20:51:49~56 KST). 몇 초마다 다시 도는 조회라 다음 조회에서 실행을 가져갔다(적용 뒤 3분 안에 3건 시작). 로그에 메시지 저장 실패는 없다. 다음에 자주 쓰는 표에 트리거를 붙일 때는 큰 `update`와 트랜잭션을 나눈다.
- **되돌리기**: `enqueue_career_processing`은 `20261125100000`, `ensure_career_check_in`은 `20261201130000`의 정의로 다시 만들고, 트리거 `resume_career_check_in_on_their_message`와 함수 `resume_career_check_in_on_their_message`·`career_signup_contact_runs`를 지운다. 멈춘 예약은 `target_refs->>'signupContactsDone'='true' and status='paused'`인 행을 `status='active'`로 되돌리고 표시를 지우면 된다. 다음 실행 시각은 바꾸지 않았으므로, 시각이 지난 행은 되살리자마자 돈다.
- **Notion**: 「Career Harper — 현재 가능한 기능과 한계」에 '이번 배포에서 달라진 점 · 2026-12-02 · 가입을 마치지 않은 사람에게 가는 메일' 절, '가입 정보 입력 순서'의 가입 미완료 설명, 변경 이력 한 줄을 넣었다.
- **확인할 것**: 고친 뒤 첫 두 번째 실행은 23:19 KST 예정이다. 그 실행이 완료되는지(취소되지 않는지)와, 그다음 예정 시각에 예약이 실행 없이 멈추는지 본다.

## 2026-12-02 회사 사실 함수 v2 추가 (운영 DB)

사용자가 "운영 DB에 추가해"로 승인해, 로컬 정본 `supabase/migrations/20261202150000_career_company_facts_v2.sql`을 운영 DB에 적용했다(version `20261202091303`). 새 함수를 더한 것이고, 운영 웹이 부르는 `career_company_facts_v1`은 그대로라 운영 동작은 바뀌지 않았다. v2를 부르는 웹 코드(`companies/discovery.ts`)는 아직 로컬에만 있다.

- v2는 설립 연도·위치·규모 범위와 `role_search`에서 읽은 열린 공고 수·최신 게시일·가까운 제목 3개만 준다. 최근 합류자 출신·리더·경력 기록 인원·학교/전 직장 겹침은 없다.
- 권한은 v1과 같다(`service_role`만 실행). 적용 뒤 회사 40곳으로 불러 38곳의 사실이 왔다(내부 회사 제외).
- 적용 전 쓰기 없이 잰 시간(회사 260곳, 40곳씩): 캐시가 식었을 때 가장 느린 묶음이 v1 6.4초, v2 0.26초.
- 되돌릴 때는 `drop function public.career_company_facts_v2(uuid[], vector)`. 그 전에 v2를 부르는 웹 코드가 배포됐다면 그 코드를 먼저 되돌린다.

## 2026-12-02 체크포인트 복구가 체크포인트 있는 대화만 열기 (운영 DB)

사용자가 "운영에 적용해"로 승인해, 로컬 정본 `supabase/migrations/20261202130000_career_checkpoint_recovery_index.sql`을 18:10~18:11 KST에 운영 DB에 직접 반영했다. MCP로 부분 인덱스 `talent_agent_runtime_has_checkpoint_idx`(16kB, valid)를 `CONCURRENTLY`로 먼저 만들고, `claim_career_agent_checkpoint_recovery`를 같은 식의 조건 한 줄을 더한 정의로 바꿨다. 실행 권한(`postgres`, `service_role`)은 그대로다. 웹 코드는 바꾸지 않았다. `supabase_migrations.schema_migrations`에는 기록하지 않았으므로 이 파일을 다시 일괄 적용하지 않는다.

- 전: 1분마다 대화 6,588행의 `state`(압축 81MB, 대부분 `previous`)를 풀어 체크포인트 0~2개를 찾았다. 호출당 약 300MB, 평균 0.9초, 최대 31초였다.
- 후: 반영 뒤 실제 cron 호출 3회의 평균이 36ms·7.4MB였다. 안쪽 조회는 새 인덱스로 체크포인트가 있는 9행만 열었다.
- 되돌릴 때는 `20261108141000_career_execution_environment.sql`의 함수 정의를 다시 적용하고 인덱스를 지운다.

## 2026-12-02 복구 조회·조회 경로 인덱스 (운영 DB)

사용자가 "운영에 적용해"로 승인해, 로컬 정본 `supabase/migrations/20261202120000_polling_and_lookup_indexes.sql`을 17:45~18:00 KST에 운영 DB에 직접 반영했다. MCP로 문장마다 `CONCURRENTLY`로 실행했고, 첫 인덱스는 다른 연결의 `career_company_search` COPY 트랜잭션이 끝날 때까지 약 3분 기다렸다. 웹·Worker 코드는 바꾸지 않았다. `supabase_migrations.schema_migrations`에는 기록하지 않았으므로 이 파일을 다시 일괄 적용하지 않는다.

- 만듦(모두 `indisvalid`·`indisready` 확인): `documents_url_hash_idx`(16MB), `talent_messages_user_created_all_idx`(20MB), `talent_activity_events_talent_created_idx`(4.6MB), `landing_logs_local_id_idx`(4.3MB), `talent_opportunity_delivery_career_recovery_idx`, `opportunity_discovery_run_internal_eval_recovery_idx`, `opportunity_discovery_run_active_talent_idx`, `talent_opportunity_delivery_email_retry_idx`, `opportunity_discovery_run_delivery_retry_pending_idx`, `company_first_search_runs_notice_due_idx`(나머지는 8~16kB).
- 지움: `career_internal_evaluation_recovery_idx`. 새 인덱스가 있어도 플래너가 이 인덱스를 골라 행마다 `coverage`를 풀었다.
- 반영 뒤 운영 `EXPLAIN (ANALYZE, BUFFERS)`: 문서 URL 조회 7페이지·1.9ms(전 약 1GB·0.9초), 대화 검색 인덱스 사용·11ms(전 930MB·3.8초), 메일 발송 복구 1페이지(전 410MB·1.8초), 내부 평가 복구 630페이지·23ms(전 28,598페이지·738ms), Worker 실행 수 세기 50페이지·0.5ms(전 약 1.4GB), 메일 재시도 대상 1페이지(전 약 70MB), 회사 검색 결과 알림 5페이지(전 약 95MB), 활동 기록 12페이지.
- 되돌릴 때는 새 인덱스를 지우고 `career_internal_evaluation_recovery_idx`를 다시 만든다.
## 2026-12-02 GTM #5 최신 글 다음 페이지 읽기 고침 (#542 → #543, #544 → #545, #546 → #548, #551 → #553) — 웹

사용자 요청("배포하고 원인확인되면 후속 수정 까지 배포하는거로 할수있어?")으로 원인 확인용 기록, 수정 두 개, 실패 문구 기록을 차례로 `dev`에 머지하고 운영에 배포했다. #548은 #547(보내는 메일함 여러 개)과, #553은 #552(한도는 메일함마다)와 함께 나갔다. 둘 다 다른 작업의 release PR이다. 운영 DB·Worker 변경은 없다.

- **원인**: #542(18:44 KST 운영)로 검색어마다 멈춘 이유(`signal_log.linkedin_fresh.yields[].pageStop`)를 남겼다. 18:47 회차 검색어 12개가 모두 `no_token`이었다. treg post search 답의 `pagination`에는 `totalElements`·`totalPages`(2~8)·`pageNumber`·`pageSize=50`만 있고 `paginationToken`이 없는데, 코드는 토큰이 있어야 다음 페이지를 읽었다.
- **바뀐 동작**
  - #544(19:21 KST 운영): `totalPages`가 다음 페이지가 있다고 하면 페이지 번호로 읽는다(토큰이 오면 같이 보낸다). treg가 같은 페이지를 다시 주면(이 검색어의 앞 페이지에서 받은 글이 절반 이상) `repeat`으로 멈추고, 겹친 글은 두 번 세지 않는다.
  - #546(20:31 KST 운영): 19:57 회차에서 한 페이지에 45~49개만 와도 `not_full`로 멈췄다(예: 'open to work cybersecurity engineer' 49개, totalPages=5, 새 글 26개). 50개 미만이면 마지막 페이지로 보는 조건은 `totalPages`가 없을 때만 쓴다.
  - #551(21:53 KST 운영): treg 검색이 실패하면 `pageStop`에 `failed · <문구>`를 남긴다. 뒤 페이지가 실패하면 `pages`에서 그 페이지를 뺀다. 20:57 회차에서 검색어 8개 중 6개가 첫 페이지부터 실패했는데(앞 회차들은 0개, 같은 시간 다른 treg 호출은 정상), 문구가 Vercel 로그에만 있어 원인을 보지 못했기 때문이다.
- **확인**
  - 22:07 KST 회차(`code_version = 3f01983566ff`)에서 'my next role data scientist'가 3페이지를 읽었다(글 109개, 새 글 82개, 남긴 사람 10명, 연락처 10명, `last_page(3)`). 페이지 번호로 요청해도 같은 페이지가 오지 않았다(`repeat` 없음, 3페이지 `previousElements=100`). 이 회차의 실패는 4개 중 0개였고 검색비는 $0.043였다.
  - 같은 회차의 검색어는 4개뿐이었다. 그중 하나는 `money_or_time`으로 1페이지에서 멈췄다(새 글 29개, totalPages=2). 회차 예산($0.3)은 남았으므로 틱 마감 시간에 걸린 것으로 보인다(확인 못 함).
  - 나머지는 대부분 `judged`로 멈췄다. 1시간마다 같은 검색어를 다시 돌리면 1페이지 글 대부분이 이미 판단한 글이기 때문이다(설계대로). 다만 이전 회차들도 1페이지만 읽었기 때문에, 반복되는 검색어의 2페이지 이후 글(최근 7일 안)은 읽히지 않고 남았다. 새 검색어는 깊게 읽는다.
  - 20:57 회차 실패 6개의 원인은 확인하지 못했다. 다시 나면 `pageStop`의 `failed · …`로 본다.
- **되돌리기**: #546, #544를 차례로 되돌린다(`dev`의 머지 커밋 `2cc6d3a3`, `5c9198d3`를 `-m 1`로 revert). #542·#551은 기록만 남기므로 둬도 된다.

## 2026-12-02 GTM #5 보내는 메일함 여러 개 · talentharper.com Gmail 발송 · 한도는 메일함마다 (#547 → #548, #549 → #550, #552 → #553) — 웹·운영 DB·운영 설정

사용자 요청("배포를 진행하자. 근데 오늘부터 키고 10개 부터 동작했으면 좋겟는데?", "오늘부터 10개를 보내고싶어", "한도는 계정별로 관리되었으면 좋겠는데? 옵스에서도 계정별로 한도를 나누어 표시하는게 맞는거같고", "너가 알아서 작업순서는 고민하고 진행해")으로 세 번 배포했다. Worker 변경은 없다.

- **배포**
  - [#547](https://github.com/matchharper/harper_beta/pull/547) 보내는 메일함 여러 개: `dev` 머지 커밋 `f0e8c041`, `dev → main` [#548](https://github.com/matchharper/harper_beta/pull/548)(머지 커밋 `7d8697ad`, 20:31 KST Ready). #546과 함께 나갔다.
  - [#549](https://github.com/matchharper/harper_beta/pull/549) 배포 뒤 고친 것: `dev` 머지 커밋 `cbb2ef75`, `dev → main` [#550](https://github.com/matchharper/harper_beta/pull/550)(머지 커밋 `d30ed576`, 21:10 KST Ready).
  - [#552](https://github.com/matchharper/harper_beta/pull/552) 한도는 메일함마다만: `dev` 머지 커밋 `0ed9038c`, 다른 스레드가 연 `dev → main` [#553](https://github.com/matchharper/harper_beta/pull/553)에 #551과 함께 넣어 머지했다(머지 커밋 `3f019835`, 21:53 KST Ready). 21:55 KST부터 run이 `code_version = 3f01983566ff`로 돌고 오류 줄은 없다.
- **운영 DB**: #548 전에(20:10 KST 무렵) migration `20261202140000_gtm_agent_senders`(`gtm_agent_settings.senders`, `sender_brakes` 칸)를 `apply_migration`으로 적용했다.
- **운영 설정**(사용자 승인 "오늘부터 10개"): 20:32 KST 설정 버전 25로 보내는 메일함 목록을 저장했다. ashley@matchharper.com(Resend, 하루 최대 150), ashley@talentharper.com(Gmail API, 켜짐, 하루 최대 10). `daily_mail_cap`은 160.
- **바뀐 동작**
  - 새 첫 메일은 켜진 메일함 중 오늘 가장 적게 보낸 곳에서 나가고, 후속 메일·회사 스레드의 다음 메일·Ashley 답장은 첫 메일을 보낸 메일함에서 나간다. talentharper.com 주소는 Gmail API(도메인 위임 서비스 계정 `GTM_TALENT_GMAIL_*`)로, 다른 주소는 Resend로 보낸다.
  - 메일함마다 반송·스팸 신고 멈춤을 따로 건다(메일함이 둘 이상일 때). 한 메일함이 거절되면 그 실행에서는 그 메일함만 쉰다.
  - #552부터 목록이 있으면 '하루 메일 수' 상한이 없다. 메일함마다 하루 최대(후보·회사 메일 합계)만 보고, 한 메일함이 꺼지면 그 메일함 몫만 빠진다. 설정의 '하루 메일 수' 칸을 없애고, /ops 수치 · 후보에 '메일함별 오늘'과 '계정별' 줄을 넣었다.
- **확인**
  - talentharper.com이 20:36~20:51 KST에 10통을 Gmail로 보냈다(목표 10통). 같은 날 matchharper.com은 150통. 21:1x KST까지 talentharper.com 반송·스팸 신고 0.
  - Gmail은 보낸 메일의 Message-ID를 자기 것으로 바꾼다. 10통 모두 Gmail 쪽 Message-ID를 다시 읽어 저장했고, 보낸편지함 메일을 사람 답장으로 잘못 읽은 경우는 없었다. 응답이 끊긴 메일을 다시 보내기 전 찾기는 우리 Message-ID로는 안 되므로 #549에서 `X-Harper-Agent-Mail` 값으로 바꿨고, 에이전트가 기록한 Gmail id는 사람 답장으로 보지 않게 한 겹 더 막았다.
  - #548 뒤 매 틱 run 오류 "보내기 · 메일함별 멈춤을 확인하지 못했어요 · Invalid time value"가 났다. postgres.js가 `timestamptz[]` 파라미터의 `"-infinity"`를 JS Date로 바꾸다 실패한 것이다. 그동안 메일함별 브레이크와 /ops 메일함 표('보내는 방법·오늘·최근 7일')가 돌지 않았다(발송은 정상). #549로 고쳤고, 21:15 KST부터 run이 `code_version = d30ed57658c2`로 돌며 오류 줄이 사라졌다. 같은 쿼리를 운영 DB에서 돌려 최근 7일 matchharper 497통·반송 3, talentharper 10통·0을 확인했다.
  - harper_incidents README는 이 작업 환경에서 저장소를 붙이지 못해 읽지 못했다.
- **되돌리기**
  - talentharper.com만 멈추려면 /ops #5 설정 '보내는 메일함'에서 끄고 저장한다(답장은 계속 읽고 Ashley가 답한다).
  - 코드: #552(`dev` 머지 `0ed9038c`), #549(`cbb2ef75`), #547(`f0e8c041`)을 그 순서로 `-m 1` revert. migration 칸은 남겨 둬도 목록이 비면 예전처럼 보낸다.
- **다른 스레드에 알릴 것**: 하루 메일 수 150 → 600 계획은 이제 메일함별 하루 최대로 해야 한다(목록이 있으면 하루 메일 수는 보지 않는다). `dailyMailCap`의 zod·DB 상한은 500이다.

## 2026-12-02 GTM #5 최신 글 다음 페이지 멈춤 조건 (#539 → #540) — 웹

사용자 요청("진행해")으로 [#539](https://github.com/matchharper/harper_beta/pull/539)를 `dev`에 머지하고(머지 커밋 `359958a1`) `dev → main` [#540](https://github.com/matchharper/harper_beta/pull/540)(머지 커밋 `45ee3d73`, 17:27 KST Ready)로 운영에 배포했다. 같이 나간 것은 문서 PR #538뿐이다. 운영 DB·Worker 변경은 없다.

- **바뀐 동작**: 링크드인 최신 글 검색어가 다음 페이지를 읽는 조건이 "첫 페이지에 전에 본 글이 하나도 없을 때"에서 "전에 판단한 글(지난 회차·지난 날)이 그 페이지의 절반 미만일 때"로 바뀌었다(`freshPostsGoOn`). 같은 회차 안의 중복은 세지 않는다. 계기는 #537 배포 뒤 첫 회차(16:37)에서 검색어 12개 모두 첫 페이지에서 멈춘 것이다(예: 'my next role AI engineer' 50개 중 6개가 같은 회차의 다른 검색어와 겹침).
- **확인**: 미리보기·운영 빌드 성공. 17:27 KST부터 run이 `code_version = 45ee3d73a864`로 돌았다. 그런데 17:47 회차(검색어 10개)에서도 다음 페이지를 읽은 검색어가 없었다. 전에 판단한 글이 절반 미만인 검색어(예: 'my next role product designer' 49개 중 2개, 'open to work product manager' 42개 중 0개)도 멈췄으므로, 멈춤 조건이 아니라 다음 페이지 정보(treg 답의 `pagination.paginationToken`)가 오지 않거나 페이지가 꽉 차지 않은 것으로 보인다. treg 답의 모양을 이 작업 환경에서 볼 수 없어 확인하지 못했다. 다음 작업에서 멈춘 이유를 검색 기록에 남겨 확인한다.
- **함께 정리한 것**: '맞는 공고 없음' LinkedIn 사람 다시 넣기 SQL(`scripts/gtm-agent/requeue-no-fit-linkedin-2026-12-02.sql`)은 적용하지 않았다. 대상은 17:4x KST 기준 24명뿐이었고(그중 18명은 14:45에 옛 규칙으로 다시 처리돼 다시 '맞는 공고 없음'), 14:45에 다시 넣은 LinkedIn 사람 270명 중 239명은 아직 처리 전이라 새 규칙으로 처리된다. 운영 DB 일괄 수정이 작업 도구에서 막혀 사용자에게 넘겼다. `no-fit-replay.ts`·`fresh-post-volume.ts`는 treg 키가 사용자 맥의 `.env.local`에도 없고 작업 환경의 네트워크가 npm·treg·OpenAI를 막아 돌리지 못했다. 대신 운영의 1시간 회차 기록으로 잰다.
- **되돌리기**: #539를 되돌린다(`dev`의 머지 커밋 `359958a1`을 `-m 1`로 revert).

## 2026-12-02 GTM #5 LinkedIn 구직 글 메일 늘리기 (#534 → #537) — 웹·운영 설정

사용자 요청("제안대로 진행하자 일단. 배포까지 알아서 해")으로 [#534](https://github.com/matchharper/harper_beta/pull/534)를 `dev`에 머지하고(머지 커밋 `d8245f5d`) `dev → main` [#537](https://github.com/matchharper/harper_beta/pull/537)(머지 커밋 `2c6a6896`, 16:31 KST Ready)로 Vercel 운영에 배포했다. 같이 나간 것은 문서 PR #536뿐이다. 운영 DB 스키마 변경과 Worker 변경은 없다.

- **바뀐 동작**
  - 링크드인 최신 글(treg)은 하루 한 번이 아니라 1시간마다 다시 돌고, 검색 한 번에 페이지(50개)를 다 읽는다. 보내지 않는 날(주말)에도 돌고, 회차는 사람 처리가 끝나길 기다리지 않고 그 옆에서 돈다. 하루 검색 총액은 $2.4 → $6, 그중 50% 이상은 이 검색 몫이다(`budget.ts` `withStreamFloor`).
  - 검색어 하나가 페이지를 모두 처음 보면 다음 페이지를 읽는다(최대 4페이지). 계획에는 넓은 검색어도 된다는 사실을 준다.
  - 검색으로 찾은 사람(지원자·구매 DB·공고 페이지 요청 제외)은 공고를 고르기 전에 treg로 LinkedIn 프로필을 읽고(약 $0.001), 위치가 없으면 판정이 단서로 추론해 "(inferred: …)"로 적는다.
  - 채점의 '애매'에 doubt(facts/fit)를 단다. '잘 맞음'이 없으면 facts 애매 공고로 메일을 쓴다. /ops #5 설정 '메일에 넣는 공고' 스위치(`signals.mailFactsUnsure`, 기본 켜짐)로 끈다.
  - 일하기 틱은 사람을 6명씩 나란히, 틱당 최대 12명 처리한다(전에는 한 명씩 3명).
- **운영 설정**(사용자 승인, 16:2x KST): 구매 DB 채널 하루 최대 50 → 20(설정 버전 24). 지원자 채널 하루 최대 40도 넣었지만, 기본 채널이라 코드가 읽지 않아(`hasDailyMax`) 바로 원래대로(제한 없음) 되돌렸다.
- **확인**
  - 미리보기 빌드가 처음 두 번 실패했다. 원인은 테스트의 BigInt 리터럴(빌드 대상 ES2017, TS2737)이었고, 고친 뒤 미리보기·운영 빌드가 성공했다. 로컬 부분 타입 검사를 ES2020으로 돌려 놓쳤다. 다음부터는 저장소 tsconfig의 `target`(ES2017)으로 검사한다.
  - GTM 테스트 421개 중 407개 통과. 실패 14개는 이 작업 환경에서 모듈을 못 불러오는 파일로 `dev`와 같다.
  - 16:32 KST부터 run이 `code_version = 2c6a689639aa`로 돌았다. 16:37 일하기 틱에서 최신 글 회차가 사람 처리 옆에서 시작해(lease 7초 뒤) 검색어 12개로 새 사람 100명(구직자 50, 돕는 쪽 50)을 남겼고 검색비는 $0.08였다. 고르기 전 프로필 읽기와 '정보 부족 애매' 메일 쓰기가 기록됐다.
  - 이 회차에서 다음 페이지를 읽은 검색어는 없었다. 같은 회차의 다른 검색어가 이미 본 글이 첫 페이지에 섞이면 멈추게 짰기 때문이다(`freshPostsGoOn`의 seenOnPage). 고칠지는 다음 작업에서 정한다.
- **배포 뒤 할 일(사용자)**: `scripts/gtm-agent/no-fit-replay.ts`로 '맞는 공고 없음' 사람을 다시 골라 보기, `scripts/gtm-agent/requeue-no-fit-linkedin-2026-12-02.sql`(미리 보기 → 실행), `scripts/gtm-agent/fresh-post-volume.ts`로 검색어별 하루 글 양 재기.
- **확인할 것**: '정보 부족 애매' 메일(타임라인 줄 "'잘 맞음'이 없어 …")의 클릭·가입·신고를 다른 메일과 비교, 틱이 300초를 넘겨 끊긴 알림, 지원자·구매 DB 메일 만료 수, 주말 최신 글 회차의 비용.
- **되돌리기**: #534를 되돌린다(`dev`의 머지 커밋 `d8245f5d`를 `-m 1`로 revert). '정보 부족 애매'만 끄려면 /ops 스위치를 끈다. 구매 DB 하루 최대는 /ops에서 50으로 돌린다.
- Notion「GTM 플레이 — Ops 화면 사용법과 기준」을 고쳤다.

## 2026-12-02 Career 번역: 이름 없던 넘기기 이유·바뀐 원문·빠진 키, 번역 DB 맞추기 (#533 → #535) — 웹·번역 DB

사용자가 `pnpm translation:sync`를 맡겼고("너가 알아서 진행할래?"), 이어서 "배포해"로 [#533](https://github.com/matchharper/harper_beta/pull/533)을 `dev`에 머지했다(머지 커밋 `713f857c`). 그다음 `dev → main` [#535](https://github.com/matchharper/harper_beta/pull/535)(머지 커밋 `52964923`, 15:46 KST Ready)로 Vercel 운영에 배포했다. 같이 나간 것은 문서 PR #531·#532뿐이다. Worker 변경은 없다.

- **바뀐 동작(영어 화면)**
  - 기회를 넘길 때 고르는 이유 두 개("회사 수준이 기대에 못 미쳐요", "연봉·처우가 기대보다 낮아 보여요")가 `t("new")`라 영어 화면에도 한국어로 보였다. 키 이름(`career.common.opportunity_type_meta.reason_company_level`·`reason_pay_below_expectations`)과 영어를 붙였다.
  - 코드 원문만 바뀌고 사전은 옛 문구였던 7개 키의 한국어를 고치고 영어를 새로 썼다. 회사 카드 라벨 "Company pick" → "Company", 주 버튼 "Reach out" → "Find a way to join", 회사 설명, 버튼이 보내는 메시지가 해당한다.
  - 사전에 없던 '비슷한 기회' 제목(`career.history.similar.title`)을 더했다.
  - 한국어 화면은 전에도 코드 원문을 보여 주어 바뀐 것이 없다.
- **번역 DB**(`translation_entries`, 사용자가 맡김, 15:0x KST): 위 10개 키의 ko(reviewed)·en(draft)을 upsert했다. 기존 값은 모두 `translation:sync:codex-direct`가 쓴 것이었다. 11/28 이후 배포에서 사전에만 넣고 DB 단계를 건너뛴 19개 키는 로컬 값으로 넣기만 했다(`on conflict do nothing`). `updated_by = translation:sync:claude-direct`, 58행이다. `translation:sync`는 코드에서 새로 생기거나 바뀐 키만 DB에 쓰므로 이 19개는 따로 넣어야 했다.
- **확인**
  - `translation:check-career`가 `t("new")` 두 개의 원문 충돌로 멈춰 있었는데 이제 끝까지 돈다.
  - 남은 실패 211개는 손대지 않았다: 개발용 미리보기 데이터 198개, 개발 환경 전용 화면 6개, 코드 안에서 한국어·영어를 이미 나눠 쓰는 GTM 초대 화면 7개.
  - 15:51 KST GTM run이 `code_version = 529649231b01`로 돌아 운영이 새 커밋을 쓰는 것을 확인했다.
- **되돌리기**: #533을 되돌린다(`dev`의 머지 커밋 `713f857c`를 `-m 1`로 revert). 번역 DB는 되돌리지 않아도 된다(운영 화면은 코드 사전을 읽는다).
- Notion: 바뀐 동작이 영어 문구뿐이라 고친 페이지가 없다.

## 2026-12-02 /ops/update-metrics 합친 배포도 그날 점선과 그 배포 설명으로 (#528 → #530) — 웹

사용자 요청("배포해")으로 [#528](https://github.com/matchharper/harper_beta/pull/528)을 `dev`에 머지하고(머지 커밋 `8846ed17`) `dev → main` [#530](https://github.com/matchharper/harper_beta/pull/530)(머지 커밋 `9edc73c4`, 14:48 KST Ready)로 Vercel 운영에 배포했다. 같이 나간 변경은 없다(#527은 먼저 운영에 나가 있었다). 운영 DB·Worker 변경은 없다.

- **계기**: 12/2(#523) Gmail 배포를 'Gmail 연결' 줄에 합쳤더니 12.2 점선이 없고, 11.20 점선 설명에 12/2 문장이 섞였으며, 접힌 줄의 전후 비교도 11.20 기준이었다(사용자: "오늘 날짜 기준으로 점선이 생겨야 하는 거 아님?"). 원인은 원칙 8(12/1)의 "합친 줄의 detail에 덧붙인다"와 줄 하나에 배포일 하나뿐인 구조였다.
- **바뀐 동작**
  - 합친 배포는 줄의 `later`(날짜·설명·PR, 필요하면 비교 지표·Talent 그래프)에 둔다. 그래프(그 줄, 대표 지표, `/ops/metrics` Talent 그래프)는 배포마다 점선을 긋고 그 배포의 설명만 보인다.
  - 접힌 줄은 배포일을 모두 보이고(예: 'Gmail 연결 11.20 · 12.2'), 배포 전후는 가장 최근 배포 기준, 줄 순서도 최근 배포 순이다.
  - 같은 문제였던 12/1 합친 줄 셋('가입 직후 첫 인사'는 비교 지표가 '24시간 안 추천'으로, '양식 미완료 메일', '메일 선택지 버튼')에도 12/1 점선과 설명이 생겼다.
  - 선이 4개인 줄의 4번째 선이 1번째와 같은 색이던 것을 고쳤다(선 색 5개).
  - `release.md`의 없는 이름(`OPS_UPDATE_RELEASES`)을 `OPS_TRACKED_CHANGES`·`later`로 고쳤다.
- **확인**: `updateMetrics.test.ts` 21개 통과, 미리보기·운영 빌드 성공. 14:55 KST GTM run이 `code_version = 9edc73c4fe02`로 돌아 운영이 새 커밋을 쓰는 것을 확인했다. 지표 값과 집계는 바뀌지 않아 `ops_metric_snapshots`는 지우지 않았다.
- **되돌리기**: #528을 되돌린다(`dev`의 머지 커밋 `8846ed17`를 `-m 1`로 revert).
- Notion: 이 화면은 Documents의 관리 페이지에 없어 고칠 페이지가 없다.

## 2026-12-02 첫 대화 Gmail 제안·첫 메시지 약속 고정·가입 공고 유실 (#523 → #525) — 웹

사용자 요청("배포까지 진행해")으로 [#523](https://github.com/matchharper/harper_beta/pull/523)을 `dev`에 머지하고(머지 커밋 `b435f079`) `dev → main` [#525](https://github.com/matchharper/harper_beta/pull/525)(머지 커밋 `8801b47a`, 13:24 KST Ready)로 Vercel 운영에 배포했다. 같이 나간 것은 문서 PR #524뿐이다. 운영 DB 변경과 Worker 변경은 없다. 모델 평가는 이 작업 환경에 앱 의존성·모델 키가 없어 돌리지 못했고, 사용자가 평가 없이 배포하고 운영에서 확인하기로 했다.

- **바뀐 동작**
  - 이른 웹 채팅 답장(사용자 턴 6번 이하, 가입 완료, Gmail 미연결)에 사실 한 줄이 들어간다(`gmailOffer.ts`): 가입 이메일이 Google 메일인지(`isGoogleMailAddress`), 이 대화에서 Gmail 카드를 이미 보여 줬는지. 첫 메시지·결과 메시지·연결 뒤 받은편지함 읽기처럼 실행이 보내는 메시지에는 들어가지 않는다.
  - first-conversation skill의 Gmail 문단: 사실을 보고, 그 사람 말에 답하는 메시지 중 공고 목록이 없는 첫 답장에서 한 번, 이유와 함께 묻는다. 한 번 본 뒤에는 그 사람이 물어볼 때나 메일이 필요한 일이 있을 때만 다시 꺼낸다. 옛 런타임(`conversationPlan.ts`)은 그대로다.
  - 채팅의 Gmail 카드는 상태를 읽은 뒤 Google 메일이 아니면 보이지 않는다(`gmailCardUnavailable`).
  - 첫 메시지 plan(`coverage.firstMessage.plan`)이 기록돼 있으면 이어 쓰기·다시 시도가 그 plan을 그대로 쓴다(`runStart.ts`). 전에는 첫 메시지를 쓰는 중 Harper가 직접 검색해 저장하면 plan이 `options`로 바뀌어 결과 메시지가 빠졌다.
  - 가입 양식 제출에 `officialJobSlug`가 없으면 가입 기록(`logs.career_signup_completed`)의 첫 페이지에서 공고를 읽는다. `/jobs/<slug>` 첫 페이지도 공고로 본다(`parseOfficialJobSignupLandingSlug`).
  - /ops/update-metrics 'Gmail 연결' 줄에 '말 건 사람 중 제안'과 '카드 본 뒤 24시간 안 연결'을 더했다(새 줄 대신 합침).
- **배포 전 기준**(12/1 22:47 배포 뒤 가입 21명, 12:36 KST): 6시간 안에 말을 건 사람 14명, 카드를 본 사람 1명(공고가 든 메시지 안), 연결 1명(카드 없이). 11/17~12/1 첫 카드 기준 24시간 안 연결은 '처음 답한 뒤 공고 없는 메시지' 149명 중 16%, '공고 있는 메시지' 92명 중 6.5%였다.
- **확인**
  - 단위 테스트: `runStart`(13), `postOnboardingContext`(17), `gmailOffer`(3), first-conversation skill(3), `updateMetrics`(19) 통과. 타입 검사는 Vercel 빌드로 확인했다.
  - 배포 뒤 GTM run이 `code_version = 8801b47a2d0b`로 돌아 운영이 새 커밋을 쓰는 것을 확인했다.
- **확인할 것**: 배포 뒤 가입자의 첫 대화에서 카드가 어느 메시지에 몇 번 나오는지, 그 답장이 사용자 말에 먼저 답하는지, Google 메일이 아닌 사람·연결한 사람에게 카드가 없는지, 결과 메시지가 빠진 첫 메시지가 없는지, 공고로 가입한 사람의 첫 메시지. 12/3 10:30 KST 점검에 넣는다.
- **되돌리기**: #523을 되돌린다(`dev`의 머지 커밋 `b435f079`를 `-m 1`로 revert). DB는 되돌릴 것이 없다.
- Notion「Career Harper — 현재 가능한 기능과 한계」를 고쳤다.

## 2026-12-02 GTM #5 주소 없는 지원자 treg 찾기·지원자 파일 주소 확인 (#527 → #529), 보류·맞는 공고 없음 2,167명 다시 처리 — 웹·운영 DB

사용자 요청("다시 해볼 만한 것 << 이것도 모두 진행해", "맞는 공고가 없던 일반 사람 852명 … 이것도 진행하자", DB 작업 "진행해")으로 [#527](https://github.com/matchharper/harper_beta/pull/527)을 `dev`에 머지했다(머지 커밋 `83e486f2`). 이어서 `dev → main` [#529](https://github.com/matchharper/harper_beta/pull/529)(머지 커밋 `da6102ce`, 14:23 KST Ready)로 운영에 배포했다. 같이 나간 것은 다른 세션의 문서 PR #526뿐이다.

- **바뀐 동작**
  - 보낼 주소가 없는 지원자(11/23 LinkedIn 내보내기, 회사 지원자 명단)도 맞는 공고가 있으면 treg 이메일 찾기를 한 번 한다(`vendorEmail.ts` `applicantVendorLookup`). 개인 메일만 찾고, 그 뒤 Exa는 돌리지 않는다. 회사 지원자 명단에 그 회사 공고를 내지 않는 규칙은 그대로다.
  - 지원자 파일이 준 주소(`email_source = import`)는 메일을 쓰기 전에 treg 메일함 확인(`treg.people.email.verify`, 1건 최대 $0.02)을 한 번 한다. 없는 메일함이면 `no_email`로 빼고, 확실하지 않거나 답이 없으면 전처럼 보낸다. 결과는 `email_lookup.check`에, 비용은 `gtm_agent_spend` source `treg_verify`에 남는다.
  - treg 안내 페이지에 이 도구의 요청 형식이 없어 `{ email }`로 보내고 `output.valid`·`status`를 읽는다. 형식이 다르면 타임라인에 '확인하지 못해 그대로 보내요 (상태코드)'가 남는다.
- **운영 DB**(사용자 승인, 14:45 KST 무렵): 2,167명을 `found`로 돌렸다. 이들이 속한 run 34개는 `queued`로 돌렸다. 사람마다 이벤트 "다시 처리 (12/2 Shaun 승인): …"를 남겼다.

  | 묶음 | 사람 | 이전 상태 | 함께 지운 것 |
  |---|---|---|---|
  | 11/23 LinkedIn 내보내기 보류분 (승현님 11/27 보류) | 614 | `skipped` | `skip_reason` |
  | 같은 파일, Exa로 못 찾음 | 124 | `excluded` (lookup_not_found 101, lookup_other_person 23) | `email_lookup` |
  | Wonderful 지원자 명단, 주소 없음 | 34 | `excluded` (no_email 32, lookup_not_found 2) | `email_lookup` |
  | Wonderful 공고만 맞던 사람 (11/19) | 23 | `skipped` | `skip_reason` |
  | 맞는 공고가 없던 지원자 | 520 | `no_fit` | — |
  | 맞는 공고가 없던 일반 사람 | 852 | `no_fit` | — |

  일반 사람 852명의 내역: 구매 DB 359, LinkedIn 구직 글 296, 구직 표시 프로필 135, 정리해고 62.

  보낼 차례였던 Wonderful 명단 15명(`approved`, 파일 주소)은 보내기 중에 상태를 바꾸면 같은 메일이 두 번 나갈 수 있어 이번에 바꾸지 않았다.
- **확인**
  - 14:27 KST에 운영 실행이 `code_version = da6102cedfcd`로 돌았다.
  - GTM 테스트 739개가 통과했다. 새로 넣은 것: 지원자 treg 대상·개인 메일만, 파일 주소 확인 대상·판정·비용·문구.
- **비용 추정**: 약 $50~60이다. 공고 다시 고르기 $0.005 × 2,167명, 구매 DB 행사 찾기 $0.022 × 359명, treg 찾기 $0.075 × 약 540명, 주소 확인 상한 $0.02 × 약 200명을 더했다. 하루 비용 한도 $100 안에서 며칠에 나뉜다.
- **처리 속도**
  - 써 둔 메일이 이틀치를 넘으면 새 사람 처리와 검색이 멈춘다(`QUEUE_DAYS`). 그래서 다 도는 데 며칠 걸리고, 그동안 하루 150통이 찰 수 있다.
  - LinkedIn 구직 글·정리해고 사람은 기다리는 사이 글이 30일을 넘으면 빠진다.
- **확인할 것**
  - 첫 지원자 treg 찾기 결과(찾은 비율, 1명 비용).
  - 첫 주소 확인 기록의 형식(`email_lookup.check.status`, `httpStatus`).
  - 다시 고른 사람 중 맞는 공고가 나온 비율과 발송·가입.
- **되돌리기**: 코드는 #527을 되돌린다(`dev`의 머지 커밋 `83e486f2`를 `-m 1`로 revert). 사람은 이벤트 "다시 처리 (12/2 Shaun 승인)"로 찾을 수 있지만, 이미 처리된 사람을 이전 상태로 되돌리지는 않는다.
- Notion「GTM 플레이 — Ops 화면 사용법과 기준」을 고쳤다.

## 2026-12-02 GTM #5 Hacker News 90일 읽기 (#521 → #522), 주소 못 찾은 78명 treg로 다시 찾기 — 웹·운영 DB

사용자 요청("그냥 모두 진행해", "1과 2는 배포까지 진행하고")으로 [#521](https://github.com/matchharper/harper_beta/pull/521)을 `dev`에 머지했다(머지 커밋 `2d64556a`). 이어서 `dev → main` [#522](https://github.com/matchharper/harper_beta/pull/522)(머지 커밋 `143e7fbc`, 13:00 KST Ready)로 Vercel 운영에 배포했다. 같이 나간 것은 문서 PR #519·#520뿐이다.

- **바뀐 동작**
  - HN 'Who wants to be hired?' 검색은 '최근 며칠 글'(30일) 대신 HN만의 90일 창으로 읽는다(`signals.hn.ts` `HN_MAX_AGE_DAYS`). 스레드는 최대 4개(12·11·10·9월)다. 설정의 '최근 며칠 글'이 90일보다 길면 설정을 따른다.
  - 오래된 글 제외 규칙(`stale_signal`)도 HN 사람만 90일이다(`signalMaxAgeDaysFor`). 다른 출처는 그대로다.
  - HN 검색은 기억(`readSignalMemory`)도 90일을 읽는다. 그래서 한 번 판단한 댓글은 다시 판단하지 않고, 9·10월 스레드는 배포 뒤 한 번만 판단한다(약 100~150통, 추정).
  - 판단 문구: 30일 안 댓글은 85점 이상, 더 오래된 스레드 댓글은 70~84점이다.
- **운영 DB**(사용자 승인 "아래를 진행하자", 12:18 KST): 12/1 treg 도입 전에 Exa로만 찾다 주소를 못 찾은 사람 78명을 다시 주소 찾기에 넣었다.
  - 대상: LinkedIn 구직 글·정리해고 회사·HN. 신호가 아직 30일 안이고 LinkedIn 프로필이 있는 사람이다.
  - 처리: `gtm_agent_people.status` `excluded` → `matched`, `exclude_reason`·`email_lookup`을 비우고 이벤트 "treg로 이메일 다시 찾기 (12/2 Shaun 승인)"를 남겼다. 이들이 속한 run 8개는 `queued`로 돌렸다.
  - 지원자 파일·구매 DB·구직 표시 프로필(12/1에 끔)과 신호가 30일 넘은 사람은 넣지 않았다.
- **확인**
  - 13:02 KST에 `work` cron이 run을 `code_version = 143e7fbce9c9`로 lease했다.
  - GTM 테스트 737개가 통과했다. 새로 넣은 것: HN 90일 창, 60일 된 HN 댓글은 남고 같은 날짜 LinkedIn 글은 `stale_signal`, 판단 문구.
  - 오늘(12/2) run의 HN 검색은 배포 전 00:30 KST에 이미 30일 창으로 돌았다. 그때 11월 스레드 645개 댓글은 모두 판단한 것이었고, 12월 스레드는 아직 없었다. 그래서 90일 읽기는 다음 run(12/3 0시 KST)에서 처음 돈다.
  - 78명은 13시 기준 6명이 처리됐다(treg로 찾음 5, 못 찾음 1). 나머지는 오래된 run부터 차례로 처리된다.
- **확인할 것**
  - 12/3 run의 HN 계획 기록에 12·11·10·9월 스레드와 'not judged before' 수가 나오는지, 그 판단 비용, 남은 사람과 첫 메일.
  - 78명의 결과(주소 찾음 → 발송, 또는 제외). 12/2 21:40 KST 보고에 넣는다.
- **되돌리기**: 코드는 #521을 되돌린다(`dev`의 머지 커밋 `2d64556a`를 `-m 1`로 revert). 78명은 되돌릴 것이 없다(찾지 못하면 다시 제외된다).
- Notion「GTM 플레이 — Ops 화면 사용법과 기준」을 고쳤다.

## 2026-12-01 가입 첫 메시지·첫 추천 분리·다음 날 메일·양식 밖 가입 완료·연결 대기 소식·종료 늘 알림 (#516 → #518) — 웹·운영 DB

사용자 요청("배포 진행하자")으로 [#516](https://github.com/matchharper/harper_beta/pull/516)을 `dev`에 머지하고(머지 커밋 `b4066239`) `dev → main` [#518](https://github.com/matchharper/harper_beta/pull/518)(머지 커밋 `f093ada2`, 22:27 KST 머지, 22:42 KST Ready)로 Vercel 운영에 배포했다. 바로 앞의 #517(22:26 KST Ready, 아래 항목)이 그전 `dev` 커밋을 모두 내보냈으므로 #518에 새로 담긴 변경은 #516뿐이다. Worker는 바꾸지 않았다. 관련 사건 matchharper/harper_incidents#105.

- **바뀐 동작**
  - 가입을 마치면 첫 메시지가 검색을 기다리지 않고 바로 간다(소개, 낸 자료에서 읽은 것, 지금 찾는 중이며 따로 보낸다는 안내, 질문 하나). 첫 검색은 그 뒤 돌고, 결과는 `career_first_recommendations` 실행이 따로 한 통으로 보낸다(한 사람에 한 번). 공고 없이 온 사람도 말을 걸지 않아도 첫날 추천을 받는다. Harper 연결 공고(1:1)로 가입한 사람은 첫 메시지가 그 공고를 다루고, 다른 한두 곳은 결과 메시지에 붙는다(사용자 결정 ①).
  - 기본 정기 실행의 첫 회가 가입 3일 뒤에서 하루 뒤로 당겨졌다. 그사이 메시지·메일·통화·기회 반응·양식 답으로 답한 사람은 건너뛰고(`runStart.ts`), 이후 회차는 기존 간격이다.
  - 가입 양식을 끝내지 않은 사람에게 가는 메일이 멈춘 단계(`talent_setting.onboarding_progress`)에 맞춰 간다. 메일·채팅 답장으로 이력서·LinkedIn·하는 일 몇 줄 중 하나를 보내면 양식과 같은 처리로 가입이 끝나고(`logs.career_onboarding_submitted`의 `meta_data.completedBy`), 그 답장에 추천부터 보낸다.
  - 후보가 수락한 연결 요청이 회사에 닿은 뒤 회사 결정이 없으면 한국 날짜 3일째·7일째에 일일 처리(`career_daily_sources.source_kind = 'introduction_waiting'`)로 Harper가 진행 소식을 전한다. 기다리는 동안 회사가 프로필을 열면 후보의 '내 활동'에 "회사가 프로필을 열어봤어요"가 뜬다(`talent_progress.kind = 'company_profile_viewed'`, 역할마다 한 번).
  - 회사 쪽 '후보에게 알리지 않음' 선택을 없앴다. 거절·종료는 사유 없이 늘 후보에게 알린다. 그전에 알리지 않음으로 끝난 59건은 그대로 둔다(사용자 결정 ②). 가입 완료 표시만 꺼진 옛 계정 1,643개도 그대로 두었다(사용자 결정 ③).
  - /ops/update-metrics: 11/30에 실수로 올라간 'Harper 재설계' 여섯 줄과 그 줄만 쓰던 지표 10개·쿼리 3개를 지웠다(사용자 요청). 이번 배포는 기존 줄에 합쳐서 본다: '가입 직후 첫 인사'에 '24시간 안 추천', '양식 미완료 메일'에 '답장으로 가입 완료'. 새 줄은 '연결 대기 소식'(소식 수·회사가 프로필 열어봄·소식 뒤 행동) 하나다.
- **운영 DB**(사용자가 적용을 맡김): migration `20261201130000_career_first_recs_and_intro_waiting`을 웹 배포 뒤 22:50 KST에 적용했다(기록 버전 `20261201135025`). 새 코드는 적용 전에도 동작하고 옛 코드는 `introduction_waiting`을 모르므로 웹을 먼저 냈다.
  - 적용 전(21:50 KST): 바꾸는 운영 함수 4개(`ensure_career_check_in`, `set_talent_progress_audiences_v1`, `collect_career_daily_sources`, `career_daily_source_current`)의 운영 본문과 이 파일을 줄 단위로 비교해, 달라진 줄이 의도한 줄뿐인 것을 확인했다.
  - 적용 뒤: 함수 5개(위 4개와 새 `career_introduction_waiting_v1`)의 운영 본문 md5가 파일과 같고, `talent_setting.onboarding_progress` 칼럼이 있고, 새 함수는 `service_role`만 실행할 수 있다.
- **확인**: 22:47 KST에 운영 실행이 `gtm_agent_runs.code_version = f093ada2aa15`로 돌았다. 바뀐 경로 테스트(runStart, events, recovery, first-conversation, preload, introductionWaiting, updateMetrics)는 통과했고, 새 지표 쿼리는 PostgreSQL 16 DB 테스트와 운영(약 2초)에서 확인했다. 실제 모델 평가는 하지 않았다(사용자 결정: 평가 없이 배포하고 실제 첫 가입자의 첫 메시지·결과 메시지를 운영에서 본다). `delivery.test.ts`는 작업 환경에 패키지가 없어 돌리지 못했다(이 변경은 `delivery.ts`를 바꾸지 않음).
  - 첫 실제 가입자 4명(23:20~23:37 KST, 12/2 00:15 KST 확인): 첫 메시지는 21~53초 안에, 결과 메시지는 그 뒤 3.5~5.7분 안에 갔고 실행 실패는 없었다. 결과 메시지는 자기소개·질문을 되풀이하지 않고 추천 2~4곳(회사 추천 포함)을 담았다. Harper 연결 공고로 온 1명은 첫 메시지가 그 공고를 다루고 결과 메시지에 다른 두 곳이 붙었다. 첫 메시지에 바로 답하며 대화를 이어 간 1명(팀원 계정)은 첫 메시지에 '찾는 대로 따로 보낸다'는 말이 없었고, 결과 실행은 첫 메시지 5분 뒤에 생겨(다른 사람은 4~5초 뒤) 그사이 대화에서 이미 보여 준 것을 빼고 두 곳을 더했다.
- **연결 대기 첫 묶음은 적용 직후 밤에 나갔다**(사용자 결정 ④: 이미 기다리던 연결에도 첫날 보냄). 적용과 함께 기다리던 소개 120건의 소식이 지난 날짜로 열려, 22:50~23:50 KST에 일일 처리가 80건을 처리했고 66명에게 메일이 갔다. 그날 이미 다른 연락을 받은 사람에게는 '그날 첫 실행이 함께 가져가 한 번의 연락으로 묶인다'가 맞지 않았다: 66명 중 33명은 같은 날(12/1 KST) 다른 Harper 연락을 이미 받았다. 남은 것을 12/2 0시(KST)로 미루는 운영 DB 쓰기는 권한에서 막혀 사용자에게 넘겼는데, 날짜가 바뀌며 남은 것은 다음 날 09:00 KST 뒤 일일 처리로 넘어가 미룰 필요가 없어졌다. 12/2 0시에는 수집이 그날 소식 30건을 새로 열고, 15일째가 된 것(5건)과 7일째로 넘어간 3일째 것(9건)을 설계대로 닫았다. 처음 보낸 메일 26통은 날짜와 지난 일수가 맞고, 열람 횟수·회사 메모가 없었다. 다만 여러 통이 두 Harper 사이 대화에서 회사 쪽이 한 말(받았다는 회신, 앞서 보낸 질문)을 옮겼다. 이 소식을 위해 코드가 읽어 주는 회사 활동은 '프로필을 열어봤다'뿐이지만, 후보 쪽 Harper는 원래 그 대화를 읽을 수 있다.
- **확인할 것**: 첫 실제 가입자의 첫 메시지·결과 메시지(12/2 00:15 KST 예약 확인). 12/2 10:30 KST 예약 확인: 남은 연결 대기 소식과 그날의 3·7일째 소식, '회사가 프로필을 열어봤어요' 기록, 다음 날 정기 실행이 답한 사람을 건너뛰는지, 답장으로 가입 완료. /ops/update-metrics의 '연결 대기 소식'·'가입 직후 첫 인사'·'양식 미완료 메일' 줄.
- **되돌리기**: 코드는 #516을 되돌린다(`dev`의 머지 커밋 `b4066239`를 `-m 1`로 revert한 뒤 배포). DB는 `ensure_career_check_in`을 `20261125100000_harper_periodic_run.sql`의, `collect_career_daily_sources`·`career_daily_source_current`를 `20261125130000_career_appointment_day_before.sql`의 정의로 다시 만든다(12/01에 이 세 정의와 이번 migration의 차이가 의도한 줄뿐인 것을 확인했다). 옛 `career_daily_source_current`는 모르는 종류에 false를 돌려주므로 남은 `introduction_waiting`은 쓰이지 않는다. `set_talent_progress_audiences_v1`의 새 갈래, `career_introduction_waiting_v1`, `onboarding_progress` 칼럼은 옛 코드가 쓰지 않으니 남겨도 된다.
- Notion「Career Harper — 현재 가능한 기능과 한계」,「후보자 수락부터 회사 미팅까지」,「회사 Workspace — 언어와 후보자 공개 범위」,「회사 제품 — 동작·판단 기준·요금 및 운영 정책」,「추천 방식 — 외부 공고와 내부 연결」,「역할·후속 연락·인재 상태가 바뀌는 기준」을 고쳤다.

## 2026-12-01 GTM #5 비용 줄이기·Ashley 답장·고객사 공고 시험, 제품 메일 원클릭 수신거부 (#505~#515) — 웹·운영 설정

사용자 요청("배포까지 진행하고")으로 `dev → main` [#517](https://github.com/matchharper/harper_beta/pull/517)(머지 커밋 `ff670c63`, 22:26 KST Ready)을 Vercel 운영에 배포했다. 담긴 변경은 #505~#514이고, #511·#513·#514는 [#515](https://github.com/matchharper/harper_beta/pull/515)로 함께 `dev`에 머지했다. Worker는 바꾸지 않았다.

- **먼저 적용한 DB 변경**: migration `20261201120000_career_email_unsubscribe`(`talent_setting.career_email_unsubscribed_at`). 배포 전에 운영 DB에 칼럼이 있는 것을 읽기 전용으로 확인했다.
- **바뀐 동작**
  - #507 Career agent가 먼저 보내는 메일에 원클릭 수신거부(`List-Unsubscribe`·`List-Unsubscribe-Post` 헤더, 하단 링크 → 확인 화면, 설정 > 계정 토글). 사람이 부탁한 일의 결과·답장·채팅·단체 메일은 그대로다.
  - #506 고객사 공고 찾기: 검사 통과율만큼 더 넣고, 검사 기준으로 먼저 거른다.
  - #508 Ashley는 회사에 메일이 갈 수 있을 때만 '회사에 물어볼게요'를 제안한다(공고별 주소 찾기를 최대 25분 기다림). 통화 요청에는 프로필 올리기를 안내하고, 공개 글에 주소를 적은 사람에게만 찾은 곳을 답하고, 하루 넘게 답이 없는 넘김은 Slack에 다시 알린다(관련 사건 matchharper/harper_incidents#152).
  - #509·#512 주소 찾기: 맞는 공고가 있는 사람만 LinkedIn 프로필 읽기(treg, 약 $0.001) → treg 이메일 찾기(1건 한도 $0.12) 순서로 찾는다. treg 뒤에는 Exa를 돌리지 않고, Exa는 treg에 물을 수 없는 사람(LinkedIn 프로필 없음)에게만 low/medium 반씩 쓴다. 지원자는 유료 찾기를 하지 않는다. 답장한 뒤 가입한 사람도 타임라인에 '가입'으로 남긴다.
  - #510 LinkedIn 구직 검색은 글만 남긴다(정리해고 검색은 프로필 그대로). 검색어는 구직자가 쓰는 말로 만든다.
  - #511 일반 메일의 행사는 최근 14일 동안 고른 행사에서 먼저 고른다.
  - #513 고객사 공고에 주소 없는 구매 DB 사람을 LinkedIn 프로필로 찾아 하루 5통 시험한다(`signals.customerRoles.profileDailyMax`, 저장값이 없으면 5).
  - #514 Ashley가 연봉·원격·근무지 질문을 가입할 이유로 건넨다.
- **운영 설정**(사용자 승인, 22:29 KST, `gtm_agent_settings` v21 → v22): `daily_mail_cap` 100 → 150(회사 메일 한도도 같은 값), `signals.tuning.minMatchScore` 50 → 60. `updated_by`는 그대로 두었다. 22:30 KST 보내기 tick이 새 설정 묶음(`gtm_agent_configs` `750f0fe3213e`: 150통, 60점, 프로필 시험 5통)으로 돌았다.
- **확인**: #515 미리보기 빌드 성공(`dev` 머지 커밋 `a4b98284`와 같은 트리). 운영 빌드 `ff670c63` Ready 뒤 22:27 KST에 `work` cron이 오늘 run을 `code_version = ff670c63d905`로 lease했다. 같은 22:27 KST에 #518(#516)이 `main`에 머지돼 운영은 이어서 `f093ada2`로 다시 배포됐다. 이 커밋은 이번 변경을 포함한다.
- **확인할 것**: 12/2 평일에 150통까지 나가는지와 1통 비용(예상 $0.05~0.06), 프로필 읽기·treg가 주소를 찾는 비율, Exa low/medium 비교. treg로 찾은 주소와 다른 주소의 클릭·가입률은 1~2주 비교한다(12/2·12/8·12/15 KST 예약 보고). 고객사 프로필 시험은 2주(약 70통) 동안 가입 0명이면 끈다.
- **되돌리기**: 설정은 /ops에서 하루 메일 수 100, 최소 점수 50, '그중 주소 찾기' 0. 코드는 해당 PR의 커밋을 되돌린다.
- Notion「GTM 플레이 — Ops 화면 사용법과 기준」과「Career Harper — 현재 가능한 기능과 한계」를 고쳤다.

## 2026-11-30 GTM #5 고객사 공고 아웃리치·보내기/일하기 나누기·안내문 (#496, #498, #500) — 웹만

사용자 요청으로 세 번 운영에 배포했다. 운영 DB·Worker는 바꾸지 않았다.

- **#496 → #497**(머지 커밋 `99acb28e`, 16:14 KST Ready): 고객사 공고 아웃리치. 기본 꺼짐으로 나갔고, 사용자가 /ops 설정에서 켰다. 설정 v21은 고객사 두 곳의 한국 근무 공고 2개, 하루 최대 20통이다.
- **#498 → #499**(머지 커밋 `fbbe8fc9`, 18:53 KST Ready): 5분 실행을 보내기(`/api/internal/gtm-agent/dispatch`)와 일하기(`/api/internal/gtm-agent/work`, 새 cron 2·7·12…분)로 나눴다.
  - 계기: 11/30 고객사 공고 첫날 0통. 평일 보내는 시간에는 보내기가 사람 다루기 마감(170초)을 다 써 `stopped_time`이 하루 67번 났고, 공고 고르기가 0이었다.
  - 함께 바뀐 것: 반응 확인의 가입 기록 읽기를 좁힘, 회사 메일의 관심 동의 훑기는 30분마다 또는 새 동의 때만, 끊긴 보내기 실행을 보내기 lease로 알아채기.
- **#500 → #501**(머지 커밋 `a5334ae7`, 19:14 KST Ready): /ops GTM Agent 안내문의 연락 주소 설명을 실제 동작(개인 메일 먼저, '지금 회사 메일 주소로도 보내기'가 켜져 있으면 지금 회사 주소도)에 맞췄다. 글만 바뀌었다.
- **확인**(운영 DB 읽기 전용, 11/30 19시대 KST):
  - 18:57 KST에 `work` cron이 새 코드(`gtm_agent_runs.code_version = fbbe8fc9eb2c`)로 run을 lease했고, 이후 5분마다 돌았다.
  - 보내기 쪽은 오늘 run에 숫자를 더하며 계속 보냈다(`sent` 53 → 54, 건너뛴 회사 메일 훑기는 `company_mail_rest`로 셈).
  - 공고 고르기(`gtm_agent_spend` step `match`)는 17시대 0건 → 18시대 2건 → 19시대 5건이다.
  - 고객사 공고 사람 19명은 날짜 있는 공고 사람 다음 차례라 배포 직후에는 아직 '찾음'이었다.
- **확인할 것**: 다음 날 평일 낮 시간대에 `stopped_time`이 다시 쌓이지 않는지, 고객사 공고 첫 메일이 하루 최대까지 나가는지, `killed_send_ticks`가 생기지 않는지.
- **되돌리기**: #498의 두 커밋을 되돌리면 dispatch 하나가 다시 모든 일을 한다(`vercel.json`의 `work` cron도 함께 빠진다).
- Notion「GTM 플레이 — Ops 화면 사용법과 기준」을 고쳤다: 고객사 공고 아웃리치, 5분마다 두 번, 연락 주소, 운영 한도, 변경 이력.
- **#503 → #504**(머지 커밋 `36227457`, 21:15 KST Ready): /ops GTM Agent 화면만 바꿨다.
  - 검색어별 보기에서 고객사 공고 줄(공고마다 한 줄)을 합계 바로 아래에 두고 파란 글씨로 보여 준다.
  - 메일 보기에서 "자세히 보기 (https://…)"가 "(링크"로 보이고 링크 끝에 ')'가 붙던 것을 고쳤다. 받는 사람의 HTML 메일은 원래 정상이었다.
  - '지원자 파일 (검색어 없음)' 줄에 구매 DB 사람도 들어 있어, 이름을 '검색어 없음 (지원자 파일 · 구매 DB)'로 바꿨다.

## 2026-11-30 Harper 도구가 role:<id> 참조를 받기 (#495) — 웹만

사용자 요청("배포해")으로 [#495](https://github.com/matchharper/harper_beta/pull/495)를 `main`에 머지했다(머지 커밋 `27e833ab`, 운영 배포 `dpl_95hfXgmcW7Aq1QmD9jWcs6WHhaD1`, 14:58 KST Ready). 운영 DB 변경은 없다.

- **바뀐 동작.** Harper `message`의 `related`와 `schedule`의 `targets`가 검색 후보·정기 실행의 멈춘 일에 찍힌 `role:<id>`·`recommendation:<id>` 형식을 받는다. `message`는 접두어를 떼고 기존 ID 판별로, `schedule`은 그 role·회사·추천을 담은 그 사람의 가장 최근 검색으로 잇는다. 11/30 #485 배포 뒤 운영에서 이 형식이 거절되는 도구 입력 오류가 났다.
- 함께 나간 것: 운영 적용 기록 문서 #493, #494.
- **확인.** 운영 도메인이 `27e833ab`을 서비스하고, Ready 뒤 런타임 오류는 없었다. 팀이 보는 동작은 바뀌지 않아 Notion은 고치지 않았다.

## 2026-11-30 회사 화면에서 Role 공유 자료 이력서 열기 수정 (웹만, #488)

사용자 승인("최종 배포까지 바로 다 적용해")으로 `dev → main` [#492](https://github.com/matchharper/harper_beta/pull/492)(머지 커밋 `b82108bc`)를 Vercel 운영에 배포했다. 담긴 변경은 #488과 문서 PR #491이다. 운영 DB·Worker는 바꾸지 않았다.

- 바뀐 것: `/org`의 Resume 버튼이 Role 공유 자료 문서를 새 탭에서 `/api/org/material-document`로 열었다. 이 요청에는 로그인 토큰이 붙지 않아 11/02(`463d83cb`)부터 늘 "Document unavailable"이 났다. 이제 공유 자료 파일을 한 번 저장한 뒤 10분짜리 서명 주소로 연다. 쓸 수 없던 라우트는 지웠다. 이력서를 열 때 `fetchOrgTalentDetail`을 다시 부르지 않고, 나머지 확인은 병렬로 돌린다(로컬에서 6~10초 → 약 2초). 파일 형식이 없는 공유 업로드는 원본 저장소 객체의 형식으로 복사한다.
- 확인: preview·운영 빌드 성공. 운영에서 지운 라우트가 404를 돌려주는 것으로 새 코드가 운영에 올라간 것을 확인했다. 실제 로그인으로 Resume을 연 확인은 로컬에서만 했다(최근 추천 60쌍 중 버튼이 보이는데 열리지 않는 경우 0건).
- 되돌리기: #488의 두 커밋을 되돌린다.

## 2026-11-30 Ashley 답장이 최종 답만 보내게 함 (웹만, #487)

사용자 승인("문제가 없다고 판단이 되면 배포까지 진행해")으로 12:49 KST에 `dev → main` #490(머지 커밋 `5b86f7ef`)을 Vercel 운영에 배포했다. 담긴 변경은 #487 하나다. 운영 DB·Worker는 바꾸지 않았다. 12:56 KST에 호진님이 머지한 #492(`b82108bc`)도 이 커밋을 포함한다.

- 바뀐 것: Ashley 호출(`ashleyLlm`)만 `finalAnswerOnly`를 켜서, OpenAI Responses 응답 중 `phase: "commentary"` 메시지를 빼고 최종 답만 메일 본문으로 쓴다. 최종 답 없이 메모만 오면 빈 글이 되어 기존 규칙대로 사람에게 넘긴다. 다른 호출자(Career 채팅, 회사 쪽 LLM 등)는 옵션을 켜지 않아 동작이 같다.
- 계기: 11/30 09:26 KST Ashley 답장 1통이 "I'll check … before drafting the reply." 메모로 시작해 나갔다(`gtm_agent_messages`, `llm_logs` 1348221: 도구를 다 쓴 뒤 도구 없이 부른 마지막 호출). 운영 `gpt-6.1-terra`가 진행 메모에 `phase: "commentary"`를 붙이는 것은 `talent_agent_runtime.state`에 저장된 응답으로 확인했다.
- 확인: PR 미리보기 빌드와 운영 빌드(`5b86f7ef`, 13:03 KST Ready) 성공. 변환 테스트 10개 통과. 13:05·13:10 KST GTM 실행이 `gtm_agent_runs.code_version = 5b86f7ef5154`로 돌았고, 13:10 KST 후보 메일이 정상 발송됐다. Ashley 답장 작성 전체 흐름은 다음 답장이 생겨야 확인된다(`gtm_agent_messages`의 outbound `ashley` 본문이 진행 메모로 시작하지 않는지).
- 되돌리기: `src/lib/gtmPlays/agent/ashleyReply.server.ts`에서 `finalAnswerOnly: true` 한 줄을 지운다.

## 2026-11-30 공고 한 화면 A/B를 실명 회사 공고로 넓힘 (웹만, #486)

사용자 승인으로 12:48 KST에 `dev → main` #489(머지 커밋 `74a853b0`)를 Vercel 운영에 배포했다. 담긴 변경은 #486과 문서 커밋 `00c3f5fb`다. 운영 DB·Worker는 바꾸지 않았다.

- 바뀐 것: `official_jobs_onescreen_v1` A/B 대상 워크스페이스를 Blockit에서 Blockit·NARWHAL PROJECT·vooy로 넓혔다. 공고에 실제 회사명이 보이는 회사만 넣었고, 익명 공고·Role 없는 공고·Harper 자체 공고는 넣지 않았다(이유는 AGENTS.md 11/30 항목). /ops A/B 카드는 회사 이름을 모두 제목에 적고, 5단계는 그 브라우저가 연 A/B 공고의 회사로 간 소개만 센다.
- 확인: Vercel 운영 빌드 성공. Blockit만 넣고 새 집계 SQL과 이전 SQL을 운영 DB에서 비교해 A/B 브라우저·가입·제출·소개 수가 같았다. 배포 직후에는 새로 든 두 회사 공고의 조회가 아직 없어 실제 배정 기록은 확인하지 못했다.
- 되돌리기: `src/lib/officialJobs/oneScreen.ts`의 `abWorkspaceIds`를 Blockit 하나로 되돌린다. 이미 쿠키를 받은 브라우저는 두 회사 공고에서 다시 기본 화면을 본다.

## 2026-12-01 LinkedIn만 낸 가입자의 경력 회사 연결·로고 채우기 (운영 DB만, 웹 미배포)

사용자 요청("채워줘")으로 20:53~20:55 KST에 운영 `talent_experiences`를 고쳤다. 9/23 커밋 `c55ebf03d` 뒤로 LinkedIn만 내고 가입하면 회사 매칭을 건너뛰어 `company_id`와 `company_logo`가 비었다. 가입 경로 수정은 로컬에만 있다(`profileIngestionCompanyResolution.ts`).

- 대상: 2026-09-23 이후 가입했고 이력서 본문이 없는 사용자(탈퇴 제외)의 경력 중 `company_id`가 비고 `company_link`가 있는 4,044개.
- 매칭: 가입 경로와 같은 `resolveTalentExperienceCompanies`를 LLM 없이 돌렸다(LinkedIn 회사 URL 2,123개, 홈페이지 1개). 연결된 회사 이름이 경력 이름과 다른 171개는 번역이거나 LinkedIn 회사 페이지가 인수·개명 뒤로 넘어간 경우였다.
- 쓰기: 594명의 경력 2,124개에 `company_id`와 `company_db.logo`(2,087개에 있음)를 넣었다. 사람마다 한 문장으로 묶어 프로필 revision이 하나씩 생겼다(`compatibility_write` 532명, 버전 프로필이 없던 62명은 `existing_profile` 첫 revision). 30분 안에 프로필이 바뀐 사람은 건너뛰도록 했고, 건너뛴 사람은 없었다.
- 되돌리기: 해당 시각 revision의 바로 앞 revision snapshot에 원래 값(빈 값)이 있다. 이 변경으로 다시 색인된 탐색 예약은 없다.

## 2026-11-30 공고 검색 테이블 `role_search` (운영 DB만, 웹 미배포)

사용자 요청("검색 전용 테이블을 만들어서, 최대한 시간을 단축시켜봐", 같은 날 Supabase를 XL로 올림)으로 18:20 KST 무렵 적용했다. 웹 코드는 로컬 dev에만 있고 배포하지 않았다. 운영 웹은 아직 옛 HNSW 검색 함수를 부른다.

- `role_search_table`(로컬 `20261130190000`): `pg_prewarm`·`pg_buffercache` 확장, `role_search` 테이블과 인덱스 2개, `company_roles` AFTER INSERT/UPDATE 트리거 2개(`sync_role_search`, 검색에 쓰는 값이 바뀔 때만), 채우기 함수 `role_search_fill`, 검색 함수 `career_search_role_table_v1`(service_role만), 메모리 유지 함수 `role_search_prewarm`과 1분 pg_cron 작업 `role-search-prewarm`.
- 트리거는 적용 직후 실제 행으로 확인하고 되돌렸다(값이 같은 수정은 건너뜀, 바뀌면 반영, 마감되면 삭제).
- 채우기: `role_search_fill`을 UUID 첫 글자 16조각으로 두 번에 나눠 돌렸다(약 10분). 133,027행, 본체 520MB, 전체 1.38GB. `ANALYZE`와 prewarm 뒤 공유 메모리 적중 100%.
- `company_workspace_internal_index`(로컬 `20261130191000`): `company_workspace (company_workspace_id) where is_internal` 부분 인덱스.
- 임시로 실행 계획을 보는 `tmp_explain_role_search(text)`(service_role만)를 만들었다가 같은 날 지웠다.
- 되돌리기: 트리거 2개와 cron 작업을 지우면 원본 쓰기에 영향이 없다. 테이블·함수는 그 뒤에 지운다. 웹은 `EXTERNAL_ROLE_SEARCH=hnsw`로 옛 검색에 돌아간다.

## 2026-11-30 Harper 재설계 런타임과 로컬 dev 11/25~30 (#485, worker 2bd0931) — 웹·운영 DB·Worker

사용자 요청("전부 다 main에 배포까지 해줘", 같은 날 앞서 "필요한건 운영 DB에 다 적용해")으로 harper_beta `dev` 전체와 harper_worker `main`을 내보냈다.

- **운영 DB(웹보다 먼저).** `career_delegated_work_pace`(10:38 KST, 아래 항목). 운영 main과 호환이라 먼저 적용했다.
- **웹.** [#485](https://github.com/matchharper/harper_beta/pull/485)로 `dev`(`7cf5567f`)를 `main`에 머지했다(머지 커밋 `7c0ca431`). dev 빌드 세 번이 `resources` 자원 평가의 terra 타입 오류로 실패해 있어서 같은 배포에서 고쳤다(`7cf5567f`).
- **운영 DB(웹 Ready 직후).** 운영 배포 `dpl_6zgpD51rEC983p6BJqbkebiUoXbo`가 12:17 KST에 Ready 된 뒤 12:18 KST에 `company_shared_resume_scope`(운영 `20261130031851`, 로컬 `20261127022608`)를 적용했다. 기본 공유를 대표 이력서만으로 좁힌다. 이 배포의 `agentContacts/materialSelection.ts`와 짝이라 순서가 바뀌면 소개 승인이 `default_documents_revision_conflict`로 막힌다. 세 함수 본문 md5가 파일과 같고 권한·`search_path`는 그대로다. 되돌리려면 `20261029182857`의 세 함수 정의를 다시 적용한다(웹도 함께 되돌려야 한다).
- **바뀐 동작(크게).** 운영 환경에 `CAREER_AGENT_RUNTIME`이 없어 Career의 채팅·메일·음성·배경 실행이 Harper 재설계 런타임(`harper.md`, skills, 고정 도구)으로 돈다. 되돌리려면 Vercel 운영 환경에 `CAREER_AGENT_RUNTIME=legacy`를 넣고 다시 배포한다.
- **Worker.** `main` `2bd0931`로 release를 만들어 Opportunity(`opportunity-current` 전환, scheduler만 재시작), company-first scheduler, external-sourcing worker를 옮겼다. company-first worker는 run 7개가 돌고 있어 `release.conf`만 바꾸고 정상 종료 대기(`restart --no-block`)를 걸었다. email-reply·slack-agent·found-items·role-start는 이번 변경(Decisions 모델 교체, `opp/matching`, `company_search_score`, `screen.py`)을 import하지 않아 그대로 뒀다. 서버 기록은 `deployment-records/20261130/worker-2bd0931`.
- **확인.** 운영 도메인(matchharper.com)이 `7c0ca431` 배포를 서비스한다. 배포 직후 런타임 오류 묶음에 새 배포에서 난 것은 없었다. Notion은 'Career Harper — 현재 가능한 기능과 한계'와 '후보자 수락부터 회사 미팅까지'를 고쳤다.

## 2026-11-30 위임 작업 pace (운영 DB만)

사용자 요청("필요한건 운영 DB에 다 적용해")으로 10:38 KST에 `career_delegated_work_pace`(운영 version `20261130013836`, 로컬 `20261130130000`)를 적용했다. 웹·Worker는 바꾸지 않았다.

- 바뀐 것: `manage_career_work`가 start에서 `p_input.pace='quick'`이면 `request.pace`를 저장한다. 적용 전 운영 본문은 파일에서 이 한 줄만 뺀 것과 md5가 같았다(`2ca0031f…`). 운영 `main` 코드는 pace를 넘기지 않으므로 동작이 같다. 적용 뒤 본문 md5는 파일과 같고(`aa017f4a…`), 실행 권한(service_role)·`search_path`는 그대로다.
- 되돌리기: 이 파일에서 `||case when p_input->>'pace'…` 한 줄을 뺀 정의를 다시 적용한다.
- 같이 확인했지만 적용하지 않은 것. 로컬 migration 중 운영 이력에 이름이 없는 40개를 운영 객체(테이블·인덱스·칼럼·함수)로 대조했다. 아래 둘과 11/23 메일 기록 정리 말고는 모두 이미 있다.
  - `20261127022608_company_shared_resume_scope.sql`: 운영 함수 3개는 아직 이전 버전이다(기본 공유 때 공개 문서 전부). 새 함수는 대표 이력서만 계산하고, `pin_agent_contact_material_v1`은 앱이 넘긴 문서 목록이 다르면 거절한다. 운영 `main`의 `materialSelection.ts`는 아직 공개 문서 전부를 넘기므로 지금 적용하면 소개 승인이 `default_documents_revision_conflict`로 막힌다. dev의 같은 코드가 운영에 나갈 때 함께 적용한다.
  - `20261116064407_career_gmail_history_claim.sql`: 부르는 코드가 없다(11/24 기록과 같음).
  - `20261123170000`의 기존 메일 기록 정리(update 2개): 11/24 기록대로 대상이 73,798행이라 따로 승인을 받는다.

## 2026-11-30 공고 저장 함수의 기존 공고 조회 (운영 DB만)

사용자 승인으로 09:23 KST에 `import_job_link_lookup_uses_indexes`(운영 version `20261130002314`, 로컬 `20261130010000`)를 적용했다. 함수 `import_talent_job_link`의 후보 조회 조건 `lower(coalesce(candidate.source_type, '')) = 'external'`을 `candidate.source_type = 'external'`로 바꾼 것이 전부다. 새 인덱스·테이블 잠금·행 변경은 없고 웹·Worker·수집 release는 바꾸지 않았다.

- 이유: 바꾸기 전 조건은 부분 인덱스를 못 써서 조회마다 `company_roles` 본체 531MB를 읽었다. 11/28 11:15부터 11/30 09:23까지 함수가 371번 불려 110GB를 버퍼 밖에서 읽었고 평균 2.2초였다.
- 확인: 적용 전 운영 함수 본문은 `20261118110000`과 같았다(md5 `e93da78610664d5f268ed339d8a195e4`). 적용 뒤 본문 md5는 조건만 바꾼 값 `bc3d3ef3f0548f87b4eba620186c5a98`이고 권한·소유자·설정은 같다. 적용 전 읽기 비교에서 조회가 3.7~8.2초·531MB → 0.1ms·0.1MB였고 표본 6건의 결과가 같았다. 적용 뒤 실제 호출은 아직 없었다.
- 되돌리기: `20261118110000`의 함수 정의를 다시 적용한다.

## 2026-11-28 VC 공고 제목 벡터 저장 (수집 release만)

사용자 승인으로 23:57 KST에 수집 release `26e0303-collection-20261128-1140b31bf57e`로 `collection-current`만 바꿨다. VC 저장 코드 3개 파일만 바뀌었고 web·Worker·수집 timer와 service는 바꾸지 않았다. 아래의 트리거 migration이 먼저 적용돼 있다. 코드는 아직 commit하지 않았다. 서버 기록, 확인 범위, 되돌리는 법은 workspace의 `data_sc/deploy/README.md`에 있다.

- **확인.** 서버에서 import, 임베딩 1건, 새 저장 SQL의 읽기 전용 `EXPLAIN`을 확인했다. 새 release의 첫 VC 실행 결과는 아직 확인하지 않았다.
- **지연.** 서버 디스크 부족으로 11/28 밤 수집이 11/29 09:11까지 시작하지 못했다. 승인을 받아 옛 실행 결과 3.2GB를 지웠다.
- **Notion.** 채용 공고 수집 문서에 VC 직무명 검색 정보 저장을 반영했다.
- **남은 일.** 빈 벡터 약 4만 2천 건 채우기, 서버 실행 결과 보관 방식.

## 2026-11-28 제목이 바뀐 공고의 새 벡터 보존 (운영 DB만)

사용자 승인으로 18:09 KST에 `keep_supplied_title_vector_on_rename`(운영 version `20261128090952`, 로컬 `20261128120000`)을 적용했다. 함수 `invalidate_external_role_derived_data` 교체뿐이며 테이블 잠금과 행 재작성은 없다. 웹·Worker·수집 release는 바꾸지 않았고 빈 벡터도 채우지 않았다.

- 이유: `20261105190128`이 `20261016085955`의 보존 조건을 빠뜨려, 제목을 바꾸며 함께 넣은 새 벡터까지 지워졌다. 그 공고는 제목 검색에서 빠진다.
- 확인: 적용 전 운영 함수 본문은 `20261105190128`과 같았고, 적용 뒤 본문 md5는 시험한 로컬 파일과 같다(`906ea97d79703dcbdcc2bbaeaf3d8274`). trigger는 켜져 있다. 적용 뒤 실제 수집이 제목을 바꾼 행은 아직 확인하지 않았다.
- 되돌리기: `20261105190128`의 함수 정의를 다시 적용한다.
- 남은 일(적용 당시): VC 저장 코드의 수집 release 배포, 빈 벡터 약 4만 2천 건 채우기. 배포는 위 항목에서 마쳤다.

## 2026-11-28 `company_roles` 인덱스 정리 (운영 DB만)

사용자 요청으로 10:23~10:26 KST에 운영 DB에 직접 반영했다. 모두 `CONCURRENTLY`로 실행했고 웹·Worker·수집기 코드는 바꾸지 않았다. `supabase_migrations.schema_migrations`에는 기록하지 않았으므로 두 migration 파일을 다시 일괄 적용하지 않는다.

- 만듦: `company_roles_external_jd_url_idx`(`external_jd_url text_pattern_ops`). 로컬 정본 `20261128103000_company_roles_lookup_indexes.sql`. 이 열로 찾는 조회는 매번 본체 531MB를 읽었고, 반영 뒤 URL 200개 조회가 5ms·6MB다.
- 지움: 옛 제목 HNSW 19개 1.7GB(`20261127120000_drop_legacy_title_hnsw_indexes.sql`). 11/25 이후 사용 0회였다. 되돌리는 정의는 `indexedTitleSearch.ts`의 `titleIndexSql`이다. 운영 웹에서 국가 조건을 끈 `/ops` 검색 비교만 이 인덱스를 썼고, 그 화면은 이제 느린 정확 검색이 된다.
- (`source_provider`, `source_job_id`) 인덱스도 만들었다가 바로 지웠다. 아래의 수집 release가 같은 조회를 기존 인덱스로 보내기 때문이다.
- 결과: 인덱스 197개 4.7GB → 179개 3.0GB, invalid 0. KR, US+KR 검색 계획은 국가별 `_b*` 인덱스를 그대로 쓴다.
- 관측: 10:33~10:35 KST에 같은 공고 한 건의 저장 요청 2번이 50초 제한으로 실패했다. 같은 시간에 검색 테이블 설계용 읽기 실험을 운영 DB에 돌리고 있었다. 잠금 대기 기록은 없었고 원인은 확정하지 않았다. 그 뒤 10:44까지 `company_roles` 시간 초과는 더 없었다.

## 2026-11-28 수집기 공고 조회 조건 반영 (수집 release만)

사용자 승인으로 10:14 KST에 수집 release `26e0303-collection-20261128-64c502809c1e`로 `collection-current`만 바꿨다. `vc_jobs_transition.source_collision_map`의 `company_roles` 조회에 `source_type = 'external'`을 넣어 인덱스를 쓰게 한 것이 전부다. 웹·Worker·DB·수집 timer와 service는 바꾸지 않았다. 서버 기록과 되돌리는 법은 workspace의 `data_sc/deploy/README.md`에 있다.

- **확인.** 서버에서 읽기 전용으로 새·옛 조회의 결과가 같고 3.7~3.8초가 0.57~0.88초가 된 것을 봤다. 전환 때 실행 중이던 LinkedIn 수집은 그대로 이어졌다.
- **Notion.** 수집 동작이 바뀌지 않아 고칠 문서가 없다.
- **확인 남음.** 새 release의 첫 예약 실행(11/28 23:30 포트폴리오, 11/29 00:30 VC)과, 그 뒤 DB 읽기량과 Career 후보 검색 시간의 변화는 아직 보지 않았다. 로컬 `data_sc`의 이 수정은 커밋하지 않았다.

## 2026-11-28 대신 지원 한 번 묻기·끊기지 않는 제출·진행 패널 (#479, #480) — 운영 DB 함수 먼저, 웹 배포

사용자 승인(11/27 23:36 KST "지금까지 수정사항 모두 배포진행하자", 23:36~23:37 "옵스 페이지 어떻게 추적할지도 같이고민하고 배포해", "따로 추척을 하든 아니면 점선으로 추가를하든")으로 이 브랜치의 변경을 내보냈다.

- **운영 DB(웹보다 먼저).** 11/28 00:08 KST에 migration 2개를 `apply_migration`으로 적용했다. 둘 다 함수 추가·교체만 한다. `career_release_unknown_application_effect`는 `release_unsubmitted_career_effect_v1`을 바꾸고(브라우저에 닿지 못한 취소·실패 시도도 해제) `release_confirmed_career_effect_v1`을 더한다. `career_unanswered_form_mail`은 `career_unanswered_forms_current_v1`, `career_reply_shows_form_v1`, `admit_career_unanswered_forms_v1`을 더하고 `mark_career_page_presence_v1`을 바꾼다(Harper를 다시 열면 남은 질문 메일도 취소). 적용 전에 운영의 두 교체 대상 정의가 저장소의 바로 앞 정의(20261123100100, 20261124120000)와 같은 것을 확인했다. 00:14 KST에 새 화면 문구 88개의 ko·en 행 176개를 `translation_entries`에 더했다(`on conflict do nothing`, `updated_by` = `translation:sync:claude-direct`). 화면은 코드 안 문구를 쓰므로 이 행은 /ops/translation에서 고치기 위한 것이다.
- **웹.** #479를 `dev`에 머지(`70ac0840`)하고 #480으로 `main`에 올렸다(머지 커밋 `fb2ad9d8`, 11/28 00:15 KST). 그때 `dev`와 `main`의 차이는 #479와 11/27 treg 배포 기록 문서뿐이었다. 합친 코드로 `tsc`, 번역 검사(실패 목록 `dev`와 같음), 바뀐 영역 테스트 파일 599개를 `dev`와 파일마다 비교해 새 실패가 없음을 확인했다. 운영은 00:28 KST부터 이 커밋으로 돈다(새 함수 `admit_career_unanswered_forms_v1` 첫 호출 00:28, gtm agent 실행 기록의 `code_version` `fb2ad9d85f96`). 00:28~00:33 KST Supabase API 5xx는 0건이었다.
- **바뀐 동작.** 대신 지원은 시작 확인 폼 한 장에서 공고, 맡길 범위(기본 "제출까지 맡기기"), 공고별 이력서(올린 실제 파일 중), 로그인 유지(기본 체크)를 묻는다. 마감 공고는 브라우저를 열기 전에 거르고, 준비는 아는 답으로 양식을 마지막 페이지까지 채우며 한 번에 5개까지 동시에 돈다. 새로 물을 것이 없으면 검토 없이 제출한다. 제출 중 채팅은 돌던 실행을 끊지 않고, 결과를 모르는 제출은 후보가 다시 내 달라고 한 메시지로만 다시 낸다. 브라우저는 마지막 실행 뒤 30분 열려 있고, 제출이 확인되면 완료 화면 사진을 남긴 뒤 놓는다. 입력창 위 진행 패널이 지원마다 제출까지의 단계를 보여 준다. 보고도 답하지 않고 떠난 지원 질문은 페이지를 모두 닫고 30분 뒤 메일로 한 번 알린다.
- **/ops.** 대신지원 성공률 차트와 /ops/update-metrics의 추적 줄 `2026-11-28-apply-confirm-progress`가 11/28에 점선을 그린다. 이 차트는 제출 단계(최종 컨펌 → 제출 완료)의 성공률이라 요청 → 실제 제출 비율, 걸린 시간, 물어본 횟수는 아직 /ops에 없다.
- **첫 남은 질문 메일.** 배포 뒤 첫 검사(00:28 KST)가 11/27 낮에 질문을 보고 떠난 대화 3개를 골랐고, Harper가 그중 2개에 메일을 보냈다(`talent_opportunity_delivery` sent 2, 1개는 보내지 않기로 함). 대상은 지난 24시간에 남은 질문이라, 배포 시각 때문에 자정에 나갔다. Career 메일에는 원래 시간대 제한이 없다.
- 확인 못 한 것: 11/27 재측정 뒤 고친 것(로그인 창 다시 열기, 기존 계정 로그인 방법, 먼저 짧게 답하기, 옛 확인 메일 기다림, 화면 밖 "답하기")의 실제 사이트 확인, LLM 평가(클라우드 키 만료).

## 2026-11-27 공고 수집 예약을 새벽으로 이동 (수집 timer만)

사용자 승인으로 20:19 KST에 직행·VC 공고·VC 포트폴리오 timer 3개만 바꿨다. 직행 00:00, VC 공고 00:30, 포트폴리오 토요일 23:30 KST다. 수집 코드 release·service·DB·Worker·웹은 바꾸지 않았다. 설치 때 실행 중인 수집은 없었고 바로 시작된 실행도 없다. 서버 기록 위치와 이유는 data_sc의 `deploy/README.md`에 있다. data_sc의 수정은 커밋하지 않았다.

- **Notion.** "채용 공고 수집" 문서의 예약 시각과 변경 이력을 고쳤다.
- **확인 남음.** 새 시각의 첫 실행(11/28 00:00 KST)이 실제로 시작해 끝나는지는 아직 보지 않았다. 같은 날 VC 중복 확인 조회 수정은 이 배포에 넣지 않았다.

## 2026-11-27 [gtm agent] 링크드인 최신 글 treg 검색 출처 (#475, #476)와 Exa 검색 설정 v19 — 운영 설정 먼저, 웹 배포

사용자 승인(11/27 16:41 KST 결정 카드 "새 출처로 붙이기", 16:43 "켜 그냥 배포하면서", 16:49 "배포까지 알아서해")으로 이 작업의 변경만 내보냈다. 스키마·함수 변경은 없다.

- **운영 설정(웹보다 먼저).** 16:5x KST에 `gtm_agent_settings`를 v18 → v19로 한 번 바꿨다(`where version = 18`). Exa 검색의 `signals.tuning.maxRounds` 2 → 3, `resultsPerSearch` 10 → 20이다. 11/20~27 Exa 링크드인 1라운드 결과 60개 중 42~56개가 이미 판정한 글이었고, 2라운드는 매번 새 사람을 더 찾았다. 코드 변경과 독립적이며 다음 일일 실행부터 적용된다. 적용·되돌리기·확인 SQL은 프로젝트 파일 `notes/gtm-search-tuning-20261127/raise_rounds_results.sql`에 있다.
- **웹.** #475를 `dev`에 머지(`cffc5ee3`)하고, 같은 브랜치를 `main`(`3cb19f79`) 위에 그 커밋 하나만 cherry-pick해 #476으로 `main`에 올렸다(머지 커밋 `8f912229`, 17:41 KST). `dev`에 평가 자료 커밋이 남아 있어 `dev` 전체를 올리지 않았다. 그 사이 `main`에 먼저 들어간 #477(공고 유입, #474)과 바뀐 파일이 겹치지 않고, 합친 `main` 코드로 agent 테스트 667개와 `tsc`를 다시 돌려 통과했다. Vercel production 빌드는 18:00 KST에 끝났고, gtm agent 실행 기록의 `code_version`이 18:00 tick까지 `7995f8550cfe`(#477), 18:05 tick부터 `8f912229fa8f`인 것으로 확인했다.
- **바뀐 동작.** 오늘의 검색에 `linkedin_fresh`("링크드인 최신 글 (treg)")가 더해졌다. treg의 `harvestapi.linkedin.post.search`를 최신순·최근 7일(LinkedIn의 posted-within 필터)로 부르고, 계획 → 검색 → 판정 → 수정 순서와 판정·중복 제거·30일 기억·제외 규칙은 Exa 링크드인 검색과 같다. 검색어는 LinkedIn 키워드형(2~6단어)으로 계획한다. 회사 페이지 글과 작성자 프로필이 없는 글은 판정에 넘기지 않는다. 사람 키는 작성자 프로필(`linkedin.com/in/<handle>`)이라 Exa가 찾은 같은 사람과 묶이고 메일은 한 번만 나간다. 구직 글 채널 ON, `signals.freshPosts` ON(기본값 켜짐), 서버에 treg 키가 있을 때만 돌며, /ops 설정 "1. 기본으로 찾는 곳"의 `treg 검색: 링크드인 최신 글`로 끈다. 검색 1번은 catalog $0.004(11/27 Mac 시험 실제 $0.002)로 계획하고, 실패한 검색어도 과금됐으면 비용을 기록한다. 오늘(11/27) 실행의 예산 배분에는 이 검색이 없고, 주말은 보내는 날이 아니어서 새 사람을 찾지 않으므로(`run.server.ts`의 `rest_day`) 첫 실제 검색은 11/30(월) 00:00 KST 일일 실행이다. 11/28 실행은 검색 없이 `rest_day`만 셌다.
- 운영 서버에서 treg 글 검색을 실제로 부른 결과와 판정 모델 평가는 아직 없다. 답 형식은 11/27 Mac 시험의 필드에 맞췄다.

## 2026-11-26 지표 차트 메모 테이블 (운영 DB만, 웹 미배포)

사용자 승인으로 [`20261126180000_ops_metric_annotations.sql`](../../supabase/migrations/20261126180000_ops_metric_annotations.sql)을 MCP로 적용했다(이력 `20261126061656 ops_metric_annotations`, 15:16 KST).

- 새 `/ops/metrics`(Talent 지표 개선안, Chris 11/24)의 차트 메모를 담는 `ops_metric_annotations`다. RLS를 켜고 anon·authenticated 권한을 거둬 서버(service role)만 읽고 쓴다.
- 개선안의 처음 넣을 메모 15건을 함께 넣었다. 로그에서 날짜를 추정한 11건은 `needs_review`라 담당자가 화면에서 확인하거나 이유를 적어야 한다.
- 이 표를 쓰는 화면과 API(`/ops/metrics` 새 화면, `/api/internal/ops/metrics/annotations`, 이전 화면은 `/ops/metrics/archived`)는 로컬에만 있고 커밋·배포 전이다.

## 2026-11-26 내부 채용 로그에 Harper 간 후보 연결 요청 추가 (운영 DB만, 웹 미배포)

사용자 승인으로 [`20261126160000_internal_hiring_agent_connection_request.sql`](../../supabase/migrations/20261126160000_internal_hiring_agent_connection_request.sql)을 MCP로 적용했다(이력 `20261126053254 internal_hiring_agent_connection_request`, 14:32 KST). 적용 전에 운영 함수 본문이 바탕인 `20261117100000` step 5와 같은지 확인했고, 같은 내용을 rollback transaction에서 먼저 돌렸다. 적용 뒤 운영 함수 본문이 파일과 같고 `internal_hiring_progress` 트리거가 켜져 있으며 anon 실행 권한이 없는 것을 확인했다.

- `talent_progress` kind `intro_to_company` 중 `metadata.deliveryOwner='agent_contact_v1'`(Harper끼리 메시지로 들어온 후보 연결 요청)이 `candidate_connection_requested` 알림을 만든다. 11/17~11/26에 이런 요청 106건이 알림 없이 지나갔다([harper_incidents#136](https://github.com/matchharper/harper_incidents/issues/136)).
- 이 action의 문구(`internalHiringNotificationText.ts`)는 웹 배포 전이다. 그 전까지 이 알림은 C0AKK93FMH8에 올라가지 못하고 5분마다 다시 시도되며, 배포되면 쌓인 알림이 차례로 올라간다.
- 같은 날 로컬 커밋의 Slack 작성자 기록, 연결 대기 후보 만남 = 연결 결정 지침, 밀린 Slack 답의 진행 표시 삭제, 도구 실패 진단도 웹 배포 전이다.

## 2026-11-26 연락 중단·수신 거부를 '모두 멈춤'과 같게 (#467, #471) — 운영 DB 데이터 정리 후 웹 배포

사용자 승인(11/26 18:09 KST, "SQL + 모두 멈춤 + 되묻기 규칙"과 "배포까지해")으로 이 작업의 변경만 내보냈다. 스키마·함수 변경은 없다. 관련 사건은 harper_incidents#139다.

- **운영 DB 데이터(웹보다 먼저).** 18:10 KST 전후에 `talent_setting` 73행을 한 transaction(DO block)으로 바꿨다. '모든 연락 중단'(stop_all)을 했는데 `dont_share` + 외부 추천 켜짐으로 남은 61명은 외부 추천만 껐다(웹 Career 도구 25명, 10/25까지 쓰던 Worker 옛 메일 답장 처리 36명). 수신 거부·메일 그만을 요청했는데 Harper가 범위만 되물었거나 한쪽만 꺼진 12명은 외부 추천을 끄고 `dont_share`로 바꿨다(설정 화면 '모두 멈춤'과 같은 값). 두 묶음 모두 조사 때 값과 같은 행만 바꾸고 바뀐 행이 61·12가 아니면 전부 되돌리게 했으며, 그대로 반영됐다. 중단 뒤 스스로 다시 켠 2명은 그대로 두었다.
- **같이 일어난 일.** `updated_at`은 그대로 두었고(`/ops`가 온보딩 완료일 대용으로 씀) `talent_activity_events`도 넣지 않았다(넣으면 73명 분 맥락 갱신 작업이 돎). 설정 트리거로 73행 모두 새 revision이 생겼고, 소개 이력이 있는 1명의 회사 화면에 `candidate_contact_preferences_changed` 메모가 1줄 생겼다(회사에 메일·Slack 없음). 적용 뒤 중단을 요청했는데 덜 꺼진 사람 0명, 그 뒤 나간 메일 0통이다. 남은 정기 점검 예약 4건은 외부 추천이 꺼져 있어 실행 시작 때 취소된다(`src/lib/career/companies/server.ts`의 `assertCareerSourceEventsCurrent`).
- **웹.** #467을 `dev`에 머지(`42254c9e`, 18:30 KST)하고, 같은 브랜치에서 #471로 `main`에 올렸다(머지 커밋 `3cb19f79`, 18:58 KST). `dev`에 평가 자료 `a1a1a894`가 남아 있어 `dev` 전체를 올리지 않았다. #462는 #469로 먼저 `main`에 들어가 있었다. AGENTS.md 기록은 #462 기록과 같은 자리라 #471에서 되돌리고, 배포 뒤 이 기록과 함께 `dev`에 다시 더했다. 합친 코드(`main` `9955c0e5` + 이 브랜치)로 `tsc`와 새 테스트 4개를 다시 돌려 통과했다. 운영은 19:15 KST부터 이 커밋으로 돈다. gtm agent 실행 기록의 `code_version`이 19:10 실행까지 `9955c0e5c144`, 19:15 실행부터 `3cb19f790b6a`인 것으로 확인했다.
- **바뀐 동작.** 채팅의 '모든 연락 중단'(`update_setting` stop_all)은 설정 화면 '모두 멈춤'과 같은 함수(`resolveAccountSubscriptionUpdate`)로 외부 공고 추천과 프로필 공유를 같이 끈다(전에는 프로필 공유만). 범위를 말하지 않은 수신 거부·연락 중단은 되묻지 않고 바로 stop_all이고, 회사 직접 제안을 계속 받을지는 끈 뒤에 한 번만 묻는다. 외부 공고만 그만(stop_external), 지금 이야기 중인 회사·기회·예약의 그만, 다시 받기(resume)는 그대로다. 실제 모델로 수신 거부 사례를 돌리는 평가는 클라우드 LLM 키가 만료돼 하지 못했다. Worker의 옛 메일 답장 처리(`email_reply/tools.py`)도 stop_all이 프로필 공유만 끄지만, 10/26 이후 이 경로의 설정 변경이 0건이라 고치지 않았다.
- 이 데이터 정리를 다시 실행하지 않는다. 대상 id는 공개 저장소에 적지 않는다.

## 2026-11-26 회사 메일 새 말투: 후보 메일·소개 메일 (#462, worker#78) (Worker·웹)

사용자 승인(11/26 17:45 KST)으로 이 작업의 변경만 내보냈다. 운영 DB 변경은 없다.

- **Worker.** [harper_worker#78](https://github.com/matchharper/harper_worker/pull/78)을 머지하고 `8bf95fbc`로 release를 만들었다. 18:13 KST에 `harper-company-first-worker`의 `release.conf`만 바꾸고(이전 파일 `release.conf.bak-20261126`) 재시작했다. 이 서비스는 `dfda792f`에 있어서 #75·#76·#77도 함께 들어갔다. 세 PR은 다른 서비스에 이미 나가 있었고, 바뀐 파일은 company-first worker가 불러오지 않는다. 직전 진행 중인 company-first run과 Slack outbox는 0건이었다. company-first scheduler는 실행을 대기열에 넣기만 하고 메일 글은 worker가 쓰므로 그대로 두었고, external-sourcing·found-items-expiry 등 나머지도 바뀐 모듈을 쓰지 않아 그대로 두었다. 서버 기록은 `/home/ec2-user/deployment-records/20261126/company-first-worker-8bf95fbc.md`, [사건 #1 댓글](https://github.com/matchharper/harper_incidents/issues/1#issuecomment-7187709033)에 있다.
- **웹.** #462를 `dev`에 머지(`f524fa30`)하고, `dev`의 그 커밋까지만 담은 #469로 `main`에 올렸다(머지 커밋 `9955c0e5`, 18:39 KST). 그 사이 `main`에 먼저 들어간 #470과 합친 코드로 테스트와 `tsc`를 다시 돌렸다. #462 뒤에 `dev`에 올라온 평가 자료(`a1a1a894`)와 #467은 이번 범위가 아니어서 넣지 않았다. treg 하루 제한 변경(#466)은 #470으로 먼저 `main`에 들어가 있었다. 운영은 18:50 KST부터 이 커밋으로 돈다. gtm agent 실행 기록의 `code_version`(`9955c0e5c144`)으로 확인했다.
- **바뀐 동작.** 회사 후보 메일은 한 사람을 내세운 제목, 이름 인사, 한 명 자세히 + 두 명 한 줄 + "전체 N명 보기", 박스·버튼 없는 텍스트 링크와 답장 안내로 바뀌었다. Harper가 쓰는 소개 메일 초안은 소개받는 사람 이름으로 시작하는 제목과 다섯 줄 안팎이며, 줄마다 한 문단이다. 메일에서 부르는 이름은 `mailCallName`을 따른다. 이미 만든 메일의 재시도는 저장된 내용 그대로 보낸다.

## 2026-11-25 LinkedIn 회사 정보 원본 저장, 회사 상세 학교·지역 통계 (운영 DB·수집·Worker·웹)

사용자 승인으로 이 세션의 변경만 내보냈다. 같은 checkout의 다른 세션 변경은 넣지 않았다.

- **운영 DB.** 스키마 변경은 없다. S3 `harper-raw/company_li/`의 `harvestapi/linkedin-company` 원본 31,389개로 `company_db.harvestapi_information`·`last_harvestapi_updated_at`을 채웠다(29,198행, 15:5x KST). 이미 더 최신 원본이 있는 423행은 그대로 두었고, 주소로 맞춘 행에도 `linkedin_company_id`는 채우지 않았다. 원본 보유 3,522 → 32,717곳, 학교 통계 12,213곳.
- **수집.** data_sc `372081e`(로컬 커밋, 미push)의 7개 파일을 직전 release에 overlay해 `26e0303-collection-20261125-57b85c37aa16`을 만들고 `collection-current`만 바꿨다. 모든 수집 경로가 회사 정보 원본을 저장하고, 매월 회사 정보 작업이 최근 90일 추천 상위 3,000곳을 90일마다 다시 수집한다(서버 dry-run 2,132곳, 약 $8.5). 다음 실행은 12/2 06:00 KST.
- **Worker.** [harper_worker#77](https://github.com/matchharper/harper_worker/pull/77)을 머지하고 `b8afd98` release로 `opportunity-current`를 바꿔 scheduler만 재시작했다. 바뀐 `company/tools.py`를 불러오는 상시 서비스는 없어 다른 서비스는 그대로 두었다. 기록은 `deployment-records/20261125/worker-b8afd98/`.
- **웹.** [#455](https://github.com/matchharper/harper_beta/pull/455)를 `dev`에 합치고 [#458](https://github.com/matchharper/harper_beta/pull/458)로 `main`에 머지했다(`cb67a62b`). Vercel production `dpl_D2UMqTN3WBFU7RjdkWLbWKwchrNa` Ready, `matchharper.com`이 이 커밋을 서비스한다(16:5x KST 전후). `baekbeans-projects` 쪽 배포 기록은 이번에도 실패로 끝났고 운영과 무관하다.
- **Notion.** "채용 공고 수집" 문서에 회사 정보 갱신 대상과 원본 저장을 반영했다.

## 2026-11-25 정기 실행의 기회 도구, 기회 상세 화면, 프롬프트 파일 분리 (#445) — 웹 배포

#445를 #446(dev → main, 머지 커밋 `09e06bf2`)으로 운영에 배포했다. Vercel production `dpl_7xLaWXzXUM5d6qp2jgXS9ZgANk6n` Ready, `matchharper.com`이 이 커밋을 서비스한다(11/25 10:53 KST 전후). Worker 변경은 없다.

- 정기 Career 실행이 첫 호출부터 opportunities 능력(`search_opportunities` 등)과 `opportunity_search` handbook을 받는다. 기회 탐색 실행이면 그 매칭에서 아직 추천하지 않은 후보를 실행 입력에 넣는다.
- 기회 상세·공고 상세·회사 탭·비슷한 기회 화면과 회사 프로필 API, Career 프롬프트의 Markdown 파일 분리, `/ops/update-metrics`의 변화 추적과 차트가 함께 나갔다.
- 함께 쓰는 운영 DB 변경 `20261124150000_ops_tracked_changes.sql`은 11/24에 먼저 적용했다(아래 기록). 배포 전에 운영에 표가 있는 것을 다시 확인했다.
- 같은 커밋으로 다른 Vercel 계정(`baekbeans-projects`)에도 production 배포 기록이 생겨 곧바로 실패로 끝났다. 지난 배포(#444)에는 없던 기록이다. 운영 도메인은 `harper-108ca378/harper-beta` 배포가 서비스한다.


## 2026-11-25 CRM 단체 메일마다 보내는 사람 정하기, 웹 발송에 수신거부 추가 (운영 DB·Worker·웹)

사용자 승인으로 이 세션의 변경만 내보냈다. 같은 checkout의 다른 세션 변경은 넣지 않았다.

- **운영 DB.** [`20261125120000_crm_broadcast_sender.sql`](../../supabase/migrations/20261125120000_crm_broadcast_sender.sql)을 적용했다(이력 `20261125051712 crm_broadcast_sender`, 14:17 KST 전후, 한 transaction, `lock_timeout` 3초). `crm_email_broadcasts.from_email`을 더했고, `list_crm_email_broadcasts`는 이 값을 돌려주며(반환 칸이 바뀌어 drop 후 다시 만들고 `service_role`에만 실행 권한), `queue_crm_email_broadcast`는 이 값을 각 발송 행의 `payload.from`에 복사한다. 적용 전 진행 중인 CRM 발송은 0건이었고, 같은 내용을 rollback transaction에서 먼저 돌려 확인했다.
- **Worker.** [harper_worker#76](https://github.com/matchharper/harper_worker/pull/76)을 머지하고 `551a769f`로 release를 만들었다. 14:19 KST에 이메일 답장 worker의 `release.conf`만 바꾸고(이전 파일 `release.conf.bak-20261125`) 재시작했다. 직전 처리 중인 `email_reply_jobs`·`contact_queue`는 0건이었다. Opportunity(`opportunity-current`는 `0884198f`)와 company-first, external-sourcing, found-items-expiry, slack-agent는 바뀐 모듈(`email_reply.*`)을 쓰지 않아 그대로 두었다. 서버 기록은 `/home/ec2-user/deployment-records/20261125/`, [사건 #1 댓글](https://github.com/matchharper/harper_incidents/issues/1#issuecomment-7153664833)에 있다.
- **실제 발송 경로.** chris@로 250명씩 다시 확정하자 첫 6통이 hello@로 나갔다. 단체 메일(`contact_queue` type `crm_broadcast`)은 Worker가 아니라 웹 메일 런타임(`src/lib/email/runtime/contact.ts`)이 보내고 있었다. 이 런타임에는 11/23의 수신거부 링크와 `List-Unsubscribe` 헤더도 없어서, 11/25 오전의 500통과 이 6통(모두 506통)이 수신거부 링크 없이 나갔다(Resend 원문으로 확인). 두 메일을 일시중지하고 런타임이 발신자·수신거부 줄·원클릭 헤더를 쓰도록 고쳤다. 위 Worker 변경은 CRM 발송에 쓰이지 않는다.
- **웹.** [#447](https://github.com/matchharper/harper_beta/pull/447)을 `dev`에 합치고 [#448](https://github.com/matchharper/harper_beta/pull/448)로 `main`에 머지했다(`9bbc950e`). 운영으로 나간 커밋은 `d33e8d75`·`53c7dfef`뿐이고, 같은 checkout의 다른 세션 변경은 넣지 않았다. Vercel 운영 배포 `dpl_FAkJKb3LxJpyNz2Wyye4cBhJQHSh`가 14:48 KST에 Ready가 되어 `matchharper.com`에 붙었다.
- **배포 뒤 확인과 재개.** 같은 본문의 '발송 확인용' 단체 메일(본인 계정 1명)을 실제 런타임으로 보내, 받은 메일에서 발신자 `Chris Heo <chris@matchharper.com>`, 수신거부 링크, `List-Unsubscribe`·`List-Unsubscribe-Post`, DKIM·SPF·DMARC 통과를 확인했다(Gmail은 프로모션 탭). 14:51 KST에 두 메일을 다시 시작했다.
- **Notion.** "Career Harper — 현재 가능한 기능과 한계"의 11/25 항목에 단체 메일(발신자, 실제 수신거부, 이메일당 최근 가입 계정)을 넣고, 11/24에 적은 수신거부가 이번 배포 전에는 실제 발송에 없었다고 밝혔다.
- 이 migration을 다시 적용하지 않는다.

## 2026-11-25 CRM 단체 메일은 이메일마다 가장 최근 가입 계정에만 (운영 DB만, 웹·Worker 변경 없음)

사용자 승인으로 [`20261125090000_crm_broadcast_newest_account_per_email.sql`](../../supabase/migrations/20261125090000_crm_broadcast_newest_account_per_email.sql)을 운영에 적용했다(이력 version `20261125012631 crm_broadcast_newest_account_per_email`, 10:26 KST 전후, 한 transaction, `lock_timeout` 3초). `count_crm_email_broadcast_recipients`와 `queue_crm_email_broadcast`가 같은 이메일의 삭제되지 않은 계정 중 가장 최근에 가입한 계정만 고른다. 그 계정이 수신거부했거나 연락을 껐으면 옛 계정으로 대신 보내지 않는다.

- 적용 전 두 함수의 운영 본문이 `20261123160000_crm_broadcast_unsubscribe.sql`과 같은 것을 확인했다. 같은 내용을 rollback transaction에서 먼저 실행해 ko 초안의 발송 확정이 2,487건(이메일 모두 다름, 테스트 계정 0건)을 넣는 것을 확인했다.
- 적용 뒤 두 함수 본문이 로컬 정본과 같고, 실행 권한은 그대로 `service_role`뿐이다. 대상(온보딩 완료자)은 ko 2,493 → 2,487명, en 3,703 → 3,701명이다.
- 테스트 계정(`talent_test_accounts`)은 이 변경 전부터 빠진다. 등록되면 `dont_share`로 고정되고, `contact_queue` 트리거가 큐 행을 취소한다. 적용 시점에 대상 안의 테스트 계정은 0명이었다. 팀원 계정(@matchharper.com 등)은 테스트 계정이 아니어서 대상에 남는다.
- 이 migration을 다시 적용하지 않는다.

## 2026-11-25 Harper 재설계 migration 5개 (운영 DB만, 웹·Worker 미배포)

사용자 승인("전부 운영 DB에 적용해도 되니까 좀 제대로 테스트해봐")으로 재설계 브랜치(`claude/harper-redesign`)의 migration 5개를 운영에 적용했다(20:16~20:18 KST). 운영 웹은 여전히 `main`의 이전 런타임이다.

- 이력 `20261125111631 career_closure_notice_after_own_close` ← [`20261125120000`](../../supabase/migrations/20261125120000_career_closure_notice_after_own_close.sql): 회사 결정 뒤 카드를 닫아도 종료 소식이 전달된다.
- 이력 `20261125111700 career_appointment_day_before` ← [`20261125130000`](../../supabase/migrations/20261125130000_career_appointment_day_before.sql): 하루 확인이 내일 약속까지 모은다. 이전 런타임의 하루 실행도 약속 전날 깨어난다.
- 이력 `20261125111722 career_memory_review`, `20261125111820 career_memory_review_harper_days` ← [`20261125150000`](../../supabase/migrations/20261125150000_career_memory_review.sql), [`20261125200000`](../../supabase/migrations/20261125200000_career_memory_review_harper_days.sql): `enqueue_career_memory_reviews`. 재설계 코드(`schedules/daily.ts`)만 부른다.
- 이력 `20261125111726 career_mail_contexts_cleared` ← [`20261125151000`](../../supabase/migrations/20261125151000_career_mail_contexts_cleared.sql): Gmail 연결이 지워지거나 상태가 바뀌면(만료 포함) 마지막 출처가 메일인 `talent_contexts` 행을 지운다. 운영에 이미 있는 메일 출처 note 정리 trigger(`20261119210000`)와 같은 조건이다. trigger가 쓰는 열이 운영에 모두 있는지 확인했다.
- 적용 전 `career_daily_source_current`·`collect_career_daily_sources`의 운영 본문이 로컬 기준본과 같은지 보고, 바뀐 곳이 의도한 부분(종료 소식, 약속 전날)뿐임을 확인했다.

**같은 날 추가 적용:** 사용자가 위험(아래)을 듣고 "운영 DB 반영해"라고 해서 [`20261125100000_harper_periodic_run.sql`](../../supabase/migrations/20261125100000_harper_periodic_run.sql)도 적용했다(이력 `20261125115054 harper_periodic_run`, 20:50 KST 전후). 예약 9,625건의 제목과 표시가 바뀌는 데 약 4분 걸렸다(행마다 `career_discovery_schedule_index` trigger). 외부 추천을 꺼서 멈췄던 예약이 다시 켜져 활성 예약이 4,631건에서 4,968건이 됐고, 다음 실행 시각은 한 주기 안에 흩어 놓았다.
- 운영 웹은 아직 이전 런타임이다. 이전 런타임은 외부 추천 범위(`external_recommendations`)로 추천을 끈 사람을 걸러 왔는데, 새 실행 범위는 `career_periodic`이다. 재설계 웹이 배포되기 전까지는 추천을 끈 사람에게 외부 추천이 갈 수 있다.
- `complete_career_follow_evaluation`은 더 이상 실행을 만들지 않는다. 재설계는 팔로우 변화를 3일 실행 입력으로 읽는다. 이전 런타임에서는 배포 전까지 팔로우한 회사의 변화로 깨어나는 실행이 없다.

## 2026-11-24 가입을 마치지 않은 사람의 첫 연락과 가입 양식 이동 (#441) — 웹 배포 후 운영 DB 적용

#441을 dev에 머지하고 #442(dev → main, 머지 커밋 `bdccda4a`)로 운영에 배포했다. Vercel production `dpl_4vWnQF2fUoCuYJGGb9FNhYBY2naV` Ready, `matchharper.com`이 이 커밋을 서비스한다(11/24 18:04 KST 전후). 함께 나간 #440은 안 본 답장 메일 배포 기록이다. #440이 `OpsEmailActionMetrics` 파일들을 지우면서 import를 남겨 dev preview 빌드가 실패했고, #441에서 그 import를 지웠다.

- 첫 연락 지침이 가입 양식을 마치지 않은 사람에게 그 사실을 준다. Career를 열면 양식으로 돌아가고, 메일 답장은 양식 없이도 닿는다. 판단 조건은 가입 양식 이동과 같다.
- 모델이 읽는 예약 표시, main prompt, 능력 목록, proactive handbook, 배경 실행 지침에서 "opted-in"을 뺐다.
- `/career`는 Harper 메일을 받았어도 가입을 마치지 않은 사람(`is_onboarding_done` 아님, 대화 단계 `profile`)을 `/career/onboarding`으로 보낸다.
- 웹 배포 뒤 사용자 승인으로 [`20261124180000_career_presignup_reservation.sql`](../../supabase/migrations/20261124180000_career_presignup_reservation.sql)을 운영에 적용했다(운영 이력 `20261124090814 career_presignup_reservation`, 18:08 KST 전후, 한 transaction, `lock_timeout` 3초). 적용 전 `ensure_career_check_in` 본문이 11/06 정의와 같은지(md5 `4fdba25c`) 확인했고, 진행 중인 예약 실행은 0건이었다. 적용 뒤 함수에 가입 완료 전환이 들어갔고 anon은 실행할 수 없다. 가입 전 기본 문구 2,660행이 새 문구로 바뀌었다. 가입한 사람에게 남아 있던 가입 전 예약 543행은 일반 탐색 지시문과 `flexibleTiming=true`로 바뀌었고, 시각과 상태는 그대로다. 같은 문장으로 시작하지만 Harper가 고쳐 쓴 115행은 그대로 둔다. 가입을 마치는 순간의 전환은 PGlite 테스트로만 확인했고, 운영에서 실제로 가입을 마친 사람의 행으로는 아직 확인하지 않았다.

## 2026-11-24 배포 후 실험중인 지표의 추적 상태 테이블 (운영 DB만, 웹 미배포)

사용자 승인으로 [`20261124150000_ops_tracked_changes.sql`](../../supabase/migrations/20261124150000_ops_tracked_changes.sql)을 운영에 적용했다(이력 version `20261124062349 ops_tracked_changes`, 15:23 KST 전후). 적용 전에는 표가 없었다. 새 표 `ops_tracked_changes`는 `key`, `data`(JSON, 지금은 `endedAt`만), `updated_at` 세 칼럼이다. RLS를 켰고 `service_role`만 쓸 수 있다. 앱 서버 코드로 임시 key의 추적 종료·재개를 한 번씩 저장하고 읽은 뒤 그 행을 지웠다. 지금 표는 비어 있다. 지금 배포된 웹은 이 표를 쓰지 않는다. `/ops/update-metrics`의 '추적 종료' 버튼은 웹 배포 뒤에 동작한다. 이 migration을 다시 적용하지 않는다.

## 2026-11-23 대신 지원 개선 (#391·#431) — 운영 DB 선반영 후 웹 배포

사용자 승인으로 아래 migration 3개를 운영에 먼저 적용했다(11/23 22:25 KST 전후, 각 한 transaction, `lock_timeout` 3초). 적용 뒤 함수 5개의 본문이 로컬 정본과 같은지(md5), `service_role`만 실행할 수 있는지 확인했다. 웹은 #391·#431을 dev에 머지한 뒤 main에 올려 배포했다.

| 로컬 정본 | 운영 이력 | 내용 |
| --- | --- | --- |
| `20261123110000_talent_role_stage_actor.sql` | `20261123132525 talent_role_stage_actor` | `move_talent_role_saved_stage_v2`: v1으로 단계를 바꾸고 같은 활동 행에 `actor`(user/harper/harper_submission) 기록. 웹 코드가 v2를 부르므로 웹보다 먼저 |
| `20261123100100_career_retry_unsubmitted_application.sql` | `20261123132529 career_retry_unsubmitted_application` | `release_unsubmitted_career_effect_v1`: `submitted=no`로 끝난 역할 지원 실행에 묶인 effect를 다시 reserved로 |
| `20261123070000_career_gmail_review_waits_its_turn.sql` (#391) | `20261123132622 career_gmail_review_waits_its_turn` | Gmail 연결 뒤 받은편지함 검토를 `gmail_review`로 기록하고 다른 Career 작업이 없을 때 시작. 구 웹은 연결 뒤 검토를 바로 시작하지 않을 뿐 오류는 없다 |

되돌릴 때는 웹을 먼저 되돌린 뒤 v2·release 함수와 `career_start_gmail_review_v1`을 지우고, `confirm_career_gmail_connection_v1`·`queue_career_event`를 적용 전 운영 정의로 되돌린다(적용 전 정의는 #431 PR 대화에 남김).
## 2026-11-21 Career 텍스트 id 조회·회사 사실 조회 인덱스 (운영 DB만)

공개 색인을 멈춘 뒤에도 DB가 과부하였다(11/21 11~20시 KST 시간당 10초 넘는 쿼리 298~481건, statement timeout 40~68건). 5분 표본에서 웹 결과 저장(`career_capture_public_source_v1`), 회사 자료 읽기(`career_read_company_datas_v2`), 회사 사실(`career_company_facts_v1`)이 많은 시간을 썼다. 앞의 둘은 id를 글자로 바꿔 비교하는 조회(`documents.id::text = resource_ref->>'id'`, `career_public_observations.resource_ref->>'id'`, `company_db.id::text`)가 인덱스를 못 타 표 전체를 훑었다.

사용자 승인으로 `supabase/migrations/20261121130000_career_text_id_lookup_indexes.sql`의 인덱스 4개를 운영에 `CREATE INDEX CONCURRENTLY`로 하나씩 만들었다(11/21 20:4x KST). 각각 2~6초 걸렸고 모두 valid다. 운영 이력은 `20261121115246 career_text_id_lookup_indexes`다. 함수와 데이터는 바꾸지 않았다. 되돌릴 때는 인덱스를 지운다.

| 조회 (운영, 같은 인자) | 전 | 후 |
| --- | --: | --: |
| `career_read_company_datas_v2`, 회사 29곳 | 16.2초 | 0.32초 |
| `career_company_datum_json_v1`, 개요 14개 | 16.5초 | 0.17초 |
| 웹 저장 trigger의 관찰 기록 찾기 | 0.9초 | 0.16초 |
| `company_db` id 글자 비교 | 3.9초 | 0.15초 |
| `career_company_facts_v1`, 회사 33곳 | 18.5초 | 2.8초 |

0.15초 안팎은 측정한 곳과 DB 사이의 왕복 시간이다. DB 실행 시간은 5분 3,717초(평균 12.4개가 동시에 실행)에서 인덱스 뒤 10분 1,262초(2.1개)로 줄었다. 10초 넘는 쿼리는 10분당 55~109건(시간 초과 6~18건)에서 인덱스 직후 10분 14건(1건), 다음 10분 0건이 됐다. 저녁 시간대의 첫 30분만 본 것이라 낮 시간대에 다시 확인해야 한다. 공고 검색 SQL(`search_external_roles_filter_first`)은 고치지 않았다.

## 2026-11-24 안 본 답장 메일은 Harper를 닫았을 때만 (웹·운영 DB)

같은 날 배포한 '안 본 답장 메일'은 채팅이 5분 동안 화면에 안 보이면 메일 후보가 됐다. 다른 탭·앱이나 Harper 안 다른 화면도 해당됐다. 사용자가 탭이나 브라우저를 닫았을 때만, 3분 넘게 걸린 답장이 30분 동안 안 보일 때만 보내도록 고쳤다([#438](https://github.com/matchharper/harper_beta/pull/438)). 처음 배포부터 이 수정까지 이 경로로 만들어진 실행은 0건이라 잘못 나간 메일은 없다.

- **운영 DB.** 사용자 요청으로 [`20261124120000_career_reply_unseen_after_close.sql`](../../supabase/migrations/20261124120000_career_reply_unseen_after_close.sql)을 웹 머지 전에 적용했다(이력 이름 `career_reply_unseen_after_close`). 새 테이블 `career_page_presence`와 함수 `mark_career_page_presence_v1`, `career_pages_closed_v1`, `admit_career_unseen_replies_v2`를 만들고 `career_unseen_reply_current_v1`, `admit_career_unseen_replies_v1`(이제 v2를 부름)을 바꿨다. 다섯 함수 본문 md5가 파일과 같고 실행 권한은 `service_role`뿐이다. 이전 정의는 `20261123150000_career_reply_unseen_email.sql`과 같다. 다시 적용하지 않는다.
- **웹.** [#439](https://github.com/matchharper/harper_beta/pull/439)로 `main`에 머지했다(`9b8b3512`). 15:17 KST에 운영 배포가 성공했고, 배포 직후 Career 페이지의 열림 기록이 쌓이기 시작했다.

## 2026-11-24 로컬 전체 배포 (웹·Worker·운영 DB 함수 3개)

사용자가 "전체 배포해"라고 요청했다. 두 checkout의 커밋과 미커밋 변경을 모두 커밋해 내보냈다.

- **운영 DB.** 함수 3개를 먼저 적용했다. 적용 전 본문을 백업했고(workspace `deploy-backups/20261124/`), 적용 뒤 본문 md5가 파일과 같음을 확인했다. 실행 권한은 바뀌지 않았다. 아래 함수를 다시 적용하지 않는다.
  - `get_ops_talent_action_logs_v1`: [`20261123140000`](../../supabase/migrations/20261123140000_ops_talent_action_logs_career_coaching.sql), 이력 `ops_talent_action_logs_career_coaching`
  - `finish_career_agent_email`: [`20261123170000`](../../supabase/migrations/20261123170000_career_email_history_without_footer.sql)의 함수 부분만, 이력 `career_email_history_without_footer_function`. 이 파일 아래쪽의 기존 메일 기록 정리(update 2개)는 적용하지 않았다. 대상이 파일 설명(276통)과 달리 보낸 메일 기록 76,472행 중 73,798행(본문 175MB)이라서다. 적용하려면 따로 승인을 받는다.
  - `mutate_talent_career_coaching_activity`: [`20261124100000`](../../supabase/migrations/20261124100000_career_coaching_start_without_agenda.sql), 이력 `career_coaching_start_without_agenda` ([사건 #124](https://github.com/matchharper/harper_incidents/issues/124))
  - 인덱스 `talent_external_evaluations_run_id_idx`(`20261123120000`)는 이미 있었다. 나머지 새 migration은 이미 운영 이력에 있었다.
- **웹.** [#435](https://github.com/matchharper/harper_beta/pull/435)로 `dev`에 합치고 [#436](https://github.com/matchharper/harper_beta/pull/436)으로 `main`에 머지했다(`7a683fc1`). 운영으로 나간 커밋은 10개다(`b0d40de3`~`adcb1b50`). `origin/dev`와 합칠 때 생긴 충돌 처리는 #435 본문에 있다. `20261121120000_ops_metrics_event_paths.sql`은 지운 상태로 남겼다. Vercel 운영 배포 `dpl_74ANH88Eh1uLYnwoHn3nHHgFR7bp`가 14:10 KST에 Ready가 되어 `matchharper.com`에 붙었다. 앞서 쌓인 프리뷰 빌드 때문에 약 12분 기다렸다. 배포 뒤 15분 동안 새 런타임 오류 묶음은 없었다.
- **Notion.** "Career Harper — 현재 가능한 기능과 한계"에 이번 변경(가입 직후 첫 인사, 보지 못한 답장 메일, 메일 선택지 버튼, 단체 메일 수신거부, 팀 전달, 긴 입력·반복 실패, 코칭 시작, 보낸 메일 기록, 회사 설명 번역, 화면)을 넣었다. "추천 방식 — 외부 공고와 내부 연결"에서는 가입 직후 내부 Role 사전 채점 문장을 고쳤다.
- **Worker.** [harper_worker#75](https://github.com/matchharper/harper_worker/pull/75)를 머지하고 `0884198f`로 release를 만들었다. 13:58 KST에 `opportunity-current`를 바꾸고 scheduler만 재시작했다. 6개 슬롯이 모두 새 revision으로 돌고, 전환 뒤 실패한 run은 없다. 13:59에 이메일 답장 worker의 `release.conf`를 바꾸고(이전 파일 `release.conf.bak-20261124`) 재시작했다. company-first, external-sourcing, found-items-expiry, slack-agent는 바뀐 모듈(`opp.worker`, `email_reply.*`)을 쓰지 않아 그대로 두었다. 서버 기록은 `/home/ec2-user/deployment-records/20261124`, [사건 #1 댓글](https://github.com/matchharper/harper_incidents/issues/1#issuecomment-7122527385)에 있다.

## 2026-11-24 Career 연속 실패 상한 RPC와 실패 안내 번역 (운영 DB·번역 DB만, 웹 미배포)

사용자 요청으로 커밋 `6cb3c1fc`의 migration [`20261123180000_career_invocation_failure_limit.sql`](../../supabase/migrations/20261123180000_career_invocation_failure_limit.sql)을 운영 DB에 적용했다(이력 version `20261123161608`, 11/24 01:16 KST). 적용 전에는 함수가 없었다. 적용 뒤 함수 본문 md5가 파일과 같고(`c9e75721…`), 실행 권한은 service_role뿐이며 `claim_career_invocations`는 바뀌지 않았다. 지금 배포된 웹은 이 함수를 부르지 않으므로 동작이 바뀌지 않는다.

같은 요청으로 `pnpm translation:sync`를 실행했다. 처음 계획에는 새 key가 잡히지 않았다. 구현할 때 `ko.ts`·`en.ts`의 `career` 묶음에 직접 넣어 두어서다. 그 줄을 빼고 다시 계획을 만들어 `career.chat.turn_failed` 하나를 직접 번역했다. DB에는 이 key의 ko·en 2행만 올렸다(en: "I couldn't put together a reply. Send the same message again and I'll start over."). 같은 실행이 DB 값 47개를 로컬 사전으로 가져왔다. 16개 key는 새로 들어왔고 31개는 값이 바뀌었다. 새로 들어온 key에는 원하는 조건 화면에서 쓰지 않게 된 `career.profile.context.pinned.*`·`blank` 6개도 있다(DB 행은 지우지 않는 규칙). `translation:check-career`의 실패는 11/12에 커밋된 `preview/concepts/data.ts`의 `ui.*` key 누락뿐이다. 웹 배포 전이다. 이 migration과 번역 행은 다시 적용하지 않는다.

## 2026-11-23 context window 초과로 멈춘 Career 대화 중단 (운영 DB 1건, 코드 변경 없음)

대화 8391f42d(사용자 5b62ec6f)의 invocation b57d0d70이 2MB 붙여넣기(메시지 512089) 때문에 context window 초과로 23시간 동안 약 5,240번 다시 실행됐다. 사용자 요청으로 22:44 KST에 제품의 '중단'과 같은 `stop_career_conversation`을 불러 끝냈다. 미리 열린 폼·브라우저·작업이 없는 것을 확인했고, 이 함수는 invocation 종료, 512616의 `careerTurnStopped` 표시, 실행 상태 정리(220만 자 → 3만 4천 자), 정리 invocation 생성만 했다. 그 뒤 이 대화의 실행·오류 로그는 없다. 512089는 이력에 남아 있어, 이 사용자가 새 메시지를 보내면 수정 배포 전까지 같은 실패가 다시 시작된다. 수정 설계는 [큰 입력과 재시도 상한](../career-large-input-and-retry-limit-design-ko.md)에 있다.

## 2026-11-23 Brief key를 update로 설정·해제 (운영 DB만, 웹 미배포)

`write_talent_context`가 Brief에 호환 key를 주거나 지울 수 있게 하면서, 공통 RPC `mutate_talent_contexts`의 update가 `key`를 받게 했다. 값이 있으면 설정하고 빈 문자열이면 지운다. Memory 행에 key를 주면 다른 update 오류와 같이 `PT409`로 거절한다. 사용자 승인으로 운영 DB에 [`20261123170000_talent_context_update_key.sql`](../../supabase/migrations/20261123170000_talent_context_update_key.sql)을 적용했다(이력 version `20261123132749`, 22:27 KST). 적용 전 운영 함수 본문이 이 파일의 기준본과 같은지 md5로 대조했고(`0114a766…` → `1ec17a84…`), 실행 권한(`service_role`)과 `security definer`·`search_path`는 그대로다. 되돌리는 transaction 안의 임시 사용자로 key 설정, 다른 행이 가진 key 요청(`23505`, `talent_contexts_active_key_uidx`), 빈 문자열로 해제, Memory key 거절을 확인했고 남은 행은 없다. 지금 배포된 웹은 update에 key를 보내지 않으므로 동작이 바뀌지 않는다. 원하는 조건 화면의 고정 칸 제거와 `write_talent_context` key는 웹 배포 전이다. 이 migration을 다시 적용하지 않는다.

## 2026-11-23 /ops 옛 기준 리텐션 집계 삭제 (운영 DB 행 1개)

`ops_metric_snapshots`의 `local:talent-metrics:retention:last90:week:` 행은 11:00 KST에 집계돼 리텐션 기준 변경(`20261123110000`, 11:50 KST 적용) 전 값이었다(10/19 가입 주 W4 35.2%, 11/09 가입 주 W1 40.4%). 사용자 승인으로 이 행만 지웠다. 저장 결과는 빌드와 시각으로만 오래됐는지 판단하므로, 위 리텐션 항목의 "5분이 지나면 다시 집계한다"는 옛 값을 먼저 보여 준 뒤 바뀐다는 뜻이다. 앞으로 지표 함수를 바꾸는 migration은 같은 transaction에서 그 지표의 저장 행을 지운다([metricSnapshots.ts](../../src/lib/ops/metricSnapshots.ts)). 남은 12행은 모두 기준을 바꾼 뒤 집계한 것이다. 운영 웹은 아직 저장 결과를 쓰지 않는다.

## 2026-11-23 안 본 Career 답장 메일 (운영 DB만, 웹 미배포)

사용자가 질문하고 떠나 보지 못한 답장을 원본 Career agent가 메일로도 전하게 했다([harness 3.2](../career-agent-harness-ko.md)). 사용자 승인으로 운영 DB에 테이블과 함수만 만들었다. 웹 코드는 배포하지 않았다. 아래 migration을 다시 적용하지 않는다.

- **migration.** `supabase/migrations/20261123150000_career_reply_unseen_email.sql`(md5 `e42e99ba…`)을 `lock_timeout` 3초로 적용했다. 이력에는 `20261123100045 career_reply_unseen_email`로 남았다. 새 테이블 `career_conversation_seen`과 함수 `mark_career_messages_seen_v1`, `career_unseen_reply_current_v1`, `admit_career_unseen_replies_v1`을 만들었다. 기존 테이블과 함수는 바꾸지 않았다.
- **확인.** 세 함수의 운영 정의가 로컬 파일과 같다(PG 17 PGlite에서 만든 정의와 md5 일치). 실행 권한은 `service_role`에만 있고, 테이블은 RLS를 켰다. 운영에서 한 번씩 호출해 보니 만든 실행 0건, 기록 0행이었다. 아직 읽음 기록이 없으므로 웹을 배포하기 전에는 아무 실행도 만들어지지 않는다. 같은 스캔 쿼리(읽음 join 제외)는 운영 데이터에서 80ms가 걸렸고 인덱스를 탔다.
- **남은 것.** 웹을 배포해야 브라우저가 읽음을 기록하고, `collect_due`가 안 본 답장을 찾기 시작한다. 배포 뒤에는 `career_reply_unseen` 실행 몇 건의 실제 모델 입력, 메일 여부와 내용, 비용을 확인한다.

## 2026-11-23 /ops 주간 리텐션에서 Harper 비용 기록 제외 (운영 DB만, 웹 배포 필요 없음)

`career_provider_usage`는 Harper 서버가 외부 서비스를 부를 때 남기는 비용 기록인데, 이름이 `career_`로 시작해 11/17부터 리텐션의 활동으로 세어졌다. 11/16 주에 활동으로 잡힌 사람의 42%가 이 기록만 있었다. 11/22 migration(`20261122080000`)은 DAU·WAU에서만 이 기록을 뺐다. 사용자 승인으로 리텐션 함수에서도 뺐다. 아래 migration을 다시 적용하지 않는다.

- **migration.** `supabase/migrations/20261123110000_ops_retention_exclude_provider_usage.sql`을 적용했고 이력에는 `20261123025041 ops_retention_exclude_provider_usage`로 남았다. 운영 정의(md5 `5fb19370…`, `20261121090000`과 같음)에 logs 조건 한 줄만 더했다.
- **확인.** 운영 정의가 로컬 파일과 같고(md5 `3d5ef3df…`), anon·authenticated는 실행할 수 없다. 9/28~11/23로 조회하면 11/17 이전 칸은 그대로이고 11/16 주 칸만 내려간다. 10/19 가입 주 W4는 35.2%에서 17.4%로, 11/09 가입 주 W1은 40.4%에서 29.8%로 바뀌었다.
- **남은 것.** 웹은 같은 RPC를 읽으므로 배포할 것이 없다. 화면은 저장된 집계(`ops_metric_snapshots`)를 먼저 보여 주고 5분이 지나면 다시 집계한다.

## 2026-11-23 /ops 전환 지표 v2 (운영 DB만, 웹 미배포)

온보딩 14일 완료율과 internal 추천 14일 수락률은 14일이 지난 가입자·추천만 분모에 넣었다. 그래서 최근 주는 표본이 몇 명뿐이라 값이 튀었다(11/9 주 internal 수락률이 37쌍 중 16.2%, 전체로는 277쌍 중 43.3%). 사용자 승인으로 운영 DB에 그 기간 가입자·추천 전원을 분모로 두는 `get_ops_talent_metrics_conversion_v2`를 추가했다. 아래 migration을 다시 적용하지 않는다.

- **migration.** `supabase/migrations/20261123100000_ops_conversion_metrics_v2_all_signups.sql`을 적용했고 이력에는 `20261123020429 ops_conversion_metrics_v2_all_signups`로 남았다. 운영 `_v1` 정의를 그대로 옮긴 뒤 14일 경과 조건 4곳과 분모 필드 이름(`internalRecommendationPairCount`, `onboardingSignupCount`)만 바꿨다. 배포된 웹이 읽는 `_v1`은 그대로다(md5 `85eef47e…`).
- **확인.** 운영 `_v2` 정의가 로컬 파일과 같고(md5 `d303be0b…`), anon·authenticated는 실행할 수 없다. 로컬 서버 코드로 10/19~11/23 주간을 읽어 11/9 주 온보딩 63.1%·internal 43.3%, 11/16 주 64.1%·43.1%가 나오는 것을 확인했다.
- **남은 것.** 웹 코드(`RPC_BY_SECTION.conversion`이 `_v2`를 부른다)를 배포해야 운영 화면이 바뀐다. 배포 뒤 `_v1`을 지울지는 따로 정한다.

## 2026-11-23 /ops 지표 집계 결과 저장 테이블 (운영 DB만, 웹 미배포)

`/ops` 지표 화면을 열 때마다 로딩이 길다는 보고를 받았다. 화면마다 기간 전체를 다시 집계했고, 결과는 서버 인스턴스 메모리와 브라우저에 2분만 남았다. 사용자 승인으로 운영 DB에 테이블만 만들었고, 웹 코드는 배포하지 않았다. 아래 migration을 다시 적용하지 않는다.

- **측정(운영 DB, 90일·주 단위).** 단독 실행 기준 업데이트 지표 가입 33초·LLM 비용 42초, overview 가입 13초, engagement 11초였다. 화면처럼 동시에 보내면 업데이트 지표 66초, Talent 지표 29초가 걸렸다.
- **migration.** `supabase/migrations/20261123090000_ops_metric_snapshots.sql`을 한 transaction에서 실행하고(`lock_timeout` 3초) 이력에 `20261123015252 ops_metric_snapshots`로 기록했다. 새 테이블 하나뿐이며 RLS를 켜고 `service_role`만 쓴다.
- **확인.** 로컬 서버 코드로 운영 DB에 붙여 보니 업데이트 지표는 처음 72초, 다시 열면 0.18초였다. 다시 집계 버튼은 0.4초 안에 돌아오고, 집계는 응답 뒤에 한 번만 돈다. Talent 지표(overview·engagement·retention)는 처음 49초, 다시 열면 0.18초였다. 저장한 값은 계산한 값과 같았다. conversion은 `get_ops_talent_metrics_conversion_v2`가 운영에 적용된 뒤 확인했다. 처음 2.8초, 다시 열면 0.19초였다.
- **남은 것.** 웹 코드를 배포해야 운영 화면에 반영된다. 로컬에서 만든 결과는 `local:` key로 저장돼 운영 화면에 섞이지 않는다.

## 2026-11-21 /ops 지표 읽기 경로 (운영 DB만, 웹·Worker 미배포)

`/ops/metrics`를 처음 열면 85초가 걸린다는 보고를 받아 원인을 측정했다. 사용자 승인으로 운영 DB에만 적용했다. 후속으로 고친 웹 코드는 로컬에만 있고 배포하지 않았다. 아래 migration을 다시 적용하지 않는다.

- **원인.** 지표 쿼리 6개가 테스트 Role 9개와 내부 Role 115개를 찾으려고 `company_roles` 29.6만 행(본문 약 530MB)을 각각 전부 읽었다. 리텐션은 코호트 활동을 하한 없이 찾느라 `logs` 인덱스 전체와 힙 36만 건을 읽어 78초가 걸렸다. 메시지는 `conversation_id`로 시작하는 인덱스를 통째로 훑었고, 활동 로그는 최근 행의 77%인 `career_tool_call`까지 힙에서 읽고 버렸다. 운영 디스크가 다른 작업으로 바빠서 같은 쿼리도 8~80초로 흔들렸다. "6일 범위가 30일보다 느리다"는 범위 탓이 아니라 처음 열 때 디스크에서 읽는 비용이다.
- **인덱스.** `company_roles_test_only_idx`(16kB), `company_roles_internal_idx`(16kB), `talent_messages_user_created_idx`(7.5MB), `logs_talent_activity_created_idx`(55MB)를 `CREATE INDEX CONCURRENTLY`로 만들고 `indisvalid`·`indisready`를 확인했다.
- **migration.** 로컬 정본 `supabase/migrations/20261121090000_ops_metrics_read_paths.sql`을 한 transaction에서 실행하고(`lock_timeout` 3초) 같은 transaction에서 이력에 `20261121015515 ops_metrics_read_paths`로 기록했다. 리텐션 함수는 활동을 기간 첫날이 속한 주부터만 읽는다. 적용 전 운영 함수 본문이 이전 정본(`20261113014810`)과 같았고, 새 함수를 세션 임시 함수로 돌려 6·30·90일 범위 모두 결과가 같음을 확인했다. 적용 후 운영 본문이 파일과 같고, 실행 권한은 `service_role`에만 있다.
- **효과(운영 측정).** 단독 실행 기준 retention 75~90초 → 2.6초(6일)·10초(30일), conversion 15초 → 4.7초, engagement 24~73초 → 8초다. 화면처럼 overview와 섹션 3개를 동시에 보내면 9~14초에 모두 끝난다. `/ops/update-metrics`의 가입 쿼리는 162초 → 82초로 `company_roles` 몫만 줄었다.
- **후속(같은 날, 사용자 요청).** 인덱스 `company_roles_hiring_post_idx`(16kB)와 `llm_logs_user_key_created_idx`(51MB)를 같은 방식으로 만들고 `llm_logs`를 ANALYZE했다. 로컬 정본 `supabase/migrations/20261121120000_ops_update_metrics_read_paths.sql`을 이력 `20261121115150 ops_update_metrics_read_paths`로 기록했다. 이 두 인덱스를 읽는 쿼리는 웹 코드라 배포 뒤에 쓰인다.
  - 업데이트 지표(웹 코드, 미배포): 채용 글 Role 19개를 한 번만 뽑아 맞추고, 1인당 3일 비용·LLM 시간은 별도 쿼리로 떼어 그 transaction에서만 `enable_indexscan = off`로 실행한다. 가입자 행은 기간 안 `llm_logs` 11.6만 페이지 중 4만 페이지에 흩어져 있다. 운영 `random_page_cost`가 1.1이라 planner는 인덱스 순서 읽기를 고르는데, DB가 바쁠 때 그 방식은 66초, 물리 순서 읽기(bitmap)는 33~35초, 이전 SQL은 76~97초였다. DB가 한가할 때는 이전 27초, 새 쿼리 25초로 차이가 작다. 이전 SQL은 바쁠 때 `readOnly`의 90초 `statement_timeout`을 넘었다. 4일 전까지의 기간에서 이전 SQL과 결과가 같음을 확인했다(1,280명).
  - overview(웹 코드, 미배포): 대신 지원 실행 건을 `id::text` 대신 uuid PK로 찾는다. 노드 기준 0.5~7초가 0.4초로 줄었고, 6일·30일 범위에서 signups·trend·applications 결과가 이전과 같다.
  - 되돌린 것: 추천 이벤트의 최근 시각 식 인덱스(`talent_opportunity_recommendation_last_event_idx`)를 만들어 시험했지만, 해당 추천이 힙 곳곳에 흩어져 있어 30일 trend가 12초에서 36초로 느려졌다. 인덱스를 지우고 쿼리 변경도 되돌렸다.
- **웹 배포 상태.** 다른 세션이 이 작업의 중간 상태를 커밋(`f0887cc8`)해 PR #421로 main에 병합했고, 11:40(UTC) 운영 Vercel 배포가 성공했다. 그 웹은 trend에 추천 최근 이벤트 조건이 남아 있지만, 인덱스를 지운 뒤로는 순차 스캔이라 이전과 같다. LLM 비용·시간은 가입 쿼리 안에서 인덱스 순서로 읽는다(DB가 바쁠 때 66초). 같은 커밋의 `20261121120000_ops_metrics_event_paths.sql`은 운영에 적용하지 않았다. 운영 이력과 맞는 정본은 그 파일을 대신하는 `20261121120000_ops_update_metrics_read_paths.sql`이다.
- **남은 것.** overview trend와 engagement는 추천 이벤트(`viewed_at`·`clicked_at`·`feedback_at`)를 찾으려고 `talent_opportunity_recommendation` 전체(약 400MB)를 순서대로 읽는다(3~14초). 업데이트 지표의 LLM 비용·시간은 `meta`(행당 약 1KB) 안에 있어 행을 읽지 않고는 구할 수 없다. 더 줄이려면 그 값을 별도 컬럼으로 기록해야 한다.

## 2026-11-21 공개 회사·웹 자료 색인 멈춤 (웹 배포)

11/20 배포로 Career 자료 색인이 운영에서 처음 돌았다. 회수 루프(`recoverResourceOperations`)가 `company_db` 회사 318,560곳 전부를 색인 대상으로 등록하고 하나씩 색인하면서 DB 실행 시간의 66~68%를 썼다([사건 #116](https://github.com/matchharper/harper_incidents/issues/116)). 그 사이 DB가 11/20 09:44와 13:18(KST)에 비정상 재시작했다. 11/21 08시부터는 회사 자료 읽기(`career_company_observations_v1`)가 30~40초씩 걸려 statement timeout으로 끊겼고, 5분마다 시간 초과가 115~158건 났다. 같은 대기 줄에 선 talent 문서 색인도 멈췄다([사건 #118](https://github.com/matchharper/harper_incidents/issues/118)).

사용자의 배포 요청으로 [#406](https://github.com/matchharper/harper_beta/pull/406)을 `dev`에, 릴리스 [#407](https://github.com/matchharper/harper_beta/pull/407)을 `main`에 병합했다. 제품 revision `415b5ff6167c6e8f59a32db44be9503005279081`의 Vercel `dpl_7ndGsPkxXqFbu9qNqWLmdkDNrg8s`가 11/21 10:49 KST에 READY다. 바뀐 동작은 이렇다.

- 회수 루프가 색인 대상을 일괄 등록하지 않는다.
- 공개 회사·웹 자료 색인 작업을 발행하지 않고, 이미 큐에 있던 작업은 DB를 건드리지 않고 끝낸다.
- 비공개 문서와 discovery 요청의 대기만 정렬 없이 고른다.

이 공개 색인을 읽는 도구나 discovery 예약은 없다. DB 변경은 하지 않았다. 이미 등록된 공개 대기 행(회사 276,981, 웹 142,310)은 지우지 않았고, 다시 쓸지는 따로 정한다.

배포 뒤 5분 동안 회사 자료 읽기, 공개 자료 나눠 보내기, 일괄 등록 호출은 0건이었고 talent 문서 59개가 색인을 마쳤다. statement timeout은 5분당 115~158건에서 3건, 다음 5분 0건으로 줄었다. 10초 넘는 쿼리는 5분당 50~69건에서 4건으로 줄었다. 예약 실행이 한 번에 10분 안팎 걸려 6자리를 채우는 문제는 이번 수정과 별개로 남아 있다. 1시간 넘게 밀린 예약도 416건 남아 있다.

## 2026-11-20 Career note·회사 탐색·채용 신호, 새 랜딩 웹·Worker 배포 (운영 DB 적용 포함)

사용자의 beta·Worker 전체 배포 요청으로 진행했다. 배포에 필요한 운영 DB 반영도 같은 요청에 포함됐다. 아래 migration을 다시 적용하지 않는다.

**운영 DB.** 웹 배포 전에 아래 6개를 적용했다. psql로 파일마다 한 transaction에서 실행하고, 같은 transaction에서 `supabase_migrations.schema_migrations`에 기록했다. 이력에는 없지만 객체가 이미 있는 11/13 Career resource migration들과, 이력의 SQL이 로컬 파일과 같은 `talent_test_accounts`·`career_persona_test_runs`·`career_mail_events`·`career_work_responsibility_routes`는 다시 적용하지 않았다.

| 로컬 정본 | 운영 version / name |
| --- | --- |
| `supabase/migrations/20261117203000_career_matching_feedback_note_never_blocks.sql` | `20261119151310 career_matching_feedback_note_never_blocks` |
| `supabase/migrations/20261118110000_career_stop_using_external_roles_enabled.sql` | `20261119151312 career_stop_using_external_roles_enabled` |
| `supabase/migrations/20261118120000_career_company_discovery.sql` | `20261119151333 career_company_discovery` (1b는 아래처럼 나눠 실행) |
| `supabase/migrations/20261119210000_career_talent_notes.sql` | `20261119152511 career_talent_notes` |
| `supabase/migrations/20261119220000_career_run_conclusions.sql` | `20261119152516 career_run_conclusions` |
| `supabase/migrations/20261119230000_career_company_hiring_signals.sql` | `20261119152518 career_company_hiring_signals` |

- `external_roles_enabled`: 바꾸는 함수 6개의 운영 정의를 적용 전에 새 정의와 비교했다. 플래그를 읽고 쓰는 부분만 달랐다. 컬럼은 남아 있고, 삭제는 별도 migration으로 한다.
- `career_company_discovery` 1b: `company_workspace`에 행을 넣을 때마다 trigger(`capture_company_info_revision_v1`)가 advisory lock을 잡는다. 한 transaction에 8.9만 행을 넣으면 운영 잠금 표(`max_locks_per_transaction` 64 × `max_connections` 160)를 넘는다. 그래서 1b만 빼고 migration을 적용했다. 1b는 같은 SQL 끝에 `order by k.id limit 2000`을 붙여 batch마다 한 transaction으로 반복했다. 새 workspace는 88,092곳이다(전체 30,541 → 118,633). 한 번에 넣었을 때의 예상 88,701곳보다 609곳 적은데, 앞 batch에 들어간 이름과 같은 이름을 뒤 batch에서 뺐기 때문이다. 1a(기존 workspace에 디렉터리 연결)는 대상이 없었다.
- `career_talent_notes`: 적용 전에 `talent_matching_notes` 104행과 `talent_matching_note_entries` 505행을 Worker의 ignored `private/deploy-20261120/`에 CSV로 남겼다. Harper 생각이 있던 매칭 22개가 work note로 옮겨졌고, 노트 표·함수·반응 trigger는 지워졌다.
- 새 RPC는 `service_role`만 실행할 수 있고 새 표는 RLS가 켜져 있다. Security advisor에서 이번 객체에 해당하는 것은 service_role 전용 표의 `rls_enabled_no_policy`(INFO)뿐이다.
- `20261116064407_career_gmail_history_claim.sql`의 함수는 배포 코드가 호출하지 않아 적용하지 않았다.
- `/career` 번역: `translation:sync`로 키 37개의 ko·en 74행을 upsert했다. 처음 sync가 로컬에서만 바뀐 한국어 13개를 DB 값으로 되돌려, 그 13개를 원문 변경으로 다시 계획하고 영어를 새로 썼다. 같은 sync가 DB에만 있던 값 61개를 로컬 사전에 가져왔다.
- 회사 색인: `scripts/career/indexCompanySearch.ts`로 `career_company_search`를 채웠다(내부 workspace를 뺀 118,603곳 모두, 약 47분). 임베딩은 `text-embedding-3-small`이다.

**웹.** [#399](https://github.com/matchharper/harper_beta/pull/399)로 로컬 작업과 최신 `origin/main`을 `dev`에 합치고, 릴리스 [#400](https://github.com/matchharper/harper_beta/pull/400)으로 `main`에 병합했다. 제품 revision `7b3f39a91cfd489a6a20d23fa1ee5c494c55ad66`의 Git-triggered Vercel `dpl_EWhvbFXTfwzutedCLmGEhjBo8EsA`가 READY이고 matchharper.com·app·www alias를 확인했다. 병합하며 업스트림이 지운 `gtmPlays/candidateCompany.ts`·`demand.server.ts`는 지운 상태를 따랐고, main의 지원 브라우저 수정과 `suggest_form` answers를 로컬 변경과 합쳤다. `tsc`, `next build`, 미리보기 빌드 2회, 병합으로 바뀐 경로의 테스트 74개가 통과했다. 홈·`/career`·`/update-notes`·`/ops/update-metrics`가 HTTP 200, 새 Ops API는 무인증 401이다. 배포 직후 runtime error 두 묶음은 모두 이전 배포의 것이다.

**Worker.** [#74](https://github.com/matchharper/harper_worker/pull/74)를 `main`에 병합하고, `dfda792f82f12fe309da3b466766e9fb1237c034`로 불변 release를 만들었다. `opportunity-current`를 원자적으로 바꾸고 scheduler만 재시작했다. 기존 슬롯 6개는 신호 없이 작업을 마치고 정상 종료했고, 새 실행은 모두 이 revision이다. 전환 때 진행 중이던 handed_off 1건(`db4146b9-f924-4c4b-be8f-61966fadc697`)은 completed가 됐다. 회사 검색 scheduler·worker, 외부 소싱 worker, 이메일 답장 worker(contact queue 포함)는 진행 작업 0건을 확인하고 `release.conf`를 새 release로 바꾼 뒤(이전 파일은 `release.conf.bak-20261120`) 하나씩 재시작했다. 다섯 서비스 모두 active, NRestarts 0, 종료 제한 infinity다. 링크 점검 timer(`harper-found-items-expiry`)는 예전 release에 고정돼 있어 drop-in으로 새 release를 쓰게 했다. 그래서 main에 있던 `fe12f95`(웹에서 찾은 공고도 링크 점검, 대상 2건 증가)도 이번에 운영에 들어갔다. Slack agent worker와 Role 시작 갱신 timer는 바뀐 모듈을 쓰지 않아 그대로 두었다. 서버 기록은 `/home/ec2-user/deployment-records/20261120`, [사건 #1 댓글](https://github.com/matchharper/harper_incidents/issues/1#issuecomment-7014041956)에 남겼다.

**남은 것.** Notion 문서 동기화는 하지 못했다. 이 작업 환경에 연결된 Notion이 팀 `Documents` 워크스페이스가 아니어서 페이지를 열 수 없었다. Vercel Production의 `COMPOSIO_CAREER_WEBHOOK_SECRET`(Gmail 답장으로 작업 재개)과 `DEV_ACCESS_*`(dev 사이트 입장) 존재 여부는 env 목록이 잘려 확인하지 못했다. 실제 사용자 대화로 note·회사 추천·채용 신호가 동작하는지는 아직 관측하지 않았다.

## 2026-11-19 추천 상위 회사 summary 400곳 추가 (총 600곳)

사용자 요청으로 11-17에 채운 200곳에 이어 400곳의 `company_datas` summary를 운영 DB에 채웠다. 대상은 추천받은 사용자 수가 많은 순으로 고른 공개 회사 중 summary가 아직 없는 곳이다. 11-17과 같은 제외 조건(고객사 workspace, GTM·테스트 Role)과 같은 실행 경로(로컬 미배포 코드의 `readCompanyProjections`를 운영 DB·Exa에 연결)를 썼다. 400곳 모두 저장됐고 실패는 없었다. summary 길이는 중간값 2,776자, 연결 출처는 중간값 8개다. 이제 운영의 summary는 600건이다. 이 회사들이 전체 추천 246,094건 중 169,843건(69%)을 차지한다. Exa 비용은 직접 확인하지 않았다.

웹사이트 없이 이름만으로 조사한 43곳의 요약을 읽어 회사가 맞는지 확인했다. `픽스업`(workspace `106a7eee-521c-4911-bf61-291503385dd6`. 같은 이름의 workspace가 3개다)의 첫 요약은 공고의 회사인 PhyxUp Health와 김포의 FIX-UP을 함께 설명했다. 세 workspace의 공고 9개가 모두 PhyxUp Health 공고였다. 사용자 요청으로 이 workspace의 비어 있던 `homepage_url`에 공식 사이트 `https://phyxuphealth.com/`을 넣었다. 그리고 기존 요약의 `checked_at`을 과거로 돌려 같은 갱신 경로로 다시 만들었다. 새 요약(revision 2, 출처 7개)은 PhyxUp Health만 설명한다. 나머지 두 workspace(`6a35471c…`·`2c5b8a2d…`)에는 요약이 없고 손대지 않았다. 같은 회사를 다시 채우지 않는다.

## 2026-11-18 Career 입장 RPC `finalize_career_entry` 운영 DB 적용 (코드 미배포)

로컬 `/career/onboarding` 제출이 모두 마지막 단계에서 실패했다. 운영 DB의 오류 기록은 `Could not find the function public.finalize_career_entry(...)`였다. 로컬 코드는 이 RPC를 호출하지만 운영 DB에는 함수가 없었다.

- 사용자 요청(“migration 적용해”)에 따라 로컬 정본 `supabase/migrations/20261115074531_career_entry_continuation.sql`을 내용 그대로 운영에 적용했다. 운영 이력은 `20261118111501 career_entry_continuation`이다. 함수 하나를 새로 만들고 실행 권한은 `service_role`에만 준다. 기존 함수나 테이블은 바꾸지 않는다. 같은 migration을 다시 적용하지 않는다.
- 적용 전에 함수가 쓰는 `talent_messages`·`official_jobs`·`talent_activity_events` 컬럼과 `enqueue_career_onboarding_continuation`이 운영에 있는지 확인했다. 적용 후 함수 시그니처와 권한(`service_role`만 실행 가능)을 확인했다. 실제 온보딩 제출로 끝까지 확인한 것은 아니다.
- 웹 코드는 배포하지 않았다. 함께 고친 온보딩 자료 단계(자료가 없으면 바로 직접 입력·건너뛰기, 자료와 무관한 서버 오류를 `failed`로 남기지 않음)도 로컬 변경이다.

## 2026-11-18 수동 Harper 연결 추천의 선정 이력 제약 제거·Endo 추천 복구 (운영 DB 적용·코드 미배포)

사용자가 수동 추천 경로 수정과 네 후보자의 Endo Health 추천 발송을 요청했다. 기존 `write_career_opportunities`가 선정 이력이 없는 내부 추천 저장을 거부해 네 건 모두 저장에 실패했다. 그중 Wookyu에게는 카드 없이 메일이 먼저 나갔다. 실행 상태 `completed`만으로 추천 저장이나 발송 성공을 판단하지 않는다.

- 로컬 정본 `supabase/migrations/20261118070924_career_internal_recommendation_without_selection.sql`을 운영에 적용했다. 운영 이력은 `20261118071055 career_internal_recommendation_without_selection`이다. 선정 이력은 있으면 연결하고 없어도 저장한다. 실제 수신 거부·회사 차단·Role 상태·test-only 격리·실행 권한·발송 중복 방지 경계는 유지한다. 같은 migration을 다시 적용하지 않는다.
- `queueManualInternalRecommendationRun`은 공용 저장 RPC로 추천 카드를 먼저 저장하고, 그 식별자와 운영자의 요청을 후속 실행에 전달한다. 사용되지 않던 `forced_single_role` 정책과 `allowRepeat`를 제거했다. 이 웹 코드는 로컬에서만 수정했으며 웹·Worker 배포는 하지 않았다. 이번 세 건은 수정된 함수를 로컬에서 운영 DB에 연결해 한 번씩 실행했다.
- 아직 운영에 적용하지 않은 `20261118110000_career_stop_using_external_roles_enabled.sql`에도 같은 함수 변경만 맞췄다. 나중에 이 파일이 선정 이력 제약을 되살리지 않게 하기 위한 수정이며, 그 파일의 다른 변경은 이번에 운영에 적용하지 않았다.
- 관련 PGlite 테스트 10개가 통과했다. 선정 이력 없는 추천 저장·같은 카드 재사용·migration 재적용과 실제 실행 경계를 확인했다. 운영 후보자 목록 reader의 `new` 탭에서 네 명 모두 유효한 Endo 내부 추천을 한 건씩 읽었다.

대상 Role은 `f8ec8564-623f-44b5-a9b2-ca33c48cbab4`이며, 아래 시간은 2026-11-18 KST다. 메일 발송 기록과 본문을 확인했고, 후보자의 수신함 도착이나 열람까지 확인한 것은 아니다.

| 후보자 | 활성 추천 ID | Endo 안내 메일 |
| --- | --- | --- |
| Jeonghoon Lee | `e80cc162-769b-4ed6-bebc-297876b0d9ed` | `d78f283c-52bb-416f-8ddf-5b87409c426c`, 16:12:57 발송 |
| Seungje Lee | `00b56ce4-14e6-4cd5-8ee3-54fe2ac66e4a` | `260e179c-f32a-47b3-8ab1-aeee68ed3ce1`, 16:12:47 발송 |
| Wookyu Jang | `91d03fe4-233e-4195-8241-a7bd90a832b4` | 기존 `8154faf8-1184-4b2b-8475-a716d4908d26`, 15:01:32 발송 유지. 카드만 저장하고 재발송하지 않음 |
| Sangmin Kim | `0704ec88-7d90-460e-a1ef-656af78fe5ba` | `3d57f43e-7dcd-4104-9248-42a8c5574497`, 16:12:32 발송 |

Jeonghoon의 후속 agent가 추천 ID를 잘못 입력해 만든 임시 중복 카드 `73be3bfa-c2ba-48d9-a33c-83f7e2ff9a1c`는 같은 실행에서 보관 처리됐다. 활성 카드는 위 한 건이고 Endo 메일도 한 건이다. 네 후보자의 Endo 회사 소개 기록은 모두 0건이다. 이번 추천 등록은 후보자의 회사 공유 동의나 회사 소개 완료를 뜻하지 않는다. 위 추천이나 메일을 복구 목적으로 다시 만들거나 보내지 않는다.

[Notion 추천 방식](https://app.notion.com/p/3b57277d26df817aa35cd4fcd3bca0f2)의 저장 조건·발송 확인·변경 이력을 갱신했다.

## 2026-11-18 익명 Role 실명 읽기·미연결 공고 번역 키 운영 DB 반영 (코드 미배포)

사용자는 운영 DB 반영만 허용하고 코드 배포는 하지 말라고 했다. 웹 코드는 배포하지 않았다.

| 로컬 정본 | 운영 적용 |
| --- | --- |
| `supabase/migrations/20261118063000_career_internal_role_real_company.sql` | `20261118065516 career_internal_role_real_company` (MCP) |
| `src/lang/ko.ts`·`en.ts`의 `career.onboarding.onboarding.official_job_similar_*` 3개 key | `translation_entries` ko·en 6행 upsert |

- 적용 전 `read_career_internal_role_v1`의 md5는 `275ef61b93de7fc3b2cdd21832924b97`이었다. 이는 `20261117110000_gtm_role_candidate_company.sql`의 guard가 기대하는 값이며, 그 migration은 운영에 아직 없다.
- 이번 migration은 GTM 이름 함수 두 개(`candidate_company_name_v1`·`candidate_role_title_v1`)를 같은 본문으로 함께 만든다. 그래서 운영의 Role 읽기는 GTM 규칙을 먼저 쓴다(GTM Role 1개). `20261117110000`의 Role 읽기 본문에서도 익명 분기를 빼 두어, 나중에 적용해도 익명 처리가 되살아나지 않는다. 그 guard는 새 함수가 `candidate_company_name_v1`을 호출하므로 통과한다.
- 적용 후 익명 Role 3개를 표본으로 회사명이 'Company'가 아니라 실제 workspace 이름과 같은지 확인했다. 함수 본문에 `is_anonymous`가 없는 것도 확인했다.
- 번역 6행은 로컬 사전 값과 md5가 같다. 같은 계획에 잡힌 다른 미커밋 작업의 key 19개는 DB에 쓰지 않았다.
- 미배포 상태에서는 Career의 Role 읽기만 실제 회사명을 준다. 내부 Role 검색 결과(`internalRoleSearch.ts`)와 가입 진입 context, 미연결 공고 문구·초안은 웹 코드 배포 뒤 바뀐다. 같은 migration을 다시 적용하지 않는다.

## 2026-11-17 추천 상위 200개 회사 summary 미리 채움

사용자 요청으로 추천받은 사용자 수가 많은 공개 회사 200곳의 `company_datas` summary를 운영 DB에 채웠다. 고객사(internal) workspace와 GTM·테스트 Role은 제외했다. 로컬의 미배포 Career 코드(`readCompanyProjections`의 summary 갱신 경로)를 운영 DB와 Exa에 연결해 실행했다. Exa 검색 200회(약 $1.40), 실패 0건이었다. summary 길이는 중간값 2,859자, 연결 출처는 중간값 8개다. 이 200곳이 전체 추천 244,341건 중 115,387건(47%)의 회사다. 웹사이트 없이 이름만으로 만든 8곳과 본문에 등록명이 그대로 나오지 않는 summary를 읽어 회사가 맞는지 확인했다. 같은 회사를 다시 채우지 않는다. 30일이 지나면 회사 상세를 읽을 때 갱신된다.

## 2026-11-17 Career 체크리스트·소스 캐시·매칭 노트·회사 workspace 운영 DB 반영 (코드 미배포)

아래 7개를 운영 DB에 적용했다. 사용자는 운영 DB 적용만 허용하고 코드 배포는 하지 말라고 했다. 웹·Worker 코드는 배포하지 않았다. 각 함수 본문이 로컬 파일과 같은지 md5로 확인했다. 같은 migration을 다시 적용하지 않는다.

| 로컬 정본 | 운영 version / name |
| --- | --- |
| `supabase/migrations/20261117160000_career_company_workspace_hub.sql` | `20261117110431 career_company_workspace_hub` |
| `supabase/migrations/20261117195500_career_matching_note_activity.sql` | `20261117110507 career_matching_note_activity` |

위 두 migration은 다른 연결이 회사 테이블 잠금을 짧게 반복해 잡고 있어서 psql로 적용했다. 잠금 대기 제한 2초를 유지한 채 재시도했고, 같은 트랜잭션에서 `supabase_migrations.schema_migrations`에 기록했다. 회사 workspace 전환 뒤 `is_public_data_home`·`company_datas.facts`·`import_talent_job_link_core_v1`이 없어졌다. URL과 디렉터리 연결이 없는 외부 공고 3개가 모두 자기 workspace로 해석되는 것을 확인했다. 아래 5개는 그보다 먼저 MCP로 적용했다.

| 로컬 정본 | 운영 version / name |
| --- | --- |
| `supabase/migrations/20261117010000_career_complete_source_cache.sql` | `20261117105303 career_complete_source_cache` |
| `supabase/migrations/20261117081425_career_checklist_item_responses.sql` | `20261117105347 career_checklist_item_responses` |
| `supabase/migrations/20261117110100_career_opportunity_checklists.sql` | `20261117105421 career_opportunity_checklists` |
| `supabase/migrations/20261117110200_restore_saved_career_checklist.sql` | `20261117105443 restore_saved_career_checklist` |
| `supabase/migrations/20261117115947_career_matching_research_notes.sql` | `20261117105535 career_matching_research_notes` |

`restore_saved_career_checklist`는 message 499648의 체크리스트를 revision 2로 옮기고 기존 선택을 숨은 응답으로 복사했다. 운영에 배포된 코드는 이번에 추가한 테이블·함수를 쓰지 않는다. 체크리스트 함수 4개와 소스 캐시 함수는 기존 함수를 새 정의로 바꿨으므로, 운영 코드와 함께 동작을 확인해야 한다.

## 2026-11-17 Career 회사 검색의 workspace 참조 운영 DB 반영

사용자의 적용 요청으로 `supabase/migrations/20261117201000_career_company_workspace_refs.sql`을 운영 DB에 적용했다(운영 version `20261117113245 career_company_workspace_refs`). 선행 조건인 `20261117160000_career_company_workspace_hub.sql`(운영 version `20261117110431`)은 회사 정보 세션이 먼저 적용했다. 웹·Worker 배포는 하지 않았다. 같은 migration을 다시 적용하지 않는다.

`career_search_resources_v1(companies)`는 이제 회사를 `company_workspace` 참조로 돌려준다. 조건별 후보 집합을 index로 구한 뒤 합치는 구조로 바꿔서, 적용 전 118초 걸리던 `채널톡` 검색이 0.30초, `AI 반도체`가 0.32초로 줄었다. workspace가 없는 디렉터리 회사는 `career_company_workspaces_for_directory_v1`로 workspace를 받는다. 검증 트랜잭션에서 workspace 하나가 생기고 다시 호출하면 같은 workspace를 돌려주는 것을 확인한 뒤 롤백했다. 새 함수 실행 권한은 `service_role`에만 있다. 설계는 [Career 기회 통합](../career-unified-opportunities-ko.md)의 회사 검색 절에 있다.

## 2026-11-17 Career 기회 통합 운영 DB 반영

사용자의 migration 적용 요청으로 아래 2개를 운영 DB에 적용했다. 웹·Worker 배포는 하지 않았다. 웹 코드는 이 스키마를 전제로 하므로, 배포는 이 적용 뒤에만 한다. 같은 migration을 다시 적용하지 않는다.

| 로컬 정본 | 운영 version / name |
| --- | --- |
| `supabase/migrations/20261117190000_career_company_opportunities.sql` | `20261117104659 career_company_opportunities` |
| `supabase/migrations/20261117200000_career_company_opportunity_activity.sql` | `career_company_opportunity_activity` |

`talent_external_evaluations`가 약 190만 행이라, 새 대상 제약은 `NOT VALID`로 두고 전체 재검증을 하지 않았다. 기존 행은 원래 `role_id NOT NULL`이라 이미 새 조건을 만족한다. 적용 뒤 열 6개, 뷰 3개의 `security_invoker`, 제약·인덱스·외래 키를 확인했고, 기존 멤버십 244,599행이 뷰에서 그대로 읽혔다.

테스트 fixture 사용자로 회사 추천을 만들고 관심 표시·단계 변경·메모까지 실행한 뒤 롤백했다. 첫 검증에서 `talent_role_activity`의 `talent_progress` 복사 trigger가 Role 없는 행에서 실패해, 두 번째 migration으로 Role이 있을 때만 복사하게 고쳤다. 다시 검증했을 때 활동 3건과 decision 이력이 남았고 `talent_progress`에는 쓰지 않았다. 같은 함수로 기존 공고 추천의 보관도 정상 처리됐다.

로컬 E2E DB(127.0.0.1:55432)에도 같은 두 migration을 적용했다. 로컬 뷰 `talent_effective_opportunity_recommendations_v1`은 `shared_material_id`와 `external_experiment_run_id`의 열 순서가 운영과 달라서, 로컬에서만 그 두 열의 순서를 맞춰 적용했다. 로컬에서 실제 앱 reader로 기록 화면 상세·개수·새 기회 탭·대화 context에 회사 추천이 나오는 것을 확인하고 테스트 자료를 지웠다. 설계는 [Career 기회 통합](../career-unified-opportunities-ko.md)에 있다.

## 2026-11-17 Career 공유 회사 자료 운영 DB 반영

운영 DB에 회사 식별용 인덱스 4개를 `CONCURRENTLY`로 만든 뒤, `20261117122500`부터 `20261117124500`까지 회사 자료 마이그레이션 7개를 한 트랜잭션으로 적용했다. 운영 이력에 저장된 SQL 7개의 체크섬이 로컬 파일과 일치했다. 기존 `company_data`는 적용 전후 모두 9,825행이었고 전체 행 내용의 체크섬도 일치했다.

운영 DB의 서비스 권한으로 회사명과 공식 웹사이트만 넘겨 합성 회사의 `summary` 한 건과 `news` 두 건을 저장했다. 다른 사용자 ID로 회사명을 조회해 개요와 출처 URL, label 목록을 읽었고, `news`를 지정하면 두 건 모두 반환됐다. 같은 저장 요청을 재시도해도 행이 늘지 않았다. 검증 트랜잭션을 롤백한 뒤 별도로 조회해 테스트 자료가 남지 않았음을 확인했다. 운영 REST API에서는 서비스 키로 새 테이블과 읽기 함수를 호출해 HTTP 200을 받았고, 익명 키로는 두 요청 모두 HTTP 401을 받았다.

이번 적용 범위는 운영 DB다. 실제 모델과 두 브라우저 계정으로 확인한 도구 호출은 [로컬 검증 기록](../evaluation/career-agent-autonomy/reports/2026-11-17-shared-company-research.md)에 있다.

## 2026-11-16 Career 시나리오 검증과 운영 DB 반영

운영 DB에 기회 평가(`career_opportunity_reviews`), 공유 회사 자료(`career_company_evidence`), Gmail 연결 후 실행(`career_gmail_connection_continuation`), 개인 검색 기록(`career_search_receipts`), 개인 지원 단계(`career_private_opportunity_progress`) 마이그레이션을 적용했다. 웹·Worker 배포는 없었다. 테스트 계정의 운영 화면과 수신 결과는 [시나리오별 기록](../evaluation/career-agent-autonomy/reports/2026-11-16-production-career.md)에 남겼다.

## 2026-11-13 내부 Role 원본·공개 공고 정정·선정 조회 (운영 DB 후속 적용)

사용자의 명시적인 마이그레이션 적용 요청으로 아래 3개를 19:10 KST 운영에 적용했다. 파일 존재나 migration 이력 누락만으로 적용하지 않고 실제 운영 함수와 대상 공고가 이전 상태임을 확인했다. 같은 migration을 다시 적용하지 않는다.

| 로컬 정본 | 운영 version / name |
| --- | --- |
| `supabase/migrations/20261113062038_career_internal_role_canonical_context.sql` | `20261113101033 career_internal_role_canonical_context` |
| `supabase/migrations/20261113062316_repair_incident_60_public_postings.sql` | `20261113101039 repair_incident_60_public_postings` |
| `supabase/migrations/20261113062929_career_internal_selection_public_sources.sql` | `20261113101046 career_internal_selection_public_sources` |

실명 Role은 실제 회사·Role 원본을 읽으며 익명 Role은 비공개 원문 대신 공개 공고들을 별도 출처로 읽는다. 복수 회사 유입 공고 2건의 잘못된 단일 Role 연결을 해제하고, 공개 공고 1건의 제목·회사·소개·JD를 실제 Role 원본으로 정정했다. 세 공고의 slug·공개 상태는 보존했다. 이미 선정된 내부 제안은 같은 Role의 모든 공개 공고 slug·ID URL과 공개 회사명으로 조회할 수 있다. 공개 권한·기존 선정·동의·테스트 격리 경계는 바꾸지 않았다.

관련 SQL/PGlite 테스트 12개 통과. 운영 함수 본문이 로컬 SQL과 일치하고 service_role 전용 실행 권한·SECURITY INVOKER가 유지된다. 운영 service_role 읽기로 실명 Role 원본 일치와 익명 Role의 비공개 원문 제외를 확인했다. 공고 3건의 공개 목록·상세 HTTP 200·본문·관심 표시 링크를 확인했으며 security advisor 신규 항목은 없다. 여러 공고가 연결된 미전달 선정 제안의 운영 표본이 없어 해당 양성 조회는 격리 DB 테스트로 확인했다.

웹은 앞선 [PR #322](https://github.com/matchharper/harper_beta/pull/322)의 main `786dde68113415cfecffcfe5ade04d9efa4d2879`로 18:55 KST READY이며, 이번에는 추가 웹·Worker 배포를 하지 않았다. 앞선 Ops 피드백·요일별 WAU의 웹 변경도 이 revision에 포함됐다. [사건 #60](https://github.com/matchharper/harper_incidents/issues/60#issuecomment-6850047137)과 [사건 #21](https://github.com/matchharper/harper_incidents/issues/21#issuecomment-6850051337)에 코드·배포·DB 근거와 남은 범위를 연결했고 PR #321·#322의 당시 미적용 상태를 후속 적용 기록으로 보완했다.

기존 미연결 단일 채용 공고 7건은 이번 대상이 아니다. 의도적으로 분리한 복수 회사 공고 2건과 구분해야 한다. 과거 대화·메일·추천·동의와 LinkedIn 게시물은 수정·재발송하지 않았다. 배포 이후 새 outbound 메일이 확인 시점에 0건이므로 링크 정상화 완료로 주장하거나 사건을 닫지 않았다. Notion Career Harper·추천 방식의 해당 절·변경 이력과 공고별 Data & Logs 3건을 갱신했다.

## 2026-11-13 Ops 지표 피드백 참여자·요일별 WAU (운영 DB 적용·웹 미배포)

사용자의 명시적인 DB migration 적용 요청으로 `ops_metrics_feedback_and_weekday_activity`(운영 version `20261113070237`)를 적용했다. 로컬 정본은 `supabase/migrations/20261113064102_ops_metrics_feedback_and_weekday_activity.sql`이다. 적용 전 운영의 conversion·engagement 집계 함수가 작성 당시 원본과 일치함을 확인했고, 동일 migration은 다시 적용하지 않는다.

`get_ops_talent_metrics_conversion_v1`에 기간별 고유 피드백 참여자 수, `get_ops_talent_metrics_engagement_v1`에 KST 월요일부터 각 요일까지의 고유 활성 인원 배열을 추가했다. 적용 후 두 함수 정의의 로컬 정본 일치와 service_role 전용 실행을 확인했다. 11/2~11/13, 주별, 추가 이메일 제외 없이 읽기 전용 조회한 결과 피드백 참여자는 699명이고, 11/2 주 누적 WAU는 `[442,718,913,1000,1078,1118,1212]`, 11/9 주는 `[344,614,773,898,963,null,null]`이었다(11/13 16:03 KST 조회). 각 주의 마지막 누적값이 주별 WAU와 일치하며 security advisor 신규 항목은 없다. 사용자 데이터 backfill·발송·웹/Worker 배포·push는 하지 않았다. 화면 변경은 로컬 코드에 있고, 기존 웹 응답 캐시는 최대 2분간 이전 형식을 반환할 수 있다.

## 2026-11-13 예전 방식 수락의 미전달 상태 안내 (웹 배포·운영 작업 재실행)

사용자의 배포 요청으로 PR #318(예전 방식으로 수락했지만 회사에 소개가 가지 않은 경우 talent 쪽 상태를 사실대로 알림)을 dev에 머지하고 릴리스 PR #319로 main에 병합했다. #315(11/13 운영 적용 기록 문서)도 함께 들어갔다. 제품 revision `ee54b94382817b33fb2a958e51631b9b86c77fe7`의 Git-triggered Vercel Production 배포가 16:59 KST success다. #318 미리보기 빌드와 dev 합친 빌드가 성공했고, `src/lib/talentOpportunity.test.ts` 30/30, `tsc --noEmit`이 통과했다. 운영 화면 요청은 이 작업 환경에서 matchharper.com 접속이 막혀 확인하지 못했다. DB 변경은 없다.

동작: 새 방식 소개(`agent_introduction_root_id`)도 회사 단계 태그도 없고, `talent_progress`에 Slack 발송·전달 대기·전달 완료 기록(`accepted_role_pair_is_available_v1`과 같은 기준)도 없는 수락은 수락 뒤 날짜와 상관없이 `not_shared_with_company`로 안내한다. Career 정책은 사용자가 원하면 `contact_company`(acceptIntroduction)로 지금 소개할 수 있다고 안내하며, 성공 전에는 보냈다고 말하지 않는다. 실제 전달 기록이 있는 예전 방식 수락은 기존 7일·21일 문구를 유지한다. 11/13 운영 DB 읽기 기준 이 조건의 쌍은 356개(talent 315명)다. 남은 예전 방식 수락에 Harper가 먼저 알리는 일괄 연락은 하지 않았다.

운영 작업: 사용자의 명시적인 서면 승인으로 11/12 LLM 크레딧 부족(402)으로 5회 모두 실패한 `company_agent_web_action_jobs` 5건(`6b5d05f2-c35e-4c85-9329-4d5802707bd0`, `2a809b6c-70bd-4d05-adc2-8c809b593224`, `78f23510-ea0f-45e1-be69-4bd8eb1ffff5`, `cb658573-ebd8-47a2-90c8-efe3f0bb54ac`, `d941f0d1-a7aa-4df2-ab03-e930e772e22b`, 모두 `agent_contact_received`)을 status `retry`, attempt_count 0, queue_dispatch_status `pending`으로 되돌렸다. 16:30 KST dispatcher가 처리했고 5건 모두 완료돼 회사 목록(`내부:연결대기`, `talent_progress` `intro_to_company`)에 올라갔다. 같은 작업을 다시 되돌리지 않는다.

Notion: `후보자 수락부터 회사 미팅까지`의 "응답이 늦거나 없는 경우"를 실제 동작으로 고쳤다(기존 문서는 1주·3주 문구가 없다고 적었지만 실제 전달 기록이 있는 예전 방식 수락에는 남아 있다). 이 기록을 추가하는 후속 문서 commit은 제품 코드를 바꾸지 않는다.

## 2026-11-13 Ops GTM 플레이·/ops/jobs 가입까지 숫자·/ops/metrics 활동 지표 (운영 DB 선반영·웹 배포)

사용자의 배포 요청으로 PR #312(GTM 플레이 화면과 GTM 메일 가입 흐름), #313(/ops/jobs 공고에서 가입까지 숫자), #311(/ops/metrics 활동 지표·권한)을 dev에 머지하고 릴리스 PR #314로 main에 병합했다. 제품 revision `0b755c4368eaf99bcea6042db8da272d6f24509e`의 Git-triggered Vercel Production 배포가 12:29 KST success다. 세 PR의 미리보기 빌드와 dev 합친 빌드가 성공했고, 운영 `/ops/gtm-plays`가 새 페이지로 응답(로그인 화면)함을 확인했다. 로그인 뒤 화면은 사용자가 확인했다(/ops/jobs 값 확인).

DB는 Owner가 Supabase SQL Editor에서 적용했다. `20261112100000_gtm_mails.sql`·`20261112140000_gtm_mails_posting.sql`(11/12), `20261113100000_gtm_mails_delivery.sql`과 Harper GTM 워크스페이스 행(`93ecd68d-1cf4-4af8-a5c1-b7cb7e4cb848`, `company_workspace`·`company_data`, 저장소 밖 SQL, 11/13 11:30), #311의 `20261113014810_ops_talent_metrics_user_activity_only.sql`·`20261022123304_ops_metrics_internal_recommendation_count.sql`(11/13 12:11)이다. SQL Editor 적용이라 migration 이력 행은 없다. 이력이 없다는 이유로 다시 적용하지 않는다. 적용 뒤 지표 함수 4개(`get_ops_talent_metrics_engagement_v1`·`_retention_v1`·`_v1`·`_v2`)의 anon·authenticated 실행 권한 false, service_role true와 전환 함수의 Internal Role 추천 수 반영을 확인했다.

운영 설정은 Production `GTM_PLAYS_WRITES=on`을 추가했다. `ORG_EXTERNAL_SOURCING_WORKSPACE_IDS`는 `*`라 바꾸지 않았다. `GTM_MAIL_LINK_ORIGIN`은 로컬 시험 전용이며 운영에 넣지 않는다.

배포 뒤 사용자 승인으로 운영 DB의 시험 흔적을 지웠다: GTM 메일 기록 11행(모두 팀 주소로 보낸 시험), 하퍼 자체 계정의 GTM 시험 Role 3개와 Harper GTM 확인용 Role 1개(딸린 대화 1개·외부 검색 1회·외부 후보 2명 포함), 시험 회사 워크스페이스 2개와 그 Role·후보 카드·대기 평가, 시험 로그인 계정 4개(회사 2·후보 2)와 후보 이력서 파일 2개. Harper GTM 워크스페이스는 남겼다. 지운 뒤 남은 행 0을 확인했다.

Notion: 새 문서 `GTM 플레이 — Ops 화면 사용법과 기준`을 만들고, 회사 제품 종합 문서(GTM 메일 가입 시 Role 자동 생성, 11/11 배포부터 열린 셀프 가입 표기 정정)와 Career Harper 문서(공고 관리 화면 숫자, 다른 브라우저 가입 포함)를 갱신했다. /ops/metrics 지표 정의는 해당 팀 문서가 없어 바꾸지 않았다. 이 기록을 추가하는 후속 문서 commit은 제품 코드를 바꾸지 않는다.

## 2026-11-12 Career·회사 화면·내부 운영 알림 웹/Worker 배포

사용자의 두 저장소 배포 요청으로 beta 변경을 dev에 통합한 뒤 PR #305로 main에 병합했다. 제품 revision `d2747f0d222e40f82d67fc598433c6acd7f94302`의 Git-triggered Vercel `dpl_J1NVZo7SDwYwWCvQazSrwuKJMfTr`가 READY이며 matchharper.com·app·www alias를 확인했다. 홈페이지 HTTP 200, 잘못된 내부 알림 capability HTTP 400을 확인했다. dev 빌드에서 발견한 Pages의 server-only import는 웹 도구 정의와 실행 모듈 분리로 해결했다. TypeScript 검사, 회사 후보 화면 1개·알림 7개·웹 도구 13개·Career 저장 DB 10개 검사가 통과했다.

사용자에게 실제 운영 정의 차이를 제시하고 별도 승인받은 DB 변경만 적용했다. 운영 version/name은 `20261112061918 career_suggest_immediate_recommendation`, `20261112061924 update_ops_talent_action_logs`, `20261112062756 internal_hiring_notifications`, `20261112062758 internal_hiring_immediate_dispatch`다. 즉시 공고 저장 함수는 기존 `harper.feedback_source=job_link_import` 기록을 보존했다. 알림 migration은 운영 웹 준비 후 적용했다. pg_net 0.19.5, trigger 6개, RLS·공개 접근 차단을 확인했고 security advisor 신규 항목은 없다. 이전에 적용한 캐시·저장 조건 migration은 재실행하지 않았다. 기존 데이터 backfill·과거 사건 재발송·시험 메시지는 만들지 않았다. 적용 직후 내부 알림 0건이므로 실제 pg_net→Slack 전달 영수증은 아직 관측하지 않았다.

Worker PR #73의 main revision `aba0a12c0b33aa2fd84851df73d9f7e234110504`를 불변 release로 준비하고 opportunity-current를 원자 교체한 뒤 scheduler만 재시작했다. 기존 Opportunity 슬롯은 신호 없이 자연 종료하도록 보존했고 새 작업의 새 release 사용을 확인했다. 전환 전 추적한 진행 작업 4건은 모두 completed다. 회사 검색 scheduler/worker·외부 후보 worker·이메일/contact 통합 worker는 각각 진행 작업 0건을 확인한 뒤 순차 graceful restart했다. 상시 서비스 5개 active, NRestarts=0, TimeoutStop=infinity와 새 cwd를 확인했다. 구 release/venv와 로컬의 기존 tracked pyc 변경은 보존했다. 서버 전환 기록은 `/home/ec2-user/deployment-records/20261112`에 있다.

Career의 즉시 기회 저장·비동기 평가, 묶음 저장/피드백, 예약 점검 기본 모델·발송 영수증 완료 처리, 발신자 통일, 회사 후보 패널/사이드바, 내부 채용 알림과 Daily Debug cron을 운영 코드 기준으로 Notion Career·추천 방식·회사 제품 종합·회사 Workspace·Slack 문서 5개에 반영했다. 첫 정기 Debug 리포트 발송은 아직 관측하지 않았다. 이 기록을 추가하는 후속 문서 commit은 제품 코드를 바꾸지 않는다.

## 2026-11-11 Career 불필요한 저장 필수값 완화 (운영 DB 적용·웹 미배포)

사용자의 명시적인 운영 DB 적용 요청으로 `career_optional_opportunity_metadata`(운영 version `20261111112909`)와 `career_optional_action_presentation`(`20261111112914`)를 적용했다. 로컬 정본은 각각 `supabase/migrations/20261111112101_career_optional_opportunity_metadata.sql`, `supabase/migrations/20261111112104_career_optional_action_presentation.sql`이다. 동일 migration을 다시 적용하지 않는다.

공고 목록의 개별 추가·복원은 전체 목록 revision 없이 실행할 수 있다. 전달한 revision은 계속 검증하고, 다른 항목을 제거하는 replace/reset에는 현재 revision이 필수다. 외부 공고 저장에 evaluationId는 선택값이며, 전달하면 후보자·Role 소유 관계를 검증한다. 액션 카드 생성의 description·priority·urgency에는 빈 설명·0·normal 기본값을 사용한다. 소유권·Role 공개/차단/만료·test-only 격리·내부 선정·멱등성·카드 수정 revision 경계는 유지했다. 운영의 기존 없는 Role 오류에 ID를 표시하는 개선도 보존했다.

운영 함수 본문과 적용 전후 실행 권한·security invoker·search_path, 카드 기본값·RLS, migration 이력을 확인했다. security advisor 항목별 건수는 적용 전후 동일하다. 기존 사용자 데이터를 backfill하거나 추천·카드·메일을 생성하지 않았다. 웹·Worker 배포와 push는 하지 않았으므로 모델용 안내·schema 변경, sourceIds 생략 허용, matchingId 없는 검색, 카드 입력 validator 완화와 일일 리포트 분모 수정은 이번 DB 적용의 운영 반영 범위에 포함하지 않는다.

## 2026-11-11 Career 리소스 캐시·미사용 반환값 조회 제거 (운영 DB 적용·앱 미배포)

사용자의 후속 캐시 개선 요청으로 `career_resource_read_cache` (`20261111091101`)을 운영 DB에 적용했다. 로컬 정본은 `supabase/migrations/20261111090843_career_resource_read_cache.sql`이다. 프로필 원본의 기존 projection trigger를 불필요하게 실행하지 않도록 리소스 변경 버전만 저장하는 `talent_career_resource_revisions`를 분리했다. RLS와 service_role 전용 SELECT를 적용하고 trigger 함수의 공개 직접 실행 권한을 회수했다. 문서·프로필 버전 목록·matching·Career 검색 run·폼 관련 메시지·연결 delegated work의 변경을 감지하는 trigger 6개가 활성화됐다. 기존 자료 backfill, 사용자 메시지 생성, 외부 발송, 웹·Worker 배포는 하지 않았다. 동일 migration을 다시 적용하지 않는다.

캐시 대상은 8개 리소스 갈래 중 문서 목록·프로필 목록·미해결 폼·추천 검색 목록 4개다. 폼 캐시는 사용자와 대화별로 분리하고 work별 표시 순서는 매번 재구성한다. 시각에 따라 달라지는 약속, 일정/회사 팔로우, 브라우저 관측, 회사 측 제안은 원래 조회를 유지한다. 일반 chat/activity·invocation 쓰기는 캐시를 무효화하지 않으며 폼 응답/해결·연결 작업 종료·소유자 변경·삭제는 무효화한다. API 오류는 캐시하지 않는다.

실제 운영 계정의 캐시 대상 4종을 로컬 코드로 읽기 전용 검증했다. 첫 조회는 원본 DB 요청 5회, 778ms였고 같은 프로세스의 다음 조회는 원본 요청 0회, 182ms이며 데이터가 동일했다. 두 경우 모두 기존 프로필 변경 버전과 새 리소스 변경 버전 조회가 각각 1회다. 전체 채팅 시간 측정이 아니며 앞선 프로필 캐시 준비 시간 차이와 합산할 수 없다. 전체 리소스 reader 검증 시 일정 분기의 기존 `ensure_career_check_in` 호출은 읽기 전용 가드가 차단했으므로 이 분기를 포함한 실운영 context E2E 완료로 주장하지 않는다.

로컬 durable invocation은 `executeCareerChatTurn`으로 답변을 저장·전달·완료한 뒤 반환용 프로필/설정/Brief·posting preview·추천 run을 재조회하지 않는다. 기존 `runCareerChatTurn` HTTP 소비자의 전체 반환 계약은 유지했다. 정상·artifact-only·미발송 분기와 기존 full response의 실제 실행 함수 검사 5개, cache/DB trigger/runtime/invocation 관련 39개가 통과했다. 운영 스키마·권한·migration 이력 확인과 security advisor 전후 건수 일치를 확인했다. 타입 검사에는 기존 `dailyUserStats.ts` 오류 5개만 남았다. 앱 코드 미배포이며 사용자 정책 변경은 없어 Notion 제품 문서는 변경하지 않았다.

## 2026-11-11 Career 프로필·Memory 캐시 (운영 DB 적용·앱 미배포)

사용자의 명시적인 운영 DB 반영 요청으로 `career_prompt_cache_revision` (`20261111090323`)과 `career_prompt_cache_trigger_permissions` (`20261111090417`)을 적용했다. 로컬 정본은 각각 `supabase/migrations/20261111081308_career_prompt_cache_revision.sql`, `supabase/migrations/20261111090402_career_prompt_cache_trigger_permissions.sql`이다. `talent_users.career_context_revision`과 프로필·경력·학력·extras·Brief/Memory 변경 시 버전을 갱신하는 trigger 5개를 추가했다. 갱신 함수는 trigger 전용이며 운영 기본 권한으로 부여된 anon/authenticated/service_role 직접 EXECUTE도 후속 migration에서 회수했다. 같은 migration을 다시 적용하지 않는다.

첫 두 시도는 기존 opportunity Worker의 읽기 transaction과 충돌해 3초 lock timeout으로 롤백됐다. 컬럼·함수가 남지 않았음을 확인했고 기존 작업이 자연 종료한 뒤 적용했다. Worker 중단·운영 재시작·사용자 데이터 내용 변경은 하지 않았다. 운영 컬럼·트리거·함수 권한·migration 이력을 확인했고 security advisor 항목별 건수는 적용 전과 같으며 새 캐시 함수 관련 항목은 없다.

로컬 서버 코드로 실제 운영 사용자 데이터를 읽기 전용으로 두 번 조회했다. 프로필·구조화 프로필·Brief·최근 Memory 준비에서 첫 조회는 버전 조회 1회와 원본 조회 6회, 753ms였고 같은 프로세스의 두 번째는 버전 조회 1회와 원본 조회 0회, 173ms였다. 반환 데이터가 동일했다. 이는 해당 준비 구간의 관측이며 전체 채팅 지연 개선이나 운영 웹 캐시 가동을 의미하지 않는다. 캐시 변경·삭제·소유자 이동·권한과 동일 요청 내 공유를 로컬 DB 검사로 검증했다.

로컬 앱은 Decisions와 프로필·Memory·리소스 준비를 병렬로 유지하면서 작업·할 일 목록 조회를 앞당기고, 설정/대화 조회 및 Stop의 독립 조회도 병렬화했다. 웹·Worker 배포와 push는 하지 않았다. DB 캐시 기반과 로컬 소비 코드 검증 완료이며 운영 웹의 새 코드 배포 완료가 아니다. 제품 판단·프롬프트·사용자 정책 변경은 없어 Notion 제품 문서는 변경하지 않았다.

## 2026-11-11 후보 이력·결정 기록·평가 버전·회사 읽기 창·메일함 한 길 (운영 DB 적용·Worker·웹 배포)

사용자의 "배포까지 모두 진행" 요청으로 DB·Worker·웹을 순서대로 반영했다. 같은 migration을 다시 적용하지 않는다.

| 순서 | 로컬 정본 | SHA-256 |
| --- | --- | --- |
| 1 | `supabase/migrations/20261111010000_candidate_history_tables.sql` | `52dfc08aad3fef7908f8487e5772160c47706d02ed9c981fcb5ea30473d7cfdf` |
| 2 | `supabase/migrations/20261111020000_candidate_decision_events.sql` | `18d11c60ac6af775dd7a3d779887378b0a1e370d738fdd3974942864ff80d289` |
| 3 | `supabase/migrations/20261111030000_evaluation_candidate_versions.sql` | `5155ad031fe9fff8793ed274a5bf72a6aceec683b4d3ae0d34e3312af3e5ace9` |
| 4 | `supabase/migrations/20261111040000_company_read_windows.sql` | `e9455cb66c03f6af92a2ef9d5f4b6ca5ab26dcb4a7be795ca3761462631a751f` |
| 5 | `supabase/migrations/20261111050000_mailbox_known_pair_and_agent_role_move.sql` | `639724cb4777027eba81fc46d625790fbc43b81d65ff11ec6231426b12720787` |
| 6 | `supabase/migrations/20261111060000_requested_search_old_memory_scores.sql` | `69646b48c4d292330fe931aa2ed7ef224659443455c9671cafb61b27295c6881` |

DB는 Owner가 Supabase SQL Editor에서 21:56~21:59 KST에 번호 순서로 적용했다. SQL Editor 적용이라 `supabase_migrations` 이력 행은 없다. 이력이 없다는 이유로 다시 적용하지 않는다. 적용 직전 사용 중 작업이 없음을 확인했고, 덮어쓰는 운영 함수 5개(`move_talent_role_saved_stage_v1`, `record_ops_candidate_reply_v1`, `import_talent_job_link`, `move_org_candidate_role_web_v1`, `company_role_search_inventory_v1`)의 `md5(pg_get_functiondef)`가 각 migration의 복사 기준과 같았다. 되돌리기용 원래 정의 정보는 Owner 보관 문서에 있다.

적용 뒤 새 표·함수·트리거·인덱스·제약·뷰의 정의를 같은 파일을 로컬 PostgreSQL 16에 적용한 결과와 대조했고 모두 같았다(권한 표기의 PostgreSQL 17 `MAINTAIN` 차이만). 첫 이력은 `talent_contexts` 126,148행, `talent_behavior_contexts` 9,099행, `talent_setting` 9,131행이 원본 수와 같았다. 새 표·뷰는 anon·authenticated가 읽을 수 없고, 회사 읽기 뷰 2개는 service_role과 `harper_worker`가 읽는다. 회사에 후보 쪽 관점의 v2 적합도 이유가 보이는 행은 0이었다. 적용 직후 카드 첫 열람 기록과 후보 정보 이력이 실제로 쌓였다.

Worker는 `main` `e1d607d4e181d6aa6d0c521cc13fc45efbad4a99`의 release를 만들고 22:20 KST에 `opportunity-current`를 바꾼 뒤 scheduler만 재시작했다. 회사 검색 scheduler·worker와 외부 소싱 worker는 진행·대기 작업이 0건임을 확인한 뒤 `release.conf`의 release 경로를 바꿔 재시작했다(이전 파일은 `release.conf.bak-20261111`). 이메일 답장·Slack 에이전트 worker는 바뀐 모듈을 import하지 않아 그대로 두었다. 의존성 변경은 없었다.

웹은 #290~#295를 release #299로 22:34 KST에, #296~#298을 release #300으로 23:00 KST에 운영 반영했다. 메일함 2단계 직후 Owner가 SQL Editor에서 옛 회사 요청의 대기 중 후속 연락 5건을 `scripts/cancel_legacy_request_followups_at_mailbox_switch.sql`로 취소했고(남은 대기 0, 행은 보존), 거절 창 안내 키 `career.common.opportunity_type_meta.1q2m2s8`의 ko·en 행을 `translation:sync`가 쓰는 값과 같게 반영했다(값 md5가 코드 사전과 같음). 메일함 2단계 뒤 옛 요청·relay 원장에 새 행이 생기지 않는지 7일 동안 `scripts/check_legacy_company_contacts_before_mailbox_switch.sql`로 읽기 점검한다. 전환 전 기준으로 옛 전달 실패 3건과 `candidate_contact_received` 실패 작업 3건은 이전부터 남아 있던 것이다.

배포 전 실제 모델 평가: 요청 검색에서 후보 Memory를 뺀 전후 비교(새 읽기 전용 capture, Memory 있는 후보 3,101명, 같은 입력 재실행 1차 흔들림 0), 메일함 평가(Career v19, 회사 QA v41·v36, 회사 수신 v6·v5)가 기대대로였다. 같은 날 다른 작업의 `career_*` migration 8개가 먼저 운영에 들어가 있었으며 이번 기록의 범위가 아니다. `database.types.ts`는 그 작업이 머지된 뒤 다시 만든다.

## 2026-11-08 Career 폼 묶음·실행 환경 분리·중복 응답 방지 (운영 DB 적용·앱 미배포)

사용자의 “운영 DB까지는 반영해도 됨” 요청으로 Harper 운영 DB에 다음 세 migration을 적용했다. 웹·Worker 배포, push, 운영 재시작은 하지 않았다. 같은 migration을 다시 적용하지 않는다.

| 운영 version | 이름 | 로컬 정본 |
| --- | --- | --- |
| `20261108132629` | `career_form_batches` | `supabase/migrations/20261108140000_career_form_batches.sql` |
| `20261108132725` | `career_execution_environment` | `supabase/migrations/20261108141000_career_execution_environment.sql` |
| `20261108132730` | `career_execution_boundaries` | `supabase/migrations/20261108142000_career_execution_boundaries.sql` |

로컬 정본 SHA-256은 순서대로 `6274319c444c164b20b18fb471ca2c7233a5a4f148409012bba1664965a6358e`, `5488d584941152cadeae6f73136751bbd641a4f1feb3260d3eb6be6f55fdcd72`, `4ee7f96a27496924db47280e9d3899cf88d24778880ae36573e16219c71a8b2f`다. 적용 직전 기존 함수 8개의 본문을 기존 migration 정본과 대조했고, 각 교체 transaction에도 사전 관측한 함수 정의의 해시 검사를 넣어 동시 변경을 덮어쓰지 않도록 했다.

폼 묶음은 검토한 revision 전체를 한 transaction에서 저장하고 하나의 대화 입력만 접수한다. 단일·묶음 제출은 같은 conversation 잠금 안에서 이미 답변한 revision의 새 요청을 거부하며, 같은 request ID의 재시도는 기존 영수증을 반환한다. 폼 상태 조회와 해당 UI 번역 11개 키의 한국어·영어 22개 행도 적용했다. 큐 접수·claim·checkpoint 복구는 실행 환경을 구분하고, 브라우저 복구 조건은 실제 자동 작업의 종료 여부를 확인한다.

운영 권한 대조에서 직접 Postgres로 메시지를 저장하는 `harper_worker`가 새 환경 조회 helper를 호출해야 함을 확인해 그 읽기 함수의 EXECUTE만 허용했다. 폼 저장·큐 변경 RPC 권한은 추가하지 않았다. 환경 migration의 첫 시도는 기존 실행 기록 일괄 갱신과 운영 작업의 잠금 충돌로 롤백됐고, 함수·trigger·migration 이력이 남지 않았음을 확인했다. 기존 기록은 모든 reader가 이미 production으로 해석하므로 불필요한 backfill을 제거한 뒤 짧은 lock timeout으로 성공했다. 기존 실행 기록을 일괄 재작성하지 않았다.

적용 후 함수 12개의 본문이 로컬 정본과 정확히 일치하고 모두 SECURITY INVOKER임을 확인했다. 기존 테이블 RLS·ACL을 보존했고 새 trigger 2개와 기존 trigger를 확인했다. 변경 RPC는 service_role 전용이며, 환경 조회 helper만 authenticated·harper_worker에도 허용된다. 운영에서 기본 production, 요청 header의 개발 환경, harper_worker 역할의 helper 실행, 대기 조건 조회, 원래 중지된 검토 폼의 resolved 상태를 읽기 검사했다. 번역 22개 행은 로컬 사전과 일치하며 security advisor의 대상·건수 증가는 없다. 환경 분리·legacy 무표시 기록 호환·Worker 권한·중복 응답·checkpoint 경계의 변경 관련 로컬 검사도 통과했다.

새 폼 UI, 브라우저와 LLM의 순차 실행, 도구 이력 전달, 별도 답변 재작성 제거는 앱 코드 미배포 상태다. 실제 폼 제출·지원·브라우저 실행·메시지 발송을 검증 목적으로 재실행하지 않았다. Notion 동기화 범위를 검토했으며 아직 제공되지 않은 UI·대화 동작을 운영 기능으로 문서화하지 않았다. 이번 DB 선반영은 기존 실행 무결성 보완과 새 앱 경로 준비이므로 제품 정책 페이지는 변경하지 않았다.

## 2026-11-08 Career 중지 후 정기 접수 차단 복구 (운영 DB 적용 완료)

사용자의 원인 수정·현재 상황 복구 요청으로 운영 migration `20261108041003` (`career_stop_background_ledger`)을 적용했다. 로컬 정본은 `supabase/migrations/20261108040732_career_stop_background_ledger.sql`이다. 웹·Worker 배포, push, 운영 서비스 재시작은 하지 않았다. 같은 migration을 다시 적용하지 않는다.

대화 중지와 개별 대기 요청 취소가 runtime reply만 종료하고 `opportunity_discovery_run.status='handed_off'`를 남겼다. 스케줄러는 이를 계속 활성 작업으로 집계했고, 웹 recovery는 `completedReplyIds`가 있는 reply를 다시 접수하지 않아 풀리지 않았다. 실제로 취소된 8건이 목표 6개를 초과해 `schedule_capacity=0`이었다. 삭제 계정의 대기 작업 7건은 운영 Worker `4b7ece38ef79c1d22b41df22264ac6812958b4ff`에서 이미 집계 제외 중이므로 이번 장애의 현재 차단 원인과 구분한다. 11월 4일 최초 중단의 원인까지 확정한 기록은 아니다.

기존 `stop_career_conversation`과 `cancel_career_pending_reply`가 해당 후보자·대화·reply의 Career background run도 같은 transaction 안에서 취소하도록 수정했다. 기존 실행 완료와 같은 discovery → runtime 잠금 순서를 유지한다. 기존 8건은 runtime 종료 기록과 같은 reply의 완료된 취소 cleanup 영수증이 모두 있는 경우에만 취소했다. 정상 진행·완료 작업, 미래 일정, 기존 발송 payload는 변경하지 않는다. 실제 정리된 8건의 runtime 전체 행 해시는 적용 전후 같고 해당 run의 delivery는 모두 0건으로 유지됐다.

적용 전 두 운영 함수의 본문이 기존 로컬 정본과 일치했다. 적용 후 새 본문 해시 일치, SECURITY INVOKER, anon/authenticated 실행 차단·service_role 실행 허용을 확인했다. Security advisor WARN/ERROR 증가는 없고 health 항목도 없다. 대화 실행 DB 검사 34개와 기존 background 전달·recovery 검사 16개, 합계 50개가 통과했다. 신규 검사는 활성/대기 background 중지, 다른 소유자·완료 작업 보존, 오래된 checkpoint 거부, 취소 영수증에 한정한 복구, 반복 적용 시 상태 보존과 접수 여유 회복을 확인한다.

13:10:26 KST 운영 scheduler 로그가 `target=6 schedule_capacity=6 career_queued=6 company_due=0`으로 바뀌었다. 첫 2건이 `no_send`로 완료된 뒤 13:12:46에 여유 2개가 보충됐으며, 13:13:40에는 run `bf0e9149-09da-4f20-aca8-3167f54994b0`의 추천 2개 안내 메일이 실제 발송됐다. Delivery `083dcdfb-6612-4728-a377-4fb3cbff8d54`의 `sent` 상태와 provider 영수증 `01a1b95c-a93a-7d2b-8117-8fb5a8e99315`, run 완료·source 정리를 확인했다. 13:14 기준 새 정기 run 9건 중 3건 완료(발송 1·미발송 2), 6건 진행으로 접수·실행·완료·보충 순환이 재개됐다. 이는 수신자의 실제 열람이나 전체 backlog 해소를 뜻하지 않는다. 제품 판단·정기 주기·모델 prompt는 변경하지 않았다.

## 2026-11-06 Request Intro → 원본 Career agent (운영 DB 준비 완료·앱 미배포)

사용자의 타입 오류 수정·DB 적용 요청으로 운영 Harper DB에 다음 두 migration을 순서대로 적용했다. 기존 로컬 `request_company_intro_v2` 호출이 필요로 하는 의사결정 기록이 운영에는 없어 선행 migration도 포함했다. 같은 migration을 다시 적용하지 않는다.

| 운영 version | 이름 | 로컬 정본 |
| --- | --- | --- |
| `20261106090932` | `company_decision_events` | `supabase/migrations/20261105020000_company_decision_events.sql` |
| `20261106090937` | `career_company_intro_agent` | `supabase/migrations/20261106084304_career_company_intro_agent.sql` |

정본 SHA-256은 순서대로 `456a669a62f7e1af678a82dec322f4d1445d4f2ba47a5ff17d4d2f7dd18b6dd4`, `be7dd805c897cc99c20dcbb9025161ffc35baa092df1cca8ac1964c6fa7e3fd9`다. 선행 migration은 기존 `talent_progress` 회사 결정 62건을 idempotent key로 의사결정 ledger에 복사했으며 원본은 보존했다. 웹 배포 후 기존 버전이 그동안 기록한 결정을 추가 반영하는 backfill은 해당 migration 계약에 따라 별도로 필요하다.

DB 적용만으로 아직 배포되지 않은 새 context 없이 Career 실행이 시작되지 않도록 새 `request_company_intro_for_career_v1` RPC로 전환을 명시했다. 기존 과금·의사결정 기록 함수를 호출한 동일 transaction 안에서 추천/목록 저장과 새 immediate run의 Career 계약을 확정한다. 이미 요청된 건은 재전환하지 않는다. `src/lib/org/server.ts`의 새 호출과 회사·JD·관심 이유 context 코드는 로컬 변경이며, 기존 운영 호출은 기존 Worker 전달 경로를 유지한다. 운영의 기존 `request_company_intro_v1`, `request_company_intro_without_billing_v1`, `pass_company_intro_v1` 정의 해시가 적용 전후 동일하고, Career Intro run 수가 0으로 유지된 것을 확인했다.

실제 채팅·이메일 receipt를 기존 전달 ledger와 `candidate_sent_at`, 3/9/18일 후속 연락 일정에 연결했다. 새 함수의 service_role 실행 허용·anon/authenticated 차단, 두 trigger 활성화, 없는 원본 요청의 current 판정 false를 운영 DB에서 확인했다. Security advisor의 신규 항목은 서버 전용 `company_decision_events`의 [RLS enabled/no policy INFO](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) 하나다. 공개 역할 권한을 회수하고 service_role SELECT 및 제한된 기록 함수만 허용하는 의도된 계약이다. 새 WARN/ERROR는 없다.

nullable Role ID를 연봉 채우기 함수에 넘기던 타입 오류를 수정했고 전체 TypeScript 검사를 통과했다. Intro formatter/loader·DB 검증 6개, 관련 기존 전달·DB·recovery 검증 29개가 통과했다. 앞선 원본 모델 실제 입력/출력 검증은 `docs/evaluation/career-daily-processing/results-2026-11-06-company-intro.md`에 있다. 이번 단계는 앱 배포·재시작·실제 후보자 연락을 수행하지 않았으며 새 경로의 운영 실행 완료를 의미하지 않는다. 제품 운영 동작은 아직 바뀌지 않아 Notion 정책 문서는 변경하지 않았다.

## 2026-11-06 회사 검색 점수·검색 인덱스 (운영 DB 적용·웹/Worker 미배포)

사용자의 운영 DB 반영 요청으로 `company_workspace.estimated_search_score` nullable double precision 컬럼과 회사명·LinkedIn URL의 trigram GIN 인덱스 2개를 적용했다. 운영 migration은 `20261106062601` (`company_workspace_estimated_search_score`), `20261106062615` (`company_workspace_search_indexes`)이며 로컬 정본은 각각 `20261106061504_company_workspace_estimated_search_score.sql`, `20261106051550_company_workspace_search_indexes.sql`이다. 운영 컬럼 조회·migration 이력·두 인덱스 valid 상태를 확인했다. 같은 migration을 다시 적용하지 않는다.

기존 회사 정보만으로 `gpt-6-luna` Decisions를 실제 10회 호출하고 결과 10개를 운영 workspace에 저장·재조회했다. 삼성전자·네이버·쿠팡 20, 카카오 19.95, 크래프톤 19.9, 토스 17.8, 당근 16.25, 토스페이먼츠 15.2, 토스랩 9.85, 집토스 8.05. 검색용 인지도·규모 추정이며 회사의 질이나 후보자 적합도 점수가 아니다. 입력 3,539 tokens, 표준 단가 환산 $0.0003539. 기존 test_score 10개는 모두 유지됐다. company_data 내용·캐시 시각은 수정하지 않았다. 원본 입력·응답은 Worker의 ignored `private/company-search-familiar-*.json`에 보존했다.

후속 사용자 요청으로 초기 일괄 채우기 스크립트를 실행해 28,564개 점수를 추가 저장했다. 최종 운영 조회는 총 28,574개·점수 있음 28,574개·누락 0개·범위 밖 점수 0개다. 일시적 HTTP 503 오류 5건은 누락분 재실행으로 모두 성공했다. 전체 기존 test_score 해시와 최초 10개 추정 점수가 실행 전후 동일함을 확인했다.

최초 회사별 개별 저장의 DB 왕복 지연 때문에 해당 로컬 실행을 중단하고, 스크립트를 최대 100개씩 계산·묶음 저장하도록 수정한 뒤 `--workers 20`으로 이어서 실행했다. 기록된 성공 결과의 입력은 10,306,338 tokens, 표준 단가 환산 $1.0306338이다. 최초 실행 중단 시 이미 계산됐지만 로그에 남지 않은 호출은 합산되지 않아 정확한 청구 총액은 아니다. DB commit 직후 로그 전 중단된 1개 행도 최종 DB 조회에 포함해 확인했다. 실행·재시도 로그와 전후 검증은 Worker의 ignored `private/company-search-backfill-20261106/`에 보존했다. company_data 내용·캐시 시각은 수정하지 않았다.

웹·Worker 코드 배포·재시작은 하지 않았다. 운영 DB와 초기 점수 채우기 완료이며, 새 정렬·자동 갱신 코드가 운영 실행 중임을 뜻하지 않는다.

## 2026-11-05 회사 평균 연봉 캐시 (운영 DB 적용·웹/Worker 미배포)

사용자의 회사 평균 연봉 저장 요청으로 운영 migration `20261105061413` (`company_data_estimated_average_salary`)을 적용했다. 로컬 정본은 `supabase/migrations/20261105061148_company_data_estimated_average_salary.sql`이다. `company_data.estimated_average_salary` nullable text 컬럼만 추가했으며 기존 데이터 backfill이나 공고 연봉 변경은 하지 않았다. 운영 컬럼 타입·nullable 여부·migration 이력과 조회 성공을 확인했다. 같은 migration을 다시 적용하지 않는다.

로컬 Worker는 기존 3개월 캐시 갱신 때 투자 정보와 별도로 평균 연봉을 Exa에서 조회한다. 금액·통화·기준 연도·대상 국가/법인·보상 범위와 provider 출처 URL을 텍스트에 보존하고, 원본 결과·grounding은 기존 `source_payload.averageSalary`에 저장한다. 두 검색의 실패는 독립적으로 기존 값을 보존한다. 웹의 공용 연봉 추정과 Ops는 이 값을 `해당 회사 예상 평균 연봉`으로 Decisions 입력에 제공한다. Worker의 공고 연봉 추정도 이 공용 웹 API를 사용한다. 새 값이 없는 기존 회사는 다음 정상 캐시 갱신까지 기존 정보로 추정하며, 이미 저장된 공고 연봉은 일괄 재추정하지 않는다.

Worker 8개·웹 7개 검증이 통과했다. 공개 회사 1곳의 실제 Exa 결과와 이를 넣은 합성 직무의 `gpt-6-luna` Decisions 요청/응답을 확인했다. 이는 입력 연결·응답 계약 확인이며 연봉 정확도 비교 평가가 아니다. 회사 정보 갱신 및 연봉 추정 코드는 웹·Worker 배포 전이므로 운영 자동 실행 완료를 뜻하지 않는다. 이번 작업에서 웹·Worker 배포·재시작·사용자 연락은 하지 않았다.

## 2026-11-05 전체 로컬 코드 운영 배포 (웹·Worker 완료)

사용자의 명시적 커밋·beta/Worker 배포 요청으로 웹의 전체 로컬 소스·테스트·문서 549개 파일을 `a153215ed6437709f6fab61617e42894de7e2aac`, Worker 소스·테스트를 `2f87741c426a99f5b6871a9ab43a33961dbc8838`로 커밋하고 각 origin/main에 fast-forward push했다. 기존의 추적된 Worker Python bytecode 변경은 생성 캐시이므로 소스 커밋에서 제외하고 로컬에 보존했다. DB migration·번역 데이터는 재적용하지 않았다.

웹은 Git-triggered Vercel `dpl_375AtxKrZG9vJkGc2BTTAMzpqH1J`에서 READY를 확인했고 운영 도메인 matchharper.com·app.matchharper.com·www.matchharper.com 연결을 확인했다. 로컬/운영 빌드의 컴파일·타입 검사·448개 페이지 생성이 완료됐다. 홈페이지 200, 새 action-items와 internal Career API의 무인증 401을 확인했다. 후보자별 일일 처리와 예약 병합, 내부 기회 탐색 범위, 홈 행동 목록, 대화 진행·최종 답변 표시와 공통 디자인 변경을 포함한다. 이 문서 동기화의 후속 커밋은 제품 소스를 변경하지 않는다.

Worker는 기존 호스트의 불변 release artifact를 준비하고 해당 release의 handoff 검사 16개를 통과한 뒤, 17:08:45 UTC 이후 opportunity-current를 원자적으로 교체하고 scheduler 하나만 graceful restart했다. scheduler PID 3009741과 새 Worker 슬롯의 cwd·revision이 새 release와 일치한다. 기존 여섯 슬롯에 stop/restart 신호를 보내지 않았고 이전 invocation은 자연 종료했다. 기존 release와 Python 환경은 보존했으며 Restart=no·TimeoutStopUSec=infinity·고정 최대 6개 슬롯 계약을 유지한다. 변경이 없는 다른 Worker 서비스는 재시작하지 않았다. 기록한 기존 handed_off 2건은 전환 후에도 동일 상태이며 배포 때문에 실패로 변경되지 않았다. 새 Worker 로그에서 refill 실패·예외는 관측되지 않았다.

배포 직후 새 웹의 error/fatal 로그는 없었고 실제 고객 발송·지원 제출을 수동으로 발생시키지 않았다. 이는 배포 revision·기본 응답·프로세스 확인이며 다음 오전 9시 일일 실행이나 실제 메일 수신 E2E 완료를 뜻하지 않는다. 운영 반영된 동작을 기준으로 Notion [Career](https://www.notion.so/3b57277d26df81028ccce63a24db9922), [추천](https://www.notion.so/3b57277d26df817aa35cd4fcd3bca0f2), [Role 생명주기](https://www.notion.so/3b57277d26df810997b6e5480848ab87), [회사 제품 종합](https://www.notion.so/3fe7277d26df812dbc7def98e67aa45c)의 영향받는 절·기준일·변경 이력을 갱신했다.

## 2026-11-05 Career 일일 처리·자동 외부 탐색 제한 (운영 DB 적용·웹/Worker 미배포)

사용자의 운영 DB 적용·점검 요청으로 01:49 KST에 `career_daily_processing`(운영 version `20261104164906`)을 적용했다. 로컬 정본은 `supabase/migrations/20261104153622_career_daily_processing.sql`이다. 같은 migration을 다시 적용하지 않는다. 후보자별 비긴급 사건 저장·실행 소유권·발송 영수증, 기존 collector의 후보자별 중복 접수 방지, 외부 탐색 설정의 DB 경계를 준비했다. 자동 check-in의 목적은 외부 탐색으로 좁히고 Stopped 또는 외부 추천 off인 활성 예약 2,876건을 일시 중지했다. 해당 조건의 잔여 활성 자동 예약은 0건이다. 사용자 메시지 참조만으로 일반 프로필 답장을 별도 위임 예약으로 오인하지 않게 했고, 사용자가 직접 작성한 정확한 목적만 별도 예약으로 보존한다.

모든 기존 예약의 ID·주기·반복 정의·다음 시각 해시는 적용 전후 `424ea2c6f36e79f9d65f260f1aa7db1c`로 동일하다. 직접 중지한 예약·별도 예약을 유지했으며, 확인 중 새 가입으로 생긴 자동 예약 1건은 기존 행 비교에서 제외했다. 미전달 talent-first 선정 207건을 사건으로 저장했고 확인 시점 유효한 사건은 196건이다. 무효 사건은 현재 상태 검사에서 제외된다. 새 `career_daily_due` 실행은 0건이다. 과거 거절·종료 전체 backfill, 실제 사용자 연락·LLM 실행 테스트는 하지 않았다.

운영 함수 14개의 본문 정본 일치, SECURITY INVOKER·anon/authenticated 실행 차단·service_role 실행 허용, 새 테이블 RLS·서버 전용 접근, 유효한 index 3개·trigger 4개를 확인했다. Worker invoker trigger에는 필요한 추천 컬럼의 SELECT만 추가했다. 신규 보안 WARN/ERROR는 없고 서버 전용 무정책 RLS INFO 1개만 추가됐다. 적용 직후 16:49~16:53 UTC PostgreSQL 로그의 ERROR/FATAL/PANIC는 0건이다. 영향 경로 검사 묶음 112 pass·0 fail·1 다중 연결 PostgreSQL skip, 이후 전체 예약 검사 51 pass·0 fail·1 skip(일일 DB 21개 포함), Worker handoff 16/16, 최종 전체 TypeScript 검사가 통과했다. 실제 다중 연결 경쟁·실제 수신자 연락은 검증하지 않았다.

기존 웹 호출자와의 마지막 호환성 점검에서 설정으로 중지된 예약을 명시적으로 다시 중지해도 설정 중지 표식이 남는 실패를 재현했다. 새 웹의 보정 로직 대신 예약 쓰기 함수 원본을 수정하고 01:56 KST에 `career_explicit_schedule_pause`(운영 `20261104165630`, 로컬 `supabase/migrations/20261104165800_career_explicit_schedule_pause.sql`)를 적용했다. 함수 본문·SECURITY INVOKER·권한이 검증한 정본과 일치하며 기존 데이터 일괄 변경은 없다. 두 적용 사이 해당 명시적 중지는 0건이었고, 적용 후 부적격 활성 자동 예약도 0건이다. 이 migration도 재적용하지 않는다.

로컬 audit에서는 종료 후 재개·재종료, 발송 중 재개, 자기 실행의 전달 완료, 사건 소유권 이전, 선정 지연·수정, 공개 회사명 차단을 보완했다. 취소된 팔로업의 source 참조를 Worker에서 보존하고, 예약 재조정이 일반 대화 모델로 바뀌지 않도록 수정했다. DB 경계는 운영에 반영됐지만 웹·Worker 수집·병합·source fence·모델 선택·prompt 코드는 미배포다. 기존 운영 웹 revision은 `022eddd9e709cd4188154291143679a7f0d01ef3`이며 push·배포·재시작은 하지 않았다. 자동 점검이 중지된 사용자의 비긴급 사건은 새 코드 배포 전까지 저장만 될 수 있다. 상세는 `docs/career/daily-processing-ko.md`를 따른다.

현재 운영 정책과 미배포 범위를 구분해 Notion [Career](https://www.notion.so/3b57277d26df81028ccce63a24db9922), [추천](https://www.notion.so/3b57277d26df817aa35cd4fcd3bca0f2), [Role·후속 연락 생명주기](https://www.notion.so/3b57277d26df810997b6e5480848ab87)의 해당 절·기준일·변경 이력을 갱신했다.

## 2026-11-04 Career 홈 액션 목록 (운영 DB 적용·웹/Worker 미배포)

사용자의 명시적인 마이그레이션 적용 요청으로 `career_action_items`(운영 version `20261104140800`)를 적용했다. 로컬 정본은 `supabase/migrations/20261104134635_career_action_items.sql`이다. 적용 전 같은 테이블·함수가 없음을 확인했으며 같은 migration을 다시 적용하지 않는다.

제목·설명·버튼·클릭 동작·우선순위·긴급도를 저장하는 목록과 소유권·revision·생성 멱등성 경계의 서버 전용 저장 함수를 추가했다. 운영 함수 본문의 정확한 일치, RLS와 본인 읽기 정책, anon 전체 차단, authenticated 쓰기/RPC 차단, service_role 실행을 확인했다. 보안 advisor의 219개 finding 중 새 테이블·함수 관련 항목은 없다. 목록은 0건이며 사용자 데이터 생성·backfill·작업 접수·지원 제출·연락은 하지 않았다.

웹·Worker 배포와 재시작은 하지 않았다. DB 저장 계약만 선반영했으며 실제 새 할 일 UI·LLM 도구·맥락은 코드 배포가 필요하다. 미배포 제품 동작을 Notion에 live로 기록하지 않았다.

## 2026-11-04 Career 종료 이력 기록 분리 (운영 DB 적용·웹/Worker 미배포)

사용자의 종료 알림용 DB migration 적용 요청으로 `career_opportunity_read_lifecycle`(운영 version `20261104080151`)을 적용했다. 로컬 정본은 `supabase/migrations/20261104071842_career_opportunity_read_lifecycle.sql`이다. 같은 migration을 다시 적용하지 않는다.

내부 Role이 종료 상태로 바뀔 때 응답하지 않았고 숨기지 않은 현재 추천의 기존 종료 활동 이력을 기록한다. 조회에서 이 작업을 제거한 로컬 코드와 연결되는 변경이며 이메일·채팅의 실제 안내 발송을 뜻하지 않는다. 추천 ID에서 얻은 동일한 활동 ID를 새 종료 trigger와 기존 archive RPC가 공유해 구·신 코드 공존 및 재실행 시 종료 이력을 중복 생성하지 않는다. 기존 RPC의 보관 처리와 서버 전용 실행 권한은 유지했다. 새 trigger는 추천 상태를 수정하거나 Talent advisory lock을 획득하지 않는다.

격리된 DB 테스트 4개에서 조회 무쓰기, 종료·재개, 구 RPC와의 중복 방지, 기존 종료 Role의 구 RPC 처리 등을 확인했다. 운영 함수 2개의 본문 hash가 로컬 정본과 일치하고 trigger 활성화, anon/authenticated 실행 차단·service_role 실행 허용을 확인했다. 보안 advisor 219개 항목은 적용 전후 동일하며 신규 항목은 없다. migration에는 기존 데이터 backfill이나 Role 상태 변경이 없으며 실제 후보자 종료·발송 테스트는 수행하지 않았다.

이번 작업에서는 웹·Worker를 배포하거나 재시작하지 않았다. Notion의 역할·후속 연락·인재 상태 문서를 확인했으며 실제 안내 조건·발송 정책 변경 없이 내부 활동 기록 시점을 옮기는 변경이므로 제품 문서는 수정하지 않았다. 로컬의 조회 성능·Working 표시 개선까지 운영 웹에 반영됐다는 의미는 아니다.

## 2026-11-04 회사명 팔로우 저장 (운영 DB 적용·웹/Worker 미배포)

사용자의 명시적인 운영 DB 적용 요청으로 `career_company_name_follows`(운영 version `20261104074256`)를 적용했다. 로컬 정본은 `supabase/migrations/20261104073028_career_company_name_follows.sql`이다. 회사명만 있는 팔로우를 기존 테이블과 쓰기 RPC에서 지원하며, 기존 company/workspace 식별자·소유권·revision·멱등 처리 계약을 유지한다. 같은 migration을 다시 적용하지 않는다.

운영 DB에서 회사명 저장·동일 요청 재실행·동일 이름 중복 방지·지시 수정·오래된 revision 거부·언팔로우를 transaction 안에서 확인하고 전부 rollback했다. 기존 팔로우는 적용 전후 총 65건/활성 58건이며 검증용 잔여 행은 0건이다. RLS, 유효한 unique index, anon/authenticated RPC 실행 차단·service_role 실행 허용을 확인했다. 적용 전후 보안 advisor에서 해당 테이블/RPC 관련 항목은 없다.

로컬 코드는 정기 실행 전 고정 쿼리 웹 검색과 검색 캐시 주입을 제거했다. 원본 Career LLM에 회사명·사용자 지시·팔로우 시점을 전달하고 기존 workspace 공고 조회·평가는 유지한다. 웹/Worker 배포·재시작·실제 사용자 연락은 하지 않았으므로, 사전 검색 제거가 운영 코드에 반영됐다는 의미는 아니다. Notion 동기화 범위를 검토했으며 DB 저장 계약 선반영만으로 새 제품 동작 전체가 제공되는 것은 아니므로 제품 문서는 변경하지 않았다.

## 2026-11-04 내부 기회 평가 비공개·대기 요청 취소 (운영 DB 적용·웹/Worker 미배포)

사용자의 운영 DB 반영 요청으로 `career_internal_opportunity_publication`(운영 version `20261104065855`)과 `career_pending_reply_cancellation`(`20261104065904`)을 적용했다. 로컬 정본은 각각 `supabase/migrations/20261104062544_career_internal_opportunity_publication.sql`, `supabase/migrations/20261104063319_career_pending_reply_cancellation.sql`이다. 적용 전 기존 함수 두 개의 본문이 직전 정본과 같고 신규 취소 함수가 없음을 확인했다. 두 migration을 다시 적용하지 않는다.

`write_career_opportunities`는 공개·소유권·차단·test-only 경계를 유지하면서 내부 기회를 평가 ID 없이 저장할 수 있다. `complete_career_follow_evaluation`은 내부 평가 후속 실행에 평가 ID·결과를 넣지 않는다. `cancel_career_pending_reply`는 소유자·checkpoint 버전을 검증하고 해당 대기 응답만 종료하며 정리 작업을 접수한다. 이 적용에서 기존 요청을 실제 취소하거나 고객 데이터를 이관하지 않았다.

운영 함수 3개의 본문이 로컬 정본과 일치하고 SECURITY INVOKER·빈 search_path·anon/authenticated 실행 차단·service_role 실행 허용을 확인했다. 팔로우 완료 함수의 기존 harper_worker 실행 권한도 유지한다. service_role로 없는 사용자/대화의 실행 거부와 빈 팔로우 입력의 무작업 종료를 검증한 뒤 transaction rollback했다. 보안 advisor는 관측 시각을 제외한 기존 219개 항목과 동일하며 신규 항목은 없다.

웹·Worker 코드 배포·재시작·실제 소개/연락은 하지 않았다. 내부 평가의 LLM 입력 제거와 일반 도구를 통한 대기 요청 취소의 전체 동작은 후속 코드 배포가 필요하다. Notion 동기화 범위를 검토했으며 이번 DB 준비만으로 새 사용자 기능 전체가 제공되는 것은 아니므로 제품 문서를 변경하지 않았다.

## 2026-11-04 로컬 변경 업로드 전 DB 보완 (웹·Worker 미배포)

사용자의 배포 전 운영 DB 준비 요청에 따라 실제 함수·index와 migration 이력을 먼저 대조했다. 미반영된 로컬 `20261029090000_reuse_active_company_search`, `20261029094911_company_chat_multiple_progress_messages`, `20261104025349_career_conversation_input_batching`, `20261104033157_career_conversation_stop`을 하나의 원자적 migration `career_inbox_stop_and_company_chat_release`(운영 version `20261104035457`)로 적용했다. 동일 검색 접수 재사용, 회사 채팅 progress 메시지의 sequence별 중복 방지, Career pending 입력 일괄 접수·전체 중단의 DB 실행 계약이다. 이 네 파일을 다시 적용하지 않는다.

관련 최신 함수 89개의 본문 hash가 로컬 정본과 일치한다. 이번에 변경·추가한 함수 14개는 anon/authenticated 실행 차단, service_role 실행 허용, security invoker를 유지한다. 새 메시지 unique index와 중단 입력 guard trigger를 확인했고, 보안 advisor는 적용 전후 동일하다. 회사 DB 경계 테스트 2개를 통과했다. 적용 전후 미완료 Career invocation은 0건이며 운영 작업 접수·중단·발송 테스트는 하지 않았다.

웹·Worker 배포와 서버 재시작은 하지 않았다. 기존 계정 Career 일정 이관은 Worker 전환 시점에 `harper_worker/docs/career-agent-cutover.md`에 따라 수행한다. DB 준비만 완료한 기록이며 새 웹 UI·Worker 동작이 운영에 반영됐다는 의미가 아니다. Notion에 미배포 동작을 반영하지 않았다.

## 2026-11-04 Career 가이드 만료 수정 (운영 DB 적용·웹/Worker 미배포)

사용자의 data migration 제외 운영 DB 적용 승인으로 `career_handbook_version_consumption`(운영 version `20261104024944`, 로컬 정본 `supabase/migrations/20261104024605_career_handbook_version_consumption.sql`)을 적용했다. `consume_career_agent_handbooks` 함수 1개만 교체했다. 가이드 본문 version이 바뀌어도 실제 제공한 stable ID의 남은 횟수를 차감하며, 기존 reply claim·완료 ID에 의한 중복 방지는 유지한다. 같은 migration을 재적용하지 않는다.

운영 함수의 읽기 전용 합성 입력으로 구버전 lease가 새 버전 제공 후 2→1→만료됨을 확인했다. anon/authenticated 실행 차단·service_role 실행 허용도 유지되며 해당 함수의 security advisory는 없다. 고객 데이터 이관·일괄 갱신은 없고, 기존 lease는 이후 정상 답변 완료 시 소진된다. 웹/Worker 배포·재시작은 하지 않았으므로 로컬 bubble 지침 변경은 아직 운영 미반영이다. 내부 가이드 사용 횟수 오류 수정으로 새 기능·요금·정책 변경은 없어 Notion 동기화 대상은 없다.

## 2026-11-04 배포 전 점검·DB 준비 (운영 DB 적용·웹/Worker 미배포)

사용자의 운영 DB 반영·추가 수정 요청으로 실제 운영 정의를 대조하고 `career_offer_agent_introductions_concurrent_work`(운영 version `20261103235538`, UTC)를 적용했다. 로컬 정본은 `20261103083918_career_opportunity_offer_stage.sql`, `20261103125705_internal_role_agent_introductions.sql`, `20261103125930_career_concurrent_work.sql`이다. Offer 저장 단계, agent 간 소개 원장·회사 일정, Career 동시 작업의 접수·claim·동시 수정·효과 멱등 경계를 준비했다. 세 migration을 하나의 transaction으로 적용했으며 **같은 migration을 재적용하지 않는다.**

적용 후 함수 23개의 본문 해시가 로컬 정본과 일치하고 anon/authenticated 실행 차단·service_role 실행 권한을 확인했다. 새 테이블 3개는 RLS와 서버 전용 접근을 유지한다. 신규 보안 WARN/ERROR는 없으며 서버 전용 무정책 RLS 안내(INFO) 3건만 추가됐다. 기존 소개의 legacy 처리 계약은 유지하며 새 agent 소유 소개는 구 Worker에서 제외한다. 고객 데이터 backfill·일정 이관·실제 연락·웹/Worker 배포·재시작은 하지 않았다.

로컬에서는 이메일 queue route의 Next Request 타입 오류와 Gmail 도구의 query/thread_id 누락 입력 계약을 수정했다. 바뀐 도구·일반 대화·동시 작업·현재 UI에 맞춰 실패 테스트를 정비했으며, 제거된 priority-review/instant-bulk 도구나 지원 준비 전용 모드를 복원하지 않았다. 최초 실패한 웹 26개 파일의 재검증은 102 pass·0 fail·1 opt-in PDF/browser skip이며, 소개 동의 modal도 별도로 통과했다. 내부 소개의 실제 로컬 DB rollback 통합 검증, Career 동시 작업·Offer·내부 평가 DB 검증 15개, 내부 지원 도구 9개, Worker 핵심 42개(그중 scheduled runner 18개, 추가 subtest 5개) 및 별도 PostgreSQL 17 검증 13개가 통과했다. 최종 운영 빌드는 컴파일·Next 타입 검사·444개 페이지 생성을 포함해 성공했고 변경한 제품 경로의 lint도 통과했다. 빌드 전후 제품 소스 지문이 같음을 확인하고 검사 전용 빌드 디렉터리·tsconfig 추가 항목을 작업 트리에서 정리했다. 실제 운영 LLM·수신자 메일 발송 E2E를 수행했다는 뜻은 아니다.

변경된 Career 문구 23개를 직접 영어로 작성해 한·영 번역 DB에 동기화했다. 프로필 비공개를 모든 외부 추천의 중단으로 설명하던 문구와 소개 수락을 즉시 연결 완료로 설명하던 문구도 실제 계약에 맞췄다. 제품 번역 1,738개 키 검사가 통과했다. 개발 도구·합성 preview 9개 파일은 명시적인 `career-i18n-skip-file`로 제외하고 다른 namespace의 `orgT` 문구를 Career 미번역으로 잘못 검사하던 부분을 수정했다. 새 제품 동작이나 운영 정책 전환은 없으므로 Notion에는 미배포 기능을 live로 기록하지 않았다.

출시 때는 웹의 새 endpoint/queue consumer가 준비된 다음 Worker scheduler 전환과 기존 계정 일정 이관을 함께 처리해야 한다. 점검 당시 온보딩 완료 계정 5,490개에 `career_check_in`이 없었다. 이 상태에서 새 scheduler만 배포하면 기존 계정의 정기 점검이 누락될 수 있다. `scripts/transition-career-agent-schedules.ts`의 dry-run 후 적용하고 `skippedActiveLegacy`는 기존 실행 완료 후 다시 처리한다. 현재 이관 RPC는 adaptive check-in을 생성/계승하며 예전 다음 시각을 일회성 review로 그대로 복사하지 않는다. Worker `docs/career-agent-cutover.md`를 현재 구현에 맞췄다. 이번 점검에서는 이관을 실행하지 않았다.

## 2026-11-03 Career 일정·팔로우 준비 누락 보완 (운영 DB 적용·웹/Worker 미배포)

사용자의 기존 계정·로컬 웹/Worker 테스트 중 발견한 DB 누락 수정 요청으로 `career_adaptive_check_in`(운영 `20261103052417`)과 `career_follow_preparation`(`20261103052423`)을 적용했다. 로컬 정본은 `supabase/migrations/20261102064501_career_adaptive_check_in.sql`과 `20261102080129_career_follow_preparation.sql`이다. 일정 변경 작업 식별자·체크인 필드/함수 및 팔로우 준비 캐시/claim 함수를 보완했다. 기존 일정 2건은 새 필드를 제외한 전체 행 해시가 보존됐고, service_role의 일정 변경·취소 및 없는 팔로우 claim 검증은 transaction rollback했다. 보안 점검의 신규 항목은 없다.

로컬에서 대상 계정의 일정 목록 조회, 열린 포지션을 지칭한 대화, 문서 카드 미리보기를 확인했다. 일정 조회의 기존 ensure 경로가 대상 계정의 체크인 1건을 생성했으며 전체 사용자 backfill이나 일괄 큐잉은 실행하지 않았다. 오류 안내/다시 불러오기 번역은 이번에 추가한 `career.automation.load_failed`, `career.automation.update_failed`, `career.automation.retry`의 한국어·영어 6행만 DB에 반영했다. 웹·Worker 배포·운영 재시작은 하지 않았으며 로컬 UX/맥락 수정은 운영 반영으로 간주하지 않는다. 같은 migration을 재적용하지 않는다.

## 2026-11-02 첫 온보딩 추천 가이드 (운영 DB 적용·웹/Worker 미배포)

사용자 요청으로 운영 migration `20261102090811` (`career_initial_recommendation_guidance`)을 적용했다. 로컬 정본은 `supabase/migrations/20261102090650_career_initial_recommendation_guidance.sql`이다. `enqueue_career_onboarding_invocation`의 새 실행 지침에 신규 가입자가 첫 온보딩을 마쳤다는 맥락과, 적합한 기회가 충분할 때 10~15개를 참고 범위로 삼도록 안내했다. 최소·최대·할당량으로 강제하지 않고 목표·선호·실제 유용성에 따라 더 적거나 많게 추천하도록 한다. 기존 원본 migration은 적용 당시 지침을 유지하고 변경은 별도 migration에만 둔다.

적용 전 운영 함수가 기존 정본과 같음을 확인했다. 격리 DB에서 새 migration 적용 후 실제 생성 지침의 모델 입력 전달, 고정 개수 미지정, 기존 실행 보존, 중복 생성 방지와 타인 대화 차단을 확인했다. 운영 함수 본문 MD5 `777003a642ece4a09e12b96921c19e81`은 검증한 로컬 정본과 같으며 SECURITY INVOKER·service_role 전용 실행 권한을 유지한다. 보안 점검의 신규 항목은 없다.

기존 운영 실행 재작성·추천 생성·메일 발송·웹/Worker 배포·재시작은 하지 않았다. 새 Career agent 경로의 DB 준비이며 기존 운영 첫 추천 경로를 전환한 것은 아니다. Notion 추천 방식 문서를 확인했고 현재 제공되는 추천 동작은 바뀌지 않아 제품 문서는 변경하지 않았다. 같은 migration을 재적용하지 않는다.

## 2026-11-02 Career 실제 일정 (운영 DB 적용·웹/Worker 미배포)

사용자의 운영 DB 적용 요청으로 `career_meeting_schedules`(운영 `20261102090009`)와 `career_meeting_delivery_admission`(`20261102090014`)을 적용했다. 로컬 정본은 각각 `supabase/migrations/20261102081607_career_meeting_schedules.sql`과 `20261102084400_career_meeting_delivery_admission.sql`이다. 기존 `meeting_schedules`에 일정 출처·내용·시간대·원문 참조를 추가하고 외부 일정의 회사 캘린더/초대/후속 처리 차단, 서버 전용 일정 쓰기 함수, 이메일 발송 직전 일정 소유자·버전 검사를 설치했다.

적용 전 운영 발송 함수가 기존 정본과 같음을 확인했다. 적용 후 함수 2개 본문 정본 일치, 제약조건·index·트리거 4개, RLS·서버 전용 권한·기존 Worker 읽기 권한을 확인했다. 기존 일정 2건은 추가 필드를 제외한 전체 행 해시가 보존됐으며 모두 `harper` 기본값을 가진다. 실제 운영 PostgREST에서 제품 reader의 Role/Calendar 연결 조회와 익명 접근 차단, 유효하지 않은 사용자/없는 발송 건의 실행 거부를 확인했다. 보안 점검의 신규 항목은 없고 대상 테이블에는 기존 서버 전용 무정책 RLS 안내(INFO)만 있다. 상세는 `docs/evaluation/career-meeting-schedules/retest-2026-11-02.md`의 운영 DB 적용 절을 따른다.

웹·Worker 배포, 번역 DB 동기화, 일정 생성·변경, 이메일/캘린더 발송은 하지 않았다. Gmail 기본 조회·72시간 context·일정 UI를 운영 기능으로 간주하지 않는다. Notion 동기화 범위를 검토했으며 이번 DB 선반영으로 새롭게 제공되는 팀원 대상 기능/운영 정책은 없어 제품 문서를 변경하지 않았다. 같은 migration을 재적용하지 않는다.

## 2026-11-01 랜딩 통계 일일 스냅샷 (운영 DB 적용·웹 미배포)

사용자 요청으로 운영 migration `20261101043117` (`company_landing_daily_snapshot`)을 적용했다. 로컬 정본은 `harper_beta/supabase/migrations/20261101042259_company_landing_daily_snapshot.sql`이다. `public.company_landing_stats`의 `current` 한 행을 실제 집계로 초기화했고, `refresh_company_landing_stats()`와 매일 한국 시간 오전 5시의 `company-landing-stats-daily` 작업(`cron.job.jobid=2`, GMT `0 20 * * *`, owner `postgres`)을 등록했다. 함수 본문 MD5 정본 일치, SECURITY INVOKER, RLS, service_role SELECT만 허용, anon/authenticated 읽기·함수 실행 차단과 실제 웹 reader의 운영 행 조회를 확인했다. 신규 테이블의 무정책 RLS 안내(INFO) 외 해당 객체 WARN/ERROR는 없다. 웹·Worker 배포·재시작은 없으며 기존 웹의 5분 집계·숫자 증가 표시는 후속 웹 배포 전까지 유지된다. 같은 migration과 초기 집계를 다시 실행하지 않는다.

## 출처: `harper_beta/AGENTS.md`

- 2026-10-30 Career agentic 운영 DB 반영 완료(웹·Worker 미배포): 사용자 요청으로 `career_profile_versions_and_role_materials`(운영 `20261030045029`), `career_company_follows_and_schedules`(`20261030045050`), `career_matching_workspaces`(`20261030045053`), `career_background_agent_delivery`(`20261030045204`), `career_feedback_event_idempotency`(`20261030045210`), `career_agent_worker_access`(`20261030045500`)를 적용했다. 로컬 정본은 각각 `20261029182857`, `20261029182909`, `20261029183004`, `20261029215555`, `20261030041000`, `20261030045410` migration이다. 기존 추천 214,203건의 membership 누락 0건, 대상 추천 36건의 기존 필드 해시 보존, 기존 팔로우 54건 범위 보존을 확인했다. 함수 45개 본문·권한과 새 테이블 9개 RLS, Career 목록/건수·회사 보드/상세·Worker 읽기 권한을 확인했다. 첫 시도는 Worker 조회 잠금으로 롤백됐고 정상 종료 후 적용했다. 스케줄 이관·추천 생성·연락·웹/Worker 배포는 하지 않았다. 상세는 `docs/career-agentic-runtime-and-opportunity-plan-ko.md` 23절. 같은 migration을 재적용하지 않는다.

- 2026-10-30 Career 범용 도구 DB 반영(웹·Worker 미배포): 사용자 요청으로 운영 migration `20261029163255` (`career_general_agent_runtime`)를 적용했다. 로컬 정본도 `supabase/migrations/20261029163255_career_general_agent_runtime.sql`이다. 서버 전용 `talent_agent_runtime`·`talent_external_operations`, form revision/응답 멱등 index, 실행·handbook·checkpoint 복구 함수, email completion trigger를 설치하고 구 `guard_application_coaching_mode` trigger를 제거했다. 테이블 2개 RLS·함수 9개 service_role 전용 권한·번역 15개 키 한/영 30행을 확인했다. 신규 객체의 무정책 RLS 안내(INFO) 2건 외 해당 객체 WARN/ERROR는 없다. 초기 연결 timeout 뒤 복구 후 적용했으며 동일 migration을 재적용하지 않는다. 기존 지원 이력 backfill·고객 지원 제출·메일 발송·웹/Worker 배포는 하지 않았다. 범용 도구·Decisions·handbook·UI 코드는 로컬 구현 상태다.

- 2026-10-29 Apply with Harper 공고 조사 결과 운영 DB 복사(웹 미배포): 사용자 요청으로 운영 migration `20261029063452`(`shared_role_application_inspections`)를 적용했다. 로컬 정본은 `supabase/migrations/20261029061615_shared_role_application_inspections.sql`이다. `role_application_inspections`에 공고 공통 조사 결과 501건을 복사했고, 기존 `talent_simulate_application` 529건은 payload·revision·시각을 포함한 전체 행 해시가 적용 전후 동일하다. 이관은 복사만 수행하며 원본의 form·URL 삭제나 참조 ID 치환은 하지 않는다. 새 테이블의 RLS·service_role 조회/삽입 권한·anon/authenticated 차단을 확인했다. 서버 전용 무정책 RLS 안내(INFO) 1건 외 신규 보안 경고/오류는 없다. 웹·Worker 배포, 실제 지원·발송은 하지 않았으며 같은 migration을 재적용하지 않는다.

- 2026-10-29 배포 전 운영 DB 반영: `20261029040648`(`refresh_stale_external_role_summaries`)와 `20261029045549`(`canonical_role_brief_scheduled_matching`)를 적용했다. 로컬 정본은 각각 `20261029021156`·`20261028070450` migration이다. 외부 공고 요약의 원본/버전 변경 갱신, internal Role의 단일 Brief 원본과 검색 접수, legacy request 동기화 제거를 반영했다. 함수 8개 본문·권한·관련 트리거 일치와 신규 security advisory 없음을 확인했다. 최초 Brief 적용 두 시도는 수집 작업의 잠금으로 롤백됐고 잠금 해제 후 적용했다. 고객 데이터 backfill·검색 재접수·재발송은 없으며 같은 migration을 재적용하지 않는다.

- 2026-10-28 추천 수정 시각 검사 제거 운영 DB 적용: 사용자 요청으로 migration `20261028053203`(`remove_recommendation_timestamp_conflicts`)을 적용했다. 로컬 정본은 `supabase/migrations/20261028051955_remove_recommendation_timestamp_conflicts.sql`이다. 추천 수락·회사 Intro 응답·feedback 변경 RPC 3개의 `p_expected_updated_at` 비교만 제거했다. 구 호출자 호환 인자는 유지하며 소유권·행 잠금·기존 결정 실행·동의·서버 전용 권한은 보존했다. 함수 본문 정본 일치·권한 보존·신규 security advisory 없음과 로컬 DB에서 오래된 시각 허용/타인 추천 차단을 확인했다. 기존 고객 선택 재실행·발송·웹/Worker 배포는 하지 않았다. 같은 migration을 재적용하지 않는다.

- 2026-10-27 이메일 지원 준비 중복 기준 DB 선반영(웹·Worker 미배포): 사용자 요청으로 운영 migration `20261027112509`(`application_start_work_identity`)를 적용했다. 로컬 정본은 `supabase/migrations/20261027113000_application_start_work_identity.sql`이다. `talent_simulate_application`의 원본 메시지 단독 UNIQUE를 원본 메시지·공고·선택 이력서 조합 UNIQUE로 바꾸고 `write_application_activity`의 기존 작업 조회에 같은 조건을 추가했다. 운영 함수는 최초 activity store + email start와 일치하며 질문 소개 메시지 저장 루프가 남아 있음을 확인했고, 그 동작은 보존했다. 적용 후 함수 전체가 의도한 조건 변경과 일치하고 기존 438건(활성 129건)의 전체 행 해시·RLS·서버 전용 실행 권한·코칭 보호 트리거·활성 대화 단일 작업 index가 보존됐으며 신규 security advisory는 없다. 실제 지원·메일 발송·모델/브라우저 테스트·웹/Worker 배포는 하지 않았다. 이메일 작성·부분 저장·재확인 등 로컬 코드 변경은 미배포이며 같은 migration을 재적용하지 않는다.

- 2026-10-27 기존 활성 Free Role 보존 운영 DB 적용(웹·Worker 미배포): 신규 시작·재개·만료 복구에만 활성 용량을 검사한다. 기존 활성 Role은 개수 초과 상태에서도 조회·저장·슬롯 재배정·슬롯 만료로 자동 중지하지 않는다. 정본 `supabase/migrations/20261027085423_preserve_active_roles_on_billing_reconcile.sql`은 기존 함수 3개만 교체하며 데이터 backfill·웹/Worker 배포는 없다. 사용자 승인으로 운영 migration `20261027090731`을 적용했고 함수 3개 본문 일치, 내부 Role 93개(활성 상태 35개)의 상태·만료 정보 해시 보존, 신규 security advisory 없음을 확인했다. 같은 migration을 재적용하지 않는다. 아래 과거 자동 중지 기록은 당시 동작이다.

- 2026-10-27 Free 추천·연결 및 공용 3 Intro DB 선반영(웹·Worker 미배포): 사용자 승인으로 운영 migration `20261027083407` (`free_role_matching_and_three_intros`)을 적용했다. 로컬 정본은 `harper_beta/supabase/migrations/20261027074848_free_role_matching_and_three_intros.sql`이다. 기존 함수 9개의 유료 전용 조건·공용 제공량과 첫 활성화 저장 요일 예외를 변경하고, 표준 공용 현재·미래 기간 2건을 제공량/잔액 3으로 맞췄다. 적용 전 운영 함수와 직전 migration 정본 10개(활성화 helper 포함)를 대조했으며 적용 후 변경 함수 9개 본문 일치·anon/authenticated 차단·service_role 허용을 확인했다. 기존 사용 이력·슬롯·과거 및 별도 계약 기간의 해시가 보존됐고 신규 security advisory는 없다. 실제 추천·연락·웹·Worker 배포·FAQ 검색 데이터 갱신은 하지 않았다. 기존 로컬 미적용 기록보다 이 후속 상태가 우선하며 같은 migration을 재적용하지 않는다.

- 2026-10-27 Free 기능 확대 로컬 변경·미배포: 슬롯 없는 활성 Role도 talent-first 추천·연결 대기·연결 수락을 지원하고 공용 Intro는 월 3개로 변경한다. 활성 Free Role 1개·슬롯별 월 50 Intro·별도 계약·동의/공유/test-only 경계는 유지한다. 새 migration `20261027074848_free_role_matching_and_three_intros.sql`은 운영 미적용이다. 아래 과거 10 Intro·유료 전용 기록은 당시 사실이며 현재 로컬 정책이 아니다.

- 2026-10-27 슬롯 구매 후 역할 배정 DB 선반영(웹 미배포): 사용자 승인으로 운영 migration `20261027075313`(`choose_role_after_slot_purchase`), `20261027075942`(`preserve_slot_assignment_choice_capacity`)를 적용했다. 로컬 정본은 `supabase/migrations/20261027072209_choose_role_after_slot_purchase.sql`, `20261027075814_preserve_slot_assignment_choice_capacity.sql`이다. 슬롯 없는 활성 Free Role 1개는 자동 배정하고 2개 이상은 기존 활성 용량 안에서 선택을 유지한다. 역할 3개 이상을 차례로 배정해도 남은 빈 슬롯을 용량에 포함하며 실제 채용 시작·재개와 슬롯 만료 복구는 기존 자동 배정을 유지한다. 세 함수의 본문 정본 일치·서버 전용 권한·기존 트리거 유지·신규 security advisory 없음을 확인했다. 기존 슬롯·Intro 데이터 backfill은 없으며 웹 결제 확인 응답과 역할 선택 모달은 아직 미배포다. 같은 migration을 재적용하지 않는다.

- 2026-10-27 Free Role Run Search DB 선반영(웹·Worker 미배포): 사용자 요청으로 운영 migration `20261027074326`(`free_role_company_agentic_search`)을 적용했다. 로컬 정본은 `supabase/migrations/20261027072006_free_role_company_agentic_search.sql`이다. `enqueue_company_agentic_search_v1`의 회사측 평가/발행 접수를 free·paid 공통으로 열었으며 기존 Owner/Admin·Role 접근·활성/만료·Brief·test-only·멱등 경계는 보존했다. 함수 본문 정본 일치·SECURITY INVOKER·anon/authenticated 실행 차단·service_role 실행 권한과 신규 security advisory 없음을 확인했다. Worker의 같은 유료 제한 해제는 로컬 수정 상태이며 배포 전 전체 기능이 live라고 안내하지 않는다. 운영 검색 재접수·후보 등록·연락·서비스 재시작은 하지 않았다. 후속 배포에서 같은 migration을 재적용하지 않는다.

- 2026-10-26 Slack 미연결 Role 이메일 대체 DB 선반영(웹·Worker 미배포): 사용자 승인으로 운영 migration `20261026054701`(`company_candidate_email_without_slack`)을 적용했다. 로컬 정본은 `supabase/migrations/20261026054133_company_candidate_email_without_slack.sql`이다. 활성 integration·같은 Slack team의 enabled 채널·Role opt-out을 확인해 전달 가능한 채널이 없으면 기존 `email_notifications_enabled=false`여도 이메일을 허용한다. 검색·발송 직전 검사와 Slack 연결 안내 대상 조회가 같은 조건을 사용하며 담당자·Owner 수신 권한과 개인 수신 거부는 유지한다. 기존 함수 5개의 운영 본문을 사전 대조했고 새 helper 포함 6개 본문 일치·서버 전용 권한·신규 security advisory 없음을 검증했다. 적용 직후 86개 Role의 저장된 메일 설정은 모두 false로 보존됐고 이메일 outbox·버튼 링크는 0건이다. 웹·Worker 배포와 실제 자동 발송은 별도이며 과거 후보 재발송·데이터 backfill·서비스 재시작은 하지 않았다. 같은 migration을 다시 적용하지 않는다.

- 2026-10-26 정기 검색 기본 경로 변경(미배포): `COMPANY_SCHEDULED_AGENTIC_MATCHING`에 따른 웹 접수 차단과 Worker 경로 분기를 제거했다. 새 정기 검색과 Role 활성화 첫 검색은 설정 유무/값과 무관하게 변경된 공통 경로를 사용한다. 아래 과거의 `true` 전환 필요 기록은 이 로컬 변경으로 대체된다. 웹 endpoint를 먼저 배포한 뒤 Worker를 전환하며 기존 인증·권한·일정·중복 방지·실행 중 작업 보존은 유지한다. 환경변수 변경이나 새 migration은 필요하지 않다.

- 2026-10-26 온보딩·정기 Role 검색 평가 원장 통합 DB 선반영(웹·Worker 미배포): 사용자 승인으로 운영 migration `20261026052249`(`shared_worker_role_evaluations`)를 적용했다. 로컬 정본은 `supabase/migrations/20261026051109_shared_worker_role_evaluations.sql`이다. `company_role_candidate_evaluations.run_id`를 nullable로 바꾸고 Opportunity 생산 실행을 가리키는 `discovery_run_id` FK와 재시도·공통 조회 index를 추가했다. 기존 행 2,318건은 보존했으며 적용 직후 새 `worker_behavior_v1`/Opportunity 생산 행은 0건이다. 후보자 전달 guard는 회사 검색과 온보딩 선정 모두의 정확한 공통 평가 행을 확인한다. 함수 본문 정본 일치·SECURITY INVOKER·서버 전용 권한·RLS 유지와 신규 security advisory 없음을 확인했다. 로컬 Worker는 동일한 전체 입력·fingerprint·Decisions evaluator·원장을 양방향 재사용하며, 신규 온보딩 평가는 `talent_opportunity_fit`에 쓰지 않는다. 코드 배포·기능 설정 변경·기존 평가 backfill·실제 연락은 하지 않았다. 같은 migration을 재적용하지 않는다.

- 2026-10-26 후보자 연락 주기 DB 선반영(웹·Worker 미배포): 사용자 승인으로 운영 migration `20261026044735`(`candidate_contact_cadence`)를 적용했다. 로컬 정본은 `supabase/migrations/20261026034255_candidate_contact_cadence.sql`이다. `scheduled_candidate_delivery_is_current_v1`과 `talent_first_pair_is_available_v1` 두 함수만 교체했고 본문 정본 일치·SECURITY INVOKER·anon/authenticated 실행 차단·service_role 실행 권한을 확인했다. 신규 테이블·데이터 backfill·추천 생성·발송·서비스 재시작은 없다. 적용 당시 `worker_behavior_v1` 선정 review는 0건이다. 후보자 주기·Memory 판단·비추천 종료의 전체 동작은 후속 Worker 반영과 신규 검색 활성화가 필요하며 DB 적용만으로 live라고 보지 않는다. 같은 migration을 재적용하지 않는다.

- 2026-10-26 배포 전 DB 보완(웹·Worker 미배포): 운영 실제 정의를 대조하고 `20261026013436`(reopen_company_intro_only_this_ending), `20261026013702`(matching_review_evaluation_reference), `20261026013714`(company_evaluation_input_contract), `20261026013716`(scheduled_agentic_and_immediate_role_matching), `20261026013901`(opportunity_fit_decisions)을 적용했다. 로컬 정본은 `20261023000100`·`20261023000200`, `20261023102919`, `20261025061447`, `20261026001247` migration이다. 운영에 없는 `slack_notifications_enabled`를 새로 만들지 않고 기존 채널 활성·Role별 opt-out과 이메일 수신 계약을 사용하도록 정본을 수정했으며, Decisions 우선 검토 함수의 기존 paid Role 경계를 보존했다. 새 칼럼 3개, 함수 17개의 본문 일치·서버 전용 실행 권한·트리거를 확인했다. 잠금/정의 오류로 실패한 시도는 롤백됐으며 이력 번호가 다른 파일을 일괄 재적용하지 않는다. 기존 후보·검색 backfill·발송·서비스 재시작은 하지 않았다. Role 재개 시 미전달 제안 복원과 신규 활성화 검색 즉시 등록은 DB에서 적용됐지만, 새 대화 기반 검색은 웹/Worker 배포와 `COMPANY_SCHEDULED_AGENTIC_MATCHING=true` 전환이 필요하다. 점검 당시 운영 위치/프로필 chunk 캐시는 0건이고 `harper-role-start-refresh.timer`는 미설치다. 캐시 초기 준비·갱신 서비스 설치는 아직 수행하지 않았다.

- 2026-10-25 역할 채용 온보딩 DB 선반영: 사용자 승인으로 운영 migration `20261025092416`(`role_start_existing_brief_history`)을 적용했다. 로컬 정본은 `supabase/migrations/20261025091944_role_start_existing_brief_history.sql`이다. `company_role_start_sessions`, `company_role_start_pools`, `talent_location_facets`, `talent_profile_chunk_embeddings`, `job_title_embeddings` 5개 테이블의 RLS·서버 전용 권한을 확인했다. 별도 `company_role_brief_versions`는 만들지 않는다. 저장된 Brief는 기존 `company_internal_roles`·`company_role_hiring_brief_history`와 `company_role_search_brief_version_v1` 해시를 재사용하고 온보딩 작업 중 초안은 session에만 둔다. 적용 직후 5개 테이블은 0건이며 캐시 backfill·실제 검색·연락·웹/Worker 배포는 하지 않았다. 앞선 `20261023000300`~`20261023000900`의 온보딩 schema를 포함하므로 일괄 재적용하지 않는다.

- 2026-10-23 후보 소개 이메일 DB 선반영: 사용자 승인으로 운영 migration `20261023133456`(`company_candidate_email`)을 적용했다. 로컬 정본은 `supabase/migrations/20261023133155_company_candidate_email.sql`이며 PR #194의 `20261023001000_company_candidate_email.sql`을 대체한다. 두 migration을 중복 적용하지 않는다. 역할별 이메일 설정, 이메일 전달 구분·중복 방지, 수신 권한 조회, 버튼 토큰·처리 결과 저장 및 서버 전용 RPC를 추가했다. 팀별 접근 권한과 메일에 포함된 모든 Role의 수신 자격을 확인하며 action/channel 값 목록 CHECK는 두지 않는다. 적용 시 기존 Slack outbox 96건의 전달 판단·기존 연결 안내 메일 조회/내용·후보 평가 테이블 구조가 동일함을 같은 transaction에서 확인했다. 새 함수 6개의 정본·서버 전용 권한, 예약 멱등·수신 비활성 차단·run 소유권을 검증했고 검증용 쓰기는 rollback했다. 80개 Role 모두 이메일 비활성, 새 후보 메일·버튼 링크는 0건이다. 웹·Worker는 배포하지 않았으며 실제 작동하는 버튼 포함 메일도 아직 발송하지 않았다. 이후 웹 통합 시 수신자별 접근 가능한 Role/후보만 묶어야 한다(PR #194 원본의 전체 Role 합본은 DB에서 차단됨). PR #193의 `company_role_candidate_evaluations` 동일 이름/다른 구조 충돌은 해결하거나 적용하지 않았으므로 기존 평가 원장을 덮어쓰지 않는다. DB 준비만으로 이메일 기능 전체가 live라고 기록하지 않는다.

- 2026-10-22 공고 재저장 진행 상태 보존 DB 선반영: 사용자 승인으로 운영 migration `20261022142740`(`preserve_job_link_import_progress`)를 적용했다. 로컬 정본은 `supabase/migrations/20261022132918_preserve_job_link_import_progress.sql`이다. `import_talent_job_link`에 선택적 `p_preserve_existing_progress` 인자와 실제 `saved_stage` 반환을 추가했다. 보존 옵션 사용 시 기존 저장·지원 진행 상태와 피드백·시각을 유지하며, 기본값 `false`로 기존 6인자 호출과 History의 명시적 단계 변경을 유지한다. 운영 함수 정본 일치·기존 호출 해석·service_role 전용 실행을 확인했다. 실제 후보자·공고 데이터 수정이나 테스트 데이터 생성은 없었다. 웹은 미배포이며 새 저장 도구의 보존 옵션 사용 및 일반 문서 PDF 지원 첨부 변경은 아직 live가 아니다. 같은 migration을 재적용하지 않는다.

- 2026-10-22 검색 통계 출처 DB 보완: 운영 migration `20261022131045`(`company_search_inventory_provenance`)를 적용했다. 로컬 정본은 `supabase/migrations/20261022131500_company_search_inventory_provenance.sql`이다. 기존 모집단·미평가·신규 가입 인원 계산은 유지하고 신규 가입 비교의 실제 기준시각과 완료 실행 ID만 같은 RPC 결과에 추가했다. 서버 전용 권한 유지와 읽기 결과를 확인했다. 검색 실행·메시지·데이터 backfill은 없고 웹·Worker는 미배포다. 재적용하지 않는다.

- 2026-10-22 매칭 기준 이력 DB 선반영: 사용자 승인으로 운영 migration `20261022123546`(`company_hiring_brief_history`)을 적용했다. 로컬 정본은 `supabase/migrations/20261022094500_company_hiring_brief_history.sql`이다. Brief+Criteria 저장 전후 스냅샷·수정자·출처·비동기 요약 상태를 보존하는 원장과 trigger, 원자적 저장·요약 claim·웹 검토 요청 멱등 함수를 추가했다. 기존 Brief 20,000자 및 Criteria 6개/이름 200자/본문 8,000자 제한만 제거하고 필수 필드·역할 소유권·동시 수정 검증은 유지한다. 적용 직후 이력 0건, RLS·anon/authenticated 차단·service_role 전용 실행을 확인했다. 기존 writer의 변경도 snapshot은 남지만 새 actor context가 없으면 수정자는 미기록이며, 웹·요약 consumer 미배포 상태에서는 History UI·요약·자동 검토 채팅이 live가 아니다. 기존 데이터를 가짜 변경으로 backfill하지 않았고 운영 검색·연락·실험 메시지를 만들지 않았다. 같은 migration을 다시 적용하지 않는다. 설계와 실제 검증 범위는 `docs/company/company-hiring-brief-history-ko.md` 및 회사 검색 평가 레지스트리를 따른다.

- 2026-10-13 DB-first rollout 주의: 운영 DB migration `20261013120149`(`preserve_presented_candidates_and_intro_decisions`)는 적용됐다. 구 웹이 새 `company_update`를 잘못 소비하지 않도록 해당 event는 `failed/company_update_runtime_required`로 보관한다. 새 웹의 공통 enqueue와 dispatch recovery만 이를 queued로 전환한다. 첫 웹 배포 전에 이 보류 event를 확인하고, 구 웹의 정형 거절 알림이 이미 전달된 event는 실제 Slack 전달 증거와 대조해 중복 안내하지 않도록 정리한다. 단순 queue 상태로 전달 완료를 추정하지 않는다. 기존 사건을 재발송하거나 미기록 거절을 복원하는 것은 migration의 효과가 아니다. Worker는 beta의 facts-outbox 처리 코드가 배포된 다음 순차 배포한다.

- 2026-10-15 운영 DB 선반영: `company_contact_agent_first`, `company_presentation_agent_followup`, `company_agent_event_delivery_recovery`, `company_intro_acceptance_update`는 운영 이력 `20261014192900`~`20261014192906`으로 적용됐다. 로컬 파일 timestamp와 운영 이력 version은 다르며 실제 함수 본문을 대조해 확인했다. 이번 요청은 DB만 적용했고 웹·Worker는 배포하지 않았다. `company_update`의 기존 보류 계약은 유지되며 당시 보류·실행 가능 사건은 0건이었다. 이후 배포에서는 현재 사건과 실제 전달 근거를 다시 확인하고 이 migration을 일괄 재적용하지 않는다. 상세 기록: `docs/evaluation/company-side-conversational-qa/reports/2026-10-15-company-events-review.md`.

- 2026-10-15 배포 전 DB 누락 보완(웹·Worker 미배포): 사용자 승인으로 운영 DB의 실제 정의를 대조한 뒤 `company_proactive_recruiting`(20261015051036), `manual_talent_first_search`(20261015051041), `email_vercel_runtime`(20261015051046), `organization_add_and_shared_company_identity`(20261015051054)를 적용했다. 조직 묶음은 로컬 `20261012090244`, `20261012095337`, `20261012100346`의 조직 추가·동일 회사의 독립 조직 허용 변경이다. 새 함수 13개의 서버 전용 실행 권한과 수동 검색 보호 조건·조직 완료 분기를 확인했다. 추가 `email_runtime_legacy_claim_access` migration으로 기존 이메일 reply/onboarding claim 함수 2개도 anon/authenticated 실행을 차단했으며 로컬 이메일 migration에 동일 권한을 반영했다. 이메일 작업은 모두 `legacy`이며 runtime 활성화·서비스 종료는 하지 않았다. `email_application_start`는 이미 적용된 함수 본문을 확인해 재적용하지 않았다. 확인 당시 `company_update_runtime_required` 보류 사건 1건은 변경·재발송하지 않았다. 이후 웹 배포 전에 실제 Slack 전달 근거를 대조해야 한다. 로컬 timestamp와 운영 migration 번호가 다르므로 일괄 재적용하지 않는다.

- 2026-10-15 회사 이메일 DB 선반영: 사용자 요청으로 `company_email_replies`를 운영 version `20261015103733`으로 적용했다. 로컬 파일은 `20261015120000_company_email_replies.sql`이며 실제 columns/functions/indexes를 사전 대조하고 적용 후 서버 전용 RPC 권한·trigger·중복 방지 index를 확인했다. 기존 email reply 작업은 legacy로 유지했고 회사 alias는 0건이었다. 웹·Worker 배포, runtime 활성화, 기존 사건 재발송은 하지 않았다. 같은 migration을 재적용하지 않는다. 실제 로컬 Supabase + company-side LLM + capture 메일 검증과 한계는 `docs/evaluation/company-side-conversational-qa/reports/2026-10-15-company-email.md`의 후속 요청 절을 따른다.

- 2026-10-15 CC Intro 첫 답장 알림 DB 적용: 사용자 요청으로 운영 migration `20261015123749`(intro_first_reply_company_update), `20261015124051`(intro_reply_nudge_facts)를 적용했다. capture 저장 시 연결별 후보자 첫 답장만 기존 company_update 큐에 기록한다. 트리거 활성화·anon/authenticated 실행 차단을 확인했다. 웹·Worker 재배포 없이 기존 READY revision `9db6ec01c9f574f83c0b1cd491a17940d8d6dd3b`의 5분 dispatcher를 사용한다. 실제 LLM 예시는 합성 입력·발송 차단이며 회사 채널 테스트·과거 답장 재알림은 하지 않았다. 평가 계약은 company-side-conversational-qa README의 v29–v31이다. 후속 배포에서 중복 적용하지 않는다.

- 2026-10-21 Ops 아카이브 재연락 DB 선반영: 사용자 요청으로 운영 migration `20261020162228`(`ops_private_reengagement`)를 적용했다. 로컬 정본은 `20261020130031_ops_private_reengagement.sql`이다. 전용 요청·답변 범위, 회사 전달/후속 연락 차단, 비공개 progress, 수락 RPC 우회 방지를 설치했다. 명시적 재관심 답변은 기존 검색이 읽는 `saved_stage=connected`와 내부 수락 단계로 복구하고, 해당 연락 시작 이전의 미종료 rerank reject만 이력을 보존한 채 종료한다. 복구 transaction의 ready-card 자동 handoff는 차단한다. 현재 권한·역할·기존 회사 소개 등 일반 재검토 자격은 유지한다. 운영 정의·권한·활성 트리거를 읽기 전용으로 확인했고 전용 요청/progress/queue는 모두 0건이다. 후보자 상태 변경·Daniel 발송·실험·웹/Worker 배포는 하지 않았다. 새 웹/Worker 적용 전 기능 사용 가능으로 간주하지 않으며, Behavior Context의 간접 이력 반영 문제는 이번 DB 변경으로 수정하지 않았다. 후속 배포에서 같은 migration을 재적용하지 않는다.

### 2026-10-22 Free 정책 복원 (운영 DB 적용·웹/Worker 미배포)

사용자 요청으로 Free 프로필 블러·열람 차감·LLM/Slack 정보 제한을 제거하고 월 10 공용 Intro를 복원한다. 활성 Free Role은 조직당 최대 1개이며 유효한 유료 슬롯에 배정된 Role은 별도다. 초안은 제한하지 않고 legacy·Enterprise·tailored 계약은 유지한다. 슬롯 만료나 기존 초과 상태를 정리할 때 유효한 슬롯을 먼저 배정한 뒤 먼저 만든 Free Role 1개를 유지하고 나머지를 일시 중지한다. 기존 후보자·Intro·진행 이력은 삭제하지 않는다.

사용자 승인으로 운영 migration `20261022081230`(`restore_free_intros_and_single_active_role`)을 적용했다. 로컬 정본은 `supabase/migrations/20261022071755_restore_free_intros_and_single_active_role.sql`이다. 실제 Intro/연결 차감만 보존해 월 10 공용 Intro를 복원하고 활성 Free Role을 1개로 제한한다. 열람 조회·차감 RPC와 outbox의 열람 제한 필드를 제거했으며 과거 열람 기록 5건은 보존했다. 전환은 가입된 standard Workspace만 잠그며 별도 계약의 잔액·연결 권한·무차감 동작을 유지한다. 운영 조회의 capacity 1·allowance/remaining 10과 함수 정본·서버 전용 권한을 확인했고, 적용으로 중지된 Role은 0개다. 같은 migration을 다시 적용하지 않는다.

웹·Worker는 배포하지 않았다. 확인한 운영 웹 revision은 `e97850a6c26c90af0f0d64a65c5c010b273702d5`이며 열람 RPC/필드에 의존하지 않는다. 운영 웹의 요금제·LLM 기본 안내에는 이전 무제한 Role 설명이 남아 있어 후속 웹 배포에서 로컬 문구·오류 안내를 반영해야 한다. 아래 열람 정책 항목은 당시 적용 기록이며 이번 복원으로 대체됐다. Notion 종합·공개 범위·Role lifecycle 문서는 실제 DB 정책과 웹 미배포 범위를 구분해 갱신했다.


- 2026-10-22 회사 대화 검색 DB 선반영: 사용자 승인으로 운영 migration `20261022045532`(`company_agentic_role_search`)를 적용했다. 로컬 정본은 `supabase/migrations/20261022041333_company_agentic_role_search.sql`이다. Brief별 평가 이력, 회사·팀·Role Memory와 멱등 처리 영수증, 검색 request 옵션 및 서버 전용 함수 6개를 추가했다. 새 테이블 RLS·anon/authenticated 접근 차단·service_role 권한과 실제 Brief/version·후보 재고 조회를 확인했다. 적용 시 신규 평가·Memory·영수증·새 계약 검색은 모두 0건이다. 웹·Worker 배포 및 운영 검색 실행은 하지 않았으므로 기능 전체가 live라고 간주하지 않는다. 같은 migration을 다시 적용하지 않는다. 실제 모델 평가는 승인된 legacy 유료 권한 Role의 로컬 사본에서 수행한다.

- 2026-10-21 Free 열람 정책 DB 선반영: 사용자 승인으로 운영 migration `20261021094846`(`workspace_candidate_views`)를 적용했다. 로컬 정본은 `supabase/migrations/20261021091411_workspace_candidate_views.sql`이다. `talent_opportunity_fit.is_opened`, 서버 전용 열람 조회·차감 RPC, 조직 월 10회 열람, Free Intro 무차감과 유료 Intro/연결 권한 경계를 설치했다. 운영 REST에서 열람 조회·기존 billing summary 200 응답과 서버 전용 실행 권한을 확인했다. 실제 후보 열람·차감 테스트나 연락 발송은 하지 않았다. 웹·Worker는 배포하지 않았으므로 잠금 UI·신원 제외·LLM/Slack 변경을 운영 반영 완료로 간주하지 않는다. 구 웹의 미열람 Free Intro 요청은 새 열람 조건으로 제한될 수 있다. 후속 배포에서 같은 migration을 재적용하지 않는다.

- 2026-10-21 Free QA 검증 보완: 운영 migration `20261021111142`(`candidate_views_test_role_isolation`)를 적용했다. 로컬 정본은 `supabase/migrations/20261021130000_candidate_views_test_role_isolation.sql`이다. test-only Role은 allowlist를 확인한 뒤 기존 열람 원장만 사용하고 fit에는 기록하지 않는다. 일반 Role의 `is_opened`·차감 계약은 유지한다. 사용자 요청으로 보존하는 `Harper Free QA`의 합성 후보와 paused/testOnly 역할만 실제 로컬 UI·LLM 검증에 사용한다. 웹·Worker 배포는 하지 않았다.

- 2026-10-22 열람 기록 전환: 운영 migration `20261022024141`(`candidate_views_progress_log`)를 적용했다. 로컬 정본은 `supabase/migrations/20261022023917_candidate_views_progress_log.sql`이다. 기존 열람 권한 5쌍을 `talent_progress.kind = candidate_profile_opened`로 이전하고 `talent_opportunity_fit.is_opened`를 제거했다. 열람 조회·중복 차감 방지·Free Intro 조건은 같은 Role×talent의 이 로그만 읽는다. 별도 상태 칼럼·metadata는 추가하지 않으며 차감은 기존 원장에 남긴다. 이 로그는 후보자 행동 맥락 갱신을 발생시키지 않는다. 운영 QA의 10→9→9→8 차감·재열람·다른 Role 경계를 rollback 트랜잭션으로 검증했고 fixture는 10회·미열람 상태를 유지한다. 웹·Worker 배포는 하지 않았다. 앞의 두 migration은 적용 당시의 기록이며 열람 저장 기준은 이 항목이 우선한다. 같은 migration을 재적용하지 않는다.

- 2026-10-22 문서 후속 점검: 운영 `service_answer_examples`의 회사 FAQ 중 요금·Intro 사용·슬롯 만료 한·영 답변 6행을 현재 정책으로 수정했다. 질문·검색 embedding·태그·활성 상태·나머지 82행은 유지했다. 로컬 FAQ 원본과 번역, 미공개 회사 약관 초안도 맞췄으며 공개 약관·동의 버전은 변경하지 않았다. 웹 기본 안내의 후속 배포 필요 상태는 유지한다.

## 출처: `harper_worker/AGENTS.md`

- 2026-10-26 정기 검색 기본 경로 변경(미배포): `COMPANY_SCHEDULED_AGENTIC_MATCHING` 분기를 제거했다. 새 정기 검색과 Role 활성화 첫 검색은 환경변수 값과 무관하게 회사측 공통 접수→Decisions 평가→회사 LLM 선정 경로를 사용한다. 웹 endpoint 준비 후 Worker를 배포해야 하며, 접수 오류 때 legacy 평가로 우회하지 않는다. 기존 일정·실행 중지·권한·중복 방지와 실행 중 작업의 완료 계약은 유지한다.

- 2026-10-26 로컬 평가 원장 통합(Worker 미배포, DB 선반영): 온보딩/Opportunity 내부 평가와 정기 Role 검색은 `opp/matching/worker_inputs.py`의 전체 입력·fingerprint와 `worker_evaluations.py`의 단계별 저장·동시 중복 방지를 공유한다. 새 평가는 `company_role_candidate_evaluations`에만 저장하며 `run_id`는 회사 검색 생산 실행, `discovery_run_id`는 Opportunity 생산 실행이다. 재사용은 원래 평가 ID·생산 실행을 유지한다. 기존 `opportunity_decisions.py`/`service.assess_pairs`의 fit-cache 경로는 legacy 호환용으로 남았으며 신규 Opportunity refresh는 호출하지 않는다. 운영 migration `20261026052249`(`shared_worker_role_evaluations`) 적용·정본/권한 검증 완료; 코드 배포·backfill·연락은 하지 않았다. 상세 검증은 beta `docs/evaluation/unified-talent-role-fit/README.md`를 따른다.

## 출처: `AGENTS.md`


## 2026-11-08 온보딩 직후 Career 대화 직접 실행 (운영 DB 선반영·웹 미배포)

사용자 승인으로 운영 migration `20261108085212` (`career_onboarding_direct_continuation`)을 적용했다. 로컬 정본은 `supabase/migrations/20261108120000_career_onboarding_direct_continuation.sql`이다. 새 서버 전용 `enqueue_career_onboarding_continuation`은 온보딩 완료와 웹 실행 접수를 원자적으로 저장한다. 기존 `enqueue_career_onboarding_invocation`은 본문 해시까지 보존해 현재 운영 웹·Worker의 동작을 바꾸지 않았다. 새 웹 코드가 배포된 뒤에만 직접 실행 경로를 사용한다. 내부 Role 최초 평가는 별도 Worker 작업으로 유지하며 대화 실행을 막지 않는다.

운영 함수 본문 로컬 일치, SECURITY INVOKER·권한·소유권 거부와 기존 함수 보존을 확인했다. 실제 후보자 실행·추천·발송·웹/Worker 배포는 하지 않았다. 현재 팀원 대상 기능/정책 변경이 없는 DB 선반영이므로 Notion 변경은 없다. 상세 확인과 로컬 구현 수정은 `docs/evaluation/career-onboarding-continuation/review-2026-11-08.md`에 기록했다. 동일 migration을 재적용하지 않는다.

## 2026-11-10 — Shaun GTM DB 접근 오류 수정

- 사용자의 명시적 DB 수정 요청에 따라 운영 `gtm_view.current_actor()`에 `shaunlimshaunlim@gmail.com` 허용 조건을 추가했다. 웹·API의 기존 허용 조건과 일치시키며 이메일 인증·미삭제 검사는 유지한다.
- `gtm_allow_shaun_internal_account` 마이그레이션 적용 완료. 웹 배포·push는 하지 않았다.
- Shaun의 인증 claims와 `authenticated` 역할로 읽기 전용 트랜잭션에서 `gtm_workspace('catalog', '{}')` 호출: 시트 18개·원본 21개·`can_write=true` 확인. 실제 브라우저 접속은 별도 확인하지 않았다.

- 2026-11-11 Career 채팅 입력 재사용·완료 처리 DB 선반영: 사용자 요청 범위에서 운영 `career_chat_input_reuse_and_completion`(`20261111095539`)과 `career_chat_completion_trace_reuse`(`20261111095957`)를 적용했다. 로컬 migration 정본은 각각 `20261111095048_…sql`, `20261111095851_…sql`이다. 설정/Gmail source revision, 대화 수정·삭제/요약 invalidation과 append watermark, 서버 전용 입력 증분 조회·inbox context RPC, 완료·실행권 해제·다음 입력 인계·사용자 메시지 실행 기록을 합친 RPC를 추가했다. 모델 이력에 사용하지 않는 사용자 행의 `careerCapabilityTurn`만 바뀐 경우에는 대화 캐시를 무효화하지 않는다. 다른 payload 변경/Stop/문구 수정·삭제는 계속 무효화한다. 기존 실행 RPC는 보존했고 신규 RPC의 anon/authenticated 실행 권한은 없다. 기존 보안 advisor 항목 변화 없음. 로컬 소비 코드와 실제 계정의 tool 없는 채팅 3회에서 캐시 재사용·빈 활동 행 미생성·정상 완료·실행권 해제를 확인했다. 첫 글자 DOM 표시 4.31–4.44초, 스트림 종료 5.53–5.77초(Terra medium). 웹/Worker 배포와 push는 하지 않았다. 같은 migration을 재적용하지 않는다.
## 2026-11-16 Career 기회·비교 화면 운영 DB 선반영

`localhost:3000`은 기존 계정의 운영 DB를 읽는다. 비교 자료 목록에 필요한 `career_views` 테이블과 개인 기회 목록의 `career_list_opportunities_v1` 함수가 없어서 DB는 PGRST205/PGRST202를, 웹은 두 요청에 400을 반환했다. 운영 migration `20261116020651` (`career_resource_storage_and_entitled_readers`)에 아래 11개 로컬 migration 정의를 순서대로 적용했다. 후속 배포에서 이 묶음을 다시 실행하지 않는다. 회사 검색 GIN 인덱스 `career_company_text_search`는 같은 정의로 별도 `CREATE INDEX CONCURRENTLY`로 생성하고 `indisready`와 `indisvalid`를 확인했다.

`20261113105340`, `20261113111611`, `20261113112306`, `20261113153813`, `20261113154219`, `20261113162900`, `20261113164300`, `20261113173100`, `20261113174900`, `20261113182700`, `20261113182800`이 해당한다. 이메일 자료의 접근 확인에 필요한 `talent_integrations.career_mail_sync` 컬럼만 리소스 기반 정의에 포함했다. 메일 이벤트·메일 동기화 backfill (`20261113155626`), 위임 복구 (`20261113155021`), 온보딩 변경, 웹·Worker 배포는 이 적용 범위 밖이다. 현재 서버 역할로만 새 테이블 여섯 개에 접근할 수 있고 RLS는 모두 활성이다. 확정된 두 목록 reader는 기존 로그인으로 다시 연 3000 화면에서 11:07:42 KST 둘 다 DB HTTP 200이었다. 기존 추천 화면에는 새 기회 7개가 보였고 신규 자료 목록은 모두 0건이었다.

## 2026-11-23 Career 진입 시 내부 Role 전체 채점 중단

사용자 승인으로 운영 migration `20261123072923`(`career_entry_without_internal_warmup`)을 적용했다. 로컬 정본은 `supabase/migrations/20261123130000_career_entry_without_internal_warmup.sql`이다. `enqueue_career_onboarding_continuation`은 이제 원본 Career agent 이어가기 run만 만들고 `onboarding_internal_evaluation` run을 만들지 않는다. 호출하는 곳이 없던 `enqueue_career_onboarding_invocation`은 지웠다. 적용할 때 대기·실행 중인 채점 run은 0건이었다. 적용 뒤 함수 본문, `service_role`만 실행할 수 있는 권한, 옛 함수 삭제를 확인했다. 검색 카드 기준을 바꾼 웹 코드(`serializeOpportunityRun`)와 처리 분기를 지운 Worker 코드는 아직 배포하지 않았다.

## 2026-11-26 끝나지 못한 답의 작업 보존 (운영 DB 선반영·웹 미배포)

사용자 승인으로 운영 migration `career_keep_unfinished_reply_work`를 적용했다. 로컬 정본은 `supabase/migrations/20261126230000_career_keep_unfinished_reply_work.sql`이다. `stop_career_conversation`과 `record_career_invocation_failure`가 체크포인트를 지우기 전에 `keep_career_unfinished_work`로 끝난 도구 결과를 그 답이 맡은 요청 메시지의 `payload.careerUnfinishedWork`에 남긴다. 남기다 실패해도 중단·실패 처리는 그대로 진행된다. 이 필드를 읽어 모델 입력에 보여 주는 코드(`turnCancellation.ts`, `opportunityFeedbackNote.ts`, `conversationDays.ts`)는 아직 배포 전이라, 운영 웹은 이 필드를 읽지 않는다. 같은 날 엉뚱한 회사(`company_workspace:<id>`라는 이름의 회사 8개)에 붙어 있던 회사 자료 10건을 원래 회사로 옮기고 그 회사 기록을 지웠다.

## 2026-12-09 회사 연락할 사람 표 (운영 DB 선반영·웹 미배포)

사용자 승인("표 만들고 넣기")으로 운영 migration `20261209050617`(`company_contacts`)을 적용했다. 로컬 정본은 `supabase/migrations/20261208150000_company_contacts.sql`이다. 회사마다 CEO·CTO의 이름·직함·LinkedIn·업무 메일과 메일함 확인 결과를 두는 표이고, RLS가 켜져 있어 서버 역할만 읽고 쓴다. 같은 날 사람이 먼저 확인한 수집 결과 세 번(30곳·100곳·200곳, `scripts/companyContacts/findContacts.ts --from <label>`)을 확인한 시각 그대로 넣었다. 315개 회사의 438명이고, 메일함 확인을 통과한 회사 도메인 메일은 195개 회사의 253개(CEO 190, CTO 63)다. 이 표를 읽는 웹 코드(`contacts.ts`, 회사 카드의 '연락하기'/'지원하기', `read_companies`의 `find_contacts`)는 아직 배포하지 않아 운영 웹은 이 표를 읽지 않는다. 배포하면 지난 30일 회사 추천 2,689건 중 366건(96개 회사)의 버튼이 '연락하기'로 보인다.

## 2026-12-09 Ashley 메일 페이지 시작하기 기록 (운영 DB 선반영·웹 미배포)

사용자 승인("적용해")으로 로컬 정본 `supabase/migrations/20261209150000_gtm_mails_cta.sql`을 운영 DB에 적용했다(psql 한 transaction, `lock_timeout` 3초, 같은 transaction에서 `schema_migrations`에 version `20261209150000`으로 기록). `gtm_mails.first_cta_at` 칼럼과 `record_gtm_mail_cta_v1`(실행 권한 `service_role`만)을 더했고 기존 객체는 바꾸지 않았다. 적용 뒤 칼럼·권한·이력을 읽기 전용으로 확인했다. 기록을 남기는 웹 코드(`/jobs/invite`의 `useGtmMailCta`, `/api/gtm/opened`의 `step: "cta"`)와 `/ops/update-metrics`의 '메일 링크 클릭→CTA 클릭'은 아직 배포하지 않아 지금은 쌓이는 기록이 없다.

## 2026-12-10 받는 사람 시간대 칸 (운영 DB 선반영·웹 미배포)

사용자 승인으로 로컬 정본 `supabase/migrations/20261210120000_talent_users_time_zone.sql`을 운영 DB에 적용했다(psql 한 transaction, `lock_timeout` 3초, 같은 transaction에서 `schema_migrations`에 version `20261210120000`으로 기록). `talent_users.time_zone`(빈 값 허용 text) 칸만 더했고 기존 데이터는 바꾸지 않았다. 적용 뒤 칼럼과 이력을 읽기 전용으로 확인했다. 이 칸을 채우는 웹 코드(`/api/talent/session`이 브라우저 시간대, 없으면 `x-vercel-ip-timezone`을 저장)와 읽는 `/ops/metrics/periodic-contact`의 받는 사람 시각별 표는 아직 배포하지 않아 지금은 모든 행이 비어 있다. 그동안 표는 프로필 위치(`current_location`, 없으면 `location`)로 시간대를 추정한다.

## 2026-12-10 /network 대화 표 (운영 DB 선반영·웹 미배포)

사용자 승인("적용해")으로 로컬 정본 `supabase/migrations/20261210130000_network_outreach.sql`을 MCP `apply_migration`으로 운영 DB에 적용했다(version `20261210103302`, 이름 `network_outreach`). 새 표 `network_posts`·`network_threads`·`network_events`만 더했고 기존 객체는 바꾸지 않았다. RLS가 켜져 있어 서버 역할만 읽고 쓴다. 적용 뒤 세 표의 RLS·권한·인덱스를 확인했다. 같은 날 메일과 Slack을 가로채는 시험 실행기(`scripts/networkDryRun.ts`)로 실제 DB와 모델에서 대화 4개를 돌린 뒤 그 줄을 모두 지웠다. 이 표를 쓰는 웹 코드(/ops GTM의 'Part-time 테스트' 탭, /network 제출 뒤 Harper 답장, `network+…@reply.matchharper.com` 답장 처리)는 아직 배포하지 않았다. 배포 전 운영 웹은 이 답장 주소로 온 메일을 Career 답장으로 처리하므로, 배포 전에는 이 주소로 실제 메일을 보내지 않는다.

## 2026-12-10 /network 팀 차례 칸 (운영 DB 선반영·웹 미배포)

사용자 승인("필요하면 해")으로 로컬 정본 `supabase/migrations/20261210200000_network_team_next.sql`을 MCP `apply_migration`으로 적용했다(이름 `network_team_next`). `network_threads`에 `team_next`(Harper가 팀에 넘긴 다음 일)와 `team_next_at`(그렇게 된 때) 두 칸만 더했고 기존 데이터는 바꾸지 않았다. 이 칸을 쓰는 웹 코드(Harper 답장의 teamNext, /ops 'Part-time 테스트' 탭의 '팀 차례', Slack 채널 알림)는 아직 배포하지 않았다. 로컬 코드는 답장마다 이 칸을 쓰므로 적용 전 DB에서는 답장이 실패한다.

## 2026-12-14 Career 피드 표 (운영 DB 선반영·웹 미배포)

사용자 승인("설정 다 해 직접")으로 로컬 정본 `supabase/migrations/20261214130000_career_feed.sql`을 MCP `apply_migration`으로 운영 DB에 적용했다(이름 `career_feed`). 새 표 `career_feed_items`·`career_feed_picks`·`career_feed_visits`만 더했고 기존 표는 바꾸지 않았다. 셋 다 RLS를 켜고 service_role만 쓴다. 이어서 로컬에서 `scripts/careerFeed/refresh.ts --save`로 공개 목록과 시장 숫자 920개(Luma 813, Dev-Event 40, Devpost 41, 시장 26)를 넣었고, `scripts/careerFeed/add.ts`로 직접 찾은 소식 3개를 넣었다. 사람별 표(`career_feed_picks`·`career_feed_visits`)에는 아무것도 쓰지 않았다. 웹 코드는 커밋·배포하지 않아 운영 화면에는 피드가 없고, `vercel.json`의 수집 cron도 아직 돌지 않는다. 그동안 찾아 넣는 일은 이 Mac의 Claude 예약 실행 `career-feed-editor`(매일 아침)가 한다.
