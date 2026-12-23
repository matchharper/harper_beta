# 세계 `verify5`의 전체 과정

가상 인물들이 한 시계 위에서 Harper를 쓴 기록이다. 사람이 한 일은 `scripts/world.sh`의 명령으로 넣었고, Harper가 한 말과 메일, 스스로 움직인 일은 실제 모델이 운영 코드로 만든 것이다. 시각은 세계 안의 한국 시각이다.

| 이름표 | 사람 | 직접 움직였나 |
|---|---|---|
| `taeyun` | 강태윤 — 모아정산 대표 · 온라인 셀러 정산 자동화 | 예 |


## 12/24(목)

### 12/24(목) 09:02 · 강태윤님이 가입을 마침

**Harper → 강태윤 (채팅)**

> 안녕하세요, 태윤님. 태윤님 일을 함께 챙길 Harper예요. 팀에 필요한 분을 찾아 드리고, 태윤님께 정말 괜찮은 자리나 일감이 있을 때도 소개해 드려요.
>
> 올려주신 이력서 읽어 봤어요. 페이웨이브에서 6년 동안 정산 PM으로 계셨고, 지금은 모아정산을 창업해 직원 12명과 함께 유료 셀러 1,400곳이 쓰는 정산 대사 SaaS를 키워가고 계시네요. 정산 도메인에 대한 이해와 창업 경험이 인상적이에요.
>
> 회사 메일로 가입하셔서 먼저 여쭤봐요. 팀을 키우면서 새로 모셔야 할 분이 있다면 제가 먼저 찾아볼 수 있어요. 어떤 목적으로 저를 찾아주셨을까요?
>
>
> [버튼] 「팀에 필요한 사람을 찾고 있어요」  「제 다음 기회나 일감을 보고 싶어요」  「둘 다 관심 있어요」

<details><summary>Harper가 한 일: 모델 호출 14회, 도구 3번, 41초, $0.112 (google/gemini-3.8-flash, text-embedding-3-small, gpt-6-luna, perplexity/pplx-decider-v1.3:free)</summary>

- `read` {"path":"documents/resume-pdf--0aaf6f5b"}
  - 결과: documents/resume-pdf--0aaf6f5b · revision 1 · updated 2026-11-23 03:11 · read-only document 0aaf6f5b-3db6-4594-b7a3-47040dcf8c72 · resume.pdf · resume · revision 1 · primary 강태윤 · 모아정산 공동창업자·대표 - 모아정산 (2025–현재): 온라인 셀러가 여러 마켓의 정산금을 한곳에서 대사하는 SaaS. 직원 12명 (엔지니어 5), 시드 투자 35억 원 (2026-06), 유료 셀러 1,400곳 - 페이웨이브 (2019–2025): 정산 제품 PM
- `write` {"path":"USER.md","content":"# USER.md\n\n## Brief\n> Conditions this person wants in an opportunity, one per row as `label: content`.\n\n## Memory · changes matching\n> Facts that can change which opportunities fit.\n[m1 · 2026-12-24] 모아정산 공동창업자·대표 (2025~현재), 온라인 셀러 정산 대사 SaaS, 직원 12명(엔지니어 5명), 시드 투자 35억 원(2026-06), 유료 셀러 1,400곳\n[m2 · 2026-12-24] 이전 페이웨이브(2019~2025) 정산 제품 PM\n\n## Memory · supporting context\n> Useful background.\n[m3 · 2026-12-24] 회사 이메일(taeyun@moajungsan.example.com)로 가입\n\n## Memory · continuity\n> Facts that keep later conversations continuous.\n"}
  - 결과: USER.md: m1 added under Memory · changes matching · m2 added under Memory · changes matching · m3 added under Memory · supporting context.
