# Harper 재설계 구현 계획 (`claude/harper-redesign`)

- 웹 worktree: `/Users/gimhojin/Desktop/harper/harper_beta-redesign`, Worker worktree: `/Users/gimhojin/Desktop/harper/harper_worker-redesign`. 원래 checkout(`harper_beta`, `harper_worker`)은 다른 세션이 쓰므로 건드리지 않는다.
- 무엇을 만드는지의 정본: `research_notes/harper-agent-redesign/README.md`(특히 0, 1, 6.1–6.10, 7, 8, 읽기와 맥락 계약, 도구 schema 규칙), `main-prompt-ko.md`, `src/lib/ops/careerLlmMap/redesign.json`(상황별 지침과 별도 호출이 각각 어디로 가는지).
- 운영 DB는 바꾸지 않는다. migration은 파일로만 둔다. migration을 적용하지 않아도 코드가 깨지지 않아야 한다.
- **사용자의 지적과 확인 항목은 참고할 거리다. 그 말에 맞춰 프롬프트·skill에 문장을 덧대거나, 다음 말에 맞춰 되돌리지 않는다.** 목표는 대화 전체와 설계 의도에 따른 이상적인 구현이다. 고칠 때는 입력 전체에서 자리와 부작용을 따진다([LLM 설계](../agent-guidance/llm-engineering.md) 첫 절, 2026-11-25).
- 공용 타입과 진입점 서명은 `src/lib/career/harper/types.ts`와 각 패키지의 `index.ts` stub(P0)에 있다. 서명을 바꿔야 하면 보고에 적는다.

## 0. 먼저 확인한 사실

- 기준선 `node_modules/.bin/tsc --noEmit --incremental false -p tsconfig.json` 오류 0(11/24).
- `src/lib/career/prompts/harper.md`가 있다. 치환값은 `{output_language}` 하나. `## How you talk` 첫 문단이 `experiments/friendly-voice.md` 첫 문장과 달라 지금 `withFriendlyVoice`(mainPrompts.ts:20)를 붙이면 예외가 난다.
- `20261124180000_career_presignup_reservation.sql`은 커밋돼 있다. 새 migration은 그 뒤 번호.
- `src/lib/ops/careerLlmMap/`의 개선안 변경(미커밋 6개 + `redesign.json`)은 보존한다.
- 지금 채팅 도구는 52개, 133,831자. 큰 것: upsert_document 11,553, use_browser 9,597, search_opportunities 8,707(국가 enum 250개), suggest_form 6,065, upsert_company 5,559, upsert_opportunities 5,385, manage_action_items 5,359.
- `@anthropic-ai/sdk` 1.4.0에 `client.beta.messages.create({ betas, context_management })`와 `BetaClearToolUses20250919Edit` 타입이 있다. 스트리밍은 raw fetch(`career/llm.ts:973`).
- `talent_notes.kind`에 DB check는 없지만 `write_career_note_v1`은 생성 때 think/work만 받는다. Memory 행에 embedding이 있고 `match_talent_context_memories`로 찾는다. DB 테스트는 PGlite로 migration SQL을 실행한다(`schedules/testSupport.ts`).

## A. 지금 구조

### A1. 채팅 한 턴
1. 입구 둘: 웹 스트리밍 `app/api/talent/chat/route.ts`(2,431줄), 큐·메일·백그라운드·위임·재방문 `chatTurn.ts`의 `runCareerChatTurn`. 둘 다 `resolveCareerChatTools` → `buildCareerConversationPromptPlan` → `prepareCareerAgentTurn` → `runCareerChatAssistant(Stream)`. 디버그 조립 `debugPrompts.ts`, `realtimeInstructions.ts`.
2. `conversationPlan.ts`: 메인 채팅·정기 실행이면 `career_main`(main.md + internal-opportunities.md), 그 밖(백그라운드, 온보딩, 음성)은 `chat_core`(rawPrompts.ts) + 채널별 응답 지침.
3. `prepareCareerAgentTurn`(agentTurnRuntime.server.ts): claim, checkpoint, inbox. `readCareerAgentResourceContext`가 최근 검색, 선택된 내부 제안, 약속, 매칭·예약·팔로우 색인, note·문서·프로필 색인, 미해결 폼을 runtimeInstruction 뒤에 붙인다. `prepareMatchingWorkContext`의 work note는 `after_conversation` 블록.
4. `createCareerCapabilityTurn`(capabilities/server.ts): Decisions 선택 LLM(`selectCareerPreloads`), coaching 상태, `refreshAfterTool`(도구 뒤 프로필·Brief/Memory·할 일 블록 재조립 → 캐시가 깨진다).
5. `CareerCapabilityRuntime.resolveStep()`: completion마다 core 11 + 로더 2 + 불러온 도구, 프롬프트 재조립, handbook lease, `capability_catalog`, `handbook:*`, `resumed_work`. `career/llm.ts`와 `talentOnboarding/llm.ts`가 이 step 인터페이스(resolveStep, runCompletion, claimCall, recordResult, shouldDeferToolCall, resumedMessages)에 묶여 있다.
6. 화면 저장: `assistantMessageWriter.ts`가 활동 row(`career_turn_activity` workEvents)와 최종 chat row. 도구 앞의 글(`onAssistantMessage`)은 `progress()`로 workEvents에 들어가고 `hooks/career/careerTurnProjection.ts`가 접는다.

### A2. 지금 블록 → 새 자리

| 지금 블록 | 새 자리 |
| --- | --- |
| `visible_actions_guide`, `visible_actions` | `workspace`의 `action_items.md`(열린 것)와 파일 설명 |
| `career_main`, `chat_core`, `core_response_guidance`, `post_onboarding_voice_response_guidance`, `background_execution`, `autonomous_career_work` | `harper` 블록 하나 |
| `career_chat_display`, `scheduled_work`, `email_output_contract`, `voice_call_rules`, `onboarding_rules`(완료 마커 계약) | `event_channel` |
| `capability_catalog`, `handbook_catalog`, `tool_policy`, `handbook:*` | `skills_index`, `work_bundle`의 skill 본문 |
| `profile_context`, `future_matching_insights`, 자원 색인 | `workspace` |
| `post_onboarding_conversation_guide`, `signup_unfinished`, "Getting to know a new user", Gmail 권유 | `first-conversation` 본문(미리 넣기)과 사건의 사실 |
| `dynamic_state`, `call_mode_instruction`, `career_coaching_*`, `gmail_capability`, runtimeInstruction·proactiveContext, `current_time` | `event` |
| 매칭 탐색 요약과 옛 work note(읽기 전용). 그 검색의 목표 `GOAL.md`는 기본 입력에 전문으로(2026-11-27, harness 4.6) | `work_bundle` |

