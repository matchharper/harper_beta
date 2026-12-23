# 세계 `hiring3`의 전체 과정

가상 인물들이 한 시계 위에서 Harper를 쓴 기록이다. 사람이 한 일은 `scripts/world.sh`의 명령으로 넣었고, Harper가 한 말과 메일, 스스로 움직인 일은 실제 모델이 운영 코드로 만든 것이다. 시각은 세계 안의 한국 시각이다.

| 이름표 | 사람 | 직접 움직였나 |
|---|---|---|
| `taeyun` | 강태윤 — 모아정산 대표 · 온라인 셀러 정산 자동화 | 예 |
| `minjae` | Minjae Kang — Payments backend engineer · settlement and reconciliation, 8 years | 예 |
| `dohyun` | 이도현 — Backend Engineer | 아니오 (Harper만 움직임) |
| `yuna` | 정유나 — 정산·회계 시스템 PM 5년 | 아니오 (Harper만 움직임) |
| `taeho` | 오태호 — 프리랜서 프론트엔드 개발자 (React, Next.js) | 아니오 (Harper만 움직임) |


## 12/24(목)

### 12/24(목) 09:02 · 강태윤님이 가입을 마침

**Harper → 강태윤 (채팅)**

> 안녕하세요, 태윤님. 태윤님 일을 함께 챙길 Harper예요. 팀에 필요한 좋은 분을 찾아 드리고, 태윤님께 의미 있는 기회나 일감이 있을 때도 소개해 드려요. 지원이나 연락도 제가 대신 챙기고요.
>
> 올려주신 이력을 꼼꼼히 읽어봤어요. 페이웨이브에서 6년 동안 정산 제품 PM을 거쳐, 지금은 모아정산 공동창업자이자 대표로서 유료 셀러 1,400곳과 12분 팀을 이끌고 계시네요. 결제·정산 도메인에서 바닥부터 다져오신 깊이가 느껴졌어요.
>
> 회사 메일로 가입하셨고 창업해 팀을 키워가시는 중이라 먼저 여쭤봐요. 모아정산에서 새로 모셔야 할 분(엔지니어, PM 등)이 있다면 제가 직접 맞는 분들을 찾아 모셔 올 수 있어요. 어떤 도움이 가장 필요하신가요?
>
>
> [버튼] 「팀에 필요한 사람을 찾고 있어요」  「대표/사업 관련 자문이나 네트워크」  「제 개인 기회(이직 등)도 볼래요」

<details><summary>Harper가 한 일: 모델 호출 14회, 도구 3번, 40초, $0.111 (google/gemini-3.8-flash, text-embedding-3-small, gpt-6-luna, perplexity/pplx-decider-v1.3:free)</summary>

- `read` {"path":"documents/resume-pdf--1796f9a1"}
  - 결과: documents/resume-pdf--1796f9a1 · revision 1 · updated 2026-11-23 10:31 · read-only document 1796f9a1-050b-48fd-b82f-893dd330deb9 · resume.pdf · resume · revision 1 · primary 강태윤 · 모아정산 공동창업자·대표 - 모아정산 (2025–현재): 온라인 셀러가 여러 마켓의 정산금을 한곳에서 대사하는 SaaS. 직원 12명 (엔지니어 5), 시드 투자 35억 원 (2026-06), 유료 셀러 1,400곳 - 페이웨이브 (2019–2025): 정산 제품 PM
- `write` {"content":"# USER.md\n\n## Brief\n> Conditions this person wants in an opportunity, one per row as `label: content`.\n\n## Memory · changes matching\n> Facts that can change which opportunities fit.\n- [m1 · 2026-12-24] 모아정산 공동창업자·대표(CEO). 온라인 셀러 정산 대사 SaaS, 팀 12명(엔지니어 5명), 시드 투자 35억 원(2026-06), 유료 셀러 1,400곳.\n- [m2 · 2026-12-24] 이전 페이웨이브에서 정산 제품 PM으로 근무 (2019~2025).\n\n## Memory · supporting context\n> Useful background.\n- [m3 · 2026-12-24] 회사 도메인 이메일(taeyun@moajungsan.example.com)로 가입.\n\n## Memory · continuity\n> Facts that keep later conversations continuous.\n","path":"USER.md@4681b6caa1"}
  - 결과: USER.md: m1 added under Memory · changes matching · m2 added under Memory · changes matching · m3 added under Memory · supporting context.