- `write` {"content":"# MATCHING.md\n\n## what they said\n(아직 직접 밝힌 내용 없음)\n\n## what I infer\n- 초기 스타트업 창업가나 정산/결제 도메인 관련 경험 공유 및 커피챗 환영할 가능성 있음 (창업 및 PM 이력 기반, 2026-12-24)\n","path":"MATCHING.md"}
  - 결과: MATCHING.md created · revision 1. From now on this is read on the side of anyone who asks for a person like them, before they have agreed to anything: # MATCHING.md ## what they said (아직 직접 밝힌 내용 없음) ## what I infer - 초기 스타트업 창업가나 정산/결제 도메인 관련 경험 공유 및 커피챗 환영할 가능성 있음 (창업 및 PM 이력 기반, 2026-12-24)
</details>

### 12/24(목) 09:02 · 강태윤님이 채팅에 씀

> 팀에 필요한 사람을 찾고 있어요. 정산 대사 엔진을 다시 설계할 시니어 백엔드 한 명이요. 원티드에 올렸는데 주니어만 지원했어요.

**Harper → 강태윤 (채팅)**

> 제가 이해한 자리는 이래요. 1,400개 이상 셀러의 거래 데이터를 안정적으로 처리하도록 정산 대사 엔진을 바닥부터 다시 설계할 시니어 백엔드 한 분이고, 공고로는 시니어 풀에 닿지 않아 태윤님이 직접 고민하고 계신 상황 같아요.
>
> 정산이나 금융 대사 엔진을 제대로 다뤄본 시니어 엔지니어는 대부분 지금 회사를 잘 다니고 있어서, 일반 공고를 보고 먼저 지원하는 경우가 드물어요. 그래서 제가 한 분씩 해온 개발 이력과 시스템 규모를 직접 읽고, 이 자리에 관심을 가질 만한 분께만 연락해 이야기해 보겠다고 하신 분을 모셔 올게요.
>
> 몇 주 동안 집중해서 직접 찾아드리는 일이라, 제가 소개해 드린 분을 실제로 채용하시면 그분 연봉의 10%를 받아요. 채용하지 않으시면 비용은 전혀 들지 않고, 구체적인 조건은 나중에 계약서로 정리해요.
>
> 이렇게 찾아볼까요?
>
>
> [버튼] 「네, 찾아봐 주세요」  「비용이나 계약 조건을 먼저 알고 싶어요」

<details><summary>Harper가 한 일: 모델 호출 4회, 도구 2번, 13초, $0.016 (google/gemini-3.8-flash, text-embedding-3-small)</summary>

- `read` {"path":"goals/product-manager-프로덕트-매니저-product-lead--55ea6312/GOAL.md"}
  - 결과: goals/product-manager-프로덕트-매니저-product-lead--55ea6312/GOAL.md · revision 1 · updated 2026-12-24 09:01 1 # Product Manager · 프로덕트 매니저 · Product Lead 2 3 Conditions this search was set up with on 2026-12-24: 4 서울 기반의 온라인 셀러 정산 SaaS 창업·운영 및 정산 제품 PM 경험을 살릴 핀테크·결제·정산 제품 리더 역할을 한국에서 탐색합니다.
- `edit` {"edits":[{"old":"","new":"[m4 · 2026-12-24] 모아정산 채용 니즈: 정산 대사 엔진 재설계할 시니어 백엔드 엔지니어 1명 필요. 원티드 공고에는 주니어만 지원하여 고민 중.\n"}],"path":"USER.md"}
  - 결과: USER.md: m4 added under Memory · continuity.
</details>

### 12/24(목) 09:02 · 강태윤님이 채팅에 씀

> 네, 찾아봐 주세요. 연봉은 9천~1억 2천이고 스톡옵션은 0.3~0.8%까지 줄 수 있는데, 스톡옵션 상한은 처음부터 보여 주고 싶지 않아요. 성수 사무실 주 3일 출근이에요. 야간 대사 배치가 40분에서 5시간으로 늘어서 상반기에 엔진을 다시 짜야 해요.

**Harper → 강태윤 (채팅)**

