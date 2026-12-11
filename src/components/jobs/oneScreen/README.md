# 공고 페이지 카드 (one screen)

`/jobs/<slug>`에서 가입하는 카드다. 12/10부터 /jobs의 모든 공고가 이 카드로 가입한다: 실명·별칭·익명 1:1 공고, 여러 회사 공고(1:N), 일시중지·마감 Role 공고. 카드는 회사에 아무것도 보내지 않는다. 가입하면 내 기회에 자리를 담고 Career로 가며, 지원은 Harper 채팅에서 승인받은 뒤에 한다. PC에서는 공고 오른쪽 카드(`layout="card"`), 휴대폰에서는 `?onescreen=1` 전체 화면(`layout="page"`)으로 같은 조각을 쓴다. 넓은 화면(lg 이상)에서 `?onescreen=1`을 열면(가입을 마치러 돌아온 사람, 가입 이어 하기 메일) 주소에서 그것을 빼고 공고와 오른쪽 카드를 보인다(`officialJobsOneScreenWideHref`). 넣는 곳은 [src/pages/jobs/[slug].tsx](../../../pages/jobs/[slug].tsx)다.

## 공고마다 카드가 하는 일

종류는 [oneScreen.ts](../../../lib/officialJobs/oneScreen.ts)의 `decideOfficialJobsOneScreenScope`가 정한다.

| 공고 | 버튼 (새 방문자) | 버튼 (회원) | 가입하면 |
| --- | --- | --- | --- |
| 1:1 (`role`, 열린 active Role) | 가입하고 지원하기 | 지원하기 | 그 자리를 내 기회에 담는다. Harper 첫 메시지가 지원 승인을 받는다. |
| 1:N (`bundle`, Role 없음) | 가입하고 공고 보기 | 공고 보기 | 비슷한 자리 3개를 담는다. 첫 메시지가 어디에 지원할지 묻는다. |
| 일시중지 (`paused`) | 가입하고 공고 보기 | 공고 보기 | 1:N과 같다. 카드 위에 "지금은 이 자리 채용을 잠시 멈췄어요". |
| 마감 (`closed`) | 가입하고 공고 보기 | 공고 보기 | 1:N과 같다. 카드 위에 "이 자리는 마감됐어요". |
| 비슷한 자리가 0개 | 가입하고 비슷한 공고 추천받기 | 비슷한 공고 추천받기 | 첫 메시지가 원하는 조건을 묻는다. |