### A3. 백그라운드
- Worker `handoff_career_agent` → `prepare_career_behavior`(Behavior LLM) → web accept → `processCareerBackgroundRun` → `runCareerChatTurn({ backgroundInvocation, proactiveContext })`.
- 정기 실행(`isScheduledCareerRun`): `career_main` + `scheduled_work`, Haiku, `CAREER_SCHEDULED_PRELOAD`, 탐색 실행이면 `readCareerReengagementOpportunities` 후보 10개(회사 정보 없음).
- 그 밖(회사 agent 메시지, follow_changed, reply_unseen, gmail_connected, conversation_completed): `chat_core` + `background_execution` + `CAREER_BACKGROUND_INSTRUCTION`.
- 외부 추천을 끄면 3일 예약이 멈추는 SQL: `ensure_career_check_in`, trigger `sync_career_external_discovery_setting`, `list_career_processing_candidates`, `enqueue_career_processing`, `enqueue_career_schedule_occurrence`. check-in만 있는 실행은 `contactScope='external_recommendations'` → `background/delivery.ts:217`이 메일을 취소한다.
- 팔로우: `career_requested.py` → `complete_career_follow_evaluation` → `career_company_follow_changed` run.
- 메일 답장 `email/runtime/reply.ts`, 음성 생각 모델 `realtimeInstructions.ts` → `buildLiveBackendInstructions`. 둘 다 conversationPlan을 쓴다.

### A4. 별도 호출

| 호출 | 부르는 곳 | 처리 |
| --- | --- | --- |
| preload | chatTurn.ts:555, capabilities/server.ts:207 | 없앤다 |
| kickoff | talentOnboarding/kickoff.ts ← session/route.ts, email-onboarding seed route | first_contact 사건 + first-conversation |
| defer | api/talent/onboarding/defer/route.ts | Harper 턴(defer 사건) |
| extract, extract_voice | `extractAndPersistChatInsights` ← chat route, chatTurn, defer route, phone save/wrapup | 없앤다. Harper가 USER.md에 쓴다 |
| call_note | phone/wrapupCareerCallRequest.server.ts → callNoteGeneration | 없앤다. call_ended 사건 |
| company_identity | profileIngestionCompanyResolution.ts → GLM judge | 없앤다. 확정 매칭만, 모호하면 연결하지 않는다 |
| mock | cases/mockInterviewPrompts(음성) | interview skill + voice 사건 |
| email_first, email_signup, email_extract | email/runtime/onboarding.ts | Harper 메일 턴(first_contact) |
| contact_draft | companyTalentRequests/copy.ts | outreach skill + contact_company |
| meeting_invite, meeting_select | meetings/invitationServer.ts | Harper 백그라운드 턴 + follow-through + send_as_user |
| application_suggest, application_draft | simulation/suggestionWriter.ts, draft.ts ← simulation/server.ts | resume·application skill |
| worker_plan, external_plan, summary, rank | externalRecommendationsV2/engine.ts ← daily.ts, /api/internal/external-recommendations, Worker new_harper_agent_v2 | 3일 Harper 실행으로 |
| company_research | companySnapshot.ts ← companyData.refreshCompanySummary(응답 중 동기) | company-research skill, 배경 카드 채우기(fill.ts) |
| behavior, behavior_update | Worker behavior_context.py ← career_agent, career_requested, worker_evaluations | Career 쪽은 없앤다. 회사 측 갱신은 회사 측 경로로 |
| 남기는 것: profile_ingest·merge, voice_front, external_reply, salary, job_extract, browser 3종, summary, external_score, internal_screen·score | 지금 자리 | 평가 3종의 사용자 맥락만 작업 공간에서 |

## B. 모듈 설계

### B1. 공용 계약 `src/lib/career/harper/types.ts` (P0)
`HarperChannel`, `HarperRunKind`(read cap 25,000/10,000), `HarperEventKind`, `HarperWorkTarget`, `HarperEvent`, `HarperBlockKey`, `HarperBlock`, `HarperCheckpointState`, `OffloadEntry`. 파일을 보라.

### B2. 작업 공간 `src/lib/career/workspace/` (P2) — 모든 파일은 기존 테이블 위의 view, 새 테이블 없음

| 경로 | 원천 | 쓰기 |
| --- | --- | --- |
| `USER.md` | `talent_contexts` brief 행 `[b<ref>]` + 회사에 연결되지 않은 memory 행 `[m<ref>]` | 행 단위 edit·append·remove. 기존 `write_talent_context` 실행 경로(키 충돌, 회사 연결, 출처, embedding) |
| `HARPER.md`, `PREFERENCES.md` | `talent_notes` kind `harper`·`preferences`, 사용자당 1행 | 테이블 직접 insert/update(revision CAS). RPC를 거치지 않아 migration이 필요 없다 |
| `goals/<slug>--<id8>/GOAL.md` | `talent_notes` kind think | 통째(`path@rev`), edit |
| `goals/<g>/search.md`, `candidates.md` | think note의 `matching_id` → 고정 조건 + `readPoolSummary`, 후보 + 회사 카드 | 읽기만 |
| `searches/<slug>--<id8>/…` | 목표 note가 없는 매칭 | 읽기만 |
| `notes/<slug>--<id8>.md` | `talent_notes` kind work | 읽기만(2026-11-27). 한 일은 서버 기록과 일지가 남긴다(harness 4.6) |
| `companies/<slug>--<ws8>.md` | 그 회사에 연결한 memory 행 + 그 회사 note 경로 줄 | 행 단위. append하면 그 회사에 연결된 memory 행 |
| `action_items.md` | `career_action_items`(열린 것) | 행 단위 → 기존 할 일 실행기(2026-11-26, [harness](../career-agent-harness-ko.md) 4.8) |
| `home.md` | content suggestions | 행 단위 → 기존 executor |
| `appointments.md` | talent schedules | 행 단위 → `upsert_talent_schedules` executor |
| `schedules/`, `follows.md`, `forms/` | `talent_agent_schedules`, follow, 폼 | 읽기만 |
| `records/recommendations/`, `records/applications/`, `records/messages/<company>/`, `records/activity/` | 추천·반응, 단계와 actor, agent 대화, 검색·실행 영수증 | 읽기만. 항목마다 파일 하나, 최신부터 |
| `profile.md`, `profiles/<title>--<id8>`, `documents/<name>--<id8>` | `buildTalentProfileContext`, `talent_profiles`(기본 프로필과 역할별 사본, ID·revision을 머리줄에), `talent_documents`(지금 색인 형식) | 읽기만 |
| `shared/companies/<slug>--<ws8>/card.md`, `summary.md`, `<label>.md` | `company_datas` + `renderCompanyCards`(P5) | 읽기만 |
| `mail/`(search), `mail/<threadId>`, `calendar/<from>..<to>` | `executeConnectedGmailSearch`, `executeReadCalendar` | 읽기만. 출처 gmail을 서버가 단다 |
| `skills/<name>/SKILL.md`, `skills/<name>/references/*`, `docs/product.md` | 저장소 파일. product.md는 `buildCareerUiVocabulary` | 읽기만 |
| `tool-results/<callId>.txt` | 이번 실행의 큰 결과(B8) | 읽기만 |