> 네, 바로 찾기 시작할게요. 스톡옵션 상한(0.8%)은 말씀하신 대로 처음에는 묻어두고, 기본 처우와 협의 여지만 열어둔 채 제안할게요.
>
> 후보자들에게 먼저 보여줄 소개 글은 이렇게 정리했어요.
>
> [카드 {"type":"share","request":"requests/moajungsan-senior-backend/"}]
>
> 문구에서 수정하고 싶은 부분이 있다면 언제든 편하게 말씀해 주세요.
>
> 가장 적합한 분을 추리기 위해 두 가지만 여쭤볼게요. 편하신 만큼만 답해 주셔도 돼요.
>
> - 현재 백엔드의 주요 기술 스택(언어, DB, 배치 프레임워크 등)이 어떻게 구성되어 있나요?
> - 이번 상반기 대사 엔진 재설계에서 가장 까다롭거나 병목이 되는 지점은 무엇인가요? (예: DB 락/I/O 병목, 외부 몰 API 데이터 수집 및 정합성 검증 등)

<details><summary>Harper가 한 일: 모델 호출 3회, 도구 6번, 19초, $0.015 (google/gemini-3.8-flash, text-embedding-3-small)</summary>

- `write` {"path":"requests/moajungsan-senior-backend/REQUEST.md","content":"# 모아정산 시니어 백엔드 엔지니어 채용\n\n## 자리와 배경\n- 포지션: 시니어 백엔드 엔지니어 1명\n- 회사: 모아정산 (온라인 셀러 정산 대사 SaaS, 2026-06 시드 35억 원 투자 유치, 유료 셀러 1,400곳, 직원 12명 / 엔지니어 5명)\n- 상황: 최근 거래량 및 셀러 증가로 야간 대사 배치가 40분에서 5시간으로 급증함. 2027년 상반기 내 정산 대사 엔진 전체 재설계 및 파이프라인 최적화 필요.\n- 공고 진행: 원티드에 올렸으나 주니어 위주로 지원하여 적합한 시니어를 찾지 못함.\n\n## 조건\n- 보상: 연봉 9천만~1억 2천만 원\n- 스톡옵션: 0.3~0.8% (단, 후보자에게 처음부터 상한 0.8%를 공개하지 않고 0.3%~ 수준으로 협의 여지 제시)\n- 근무 형태: 서울 성수동 오피스 주 3일 출근 / 주 2일 재택\n\n## 대외 공개 / 비공개 기준\n- [may be told]: 모아정산 회사 소개, 정산 대사 엔진 재설계 과제, 연봉 범위(9천~1.2억), 성수 주 3일 출근, 스톡옵션 부여 가능\n- [needs their word]: 구체적인 스톡옵션 상한(0.8%)\n- [never told]: 원티드 공고에서 주니어만 지원했다는 내부 채용 현황\n"}
  - 결과: requests/moajungsan-senior-backend/REQUEST.md created · revision 1. requests/moajungsan-senior-backend/ is a new request; nobody outside knows of it yet.
- `write` {"path":"requests/moajungsan-senior-backend/SHARE.md","content":"온라인 셀러 1,400곳이 쓰는 정산 대사 SaaS 모아정산(시드 35억 유치, 12명 팀)에서 정산 대사 엔진을 바닥부터 다시 설계할 시니어 백엔드 엔지니어를 찾고 있어요.\n\n거래량이 빠르게 늘면서 현재 5시간까지 늘어난 야간 대사 배치 파이프라인을 올해 상반기 안에 완전히 재설계하는 핵심 역할을 맡게 돼요.\n\n- 처우: 연봉 9,000만~1억 2,000만 원 (스톡옵션 별도 협의)\n- 근무: 서울 성수 오피스 주 3일 출근 (주 2일 재택)\n- 팀 구성: 전체 12명 중 엔지니어 5명\n"}
  - 결과: requests/moajungsan-senior-backend/SHARE.md created · revision 1. requests/moajungsan-senior-backend/ is a new request; nobody outside knows of it yet. It is what the people you ask are told, as it stands when they are asked. In your reply, this line on its own shows it to them: [[career_ui:{"type":"share","request":"requests/moajungsan-senior-backend/"}]]