- 비슷한 자리 3개는 매일 03:00에 공고마다 미리 만든 목록([preparedRoles](../../../lib/officialJobs/preparedRoles.ts))에서 고른다: Harper 고객사 Role 먼저, 다음은 Harper가 대신 지원할 수 있는 외부 공고(본인 계정으로만 지원받는 원티드·리멤버·링크드인 같은 사이트는 뺀다), 회사당 하나. 일시중지된 Harper Role은 담지 않는다.
- 가입 뒤 도착: PC `/career/history?historyTab=new`(채팅과 오른쪽 기회 탭), 휴대폰 `/career?start=chat`.
- 회원(가입을 마친 사람)은 버튼 하나만 본다. 로그인하지 않은 회원은 계정 칸에서 확인되는 즉시(LinkedIn·이력서 전) 회원 카드로 바뀐다. 이미 지원한 1:1 공고는 버튼 대신 "{날짜}에 이 자리에 지원했어요"와 '진행 상황 보기'. 회원이 누르면 [official-job-entry](../../../app/api/talent/official-job-entry/route.ts)가 내 기회에 담고, 요청 문장이 Career 채팅에 자동으로 들어간다(1:1은 지원 요청이라 Harper가 승인 화면을 준비한다).
- 제목 아래 줄은 버튼이 하는 일을 말한다(`oneScreenPanelSub`): 1:1 "가입하면 Harper 채팅에서 실제 회사와 보낼 자료를 보여 드려요. 승인하시면 지원해요.", 비슷한 자리가 있으면 "가입하면 이 공고와 비슷한 자리를 담아 드려요. 어디에 지원할지는 Harper가 여쭤볼게요.", 없으면 "가입하면 Harper가 원하시는 조건을 여쭤보고 이 공고와 비슷한 자리를 찾아 드려요." 회원 카드와, 로그인한 계정의 회원 확인이 끝나기 전에는 이 줄이 없다. 확인이 끝나기 전에는 가입 칸 대신 계정과 "계정 확인 중"만 보인다(회원이면 곧 회원 카드로 바뀐다).
- 진행 박스의 계정 줄은 Google로 들어오면 "계정 (Google)", 그 밖에는 "계정 (이메일)"이다. LinkedIn 타일은 처음에 선택돼 있다. 이력서를 올렸는데 LinkedIn 칸이 비어 있으면 선택이 풀려 이력서만으로 가입하고, 이력서를 빼면 다시 선택된다(`oneScreenLinkedinOnWithResume`).
- Harper가 첫 메시지에서 받는 사실: 카드가 무엇이었고 무엇을 담았는지(entry record, [oneScreenEntry.server.ts](../../../lib/officialJobs/oneScreenEntry.server.ts)). 첫 메시지 지침은 [first-conversation](../../../lib/career/skills/first-conversation/SKILL.md)의 "They signed up on the posting's card".
- 카드가 묻지 않는 두 가지: 일하는 형태는 정규직, 프로필 공유는 "Harper가 먼저 공유해요"(`open_to_matches`, 12/10 Shaun, /career/join과 같은 기본값. 그전에는 "내가 먼저 확인해요" `exceptional_only`). 가입을 마치지 않고 떠났던 계정이 전에 고른 것이 있으면 그것을 쓴다([oneScreenSignupChoices](../../../lib/officialJobs/oneScreenClient.ts)). 고른 적이 없으면 활동 기록(`profile_visibility_changed`)에 본인이 바꾼 것이 아니라 가입 때 기본값으로 정해졌다고 남는다(source `signup_default`, /career/join도 같다).
- 이메일 코드를 확인하고 제출 전에 떠난 사람도 /career/join 계정처럼 가입을 마치지 않은 사람이다(12/10 Shaun). 회원 확인이 아직 가입하지 않았다고 하면 카드가 바로 Harper 계정을 연다(`openOneScreenAccount`: bootstrap 뒤 session, /career/join이 코드 직후 하는 일). 그래서 talent 행, 이 공고(`/jobs/<slug>`, `official_jobs`)를 적은 첫 가입 기록, 가입을 마치지 않은 사람 메일이 생긴다. Career로 로그인한 계정만 연다(회사 로그인은 열지 않는다). 제출은 bootstrap을 한 번 더 부르고(`created=false`), 가입 이벤트(GA `sign_up`, 가입 기록, 메일 예약, 추천인)는 한 번이다. 제출은 진행 중인 열기를 기다려서 둘이 함께 돌지 않는다.
- 공고의 다른 버튼도 카드의 주 버튼과 같은 글자다(12/10 "통일성이 중요"). lg 미만 공고 본문의 위쪽 버튼과 layout B 마지막 섹션의 버튼("Meet Harper" 자리)은 카드와 같은 함수(`oneScreenMainButtonLabel`, 어느 글자인지는 `officialJobsOneScreenButton`)로 고르고 카드로 간다. 이미 지원한 회원에게는 카드처럼 "진행 상황 보기"이고, 카드가 아니라 카드의 그 버튼이 가는 곳(저장한 기회의 그 자리)으로 간다(`OfficialJobsOneScreenButton`). 헤더 버튼은 카드 공고에서 숨긴다(`hideCta`). 사이트 공통 푸터의 "무료로 시작하기"는 그대로 둔다. 회원 확인은 공고 페이지가 한 번 하고([useOneScreenMember.ts](useOneScreenMember.ts)), 두 레이아웃의 카드와 위쪽 버튼이 같은 답을 읽는다. 답을 기다리는 동안 버튼은 글자 대신 spinner만 보인다.
- 한 화면 A/B(`official_jobs_onescreen_v1`)는 12/10에 끝났다. 브라우저를 나누는 쿠키와 A쪽 분기는 없다. /ops/debugging/ab-tests에는 끝난 실험으로 남고, 마지막 A/B 기록까지만 센다([jobsOneScreenExperiment.ts](../../../lib/ops/jobsOneScreenExperiment.ts)). 단계 로그(`job_onescreen_step`)는 그대로 남긴다.

## 화면의 어디가 어느 파일인가

