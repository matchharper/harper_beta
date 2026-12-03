# Harper skills

Harper가 일의 종류마다 어떻게 일하는지 담은 [Agent Skills](https://agentskills.io) 문서다. 폴더마다 `SKILL.md`가 있고, 긴 자료는 필요할 때만 읽는 `references/`에 둔다. frontmatter의 `description`은 늘 보이는 색인에 들어간다. 본문은 일이 설명과 맞을 때 읽고, 런타임이 일의 종류를 알면 처음부터 넣는다. 설계는 [재설계 문서 6.4](../../../../../research_notes/harper-agent-redesign/README.md)에 있다.

- 상태(2026-11-24, 재설계 브랜치, 미배포): `registry.ts`가 SKILL.md와 references를 읽고, `preload.ts`가 사건마다 처음부터 넣을 skill을 정한다(redesign.json의 표와 `preload.test.ts`로 맞춘다). Harper 런타임에서는 skills 색인이 늘 들어가고, 본문은 일의 종류를 알 때 `work_bundle`에 들어간다. `CAREER_AGENT_RUNTIME=legacy`이면 handbook과 상황별 지침이 그대로 돈다.
- 전제: 재설계의 작업 공간 파일(`USER.md`, `GOAL.md`, `journal/`, `companies/`, `PREFERENCES.md`, `action_items`), 회사 카드, 3일 실행이 받는 입력을 전제로 쓴 문장이 있다. 지금 구조에 먼저 넣으려면 [새 프롬프트 설명](../../../../../research_notes/harper-agent-redesign/main-prompt-notes.md) 3절의 표대로 바꿔 읽거나, 해당 장치를 넣는 날 함께 넣는다.
- 본문은 [harper.md](../prompts/harper.md)와 겹치지 않게 썼다. 도구 이름은 쓰지 않았다.

## Dev controls에서만 쓰는 skill

`target-company-strategy`는 목표 회사에 합류할 방법을 넓게 찾는 실험용 skill이다(2026-11-27, 로컬 구현·미배포). 직접 연락할 사람과 접점, 지원, 공개 작업·연구, 현재 직장에서 쌓을 경험, 선발 준비를 이 사람의 자료와 회사 사실에 맞춰 판단한다. 연구 출처와 적용 한계는 [본문](target-company-strategy/SKILL.md)에 있다.

일반 skills 16개와 달리 색인·파일 목록·검색·읽기에 노출하지 않고 사건별로 자동 로드하지 않는다. Dev controls에서 회사·역할을 적고 **합류 방법 찾기**를 누른 요청만 서버가 권한을 확인한 뒤 본문을 받는다. 선택은 사용자 메시지 payload에 남아 같은 요청을 재개할 때도 유지된다. 실행 중 도착한 버튼 요청은 입력 inbox로 본문을 전달한다. 다음 일반 요청·음성·메일·백그라운드에는 새로 넣지 않는다. 대화에 남은 답변과 이미 저장한 사용자 사실까지 지우는 기능은 아니다. 기존 실행 도구와 발송 권한은 그대로 쓴다.

## skill과 원본

| skill | 쓰는 때 | 옮겨 온 원본 |
| --- | --- | --- |
| `first-conversation` | 처음 연락, 가입 직후 첫 대화들, 오래 쉰 뒤 | 첫 연락 계약과 예시 3개(`prompts/postOnboardingGuide.ts`), "Getting to know a new user" 블록과 초기 Gmail 연결 권유(`prompts/conversationPlan.ts`), Gmail 설명(`prompts/textChatDisplay.ts`), 재방문 지침(`cases/lifecyclePrompts.ts`), 첫 인사·나중에 하기 호출(`cases/kickoffPrompts.ts`, `cases/onboardingDeferPrompts.ts`), 온보딩 진행 지침(`prompts/rawPrompts.ts`), 가입 메일 답장 2종(`email/runtime/onboardingPrompts.json`, `signupPrompt.json`) |
| `opportunity-search` | 기회를 찾을 때 | `opportunity_search` handbook, [좋은 기회 정본](../../../../docs/career-good-opportunity-recommendation-ko.md) 2.2~2.14, 외부 공고 검색 계획과 최종 선택 호출(`externalRecommendationsV2/prompts.ts`), 새 기회를 다 처리한 뒤 지침 |
| `recommendation-writing` | 추천을 설명할 때, 반응이 왔을 때 | 추천 설명 handbook 2개, 추천 반응 뒤 지침(내부·외부), 회사의 소개 요청 사건(`background/companyIntro.ts`), 공고 설명 호출, 11/24 지침(경험·요건 일치에 매달리지 않기). references는 `research_notes/이직 판단 기준과 헤드헌터 제안`의 조사에서 경향만 옮겼다 |
| `company-research` | 회사를 조사할 때 | 회사 조사 글 호출(`companySnapshot.ts`), 사용자가 고른 글 예시(`prompts/companyResearchExample.ts`, references에 원문 그대로), 공용 회사 자료 규칙([harness](../../../../docs/career-agent-harness-ko.md) 4.3) |
| `opportunity-access` | 채용하는 사람에게 닿는 길을 찾을 때 | `opportunity_access` handbook, `application` handbook 첫 문단, 11/23 '합류 방법 찾기' |
| `application` | 지원할 때 | `application` handbook 2개, 브라우저 정책 가운데 판단에 쓰는 부분(`simulation/applicationBrowserServer.ts`, `applicationReviewWriting.ts`), `use_browser` 설명의 실행 계약(구현 계획대로 본문에 둔다), 11/23 지침(여러 지원 한 번에 승인, 필수 칸, 후보 요약 링크, 1:1 메일 모양) |
| `resume` | 이력서와 자료를 쓸 때 | `resume`·`career_evidence` handbook, 이력서 원칙(`prompts/resumePolicy.ts`), 이력서 수정안·지원 초안 호출(`simulation/suggestionWriter.ts`, `draft.ts`), 이력서 형식(`resumes/schema.ts`, 본문의 Format 절) |
| `outreach` | 회사나 사람에게 연락할 때 | 회사 연락 메일 작성 호출의 전달 원칙(`companyTalentRequests/copyPrompt.ts`), 회사 연결 통화의 질문 방식(`buildInternalOpportunityRealtimeInstruction`), 리크루터 연락 조사 |
| `interview` | 면접 준비, 모의면접 | 모의면접 지침(`cases/mockInterviewPrompts.ts`), 도구 정책의 면접 준비 문장 |
| `offer-decision` | 오퍼 비교와 협상 | 원본이 없어 새로 썼다. 근거 없는 수치는 넣지 않았다 |
| `career-coaching` | 상담 | 코칭 지침(`cases/coachingPrompts.ts`), 코칭 통화 지침(`prompts/conversationStarters.ts`), 코칭 주제 목록(`careerCoachingList.ts`, references에 원문 그대로) |
| `inbox-review` | Gmail을 볼 때 | `proactive_career` handbook의 Gmail 부분, Gmail 연결 사건 지침(`background/prompt.ts`), Gmail 설명 |
| `follow-through` | 기다림, 일정, 후속 | `follow_through` handbook, `proactive_career` handbook의 일정·후속 의무, 면접 시간 안내·선택 호출(`meetings/invitationCopy.ts`, `meetings/selection.ts`), 도구 정책의 일정 조율과 진행 상태 읽기, 재설계 6.10의 멈춘 곳 |
| `action-items` | 그 사람에게 할 일을 직접 제안할 때, 재방문, 밤 돌아보기 | 홈 할 일 카드 규칙(`CAREER_ACTION_ITEMS_GUIDE`)과 `manage_action_items` 도구 설명, 재방문 지침(`cases/lifecyclePrompts.ts`)의 할 일 정리 문장, Dots `action-items` skill의 날짜·중복 규칙(2026-11-26) |
| `proactive-contact` | 먼저 연락할지 정할 때 | `proactive_career` handbook의 나머지, 백그라운드 지침(`background/prompt.ts`), 정기 실행 지침(`prompts/scheduledWork.ts`), 재설계 6.5의 3일 실행과 하루 확인 |

## 덜지 않고 옮긴 것

- 첫 연락 계약(11/23, 11/24 보완)과 예시 3개, "Getting to know a new user" 블록은 내용을 줄이지 않고 `first-conversation` 본문에 두었다. "Getting to know a new user"는 제목 줄까지 `conversationPlan.ts`의 문자열과 한 글자도 다르지 않다. 예시는 references로 빼지 않았다. 소유자가 예시를 프롬프트에 두기로 정했고, 첫 대화에는 본문이 처음부터 들어가므로 읽는 턴이 생기지 않게 하려는 것이다. 예시 속 표시 문법(`[[CAREER_CHOICE_BUTTONS]]`, `[[CALL]]`, `[posting](...)`)은 지금 것 그대로다.
- 회사 조사 글 예시는 원문 그대로 references에 두었다. 개인 부분이 경험 일치로 시작하기 때문에, 판단을 정하는 것은 그 뒤의 내용이라는 문장만 덧붙였다.

## 일부러 뺀 것

- **도구 이름과 인자**(`effect_key`, `profile_link`, `session_id`, `upsert_opportunities`의 action, `flexibleTiming` 등): 특정 도구를 해결책으로 내세우지 않는다. 실행 계약은 도구 설명이 가진다.
- **대본과 고정 수량**: 통화 첫마디 예시와 단계 목록(`conversationStarters.ts`의 match_quality·career_check_in), 통화 뒤 1~3문장, 나중에 하기 2~3문장, 추천 메모 1~2문장과 예시 문구, 요약 링크 설명 '두 문장', 모의면접 검색 '첫 검색과 보완 1회', 코칭의 '질문은 최대 하나', 최종 선택의 '회사당 1개'와 목표 개수는 목적만 남기고 뺐다. 모의면접과 통화의 '한 번에 한 질문'은 그 일의 방식이라 남겼다.
- **코칭 활동의 호출 계약**(suggest → start → update → end, 5·10·20분만 허용, revision): 구현 계획에서 코칭 카드는 `message`로 옮긴다. 값과 호출 순서는 그 도구 설명이 맡고, skill에는 카드에서 채널을 고르는 계약과 진행 방식만 남겼다.
- **"공유 회사 자료를 먼저 읽고 웹을 찾는다"**: 'X를 먼저 읽으라'는 지시를 쓰지 않는다. "이미 확인된 것은 다시 조사하지 않는다"로 바꿨다.
- **공고가 아직 열려 있는지 확인하게 하는 문장**: 11/24 지침이다. `application` handbook의 "공식 접수 안내를 확인한다"는 "접수 경로를 찾는다"로 바꿨다.
- **chat_core의 Harper 소개 문단**(연결 시 인터뷰까지 갈 확률이 세 배라는 문장 등): 본체 프롬프트가 다룰 내용이고, 수치의 근거를 확인하지 못했다.
- **정기 실행과 하루 묶음의 구성 설명**(`career_check_in`, 외부 추천을 끄면 멈춤): 재설계에서 바뀌는 실행 세부이고, 사건이 사실로 준다. 추천 설정이 진행 중인 일을 멈추지 않는다는 점만 `proactive-contact`에 남겼다.
- **표시 문법**(카드, 폼 참조, 선택지 블록, 이메일 렌더링): `message` 도구 설명과 채널 표시 지침이 다룬다.
- **온보딩 대화 완료 마커와 온보딩 중 재방문 지침**: 온보딩이 가입 페이지로 바뀌어 더는 쓰지 않는다.
- **가입 메일 답장의 JSON 추출 규칙**(근무 형태 매핑 등): 별도 추출 호출의 출력 계약이다. Harper가 직접 답할 때 필요한 사실만 옮겼다.
- **Behavior Context, 매칭 스냅샷, Brief 행 다루기**: 재설계에서 `USER.md`와 `GOAL.md`로 바뀐다.

## 어느 skill에도 넣지 않은 것

- 홈 할 일 카드 규칙(`CAREER_ACTION_ITEMS_GUIDE`): 재설계 6.1대로 `action_items` 파일 설명으로 간다.
- 프로필·Brief 쓰기 경계(도구 정책의 위치·행 규칙), 업로드한 제3자 문서 처리, 언어 설정의 저장 범위, 팀 전달: 각 도구 설명이 맡는다.
- 브라우저 세션의 조작 방법(list, read, handoff, release, close)과 브라우저 실행기 안쪽 계약(승인 대기 중인 요청, 확인 페이지 보고): 도구 schema와 남는 실행기 모델이 맡는다.
- 11/23 "사용자가 보내는 메시지와 버튼에 '지원'이라는 말을 쓰지 않는다": 회사 카드 버튼 문구에 대한 결정이다. Harper가 쓰는 선택지 버튼에도 적용할지는 정해지지 않아 넣지 않았다.
- 통화 뒤 지침의 "추천 개수 같은 고정 수량을 프로필에 쓰지 않는다": 맞는 skill이 없어 넣지 않았다. 필요하면 `USER.md` 쓰기 규칙에 둔다.