- `write` {"content":"# MATCHING.md\n\n## 다른 분의 부탁\n> 다른 사람의 요청 중 이분에게 가져올 만한 것과 그렇지 않은 것.\n\n### 이분이 직접 말씀하신 기준\n(아직 직접 말씀하신 기준이 없습니다.)\n\n### 이분의 상황을 보고 짐작한 기준\n- [2026-12-24] 모아정산 창업자이자 대표로서, 팀 채용(엔지니어/PM 등)이나 초기 스타트업 운영·정산 도메인 관련 자문 또는 네트워킹은 반가워할 가능성이 높음.\n","path":"MATCHING.md"}
  - 결과: MATCHING.md created · revision 1. From now on this is read on the side of anyone who asks for a person like them, before they have agreed to anything: # MATCHING.md ## 다른 분의 부탁 > 다른 사람의 요청 중 이분에게 가져올 만한 것과 그렇지 않은 것. ### 이분이 직접 말씀하신 기준 (아직 직접 말씀하신 기준이 없습니다.) ### 이분의 상황을 보고 짐작한 기준 - [2026-12-24] 모아정산 창업자이자 대표로서, 팀 채용(엔지니어/PM 등)이나 초기 스타트업 운영·정산 도메인 관련 자문 또는 네트워킹은 반가워할 가능성이 높음.
</details>

### 12/24(목) 09:02 · 강태윤님이 채팅에 씀

> 정산 대사 엔진을 맡아 다시 설계할 백엔드 리드 한 명을 뽑고 싶어요. 정규직이에요.

**Harper → 강태윤 (채팅)**