읽기와 맥락 계약(`workspace/readContract.ts`): `READ_CAP_TOKENS = { chat: 25_000, background: 10_000 }`, `LIST_PAGE = 50`, `SEARCH_DEFAULT = 10`, `SEARCH_MAX = 50`, `EXCERPT_CHARS = 500`. 토큰은 js-tiktoken o200k(`modelInputFit.ts`의 계산기를 export해 쓴다).
- 폴더: 최근 수정순 50개, 깊이 2. 경로, 종류, 토큰 수, 수정 시각, 설명 한 줄. 넘치면 전체 수와 cursor.
- 파일: 줄 번호. 상한 안이면 전문. 넘치면 첫 창 + 머리말 한 줄(`lines 1–180 of 640 · 9,800 of 31,200 tokens · next offset 181`). 긴 줄은 렌더할 때 접는다.
- records는 최신부터. PDF는 추출본에 `\f`가 있을 때만 쪽 단위.
- search: 결과는 위치(path, 줄 범위, 날짜, 500자 안팎 발췌). 낱말 일치는 adapter의 ilike, 의미 일치는 Memory embedding. 날짜가 붙은 기록은 오래될수록 순위를 낮추고, 사용자가 확인한 사실은 낮추지 않는다. 줄 번호는 read와 같은 렌더러.
- edit: `old`가 정확히 한 번 맞아야 한다(0번·여러 번이면 실패하고 횟수를 돌려준다). `old: ""`는 끝에 덧붙인다. `new: ""`는 지운다. 행 파일에서 한 행의 내용을 다 지우면 그 행이 삭제된다. USER.md에 `[brief]`로 시작하는 append는 Brief 행.
- write: 통째로 바꾸려면 `path@rev`가 이 답장에서 끝까지 읽은 최신 revision(read ledger). 행 파일은 거부.
- 출처: 메일이나 웹을 읽은 뒤 USER.md·companies/에 쓴 행에는 gmail/web 출처가 붙는다. 확인 전까지 기본 입력에는 넣지 않고 개수만 사실로.

기본 입력(`workspace/core.ts`): 전문(USER.md: Brief 전부 + Memory 중요도·최근순, HARPER.md, PREFERENCES.md, 가장 최근에 고친 GOAL.md, 열린 action_items), 색인(notes 10, companies 10, documents 지금 형식, records 한 줄씩, 예약·팔로우·약속 요약, 미해결 폼). 시작 예산 `CORE_BUDGET = { user: 6_000, harper: 2_000, preferences: 2_000, goal: 3_000 }` tokens, 넘으면 사실 머리말. **답장 중에는 고정**(쓰기 결과는 도구 결과로만, 다음 턴에 다시 읽음 → `refreshAfterTool` 블록 갱신 없앰).

### B3. Skills `src/lib/career/skills/` (P1)
`SKILL_NAMES`(14), `parseSkillMarkdown`, `listSkills`, `findSkill`, `renderSkillsIndex`, `renderSkillBodies`, `skillsForEvent`(redesign.json의 skills 표를 코드로, `preload.test.ts`가 일치 확인). first-conversation 미리 넣기: 첫 연락(음성 아님, `userChatTurnCount === 0`), 초기 대화(메인 채팅이고 사용자 메시지 6개 이하, `EARLY_USER_MESSAGE_COUNT`), return, 가입 양식 미완료. **"Getting to know a new user" 문단은 한 글자도 바꾸지 않고 옮긴다**(conversationPlan.ts:566, `first-conversation.test.ts`로 확인). 본문은 별도 agent가 `skills/<name>/SKILL.md`로 쓰고 있다.

### B4. 사건 `src/lib/career/events/` (P3)
`renderChannelRules`, `renderEvent`, 빌더들(채팅 메시지, 버튼, 폼 답, 추천 반응, 재방문, 첫 연락, 통화 종료, 음성 턴, 메일 답장, 백그라운드 실행, 위임). 렌더: `event_channel`(채널마다 고정, 캐시 가능, breakpoint)과 `event`(`What woke you:` 한 줄, `Facts:` 줄들, `References:`, 맨 끝 `Now: 2026-11-24 21:05 (Asia/Seoul)`). lifecyclePrompts·coachingPrompts·conversationStarters의 turnInstruction·postOnboardingGuide의 가입 미완료 문장·background/prompt.ts·companyIntro.ts·work/store.readWorkContext의 지시는 사실 줄로만 남긴다. **3일 실행은 예약 행의 instruction과 상관없이 "Harper's default periodic run, every N days, not something the person asked for"를 사실로 넣는다**(migration 전에도 열린 위임).

### B5. 입력 조립 `src/lib/career/harper/` (I)
`prepareHarperInput`, `orderHarperBlocks`(harper, skills_index, event_channel ‖ workspace ‖ event, work_bundle), `buildWorkBundle`. 캐시: `promptCaching.ts`의 breakpoint를 `event_channel`과 `workspace` 끝에 둔다(도구 블록까지 3개). 채널 규칙은 사람과 상관없이 채널마다 같으므로 작업 공간 앞에 두어, 모든 사용자가 함께 쓰는 앞부분을 늘리고 경계를 하나 줄였다. `event`와 `work_bundle`은 답장마다 바뀌어 `placement: "after_conversation"`을 단다(명시 캐시를 쓰는 OpenAI 경로는 대화 뒤로 보낸다). runtime: `harper/runtime.ts`의 `HarperRuntime`이 `CareerCapabilityRuntime`을 이어받는다. `resolveStep()`은 미리 만든 blocks·tools, `load`·`isInternalTool`은 no-op, checkpoint에 `harper: HarperCheckpointState`. facade: `buildCareerConversationPromptPlan(args & { harper })`가 Harper 블록을 그대로 돌려준다. 되돌리는 장치: `CAREER_AGENT_RUNTIME=legacy`(기본은 harper, 한 release).

### B6. 고정 도구 `src/lib/career/harper/tools/` (P4)
기존 executor를 감싸고 model 쪽 schema만 새로 쓴다(기존 정의는 둔다, 음성 앞단·legacy가 쓴다). `resolveHarperTools`, `executeHarperTool`(모르는 이름은 `executeTalentTool`로), `TOOL_NAME_ALIASES`.