```
Blockit · Mid-Market Account Executive         ← OfficialJobOneScreen.tsx (eyebrowLine)
지금은 이 자리 채용을 잠시 멈췄어요.             ← OfficialJobOneScreen.tsx (일시중지·마감 안내)
┌───────────────────────────────────────────┐  ← PanelBox.tsx (바깥 상자, 제목·부제)
│ Talk to Harper                            │
│ 가입하면 Harper 채팅에서 … 승인하시면 지원해요. │
│ ┌───────────────────────────────────────┐ │  ← ProgressBox.tsx
│ │ 가입까지 2개 중 1개 완료          50% │ │
│ │ ━━━━━━━━━━━━━━━━━━━━                   │ │
│ │ ✓ 계정 (Google)  ○ 이력서 또는 LinkedIn │ │
│ └───────────────────────────────────────┘ │
│ 계정  [G] khj…@gmail.com             ✓   │  ← AccountField.tsx
│ 이름  [            ] (이메일 코드 가입만)   │  ← NameField.tsx
│ 이력서 또는 LinkedIn                      │  ← MaterialField.tsx
│   [이력서] [LinkedIn ✓]                   │
│   [https://linkedin.com/in/...        ]   │
│ [ 가입하고 지원하기 ]                      │  ← JoinForm.tsx (SubmitArea)
└───────────────────────────────────────────┘
```

| 고치고 싶은 것 | 파일 |
| --- | --- |
| 여러 조각에 같이 쓰는 외관: 상자 배경·테두리, 진행 박스 배경, 칸 사이 간격, 입력란 높이, 라벨·안내 글자 | [styles.ts](styles.ts) |
| 상자 제목 줄 "Talk to Harper"와 부제, 상자 안쪽 여백 | [PanelBox.tsx](PanelBox.tsx) |
| "가입까지 N개 중 N개 완료" 박스 | [ProgressBox.tsx](ProgressBox.tsx) |
| 계정: Google 버튼, 로그인한 계정 줄, 이메일 코드, 앱 안 브라우저 안내, 개인정보 안내 | [AccountField.tsx](AccountField.tsx) |
| 이름 (이메일 코드로 가입할 때만) | [NameField.tsx](NameField.tsx) |
| 이력서·LinkedIn 타일, 올린 파일 줄, LinkedIn 주소 입력란 | [MaterialField.tsx](MaterialField.tsx) |
| 상자 안 칸의 순서, 회원 카드(버튼 하나, 이미 지원함), 0개 안내, 제출 버튼 | [JoinForm.tsx](JoinForm.tsx) |
| "회사 · 직무" 줄, 일시중지·마감 안내, 상자 배치, 휴대폰 전체 화면의 로고·뒤로가기 | [OfficialJobOneScreen.tsx](OfficialJobOneScreen.tsx) |
| 필드 라벨, 빨간 오류 줄 | [fields.tsx](fields.tsx) |
| Google·LinkedIn 로고 | [marks.tsx](marks.tsx) |
| 화면 문구(한국어·영어) | [src/lib/officialJobs/oneScreenCopy.ts](../../../lib/officialJobs/oneScreenCopy.ts) |

## 동작은 어디에 있나

화면 파일에는 마크업만 둔다. 상태와 동작은 세 hook에 있다.

- [useOneScreen.ts](useOneScreen.ts): 입력값·오류, Google 다녀오기 전 임시 저장, 앱 안 브라우저에서 Safari·Chrome으로 옮기기, 코드 확인 뒤 계정 열기, 제출(새 방문자는 가입, 회원은 담기), Career로 보내기, 로그.
- [useOneScreenMember.ts](useOneScreenMember.ts): 회원 확인(계정과 공고마다 한 번)과 계정 열기(계정마다 한 번). 공고 페이지가 갖고 카드와 위쪽 버튼이 나눠 쓴다.
- [useEmailCode.ts](useEmailCode.ts): 계정 칸의 이메일 코드 보내기·확인.

순수 함수(임시 저장 형식, LinkedIn 주소 검사, 브라우저 판별), 서버 호출, 회원 요청을 Career 채팅으로 넘기는 일은 `src/lib/officialJobs/oneScreen*.ts`에 있다. 가입 처리는 [onboarding/start](../../../app/api/talent/onboarding/start/route.ts)가 하고, 담는 일은 [entryRole.server.ts](../../../lib/officialJobs/entryRole.server.ts)(1:1)와 [entrySimilar.server.ts](../../../lib/officialJobs/entrySimilar.server.ts)(비슷한 자리)가 한다.