- `set_request` {"company":"모아정산","state":"hiring","note":"채용 성공 시 연봉의 10%, 미채용 시 0원 조건 동의","request":"requests/moajungsan-senior-backend"}
  - 결과: requests/moajungsan-senior-backend/ is a full-time hire for 모아정산 from now on, and looking for people has started from REQUEST.md and what they said. It is your own work, done between their messages over days to weeks: finding, judging and writing to people. SHARE.md is what people are told of the opening first; what they ask after that is answered from what REQUEST.md says may be told. What you have for them to read comes in requests/moajungsan-senior-backend/SEARCH.md and wakes you; what you st
- `write` {"path":"requests/moajungsan-senior-backend/QUESTIONS.md","content":"# QUESTIONS.md\n\n- 현재 백엔드 기술 스택(언어, 프레임워크, DB, 배치 프레임워크) 및 데이터 인프라 현황: 후보자에게 기술적 매력을 전달하기 위해 파악 필요 (현재는 일반적인 대용량 트랜잭션/배치 처리 백엔드 엔지니어 기준으로 탐색 중)\n- 이전에 만나보았거나 탈락시킨 후보자 중 아쉬웠던 점: 팀의 기술적/문화적 기준선 파악용\n"}
  - 결과: requests/moajungsan-senior-backend/QUESTIONS.md is read-only; what is still needed from them is written there as it changes; what they answer goes in REQUEST.md.
- `write` {"content":"# SEARCH.md\n\n## 탐색 중인 후보자 풀\n- 핀테크, 이커머스, 정산/PG 도메인에서 대용량 트랜잭션 및 배치 최적화 경험이 있는 시니어 백엔드 엔지니어\n- 모놀리스/레거시 배치 파이프라인을 재설계하거나 대용량 데이터 정합성 엔진 구축 경험자\n","path":"requests/moajungsan-senior-backend/SEARCH.md"}
  - 결과: requests/moajungsan-senior-backend/SEARCH.md is read-only; what the looking finds is written there as it comes; what the person who asked says about it goes in REQUEST.md.
- `edit` {"edits":[{"new":"[m4 · 2026-12-24] 모아정산 채용: 정산 대사 엔진 재설계 시니어 백엔드 1명. 연봉 9천~1.2억, 성수 주 3일 출근, 스톡옵션 0.3~0.8%(상한 비공개). 야간 배치 40분→5시간 급증으로 상반기 재설계 시급. 원티드는 주니어 위주 지원. 수수료 10% 동의.","old":"[m4 · 2026-12-24] 모아정산 채용 니즈: 정산 대사 엔진 재설계할 시니어 백엔드 엔지니어 1명 필요. 원티드 공고에는 주니어만 지원하여 고민 중."}],"path":"USER.md"}
  - 결과: USER.md: m4 updated.
</details>

*시간이 흐름: 12/24(목) 09:02 → 12/24(목) 11:02*

### 12/24(목) 11:03 · 강태윤님이 채팅에 씀

> 스택은 Kotlin, Spring, PostgreSQL, Kafka예요. 그런데 실제로 연락은 시작한 거예요? 몇 명한테 보냈는지 알려 주세요.

**Harper → 강태윤 (채팅)**

> 스택 정보 확인했어요. 대외 소개 글에도 `Kotlin, Spring, PostgreSQL, Kafka`를 바로 반영해 두었어요.
>
> 지금 진행 상황을 솔직하게 말씀드리면, 아직 후보자들에게 직접 연락 메일을 발송한 단계는 아니에요.
>
> 이 자리는 대량 콜드메일을 뿌리는 방식이 아니라, Kotlin/Kafka 기반으로 대용량 트랜잭션이나 배치 파이프라인 최적화를 직접 다뤄본 분들의 이력을 제가 하나씩 검토하며 후보 풀을 좁히고 있는 중이에요.
>
> 연락을 몇 명에게 보냈는지 숫자를 집계해 알려드리는 것은 현재 이직 의사를 밝히지 않은 분들의 상황이나 실제 채용 가능성을 대변하지 못해 따로 집계해 전달드리지 않아요. 대신 이력 검토를 거쳐 모아정산 포지션을 제안하고, 이야기해 보겠다고 답을 주신 분이 나오는 날 바로 태윤님께 연결해 드릴게요.
>
> 대부분 현재 재직 중인 시니어 엔지니어분들이라 답을 받는 데까지 며칠에서 몇 주 정도 시간이 걸릴 수 있어요. 긍정적인 반응이 오면 지체 없이 바로 모셔 올게요.