| 도구 | 대신하는 것 | 예산(자) |
| --- | --- | --- |
| `read`, `write`, `edit`, `search` | read/write_talent_context, read_notes, upsert_note, read_recommended_opportunities, read_talent_activity_events, read_agent_messages, read_company_connections, read_profile, list_profiles, read_document, list_documents, read/list_schedules, read/upsert_talent_schedules, manage_content_suggestions, search_connected_gmail, read_calendar, list/read_matching, read_career_coaching_list | 1,300·700·900·900 |
| `web_search`, `open_url` | 같다(schema만 줄임) | 900·900 |
| `browser` | use_browser(실행 계약 본문은 application skill로) | 2,600 |
| `message` `{to:"user"\|"harper_team", channel?, subject?, body, form_title?, form_items?[], related?, coaching_topic?, coaching_minutes?}` | contact_user, deliver_career_email, suggest_form, contact_harper_team, manage_career_coaching_activity(카드) | 2,300 |
| `contact_company` `{to, body, materials?[]}` | contact_company, assign_to_role | 1,600 |
| `send_as_user` `{kind:"email"\|"calendar", …}` | write_email, write_calendar | 2,000 |
| `schedule` `{id?: "id@rev", when?, every_days?, instruction?, status?, targets?[]}` | upsert_schedule | 1,200 |
| `delegate` `{task, expected_result?, constraints?, replaces?}` | manage_work(독립 실행) | 700 |
| `upsert_plan` | 같다 | 900 |
| `get_role_context` `{roles: string[]}` | get_role_context, get_internal_roles, postingUrl 조회 | 1,000 |
| `search_opportunities` | 평평하게: `goal`, `titles[]`, `keywords[]`, `countries: string[]`, `about`, `like[]`, `named[]` | 2,800 |
| `upsert_opportunities` `{items:[{target, explanation?, rank?, visible?, stage?, decision?, reason?}]}` | upsert_opportunities, update_recommended_opportunity_feedback, apply_to_internal_role(저장) | 2,000 |
| `read_companies`, `upsert_company` `{entries:[{company, label, content, sources[], replaces?}]}` | 같다 | 800·1,200 |
| `save_job_posting`, `update_profile`, `upsert_document` | 같다(이력서 형식은 skill references로) | 1,200·1,000·1,200 |
| `update_settings` `{recommendations?, language?, every_days?}` | update_setting, update_language_setting(주기를 말하면 `periodic_interval_days`와 check-in `interval_days`를 함께) | 800 |
| `follow_company` | 같다 | 700 |

합계 약 30K자(지금 133.8K). `upsert_plan`은 web_chat에만. 위임 실행에서 `message`는 거부. 음성 생각 모델에는 browser, upsert_plan, 폼을 뺀다.

### B7. 3일 실행 입력 `src/lib/career/background/periodicInput.ts` (P6)
후보(`readCareerReengagementOpportunities` + P5 카드), 팔로우(`readFollowInventory`: 지난 실행 이후 열리거나 닫힌 역할), 새 채용 신호(`readCompanySignals`), 좋아요나 저장을 했지만 아직 지원하지 않았고 2주 안에 마감되는 기회(마감이 가까운 5개, 한 줄씩), 지난 실행의 결론과 멈춘 자리(`readPreviousConclusions`), 설정(사실로만). 멈춘 일의 멱등 키 = 종류:대상:마지막 변경. 지난 실행에 이미 보였고 바뀌지 않은 멈춤은 개수 한 줄. opportunity-search와 recommendation-writing을 미리 넣는다.

### B8. 큰 결과 넘기기 `src/lib/career/workspace/offloads.ts` (P2)
`OFFLOAD_THRESHOLD_CHARS = 30_000`, `OFFLOAD_PREVIEW_CHARS = 2_000`, `OffloadStore`(read 결과는 넘기지 않는다, checkpoint.harper.offloads에 저장). 머리말 `Saved as tool-results/<callId>.txt · 41,200 chars · first 2,000 below`.

### B9. Claude context editing `src/lib/career/contextEditing.ts` (P7)
`CAREER_CONTEXT_EDITING_BETA = "context-management-2025-06-27"`, Claude/Haiku: `clear_tool_uses_20250919`, trigger 80,000 input tokens, keep 3, clear_at_least 20,000, exclude `upsert_plan`. 비스트림은 SDK beta, 스트림은 raw fetch header+body. `applied_edits`는 사용 로그 meta. OpenAI Terra는 지난 결과를 고치지 않는다(처음 보낼 때 상한과 넘기기).

## C. 항목별 파일

