# Career 프롬프트

## 폴더 구성

| 위치 | 내용 |
| --- | --- |
| [harper.md](./harper.md) | **Harper 기본 지침 정본.** 채팅·메일·음성·백그라운드의 모든 Harper 호출 맨 앞에 `harper` 블록으로 들어간다. 치환값은 `{output_language}` 하나다. 프롬프트를 고칠 때는 이 파일을 고친다. |
| [mainPrompts.ts](./mainPrompts.ts) | `.md`를 import해 치환만 한다. `buildHarperPrompt`는 harper.md를, `buildCareerMainPrompt`는 legacy main.md를 읽는다. 본문은 두지 않는다. |
| [../skills/](../skills/) | 일의 종류마다 일하는 방법을 담은 skill 폴더(Agent Skills 형식). 아래 [Harper 런타임](#harper-런타임) 절에 쓰는 방식이 있다. |
| [main.md](./main.md) | legacy 런타임의 main prompt(`career_main`). 메인 채팅·이메일·정기 실행에 들어간다. |
| [internal-opportunities.md](./internal-opportunities.md) | main.md의 `{internal_opportunities}` 자리에 들어가는 Harper 연결 기회 문단. legacy 온보딩·음성 지침([rawPrompts.ts](./rawPrompts.ts))도 같은 문장을 쓴다. |
| [textChatDisplay.ts](./textChatDisplay.ts) | 텍스트 채팅의 화면 표시 계약(`career_chat_display`). 화면 이름을 번역 사전에서 읽어 TS로 둔다. |
| [experiments/](./experiments/) | 운영에서 쓰지 않는 비교·실험용 프롬프트. dev 대화 버전 ‘friendly’의 말투 문단과 [끝맺음 평가](../../../../scripts/evalCareerReplyContinuation.ts)의 `light` 변형이 있다. |
| [snapshots/](./snapshots/) | 날짜별로 저장한 지침. [2026-11-30](./snapshots/2026-11-30/README.md)은 대화 중 추천을 빠르게 바꾸기 전의 Harper 지침 전체이고, dev controls '추천 방식 → 꼼꼼하게'가 그중 추천 부분을 읽는다. [2026-12-01](./snapshots/2026-12-01/README.md)은 추천을 두세 단계로 줄이기 전의 추천 지침이고, '추천 방식 → 중간'이 읽는다. |
| [archive/](./archive/) | 어디서도 쓰지 않는 옛 프롬프트와 옛 구조 설명. 코드가 읽지 않으며 참고로만 둔다. |

`.md` 프롬프트는 텍스트로 import한다. Next 빌드는 [next.config.mjs](../../../../next.config.mjs)의 규칙으로, tsx 테스트·평가 스크립트는 [registerMarkdownText.ts](../../llm/registerMarkdownText.ts)로 읽는다. `.md`를 import하는 파일은 그 앞에 `import "@/lib/llm/registerMarkdownText";`를 둔다.

## Harper 런타임

2026-11-24 `claude/harper-redesign` 브랜치의 로컬 구현이다. 배포하지 않았다. 설계는 [구현 계획](../../../../docs/harper-redesign/implementation-plan-ko.md)에 있다.

`CAREER_AGENT_RUNTIME`이 런타임을 고른다. 값이 없으면 Harper 런타임이고, `legacy`로 두면 한 release 동안 옛 경로로 돌아간다([harper/runtime.ts](../harper/runtime.ts)의 `isHarperRuntime`). 옛 경로는 맨 아래 [legacy 런타임의 입력](#legacy-런타임의-입력) 절에 있다.

Harper 런타임에서는 채널과 실행의 종류가 달라도 모든 호출이 같은 블록으로 시작한다. 블록 순서는 [harper/input.ts](../harper/input.ts)가, 캐시 경계는 [promptCaching.ts](./promptCaching.ts)가 정한다. 답장하는 동안 블록과 도구 목록은 바뀌지 않는다.

| 블록 | 내용 | 만드는 곳 |
| --- | --- | --- |
| `harper` | harper.md. 언어와 대화 버전이 같으면 누구에게나 같은 글이다. | `buildHarperPrompt` |
| `skills_index` | skill마다 이름과 쓰는 때 한 줄. 누구에게나 같은 글이다. | `renderSkillsIndex`([skills/](../skills/)) |
| `event_channel` | 채널의 표시 방식 | [events/](../events/) |
| `workspace` | 작업 공간 핵심 파일과 색인 | [workspace/](../workspace/) |
| `event` | 무엇이 깨웠는지, 관련 사실, 현재 시각 | [events/](../events/) |
| `work_bundle` | 런타임이 일의 종류를 알 때 함께 넣는 재료와 skill 본문 | `buildWorkBundle`, `renderSkillBodies` |
| `reply_check` | 답하기 전 확인. 사건·재료와 함께 그 답장을 시작한 메시지 바로 뒤에 한 번 붙는다(2026-12-05. 그전에는 호출마다 마지막 도구 결과 뒤에 붙었다). | `renderReplyCheck`([events/](../events/)) |
| `first_questions` | 가입 뒤 웹 채팅에서 사용자 메시지가 1~4개이고 답을 기다리는 사건인 동안만, 대화 맨 끝(마지막 도구 결과 뒤)에 붙는 "찾기 전에 묻기" 블록(2026-12-01 사용자 지시). | [first-questions.md](./first-questions.md), `asksBeforeFirstSearch` |

### skills

일하는 방법은 skill마다 폴더 하나에 둔다. `SKILL.md` frontmatter의 `name`과 `description`은 색인에 들어가고, 긴 자료는 `references/`에 둔다. [skills/registry.ts](../skills/registry.ts)가 이 파일들을 텍스트로 import해 읽는다. 참고 파일을 새로 두면 import와 `SOURCES` 항목도 함께 더한다. 빠뜨리면 `registry.test.ts`가 잡는다.

- 색인은 늘 들어간다. 본문은 Harper가 필요할 때 작업 공간의 `skills/<name>/SKILL.md`에서 읽는다.
- 런타임이 일의 종류를 알면 본문을 처음부터 넣는다(`skillsForEvent`). 사건의 scenario와 그 턴에 실린 사실의 키로 [redesign.json](../../ops/careerLlmMap/redesign.json)의 skill 열(`scenarios[].skills`, `extras[].skill`, `aux[].skill`)을 찾는다. 코드 표는 [skills/preload.ts](../skills/preload.ts)에 있고, 두 표가 같은지는 `preload.test.ts`가 확인한다.
- `first-conversation`은 이때도 들어간다. 아직 Harper에게 말한 적 없는 사람에게 연락할 때(통화 제외), 웹 채팅에서 사용자 메시지가 6개 이하일 때, 오랜만에 다시 들어왔을 때(`return`), 가입 양식을 마치지 않았을 때다.
- "Getting to know a new user" 블록은 한 글자도 바꾸지 않고 `first-conversation`으로 옮겼다. 원문과 같은지는 `first-conversation.test.ts`가 확인한다.

### legacy로 남은 것

legacy 런타임이 쓰는 파일은 정리 단계까지 그대로 둔다. main.md와 internal-opportunities.md, [rawPrompts.ts](./rawPrompts.ts)의 `chat_core`와 채널별 응답 지침, [conversationPlan.ts](./conversationPlan.ts)의 legacy 조립, [handbooks/](../handbooks/), capability 목록과 도구를 고르는 LLM이 여기에 해당한다. 정리 단계에서 main.md와 internal-opportunities.md는 `archive/`로 옮기고, 나머지는 지운다.

## 개발용 프롬프트 교체

[promptExperiment.server.ts](./promptExperiment.server.ts), [promptExperiment.ts](./promptExperiment.ts)는 production이 아닌 환경에서 허용된 요청의 `v1/v2/v3` 파일을 읽는다. `.local/healingpaper-input-audit/06-prompts-only*.txt`의 section으로 기본 지침·capability 설명·handbook 본문을 교체하거나 지울 수 있다. 기본 프롬프트를 바꾸는 section은 Harper 런타임에서 `harper`, legacy 런타임에서 `career_main`이다.

- 지금 있는 파일은 모두 harper.md보다 먼저 만들어 `harper` section이 없다. 이런 파일은 harper.md를 바꾸지 않는다. 빈 `harper` section은 그 블록을 지운다.
- legacy에서는 기존 실험 파일과 저장된 snapshot의 세 section(`chat_core`, `default_conversation_guidance`, `autonomous_career_work`)을 호환을 위해 읽을 때만 이어 붙인다.

override를 고른 개발 요청에서는 원문과 실제 입력이 다를 수 있다. production에서는 이 파일 override를 적용하지 않는다.

기존 전체 경로/이전 구조 설명은 [archive/conditional-prompts.md](./archive/conditional-prompts.md)에 보존되어 있다.

## legacy 런타임의 입력

`CAREER_AGENT_RUNTIME=legacy`일 때의 입력이다. 아래 절들은 Harper 런타임 전에 쓴 설명을 그대로 두었다.

### 일반 채팅의 추가 입력

2026-10-31 로컬 구현 기준이다. 배포 여부를 뜻하지 않는다. 온보딩, 음성 통화와 그 종료/완료 메시지는 이 문서의 범위에서 제외한다.

일반 `/career` 텍스트 대화의 기본 지침은 [main.md](./main.md)이고, [mainPrompts.ts](./mainPrompts.ts)의 `buildCareerMainPrompt`가 읽는다. [conversationPlan.ts](./conversationPlan.ts)는 이를 `career_main` 블록 하나로 넣고 사용자와 실행 상태를 별도 context로 조립한다. 치환값은 대화 언어, Jobs 탭 이름, Harper 연결 기회 문단뿐이다. 온보딩/통화/백그라운드의 기본 지침은 `rawPrompts.ts`에서 별도로 관리한다. 언어 설정 도구의 저장 범위는 `talentOnboarding/languageSettingTool.ts`의 도구 설명이 소유하며, 도구 유무에 따른 시스템 프롬프트 분기는 없다.

실제 입력은 `career_main`만으로 끝나지 않는다. 아래의 호출 목적, 원본 사실, 도구 정의, 필요한 handbook, 실행 결과와 이력이 함께 들어간다. **조건부 지침을 모두 없앤 것은 아니다.** 특히 선택한 카드, 업로드, 회사 연락 context와 도구 결과에 남은 지침은 아래에 별도로 표시한다.

이번 정리에서 일반 채팅의 다음 추가 지침을 없앴다.

- opportunities capability 활성 여부에 따라 일반/기회 대화 지침을 교체하는 분기.
- 도구 목록별 `tool_policy` 조립과 도구 실행 뒤 같은 정책을 재삽입하는 경로.
- 이력서 유무, 초기 검색 대기 여부, fit-hold 질문에 따른 optional 질문·우선순위 지침.
- coaching capability/활동 상태에 따른 응답 프롬프트. 현재 활동 snapshot은 사실로 제공한다.
- Gmail 연결 상태, `/jobs` 유입 기회, 검색 진행 상태, 추천 중지·외부 추천 설정·프로필 공개 상태에 섞여 있던 일반 대화 지침. 해당 상태/식별자는 context로 제공한다.
- 비동기 작업 재개 때 추가하던 일반 후속 실행 지침. 공통 실행 원칙은 기본 프롬프트에 있고 `resumed_work`에는 재개 대상 사실을 제공한다.

### 특정 사건으로 LLM을 호출할 때

이 경로들은 `runtimeInstruction`/`proactiveContext`에 실제 호출 목적과 사건을 넣는다. 사건별 지침은 기본 프롬프트에 합치지 않았다.

| 조건 | 추가 입력과 정본 |
| --- | --- |
| 외부/내부 추천 피드백, Intro 수락·거절, 피드백 목록 소진 | 반응 메모가 대화 inbox에 들어가 입력이 모두 반응인 턴이면 [opportunityFeedbackTurn.ts](../opportunityFeedbackTurn.ts)의 `opportunityFeedbackTurnOptions` → [cases/lifecyclePrompts.ts](./cases/lifecyclePrompts.ts)의 `buildCareerOpportunityFeedbackFollowUpTurnInstruction` + [opportunityFeedbackEvent.ts](../opportunityFeedbackEvent.ts)의 저장된 결정·이유·추천/Role·전달 사실. internal/external은 사건 출처이며 다른 기본 프롬프트를 선택하지 않는다. |
| 세션 시작 / re-engagement | [session/route.ts](../../../app/api/talent/session/route.ts), [session/reengagement/route.ts](../../../app/api/talent/session/reengagement/route.ts) → `buildCareerSessionStartTurnInstruction`. 최근 접속·대화·re-engagement 이력, pending action과 전용 액션 마커/무응답 계약을 넣는다. 재방문 인사와 지금 도움이 되는 행동을 이어가는 목적을 전달한다. 온보딩 이후에는 `reengagementOpportunities.ts`의 상위 미추천 후보 10개·검색 실행 시점/상태·매칭 기준/목록 revision을 추가하고, `opportunities`와 `opportunity_search`를 첫 호출부터 제공한다. 기존 결과의 재사용·추가 검색·추천 개수는 원본 LLM이 판단한다. |
| `conversationMode=match_quality` 또는 `career_check_in`으로 명시적으로 시작 | [conversationPlan.ts](./conversationPlan.ts)의 `call_mode_instruction` → [conversationStarters.ts](./conversationStarters.ts)의 starter `turnInstruction`. 블록 이름과 달리 텍스트 요청에서도 이 mode가 지정되면 해당 시작 목적을 추가한다. |
| 회사 팔로우 직후 | [companyFollowUpReply.ts](../companyFollowUpReply.ts)의 `buildCompanyFollowUpInstruction`. 팔로우한 회사 사실과 후속 메시지 지침을 넣는다. 1–2문장, 질문 억제 등의 기존 작성 지침도 유지되어 있다. |
| Gmail 읽기 연결 완료 | [background/prompt.ts](../background/prompt.ts)의 `gmail_connected` 사건을 원래 대화에 전달한다. Career LLM이 기존 맥락과 연결된 메일에서 확인할 내용, 다음 실행을 위해 남길 개인 기록을 판단한다. |
| 예약 작업, source 변화, 평가 완료, 회사 후속 연락 의무 등 background invocation | [background/prompt.ts](../background/prompt.ts)의 `renderCareerBackgroundInvocation`. 위임 목적·source/ref/revision·평가/오류·후속 연락 사실을 넣고, 별도 background 실행·이메일 전달 계약을 적용한다. [background/server.ts](../background/server.ts)는 최근 실제 발송 이력도 제공한다. 일반 foreground 채팅과 별도 호출이다. background 실행은 selector 없이 고정 묶음으로 시작한다. 정기 실행(`isScheduledCareerRun`)은 여기에 `opportunities`와 `opportunity_search`를 더해 저장된 검색, 후보, 역할 읽기, 게시 도구를 첫 호출부터 쓴다([scheduledModel.ts](../background/scheduledModel.ts)의 `careerBackgroundPreload`, 2026-11-24 로컬). 정기 확인 예약, 매칭을 이어 가는 예약, 공개 자료 변화처럼 탐색을 잇는 정기 실행(`isCareerDiscoveryRun`)은 재방문처럼 그 매칭에서 아직 추천하지 않은 상위 후보 10개와 검색 상태를 함께 받는다. |

[chatTurn.ts](../chatTurn.ts)는 사용자 텍스트 없이 proactive context만 있는 호출에서도 실제 대화 이력을 유지한다. 재접속 호출은 과거 이력 뒤에 실제 앱 사건을 명시한 provider `user` 메시지를 붙여 새 턴을 연다. 이는 사용자 발화나 새로운 동의가 아니며 대화 DB에 저장하지 않는다. 재접속 지침은 이 사건 입력에 한 번만 넣고, 준비된 추천 사실은 runtime context에 둔다. 다른 proactive 호출은 기존 runtime context를 사용한다. 큐/비동기 재개는 원래 호출의 context와 reply 식별자를 보존한다.

`includePostOnboardingConversationGuide=true`를 명시한 온보딩 완료 handoff에는 [postOnboardingGuide.ts](./postOnboardingGuide.ts)의 guide가 별도로 추가될 수 있다. 이는 완료 handoff 전용 예외이며, 일반 대화에서 자동으로 이어 붙이는 기본 지침이 아니다. 온보딩 산출물이라 상세는 이 문서 범위에서 제외한다.

### 일반 채팅에도 남아 있는 선택·업로드 지침

아래는 별도 proactive 호출만의 지침이 아니다. 보통의 채팅 요청에도 해당 입력이 있을 때 추가된다.

| 조건 | 남아 있는 지침 / 위치 |
| --- | --- |
| composer에서 회사 요청을 선택 | [chat/route.ts](../../../app/api/talent/chat/route.ts)의 `selectedPendingActionRuntimeInstruction`: 최신 발화를 그 request에 연결하고, 명확한 응답/거절은 담당 도구로 처리하도록 지시한다. |
| composer에서 internal-fit 질문을 선택 | 같은 분기에서 exact fitId의 답으로 해석하고 새 정보 저장/모호함 확인을 지시한다. |
| 미응답 내부 연결 제안을 선택 | 같은 분기에서 exact company/role 맥락으로 답하고, 질문을 수락·거절로 추정하지 않도록 지시한다. |
| coaching 카드의 시작/변경/종료 action 또는 오래된 카드 참조 | 같은 route의 `coachingActivityActionRuntimeInstruction`: exact activity/revision/action을 처리하거나 stale 상태를 안내하도록 지시한다. 기본 대화의 coaching 상태별 프롬프트와는 별개다. |
| 이번 메시지에 문서 첨부 | [documentPromptContext.ts](../../talentOnboarding/documentPromptContext.ts)의 `buildFirstTurnUploadedDocumentContext`: 저장 사실·발췌·다음 offset과 함께 외부 내용의 비신뢰성, 추가 읽기, 잘못된 종류 수정, 제3자 일회성 문서 삭제/확인 지침이 들어간다. |
| 회사 연락 맥락/선택된 회사 요청이 존재 | [companyTalentRequests/server.ts](../../companyTalentRequests/server.ts)의 connection index, [presentation.ts](../../companyTalentRequests/presentation.ts)의 `serializeTalentPendingRequest`, ops 연락일 때 [opsContactContract.ts](../../companyTalentRequests/opsContactContract.ts). 정확한 연결·공유 동의·연락 도구·상태 해석/응답 관련 지침이 남아 있다. |

### 사용자·실행 사실에 따라 달라지는 context

다음은 기본 지침을 바꾸기 위한 분기가 아니라 필요한 원본 사실을 전달하는 경로다. 일부 projection에는 읽기 도구를 찾는 안내나 출처 해석 문구가 있다.

- [conversationPlan.ts](./conversationPlan.ts), [conversationSections.ts](./conversationSections.ts): 언어 설정, 현재 시간/시간대, 프로필·이력서 존재, 최근 추천, Brief/Memory, 최근 활동, 추천 진행 상태, 피드백 context, coaching snapshot, active fit-hold 질문, Gmail 상태, `/jobs` 유입 기회.
- [agentTurnRuntime.server.ts](../agentTurnRuntime.server.ts): matching·예약/팔로우·프로필·열린 브라우저·저장된 form의 현재 index. 전체 자료를 읽는 도구 안내도 포함한다. 미완료 작업 이후 사용자 메시지가 있으면 최신 변경/취소를 읽으라는 안내와 그 원문을 추가한다.
- [opportunityFeedbackNote.ts](../opportunityFeedbackNote.ts): 버튼 피드백, 업로드, browser/form action을 실제 사용자 자유 발화와 구분해 이력에 투영한다. browser/form 상태를 읽는 도구 안내도 있다. [turnCancellation.ts](../turnCancellation.ts)는 사용자가 중지했다는 실행 사실을 제공한다.
- [capabilities/runtime.ts](../capabilities/runtime.ts): 비동기 dependency 이후 재개하면 `resumed_work`에 대상 종류/ID를 제공한다. 저장 transcript의 과거 실행 결과와 현재 context를 함께 읽는다.
- [chatTurn.ts](../chatTurn.ts), [chat/route.ts](../../../app/api/talent/chat/route.ts): 최근 메시지, 이전 요약, 선택된 기회/자료와 현재 업로드가 입력에 포함된다. 원본 대화 이력은 기본 프롬프트가 아니다. 재접속에서는 `proactiveContext`의 실제 접속 사건을 마지막 provider 입력에 표시하며 사용자 원문으로 저장하지 않는다. 실제 비동기 재개 사실은 `resumed_work`와 저장된 실행 이력에 남는다.

### 도구와 handbook의 동적 로딩

이 부분은 유지되어 있다. 따라서 **상황에 따라 추가되는 설명이 트리거 프롬프트뿐인 구조는 아직 아니다.**

| 조건 | 실제로 추가/변경되는 입력 |
| --- | --- |
| 현재 권한·연결·모드에서 사용 가능한 도구가 달라짐 | [capabilities/resolver.ts](../capabilities/resolver.ts), [registry.ts](../capabilities/registry.ts), [catalog.ts](../capabilities/catalog.ts)가 capability catalog와 현재 API 도구 schema/description을 결정한다. `full`/`progressive` 설정과 연결 철회도 영향을 준다. 기본 대화 지침은 교체하지 않는다. |
| preload selector가 필요한 기능/guide를 선택 | [capabilities/server.ts](../capabilities/server.ts) → [decisions.ts](../capabilities/decisions.ts). 최근 대화·현재 참조·이전 실행을 보는 별도 selector가 capability와 handbook을 미리 로드할 수 있다. 원본 agent도 loader로 추가할 수 있다. |
| 원본 agent가 `load_career_capabilities` 호출 | 다음 completion부터 해당 도구 schema/description이 제공된다. 로딩은 외부 실행이나 사용자 동의가 아니다. |
| selector 또는 원본 agent가 `load_handbook`으로 guide 로드 / 이전 guide 유효기간이 남음 | [handbooks/registry.ts](../handbooks/registry.ts), [runtime.ts](../handbooks/runtime.ts): `resume`, `application`, `opportunity_search`, `proactive_career` 본문이 추가된다. 제공된 guide는 첫 답변을 포함해 전달된 답변 3회 동안 유지된다. loader가 제공될 때 handbook catalog도 추가된다. |

도구의 효과·입력·권한·revision·동의·이어가기 계약은 해당 도구 정의와 handbook에 남는다. 개별 도구 이름에 따라 일반 대화용 정책을 다시 만드는 `tool_policy`는 `career_main` 경로에 추가하지 않는다.

### 도구 결과와 provider 후속 호출에 남은 지침

- [talentOnboarding/tools.ts](../../talentOnboarding/tools.ts) 등의 executor는 일부 결과에 `assistantInstruction`을 반환한다. 일반 경로에서 확인되는 것은 Gmail 접근 실패, 추천 조회의 상태/내부 연결 안내, 회사 연결 조회, 회사 연락의 전달/미전달/내용 불일치, 내부 Role 조회, 추천 피드백의 보관/수락 가능 여부·보관 완료·실패/불완전 상태, 설정 변경, Brief/Memory 읽기·쓰기, coaching 상태/충돌 결과 등이다. 결과가 달라지면 이 지침도 달라진다.
- 원본 위치: `tools.ts`의 피드백 처리·`read_recommended_opportunities`·`read_company_connections`·`contact_company`·`update_setting`·`read_talent_context`·`write_talent_context`·`manage_career_coaching_activity`, [internalRoleSearch.ts](../internalRoleSearch.ts), [integrations/gmail.ts](../../integrations/gmail.ts). 공통 `TALENT_TOOL_COMMON_ASSISTANT_INSTRUCTION`은 현재 executor에서 자동 추가하지 않는다. 폐기된 priority-review/reconsideration/simulation 도구의 문구가 파일에 남아 있다는 이유만으로 일반 allowlist의 활성 경로에 포함하지 않는다.
- [relayContract.ts](../../companyTalentRequests/relayContract.ts)의 회사 연락 성공 결과는 전달 사실과 회사의 열람·답변·동의·향후 행동이 확인되지 않았다는 경계만 제공한다. 미전달·내용 불일치 결과와 [cases/coachingPrompts.ts](./cases/coachingPrompts.ts)의 `buildCareerCoachingResultInstruction`에는 상태 설명, 짧게 확인하기, 질문하지 않기, 카드 선택 기다리기 등의 **응답 지침이 남아 있다**. 결과가 순수 사실만 제공하는 구조로 전부 정리된 것은 아니다.
- [llm.ts](../llm.ts)의 `buildAssistantInstructionsFromToolResults` / `withToolResultFollowupInstruction`는 반환된 지침을 후속 completion에 전달한다. Anthropic 경로에서는 `Additional tool-result instruction`으로 다시 붙이는 경우도 있다. 기본 공통 도구 결과 후속 문구는 비어 있지만, 제공된 `application_handoff_contract`가 있으면 해당 계약을 추가하는 지원 경로는 남아 있다.
- 같은 파일의 `buildStreamingToolContinuationInstruction`는 후속 호출에 현재 callable 도구 목록 또는 도구가 없으므로 답하라는 지침을 넣는다. 빈 visible text 복구에는 `buildEmptyVisibleTextRecoveryInstruction`를 붙여 다시 호출한다.
- 도구 호출 예산을 쓰는 실행 경로에는 예산 소진 후 추가 도구 없이 답하라는 문구가 있다. [talentOnboarding/llm.ts](../../talentOnboarding/llm.ts)에도 대응 경로가 있다. 일반 `CareerCapabilityRuntime`의 호출/루프 상한은 무한대로 설정되어 있어, 코드에 문구가 존재한다는 사실과 정상 일반 runtime에서 그 분기에 도달한다는 주장은 구분해야 한다.
- 도구 실패는 [toolFailure.ts](../toolFailure.ts)의 실행 결과 projection으로 입력된다. 별도 성공 사실로 바꾸지 않는다.