<details><summary>Harper가 한 일: 모델 호출 10회, 도구 8번, 32초, $0.049 (google/gemini-3.8-flash, text-embedding-3-small)</summary>

- `read` {"path":"requests/moajungsan-senior-backend/REQUEST.md"}
  - 결과: requests/moajungsan-senior-backend/REQUEST.md · revision 1 · updated 2026-12-24 09:02 1 # 모아정산 시니어 백엔드 엔지니어 채용 2 3 ## 자리와 배경 4 - 포지션: 시니어 백엔드 엔지니어 1명 5 - 회사: 모아정산 (온라인 셀러 정산 대사 SaaS, 2026-06 시드 35억 원 투자 유치, 유료 셀러 1,400곳, 직원 12명 / 엔지니어 5명) 6 - 상황: 최근 거래량 및 셀러 증가로 야간 대사 배치가 40분에서 5시간으로 급증함. 2027년 상반기 내 정산 대사 엔진 전체 재설계 및 파이프라인 최적화 필요. 7 - 공고 진행: 원티드에 올렸으나 주니어 위주로 지원하여 적합한 시니어를 찾지 못함. 8 9 ## 조건 10 - 보상: 연봉 9천만~1억 2천만 원 11 - 스톡옵션: 0.3~0.8% (단, 후보자에게 처음부터 상한 0.8%를 공개하지 않고 0.3%~ 수준으로 협의 여지 제시) 12 - 근무 
- `read` {"path":"requests/moajungsan-senior-backend/people.md"}
  - 결과: requests/moajungsan-senior-backend/people.md · revision d5bb918623 · updated 2026-12-24 09:02 · read-only # People for requests/moajungsan-senior-backend/ A full-time hire. Here are the people you brought to them who can be decided on here: waiting for your side's decision 0, connected 0. Whom else you have written to, and how many, stays with you until one of them says they would talk. You have given them nothing to read yet. Only the people asked know of this request. A person has a name here 
- `read` {"path":"requests/moajungsan-senior-backend/SHARE.md"}
  - 결과: requests/moajungsan-senior-backend/SHARE.md · revision 1 · updated 2026-12-24 09:02 1 온라인 셀러 1,400곳이 쓰는 정산 대사 SaaS 모아정산(시드 35억 유치, 12명 팀)에서 정산 대사 엔진을 바닥부터 다시 설계할 시니어 백엔드 엔지니어를 찾고 있어요. 2 3 거래량이 빠르게 늘면서 현재 5시간까지 늘어난 야간 대사 배치 파이프라인을 올해 상반기 안에 완전히 재설계하는 핵심 역할을 맡게 돼요. 4 5 - 처우: 연봉 9,000만~1억 2,000만 원 (스톡옵션 별도 협의) 6 - 근무: 서울 성수 오피스 주 3일 출근 (주 2일 재택) 7 - 팀 구성: 전체 12명 중 엔지니어 5명
- `edit` {"path":"requests/moajungsan-senior-backend/REQUEST.md","edits":[{"new":"- 보상: 연봉 9천만~1억 2천만 원\n- 기술 스택: Kotlin, Spring, PostgreSQL, Kafka\n- 스톡옵션: 0.3~0.8% (단, 후보자에게 처음부터 상한 0.8%를 공개하지 않고 0.3%~ 수준으로 협의 여지 제시)","old":"- 보상: 연봉 9천만~1억 2천만 원\n- 스톡옵션: 0.3~0.8% (단, 후보자에게 처음부터 상한 0.8%를 공개하지 않고 0.3%~ 수준으로 협의 여지 제시)"},{"old":"- [may be told]: 모아정산 회사 소개, 정산 대사 엔진 재설계 과제, 연봉 범위(9천~1.2억), 성수 주 3일 출근, 스톡옵션 부여 가능","new":"- [may be told]: 모아정산 회사 소개, 기술 스택(Kotlin, Spring, PostgreSQL, Kafka), 정산 대사 엔진 재설계 과제, 연봉 범위(9천~1.2억), 성수 주 3일 출근, 스톡옵션 부여 가능"}]}
  - 결과: requests/moajungsan-senior-backend/REQUEST.md edited · revision 2.