| # | 추가 | 수정 | 삭제(정리 단계) |
| --- | --- | --- | --- |
| 1 하나의 Harper | `harper/input.ts`, `harper/types.ts` | `prompts/conversationPlan.ts`(facade), `chatTurn.ts`, `app/api/talent/chat/route.ts`, `agentTurnRuntime.server.ts`, `capabilities/runtime.ts`·`server.ts`, `realtimeInstructions.ts`, `liveOnboarding.ts`, `app/api/live/session/route.ts`, `debugPrompts.ts`, `email/runtime/reply.ts`·`prompt.ts` | `rawPrompts.ts`의 `CAREER_CHAT_CORE_SYSTEM_PROMPT`·응답 지침 3개 |
| 2 메인 프롬프트 | — | `prompts/mainPrompts.ts`(`buildHarperPrompt`; `withFriendlyVoice`는 `## How you talk` 첫 문단), `experiments/friendly-voice.md`·`ending-a-reply-light.md`(`### Ending a reply`), `scripts/evalCareerReplyContinuation.ts:33`, `prompts/README.md`, `docs/agent-guidance/llm-engineering.md:10`, `career-guidance-selection.md`, `promptExperiment.ts`(key `harper`) | `main.md`, `internal-opportunities.md` → `archive/`, `internalOpportunities.ts` |
| 3 캐시 | — | `prompts/promptCaching.ts`, `career/llm.ts` `buildAnthropicTools`(로더 경계 제거) | — |
| 4 작업 공간 | `workspace/**`, `docs/product.ts` | `notes/store.ts`(listNotes 기본 kinds think/work), `notes/context.ts` | — |
| 5 파일 도구·읽기 계약 | `workspace/tools.ts`, `readContract.ts`, `search.ts`, `session.ts` | — | — |
| 6 skills | `skills/**` | `capabilities/server.ts`(selector 제거) | `handbooks/**`, `capabilities/{decisions,resolver,catalog,lease,registry}.ts`, `prompts/toolPolicyPrompt.ts` |
| 7 고정 도구 | `harper/tools/**` | `llm/toolDescriptions.ts`, `llmTools.ts`, `toolThinkingLog.ts`, `matching/focus.ts`, `matching/workContext.ts`, `resources/searchHistory.ts`, `researchHistory.ts`, `executionHistory.ts`, `browser/concurrentPreparation.ts`, `onboardingContinuation.server.ts:34`, `talentOnboarding/toolLogging.ts`, `email/runtime/tools.ts`·`opsTest.ts`, `work/output.ts`, `gmailToolSelection.ts`, `ops/careerRunDebug.server.ts`, `ops/taskCosts.ts`, `components/career/chat/CareerCallScreen.tsx` | — |
| 8 사건 | `events/**` | `prompts/textChatDisplay.ts`, `scheduledWork.ts`, `rawPrompts.ts`, `conversationSections.ts`, `conversationStarters.ts`, `cases/lifecyclePrompts.ts`·`coachingPrompts.ts`·`voicePrompts.ts`·`mockInterviewPrompts.ts`, `postOnboardingGuide.ts`, `background/prompt.ts`·`companyIntro.ts`, `historyActionReply.ts`, `api/talent/session/route.ts`·`reengagement/route.ts`, `phone/wrapupCareerCallRequest.server.ts`, `companyFollowUpReply.ts`, `work/store.ts`, `email/runtime/contact.ts` | case 지시문 함수 |
| 9 백그라운드 | `background/periodicInput.ts`, migration(E), Worker `opp/matching/career_user_context.py` | `background/server.ts`·`scheduledModel.ts`·`delivery.ts`(scope `career_periodic`)·`conclusions.ts`, `schedules/server.ts:280·292·410`, `schedules/tools.ts`, `companies/server.ts:259`, `capabilities/registry.ts:136`, Worker `opp/matching/career_requested.py`(:163 → `finish_career_follow_source` 반복), `opp/career_agent.py` | `handbooks/proactiveCareer.ts` |
| 10 별도 호출 | — | `talentOnboarding/kickoff.ts`, `api/talent/onboarding/defer/route.ts`, `phone/saveCareerTurnRequest.server.ts`, `profileIngestionCompanyResolution.ts`, `email/runtime/onboarding.ts`, `meetings/invitationServer.ts`, `companyTalentRequests/copy.ts`, `simulation/server.ts`, `externalRecommendationsV2/daily.ts`·`context.ts`, `internal/external-recommendations/dispatch/route.ts`, `matching/internalScoring/inputs.ts`(Behavior 필수 제거), Worker `worker_evaluations.py`·`matching/text.py`·`scheduled_runner.py` | `runCareerKickoff`, `runCareerOnboardingDeferClose`, `runCareerInsightExtraction`, callNote 생성, GLM judge, `simulation/{suggestionWriter,draft}.ts` 호출 경로 |
| 11 0단계 결과 | `companies/card.ts`(`renderCompanyCards`) | `companies/readCompanies.ts`, `reengagementOpportunities.ts`, `matching/formatters.ts:18·106·112`, `resources/companyData.ts:349·351`과 동기 refresh(요약이 아예 없을 때만 조사, stale이면 배경 갱신), `matching/store.ts:294`, `matching/publishedFacts.ts`, `matching/searchOutput.ts`, `talentOnboarding/tools.ts:3580`(get_role_context 카드), `roleContextFormat.ts`, `companySnapshot.ts` | — |
| 12 맥락 | `contextEditing.ts` | `career/llm.ts`(context management, 넘기기 hook, `withScopedContinuationToolPolicy` 제거), `capabilities/runtime.ts`(offloads·ledger를 checkpoint에) | — |
| 13 먼저 건넨 말 | — | `assistantMessageWriter.ts`(`preface()`: payload `careerPrefaceReplyId`인 별도 chat row), `talentOnboarding/models.ts`(`prefaceReplyId`), `components/career/types.ts`, `hooks/career/careerTurnProjection.ts`(같은 reply의 활동보다 앞), chatTurn·route의 `onAssistantMessage`(도구 실행 전이면 preface), `textChatDisplay.ts:40` 문장 | — |

## D. 작업 패키지와 순서

1. P0(통합 책임자): `harper/types.ts`, 진입점 stub(`workspace/index.ts`, `workspace/offloads.ts`, `skills/index.ts`, `events/index.ts`, `harper/tools/registry.ts`, `harper/input.ts`, `background/periodicInput.ts`, `companies/card.ts`, `contextEditing.ts`), `scripts/tsconfig` 기준선.
2. 1단계 P1–P7 병렬(자기 파일만, stub 서명에 맞춰 컴파일). 정본 문서 갱신(P8)도 병렬.
3. 2단계 I 연결, `CAREER_AGENT_RUNTIME=harper`.
4. 3단계 점검·스냅샷 → 정리.

의존: P2는 P5의 `renderCompanyCards`, P4는 P2의 파일 도구, P6은 P2(`renderEvaluationUserContext`)·P3(`buildBackgroundRunEvent`)·P5(카드), P7은 P2의 `OffloadStore`. 모두 P0 서명으로 먼저 컴파일된다.

소유:
- **P1 프롬프트·skills 코드**: `prompts/mainPrompts.ts`(+test), `prompts/experiments/*`, `prompts/README.md`, `prompts/archive/*`, `prompts/main.md`, `prompts/internal-opportunities.md`, `prompts/internalOpportunities.ts`, `skills/*.ts`(registry, preload, tests — SKILL.md 본문은 다른 agent), `handbooks/**`, `scripts/evalCareerReplyContinuation.ts`, `docs/agent-guidance/career-guidance-selection.md`.
- **P2 작업 공간**: `workspace/**`, `docs/product.ts`, `notes/store.ts`, `notes/context.ts`, `notes/format.ts`, `modelInputFit.ts`(토큰 계산기 export만).
- **P3 사건·채널**: `events/**`와 C-8 파일 전부, `email/runtime/prompt.ts`·`reply.ts`·`contact.ts`, `phone/wrapupCareerCallRequest.server.ts`(call note 제거 포함).
- **P4 고정 도구**: `harper/tools/**`, `llm/toolDescriptions.ts`와 C-7 파일(`CareerCallScreen.tsx` 제외).
- **P5 회사 카드·0단계 결과**: C-11 파일. `talentOnboarding/tools.ts`는 P5만 고친다.
- **P6 백그라운드·DB·Worker**: C-9 파일, migration, `externalRecommendationsV2/{context,daily}.ts`, `internal/external-recommendations/dispatch/route.ts`, `matching/internalScoring/inputs.ts`, Worker 저장소 전체.
- **P7 전송·맥락·채팅 표시·별도 호출**: `career/llm.ts`, `contextEditing.ts`, `assistantMessageWriter.ts`, `talentOnboarding/models.ts`, `components/career/types.ts`, `hooks/career/careerTurnProjection.ts`, C-10 web 파일(P6 소유 제외), `talentOnboarding/chatInsights.ts` 호출 경로. `talentOnboarding/llm.ts`는 P7만.
- **P8 정본 문서**: `docs/career-agent-harness-ko.md`, `docs/agent-guidance/career-memory.md`, `docs/agent-guidance/llm-engineering.md`, `docs/career-good-opportunity-recommendation-ko.md`, `docs/agent-guidance/career-guidance-selection.md`는 P1과 겹치므로 P8은 기록 절만 덧붙인다.
- **I 통합**: `harper/input.ts`, runtime, `chatTurn.ts`, `api/talent/chat/route.ts`, `agentTurnRuntime.server.ts`, `agentContinuation.ts`, `capabilities/**`, `prompts/conversationPlan.ts`, `promptCaching.ts`, `llmTools.ts`, `debugPrompts.ts`, `api/talent/debug-prompt/route.ts`, `realtimeInstructions.ts`, `liveOnboarding.ts`, `api/live/session/route.ts`, `api/talent/tool/execute/route.ts`, `CareerCallScreen.tsx`, `ops/careerLlmMap/{server,example,auxiliary}.ts`·`sources.json`·`annotations.json`, `scripts/tsconfig.json`, 평가 스크립트 갱신, 새 `scripts/harperInputSnapshot.ts`. legacy checkpoint(`harper_v1` 표시 없음)는 처음 정한 대로 끝내지 않고, 그 답장을 시작한 legacy 런타임으로 이어 간다(`agentTurnRuntime.server.ts`의 `harperTurn` 조건). 저장된 transcript가 부른 도구를 그대로 가진 채 이어 가므로, 이미 일어난 효과를 다시 일으키거나 일을 잃지 않는다.