> 제가 이해한 자리는 이래요. 유료 셀러 1,400곳의 정산 데이터를 안정적으로 처리하도록 정산 대사 엔진을 바닥부터 다시 설계하고, 5명의 엔지니어 팀을 기술적으로 이끌 백엔드 리드 한 분이에요.
>
> 이런 역량을 갖춘 분들은 대부분 지금 회사를 잘 다니고 계셔서 일반 채용 공고만으로는 만나기 어려워요. 그래서 제가 한 분씩 지금까지 해 오신 시스템 설계 경험과 코드를 살펴보고, 이 도메인과 도전에 매력을 느낄 만한 분께만 직접 연락드려 이야기 나눠보실 의향이 있는 분을 모셔 올게요.
>
> 수수료는 제가 소개해 드린 분을 실제로 채용하셨을 때만 그분 연봉의 10%를 받고, 채용하지 않으시면 전혀 받지 않아요. 약속드리는 것은 이 두 가지가 전부이며 [채용 수수료 약정](https://matchharper.com/hiring-terms)에 적혀 있어요. 수수료 지급 시기나 조기 퇴사 시 정책 등은 아직 정해 두지 않았습니다.
>
> 이렇게 바로 시작할까요?
>
>
> [버튼] 「네, 그렇게 시작해 주세요」  「조건이나 수수료에 대해 더 물어볼게요」

<details><summary>Harper가 한 일: 모델 호출 5회, 도구 5번, 22초, $0.023 (google/gemini-3.8-flash, text-embedding-3-small)</summary>

- `read` {"path":"requests/"}
  - 결과: requests/ · empty
- `write` {"path":"requests/backend-lead/REQUEST.md","content":"# 모아정산 백엔드 리드 (정산 대사 엔진 재설계)\n\n## 기본 정보\n- 회사: 모아정산 (온라인 셀러 정산 대사 SaaS, 팀 12명/엔지니어 5명, 시드 35억 원 유치, 유료 셀러 1,400곳)\n- 포지션: 백엔드 리드 (정규직)\n- 핵심 역할: 정산 대사 엔진 재설계 및 백엔드 총괄\n\n## 배경 및 필요성\n- 유료 셀러 1,400곳 대상의 정산 대사 SaaS를 운영 중이며, 정산 대사 엔진을 맡아 근본적으로 다시 설계할 역량 있는 시니어 백엔드 리드가 절실한 상황.\n\n## 대외 공유 범위\n- 공개 가능: 모아정산 회사 소개, 팀 규모, 정산 대사 엔진 재설계 역할, 백엔드 리드 포지션\n- 확인 필요: 상세 처우(연봉/스톡옵션), 요구 기술 스택, 구체적인 합류 시점 및 프로세스\n"}
  - 결과: requests/backend-lead/REQUEST.md created · revision 1. requests/backend-lead/ is a new request; nobody outside knows of it yet.
- `write` {"path":"requests/backend-lead/SHARE.md","content":"모아정산(온라인 셀러 정산 대사 SaaS, 팀 12명, 시드 35억 투자 유치)에서 정산 대사 엔진을 맡아 다시 설계할 정규직 백엔드 리드 한 분을 찾고 있습니다. 대규모 거래 데이터의 정산 대사 시스템을 설계해 보셨거나 복잡한 금융/정산 도메인을 깊이 다뤄보신 시니어 백엔드 개발자분과 이야기 나누고 싶어 하십니다.\n"}
  - 결과: requests/backend-lead/SHARE.md created · revision 1. requests/backend-lead/ is a new request; nobody outside knows of it yet. It is what the people you ask are told, as it stands when they are asked. In your reply, this line on its own shows it to them: [[career_ui:{"type":"share","request":"requests/backend-lead/"}]]
- `write` {"content":"# QUESTIONS.md\n\n1. 현재 정산 대사 엔진에서 가장 병목이 되거나 다시 설계해야겠다고 느끼신 계기(데이터 볼륨, 특정 로직 한계 등)가 무엇인가요?\n2. 기대하시는 연봉 범위 및 스톡옵션 등 처우 상한선은 어느 정도인가요?\n3. 선호하거나 현재 사용 중인 메인 기술 스택(Java/Kotlin/Spring, Go, Python 등)이 있으신가요?\n","path":"requests/backend-lead/QUESTIONS.md"}
  - 결과: requests/backend-lead/QUESTIONS.md is read-only; what is still needed from them is written there as it changes; what they answer goes in REQUEST.md.
- `edit` {"path":"USER.md","edits":[{"old":"","new":"\n[m4 · 2026-12-24] 모아정산 백엔드 리드(정규직) 채용 희망. 정산 대사 엔진 재설계를 총괄할 사람."}]}
  - 결과: USER.md: m4 added under Memory · continuity.
</details>

### 12/24(목) 09:03 · 강태윤님이 채팅에 씀

> 네 좋아요. 연봉은 1억에서 1억 3천까지 생각해요. 근데 뽑은 분이 석 달 안에 그만두면 수수료는 어떻게 돼요? 이건 정해 주셔야 마음 편히 진행할 것 같아요.

**Harper → 강태윤 (채팅)**

> 당연히 짚고 넘어가셔야 할 중요한 부분이에요. 3개월 내 조기 퇴사 시 수수료 정책(보증/환불 규정)을 명확히 정해두실 수 있도록 제가 Harper 팀에 바로 전달했어요. 정책이 정리되는 대로 약정 페이지에 반영하고 바로 알려드릴게요.
>
> 채용 전까지는 어떤 비용도 발생하지 않으니, 저는 먼저 백엔드 리드 후보군을 찾는 작업부터 시작해 둘게요.
>
> 후보자분들께 먼저 보여드릴 소개 글은 이렇게 정리해 두었어요.
>
> [카드 {"type":"share","request":"requests/backend-lead/"}]
>
> 문구에 고치고 싶은 내용이 있으시면 편하게 말씀해 주세요. 그리고 본격적으로 사람을 찾기 전에 딱 두 가지만 여쭤볼게요.
>
> - 지금 팀에서 주로 쓰시는 핵심 기술 스택(언어, DB, 프레임워크 등)이 어떻게 되나요?
> - 이전에 백엔드 리드로 인터뷰를 보셨던 분이 계셨다면, 어떤 점에서 가장 아쉬우셨나요?

**Harper → Harper 팀 (Slack)**

> ✉️ *Career Team Request (Harper)*
>
> • *User ID*: a1000035-0000-4000-8000-000000000035
> • *Name*: 강태윤
> • *Email*: taeyun@moajungsan.example.com
> • *Content*: 모아정산 강태윤 대표님이 백엔드 리드(연봉 1.0억~1.3억 원) 채용 건 수수료 약정과 관련해, "뽑은 분이 석 달 안에 그만두면 수수료는 어떻게 되는지" 확정을 요청하셨습니다. 채용 약정 페이지에 해당 정책을 정해 반영해 주실 것을 전달합니다.
> • *Time(Standard Korea Time)*: 2026. 12. 24. 오전 9:03:29

<details><summary>Harper가 한 일: 모델 호출 6회, 도구 9번, 64초, $0.028 (google/gemini-3.8-flash, text-embedding-3-small)</summary>

- `message` {"body":"모아정산 강태윤 대표님이 백엔드 리드(연봉 1.0억~1.3억 원) 채용 건 수수료 약정과 관련해, \"뽑은 분이 석 달 안에 그만두면 수수료는 어떻게 되는지\" 확정을 요청하셨습니다. 채용 약정 페이지에 해당 정책을 정해 반영해 주실 것을 전달합니다.","to":"harper_team"}
  - 결과: Passed to the Harper team.
- `write` {"content":"# 모아정산 백엔드 리드 (정산 대사 엔진 재설계)\n\n## 기본 정보\n- 회사: 모아정산 (온라인 셀러 정산 대사 SaaS, 팀 12명 / 엔지니어 5명, 유료 셀러 1,400곳, 시드 35억 원)\n- 포지션: 백엔드 리드 (정규직)\n- 연봉 범위: 1억 원 ~ 1억 3천만 원\n- 주요 역할: 정산 대사 엔진 재설계 총괄 및 엔지니어 팀(5명) 테크 리딩\n- 수수료 약정: 채용 시 연봉의 10% (미채용 시 0원). 단, 3개월 내 조기 퇴사 시 수수료 정책에 대한 확정을 요청하여 Harper 팀에 전달 완료.\n\n## 공개 가능한 내용 (SHARE.md 및 후보자 소통)\n- 온라인 셀러 1,400곳의 정산 대사 데이터를 다루는 SaaS\n- 정산 대사 엔진을 바닥부터 다시 설계하는 백엔드 리드 역할\n- 팀 규모 12명, 엔지니어 5명\n- 연봉 범위: 1.0억 ~ 1.3억 원 수준 협의 가능\n\n## 확인이 필요한 내용 (QUESTIONS.md)\n- 현재 사용 중인 기술 스택 및 데이터 처리 규모/병목\n- 이전 면접자 중 아쉬웠던 점 또는 꼭 갖춰야 할 핵심 경험\n- 채용 프로세스 및 합류 시점","path":"requests/backend-lead/REQUEST.md"}
  - 결과: requests/backend-lead/REQUEST.md exists at revision 1. A whole write replaces it and needs requests/backend-lead/REQUEST.md@1 after reading it to the end; edit changes part of it.
- `write` {"content":"온라인 셀러 정산 대사 SaaS 모아정산(직원 12명, 시드 35억)에서 정산 대사 엔진을 바닥부터 다시 설계할 백엔드 리드(정규직)를 찾고 있어요. \n\n현재 유료 셀러 1,400곳의 정산 데이터를 처리하고 있으며, 5명의 엔지니어 팀과 함께 대규모 트랜잭션 및 정산 오차 없는 시스템을 총괄하실 분이에요. 연봉은 1억~1억 3천만 원 선에서 협의 가능해요. 기술적 도전과 도메인 성장에 관심 있는 분과 편하게 티타임부터 나눠보고 싶어 하세요.","path":"requests/backend-lead/SHARE.md"}
  - 결과: requests/backend-lead/SHARE.md exists at revision 1. A whole write replaces it and needs requests/backend-lead/SHARE.md@1 after reading it to the end; edit changes part of it.
- `set_request` {"state":"hiring","company":"모아정산","note":"채용 시 연봉의 10%, 미채용 시 0원 합의. 3개월 내 조기 퇴사 시 정책은 하퍼 팀에 확인 요청 중. 연봉 1억~1.3억 원.","request":"requests/backend-lead/"}
  - 결과: requests/backend-lead/ is a full-time hire for 모아정산 from now on, and looking for people has started from REQUEST.md and what they said. It is your own work, done between their messages over days to weeks: finding, judging and writing to people. SHARE.md is what people are told of the opening first; what they ask after that is answered from what REQUEST.md says may be told. What you have for them to read comes in requests/backend-lead/SEARCH.md and wakes you; what you still need from them to find
- `edit` {"path":"USER.md","edits":[{"new":"[m4 · 2026-12-24] 모아정산 백엔드 리드(정규직) 채용 희망. 정산 대사 엔진 재설계를 총괄할 사람. 연봉 1억~1.3억 원. 3개월 내 퇴사 시 수수료 환불/보증 규정 확인 요청함.","old":"[m4 · 2026-12-24] 모아정산 백엔드 리드(정규직) 채용 희망. 정산 대사 엔진 재설계를 총괄할 사람."}]}
  - 결과: USER.md: m4 updated.
- `read` {"limit":100,"path":"requests/backend-lead/REQUEST.md"}
  - 결과: requests/backend-lead/REQUEST.md · revision 1 · updated 2026-12-24 09:02 1 # 모아정산 백엔드 리드 (정산 대사 엔진 재설계) 2 3 ## 기본 정보 4 - 회사: 모아정산 (온라인 셀러 정산 대사 SaaS, 팀 12명/엔지니어 5명, 시드 35억 원 유치, 유료 셀러 1,400곳) 5 - 포지션: 백엔드 리드 (정규직) 6 - 핵심 역할: 정산 대사 엔진 재설계 및 백엔드 총괄 7 8 ## 배경 및 필요성 9 - 유료 셀러 1,400곳 대상의 정산 대사 SaaS를 운영 중이며, 정산 대사 엔진을 맡아 근본적으로 다시 설계할 역량 있는 시니어 백엔드 리드가 절실한 상황. 10 11 ## 대외 공유 범위 12 - 공개 가능: 모아정산 회사 소개, 팀 규모, 정산 대사 엔진 재설계 역할, 백엔드 리드 포지션 13 - 확인 필요: 상세 처우(연봉/스톡옵션), 요구 기술 스택, 구체적인 합류 시점 및 프로세스
- `read` {"limit":100,"path":"requests/backend-lead/SHARE.md"}
  - 결과: requests/backend-lead/SHARE.md · revision 1 · updated 2026-12-24 09:02 1 모아정산(온라인 셀러 정산 대사 SaaS, 팀 12명, 시드 35억 투자 유치)에서 정산 대사 엔진을 맡아 다시 설계할 정규직 백엔드 리드 한 분을 찾고 있습니다. 대규모 거래 데이터의 정산 대사 시스템을 설계해 보셨거나 복잡한 금융/정산 도메인을 깊이 다뤄보신 시니어 백엔드 개발자분과 이야기 나누고 싶어 하십니다.
- `write` {"content":"# 모아정산 백엔드 리드 (정산 대사 엔진 재설계)\n\n## 기본 정보\n- 회사: 모아정산 (온라인 셀러 정산 대사 SaaS, 팀 12명/엔지니어 5명, 시드 35억 원 유치, 유료 셀러 1,400곳)\n- 포지션: 백엔드 리드 (정규직)\n- 핵심 역할: 정산 대사 엔진 재설계 및 백엔드 총괄\n- 연봉 범위: 1억 원 ~ 1억 3천만 원\n- 수수료 약정: 채용 시 연봉의 10% (1,000만~1,300만 원), 미채용 시 0원. 3개월 내 조기 퇴사 시 정책 확정 요청(팀에 전달 완료).\n\n## 배경 및 필요성\n- 유료 셀러 1,400곳 대상의 정산 대사 SaaS를 운영 중이며, 정산 대사 엔진을 맡아 근본적으로 다시 설계할 역량 있는 시니어 백엔드 리드가 절실한 상황.\n\n## 대외 공유 범위\n- 공개 가능: 모아정산 회사 소개, 팀 규모, 정산 대사 엔진 재설계 역할, 백엔드 리드 포지션, 연봉 1억~1.3억 원 수준 협의 가능\n- 대외 비공개 / 동의 필요: 구체적인 세부 조건, 내부 지표, 조기 퇴사 정책 논의 등","path":"requests/backend-lead/REQUEST.md@1"}
  - 결과: requests/backend-lead/REQUEST.md replaced · revision 2.
- `write` {"path":"requests/backend-lead/SHARE.md@1","content":"온라인 셀러 정산 대사 SaaS 모아정산(팀 12명, 유료 셀러 1,400곳, 시드 35억 투자 유치)에서 정산 대사 엔진을 바닥부터 다시 설계할 정규직 백엔드 리드 한 분을 찾고 있습니다. \n\n5명의 엔지니어 팀과 함께 대규모 트랜잭션의 오차 없는 정산 대사 파이프라인을 구축하고 이끌어주실 시니어 분을 모시고자 합니다. 연봉은 1억~1억 3천만 원 선에서 협의 가능하며, 도메인 도전과 시스템 재설계에 관심 있는 분과 편하게 티타임부터 나눠보고 싶어 하십니다."}
  - 결과: requests/backend-lead/SHARE.md replaced · revision 2. Anyone who opens it from here on reads it as it stands now, and so does everyone asked from now on. In your reply, this line on its own shows it to them: [[career_ui:{"type":"share","request":"requests/backend-lead/"}]]
</details>


---

모델 비용 합계 $0.16, 실행 중 오류 0건.