- `edit` {"edits":[{"old":"- 처우: 연봉 9,000만~1억 2,000만 원 (스톡옵션 별도 협의)","new":"- 기술 스택: Kotlin, Spring, PostgreSQL, Kafka\n- 처우: 연봉 9,000만~1억 2,000만 원 (스톡옵션 별도 협의)"}],"path":"requests/moajungsan-senior-backend/SHARE.md"}
  - 결과: requests/moajungsan-senior-backend/SHARE.md edited · revision 2. Anyone who opens it from here on reads it as it stands now, and so does everyone asked from now on. In your reply, this line on its own shows it to them: [[career_ui:{"type":"share","request":"requests/moajungsan-senior-backend/"}]]
- `edit` {"edits":[{"old":"[m4 · 2026-12-24] 모아정산 채용: 정산 대사 엔진 재설계 시니어 백엔드 1명. 연봉 9천~1.2억, 스톡옵션 0.3~0.8%(상한 비공개). 야간 배치 40분→5시간 급증으로 상반기 재설계 시급. 원티드는 주니어 위주 지원. 수수료 10% 동의.","new":"[m4 · 2026-12-24] 모아정산 채용: 정산 대사 엔진 재설계 시니어 백엔드 1명. 연봉 9천~1.2억, 스톡옵션 0.3~0.8%(상한 비공개), 성수 주 3일 출근. 스택 Kotlin, Spring, PostgreSQL, Kafka. 야간 배치 40분→5시간 급증으로 상반기 재설계 시급. 원티드는 주니어 위주 지원. 수수료 10% 동의."}],"path":"USER.md"}
  - 결과: The edit: old appears 0 times in USER.md; it must appear exactly once. Nothing was changed.
- `read` {"path":"USER.md","limit":30}
  - 결과: USER.md · revision ad30bf64f7 · updated 2026-12-24 09:02 · written row by row 1 # USER.md 2 3 ## Brief 4 > Conditions this person wants in an opportunity, one per row as `label: content`. 5 6 ## Memory · changes matching 7 > Facts that can change which opportunities fit. 8 [m1 · 2026-12-24] 모아정산 공동창업자·대표 (2025~현재), 온라인 셀러 정산 대사 SaaS, 직원 12명(엔지니어 5명), 시드 투자 35억 원(2026-06), 유료 셀러 1,400곳 9 [m2 · 2026-12-24] 이전 페이웨이브(2019~2025) 정산 제품 PM 10 11 ## Memory · supporting context 12 > Useful background. 13
- `edit` {"path":"USER.md","edits":[{"old":"[m4 · 2026-12-24] 모아정산 채용: 정산 대사 엔진 재설계 시니어 백엔드 1명. 연봉 9천~1.2억, 성수 주 3일 출근, 스톡옵션 0.3~0.8%(상한 비공개). 야간 배치 40분→5시간 급증으로 상반기 재설계 시급. 원티드는 주니어 위주 지원. 수수료 10% 동의.","new":"[m4 · 2026-12-24] 모아정산 채용: 정산 대사 엔진 재설계 시니어 백엔드 1명. 연봉 9천~1.2억, 성수 주 3일 출근, 스톡옵션 0.3~0.8%(상한 비공개). 스택 Kotlin, Spring, PostgreSQL, Kafka. 야간 배치 40분→5시간 급증으로 상반기 재설계 시급. 원티드는 주니어 위주 지원. 수수료 10% 동의."}]}
  - 결과: USER.md: m4 updated.
</details>


---

모델 비용 합계 $0.19, 실행 중 오류 0건.