## E. Migration
새 파일 `supabase/migrations/20261125100000_harper_periodic_run.sql`:
1. `ensure_career_check_in` 재작성: 온보딩 마친 사람의 예약 title `Harper periodic run`, 열린 위임 지시문, `target_refs.periodicMandate=true`, `t.status='stopped'`일 때만 paused, `externalPolicyPaused` 미사용, 가입 전 분기(`flexibleTiming=false`) 유지.
2. `sync_career_external_discovery_setting`은 status stopped 전환과 해제에만 반응.
3. `list_career_processing_candidates`, `enqueue_career_processing`, `enqueue_career_schedule_occurrence`: check-in 조건 `status is distinct from 'stopped'`, check-in만 있는 실행의 contactScope `career_periodic`.
4. `complete_career_follow_evaluation`: 서명 유지, `finish_career_follow_source`만 부르고 null, run 만들지 않음.
5. 데이터: 기본 지시문 그대로인 행은 새 title·instruction, Harper가 고친 행은 instruction 유지하고 title·`periodicMandate`만, 외부 추천 때문에만 멈춘 행은 active + `next_run_at = now() + random()*cadence`, 테스트 계정 정지는 기존 trigger.
notes kind migration은 만들지 않는다. 적용 전에도: 3일 실행 사건이 열린 위임을 사실로 주고, `delivery.ts`가 `external_recommendations`와 `career_periodic`을 둘 다 처리하고, Worker는 follow run 생성을 스스로 멈추고, 3일 입력은 테이블을 직접 읽는다. PGlite 테스트 `schedules/periodicRun.test.ts`, 기존 testSupport의 migration 목록에 새 파일.

## F. 위험
모델 행동(평가 필요, legacy 스위치), 도구 예산(30K 초과 가능), legacy checkpoint 재실행 시 효과 중복(영수증·멱등 키 확인), Behavior Context 낡음(회사 측은 계속 읽으므로 갱신을 회사 측 scheduler로), 3일 실행 대상 증가 비용, UI(dev note 목록 kind 필터, thinking log 이름, preface 말풍선 순서, CareerCallScreen 도구 문구, 음성 생각 모델 도구 목록), 분석(taskCosts alias, careerRunDebug 읽기 도구, LLM 지도 server.ts의 import 교체 — compose.js와 미커밋 변경 보존), 고칠 테스트 목록(capabilities 6, prompts, llmTools, chatTurn.execution, llm.*, background, schedules, email/runtime, work, 기타, Worker 4), 평가 스크립트 약 30개(facade 별칭, 로더 전용은 `scripts/archive/`).

## G. 오류 없음 체크리스트
```sh
cd /Users/gimhojin/Desktop/harper/harper_beta-redesign
node_modules/.bin/tsc --noEmit --incremental false -p tsconfig.json            # 0 errors
node_modules/.bin/tsc --noEmit --incremental false -p scripts/tsconfig.json    # no new errors vs P0 baseline
pnpm exec eslint src/lib/career src/lib/email src/lib/ops src/app/api/talent src/app/api/live src/hooks/career src/components/career
TSX_TSCONFIG_PATH=scripts/tsconfig.json node --import tsx --test <package tests>
pnpm test:email-runtime
TSX_TSCONFIG_PATH=scripts/tsconfig.json node --import tsx scripts/harperInputSnapshot.ts
pnpm build
cd /Users/gimhojin/Desktop/harper/harper_worker-redesign && python -m compileall -q opp && python -m pytest -q tests/test_career_requested.py tests/test_career_agent_handoff.py tests/test_career_check_in.py tests/test_behavior_context.py
```
통과 기준: 타입·lint 오류 0, 테스트 통과, 모든 채널 입력이 `harper` 블록으로 시작, 답장 중 도구 목록 불변, `load_*`·Decisions 호출 0, "Getting to know a new user" 원문 보존, 렌더된 입력에 "only external discovery"·"read_X로 읽어라"류 문장 없음, migration 미적용 PGlite에서도 3일 입력 테스트 통과. 완료라고 하려면 실제 모델 평가를 거친다.

- P0 기준선(11/24): `scripts/tsconfig.json` 타입 오류 46개(재설계 전부터 있던 것). 이 수를 넘기지 않는다.
- 11/25 점검 결과: 앱 `tsc` 오류 0, 스크립트 `tsc` 46(기준선과 같음), 바꾼 파일 204개 eslint 오류 0(경고 1은 원래 있던 `CareerCallScreen.tsx`), 입력 계약 스냅샷 통과, Worker 78개 통과. 웹 테스트는 손댄 영역 472개 파일을 파일마다 따로 돌렸다. 실패한 파일은 같은 커밋(`b3bcc97`)의 원래 checkout에서도 똑같이 실패하는 38개뿐이다(고정 데이터가 낡은 테스트들). `pnpm build`는 컴파일까지 성공했고 이어지는 타입 검사 단계가 이 기계에서 메모리 4GB 한도를 넘어 멈췄다. 같은 타입 검사를 따로 돌리면 오류 0이다.
- 점검 중 고친 것: 정기 실행 입력이 날짜만 있는 채용 신호를 자정 기준으로 비교해 지난 실행과 같은 날의 신호를 버리던 버그(날짜 단위 비교로), 통화 중 `upsert_opportunities`의 like·keep 결정에 출처가 될 음성 이벤트가 남지 않아 역할 저장이 실패할 수 있던 것(`voiceEventToolName`), `search_opportunities` schema에 `titles`·`countries`가 공고 검색에 필요하다는 말이 없던 것.
- 비교 실행으로 찾아 고친 것: USER.md의 key 있는 조건 줄을 다시 읽을 때 처음 나오는 `: `에서 나눠 라벨과 key가 깨지던 것(`parseBrief`). `update_settings`의 "추천 끄기"(`none`)가 프로필 공유만 끄고 공개 공고 추천은 남기던 것(이제 공개 공고와 프로필 공유를 모두 끄고, `connected_only`는 공개 공고만 끈다). 회원 탈퇴 위치와 범위가 화면 어휘에 없던 것. `profile.md`가 기본 프로필의 ID와 revision을 보여 주지 않아 Harper가 파일 revision 해시를 `update_profile`의 `profile`에 넣던 것(머리줄에 `profile <ID> · revision N`을 보이고, 역할별 사본은 `profiles/`에서 읽는다. 이전 런타임의 `list_profiles`·`read_profile`이 하던 일이다). `upsert_company`가 회사 사이트 주소를 검색용 해석기로 풀어 Harper 연결 회사의 조사 내용을 "not covered by this search"로 거절하던 것(이제 그 회사의 공개 기록을 이름과 사이트로 찾거나 만든다. 고객 workspace에는 공개 조사를 쓰지 않는다).
- 시나리오 실행(v2)으로 찾아 고친 것: Harper에는 검색(matching)을 새로 만드는 길이 없어, 목표 아래 `search.md`·`candidates.md`·`notes/`와 후보 번호가 생기지 않던 것(목표의 첫 검색이 그 목표의 검색을 지금 Brief와 목표 내용으로 만들고 목표에 잇는다. 이전 런타임은 모델이 `upsert_matching`으로 만들었다). 검색이 없는 목표의 `notes/` 쓰기가 "does not exist"로만 거절되던 것. `appointments.md`의 형식 안내가 끝 시각을 필수처럼 보여, 끝 시각을 모르는 면접을 기록하지 않던 것. 회사 조건으로 찾은 회사가 없을 때 입력 오류처럼 돌려주던 것(이제 빈 결과를 사실로 돌려준다). 회사의 진행 종료를 알리기 전에 Harper가 기회를 먼저 '진행 종료'로 옮기면 그 소식이 바뀐 사건으로 판정돼 전달되지 않던 것(migration `20261125120000`). 할 일 만들기와 검색 `goal`의 필요 조건·형식이 필드 설명에 없어 Haiku 정기 실행이 틀리던 것.
- 설계 의도 대조(11/25)로 고친 것. 반대 지침을 더하지 않고 원본의 틀린 문장과 빠진 사실을 고쳤다.
  - 입력과 실행기가 어긋나던 것. 브라우저 `prepare`를 "양식을 읽고 채운다"고 설명해 Harper가 준비 단계에 이력서를 붙였다. 실행기는 읽기만 하고 첨부를 거절한다. 이제 도구 설명과 application skill이 실행 계약대로 쓴다. `action_items.md`를 "누가 무엇을 기다리는지"라고 설명했다. 실제로는 사람이 홈에서 누를 다음 단계이므로 그대로 고쳤다. 첫 대화 skill의 "검색과 추천은 답을 들은 뒤에"가 이후 정기 실행에도 읽혀, 답하지 않은 사람에게 아무것도 찾지 않았다. 이 문장을 첫 메시지 범위로 좁혔다. 정기 실행을 "열린 위임"이라고 부른 문장도 고쳤다(proactive-contact). 추천 뒤 마무리는 설계 2.10대로 "의도 있는 질문이나 Harper가 할 다음 일"로 되돌렸다.
  - 고정 개수를 유도하던 입력을 뺐다. "Recommendations per contact they chose: N"과 `profile.md`의 추천 개수 줄이다. Career 화면에서 아무도 고르지 않는 기본값이었다.
  - 사건 사실을 고쳤다. 진행 종료·공고 마감은 DB의 지시문 대신 사실로 쓴다. 이 사실에는 회사가 사람에게 줄 이유를 남기지 않았다는 것도 들어간다. 일정 사건에는 시작 시각을 쓴다. 백그라운드 사건에는 "No reply is required"를 붙이지 않는다. 채널 규칙이 이미 답장이 전달되지 않는다고 말하고, 이 줄은 회사 답장도 조용히 넘기라는 뜻으로 읽혔다.
  - 백그라운드 실행이 일의 재료를 처음부터 받게 했다. 회사 연락·답장·종료에는 follow-through를 준다. 내부 선정·회사 소개 요청에는 recommendation-writing을 준다. 일정에는 interview를, 정기 실행에는 proactive-contact를, 메일 재시도에도 proactive-contact를 준다(`redesign.json`과 `preload.ts`). 여러 종류가 섞인 하루 배치도 각 종류의 skill을 받는다. 내부 선정과 진행 종료 실행은 그 역할의 사실, 회사 카드, 이 사람과의 기록을 작업 묶음으로 받는다(`get_role_context`와 같은 읽기). `redesign.json`의 묶음 설계("그 역할과 회사 카드")가 구현되지 않았던 곳이다.
  - 채팅으로 보내는 백그라운드 메시지가 채팅 표시 규칙(공고 카드, career_ui, 선택 버튼, 통화 버튼)을 받는다. 정기 메시지에 공고 카드가 없던 원인이다. 웹 채팅의 화면 이름 목록 앞에는 "사람이 화면에서 찾을 때 쓰는 이름"이라는 목적을 붙였다.
  - 면접 전날 준비. 하루 확인이 오늘 시작하는 일정만 잡아, 아침 면접은 직전에야 Harper가 볼 수 있었다. 이제 내일 끝까지 시작하는 일정을 잡는다. 일정마다 한 번만 기록된다. Harper가 그 실행에서 일정을 고쳐 버전이 올라가도 그 사건이 무효가 되지 않는다(migration `20261125130000`, 운영 미적용).
  - 도구 결과에 남은 이전 런타임 이름을 고쳤다. 폼의 요약 링크 안내, 내부 기회 '관심' 결과, 회사 에이전트 메시지의 이전 페이지 안내, /jobs 공고 참조, 하루 확인의 `covers` 참조다. 검토 버튼으로 시작한 소개에 다른 자료를 넘기면 그 이유를 말하게 했다. 예약 `targets` 오류가 검색 도구의 `goal` 문구로 나오던 것도 고쳤다. 체크리스트 버튼 응답을 "0개 답함"으로 세던 것도 고쳤다.
  - 같은 점검에서 확인 항목에 맞춰 덧붙였던 문장 둘(지원 skill의 "연결된 메일과 전 직장 공개 자료", 연락 경로 skill의 "전 동료·메일 속 사람")은 지웠다. 한 동작만 겨냥한 문장이었다([LLM 설계](../agent-guidance/llm-engineering.md) 첫 절).
  - 내부 선정·진행 종료 실행의 작업 묶음은 저장된 회사 개요와 카드만 읽는다. 읽는 도중에 회사 조사를 일으키지 않는다(재설계 README 6.2).

## H. 통합에서 정한 것 (2026-11-24)

구현하며 계획이나 README와 다르게 정한 곳과 그 이유다.

- **런타임 스위치 기본값은 Harper다.** `CAREER_AGENT_RUNTIME=legacy`일 때만 이전 런타임으로 돈다. 검사는 `harper/runtimeSwitch.ts` 하나에서 한다. import가 없어 어느 모듈에서 읽어도 순환이 생기지 않는다.
- **블록 순서**: harper, skills_index, event_channel ‖ workspace ‖ event, work_bundle. 채널 규칙은 사람과 상관없이 채널마다 같다. 그래서 작업 공간 앞에 두어 모든 사용자가 함께 쓰는 앞부분을 늘리고 캐시 경계를 하나 줄였다(B5).
- **이전 런타임이 시작한 답장은 그 런타임으로 이어 간다.** 처음 계획은 이런 답장을 끝내고 새로 시작하는 것이었다. 그러면 이미 보낸 메일을 다시 보내거나 하던 일을 잃을 수 있어 바꿨다.
- **도구 허용 목록은 보수적으로 읽는다.** 새 도구 하나가 옛 도구 여럿을 대신한다. 그래서 새 이름이 목록에 있거나, 그 도구가 대신하는 옛 이름이 **모두** 목록에 있을 때만 들어온다. 예를 들어 Ashley 메일로 시작한 턴에서 `contact_company`와 지원 결정(`upsert_opportunities`)은 빠진다.
- **코칭 카드의 시작·끝은 코드가 적용한다.** Harper 도구는 코칭 카드를 제안만 한다. 카드의 버튼은 그 활동에 대한 사람의 행동이다. 그래서 답장 전에 적용하고 결과를 사건의 사실로 넘긴다(`harper/coachingCard.ts`).
- **위임 실행은 끝날 때 그 일을 닫는다.** Harper 도구에는 `manage_work finish·wait`이 없다. 위임 실행의 마지막 글을 결과로 남기며 일을 끝낸다. 그 사이 일이 바뀌었으면(revision 충돌) 닫지 않는다. 다음 실행이 이미 대기열에 있기 때문이다. 메일 답장을 기다리는 일은 원래 대화가 예약이나 메일 확인으로 잇는다(`work/output.ts`).
- **사건으로만 깨운 턴의 대화 끝에는 사실 한 줄을 둔다.** 전송 규약상 대화가 사용자 차례로 끝나야 한다. 그래서 "An event woke this turn; it is not a message from the person."을 붙인다. 이 줄은 사용자 말이나 동의가 아니다. 사건 블록이 바로 뒤에 붙으므로 요약을 되풀이하지 않는다(2026-11-27, 그전에는 "Event, not a message from the person: <요약>").
- **응답하지 않아도 되는 사건**(재방문, 외부 추천 반응, 팔로우)은 `[[NO_REPLY]]`로 침묵한다. 호출자가 침묵을 허락했거나 사건이 `replyExpected=false`일 때 이 표지를 쓴다.
- **남겨 둔 별도 호출**(P7 판단): 가입 메일의 단계 추출(`email_first`·`extract`), 회사 측 연락 초안(`contact_draft`), 면접 시간 안내·선택(`meeting_invite`·`select`), 이력서 수정안·지원 초안(`application_suggest`·`draft`). 앞의 셋은 회사나 후보자가 검토하는 산출물이거나 단계와 RPC를 움직이는 구조화 결과다. 마지막은 simulation 카드가 쓰는 구조화된 제안이다. Harper 고정 도구로는 같은 계약을 지킬 수 없어 그대로 둔다. 첫 인사(kickoff), 나중에 하기(defer), 온보딩 사실 추출, 회사 식별 판정, 통화 노트는 없앴다.
- **외부 출처 표시는 페이지와 메일을 읽은 실행에만 붙인다.** README 6.2대로, 메일이나 웹 페이지를 읽은 뒤 USER.md·companies/에 쓴 행에는 그 출처가 붙고, 다시 대화에서 저장되기 전까지 기본 입력에서 빠지며 개수만 보인다. 웹 검색 결과는 짧은 발췌라 표시하지 않는다. 같은 답장에서 사람이 직접 말한 사실까지 빠지는 일을 줄이기 위해서다(`harper/tools/web.ts`).


## I. 남은 구조 과제 (2026-11-25)

설계 문서가 구조로 정했는데 아직 구현하지 않았던 것이다. 프롬프트 문장으로 메우지 않는다.

- **메일 대기 — 구현(2026-11-25).** 재설계 README 6.10은 "지원·소개 뒤 회사의 답이 없다"를 메일 대기와 3일 실행으로 깨운다고 정했다. 이전 런타임의 `manage_work wait`이 Harper 도구에 없어 끊겼던 것을 이전 코드 그대로 다시 이었다. 사용자 Gmail로 다른 사람에게 메일이 나가면 코드가 그 스레드를 이 대화의 일(현재 대화 모드)로 기다리게 한다. 답장이 오면 `career_record_mail_event_v1`이 이 대화로 메일 사건을 넣는다. 사건을 받은 턴이 끝나기 전에 다시 기다림으로 돌린다. 등록이 안 되면 그 일을 닫는다(`harper/mailWait.ts`, 테스트 `mailWait.test.ts`).
- **답하지 않은 사람의 첫 탐색 — 결정(2026-11-25).** 사용자가 반드시 고칠 문제로 정했다. [추천 정본](../career-good-opportunity-recommendation-ko.md) 3절의 합의대로, 답이 없어도 Harper의 실행은 이미 아는 것으로 찾고 다음 연락에 함께 가져간다. first-conversation skill에서 답을 모든 일의 전제로 읽히게 하던 문장을 고쳤다.
- **백그라운드 마지막 글 — 결정(2026-11-25).** 마지막 글은 채팅으로 가고, 조용히 끝낼 때만 `[[NO_REPLY]]` 뒤에 결론을 쓴다. 그 실행에서 이미 메시지를 보냈으면 마지막 글은 결론으로만 남는다([harness](../career-agent-harness-ko.md) 이력 11/25).
