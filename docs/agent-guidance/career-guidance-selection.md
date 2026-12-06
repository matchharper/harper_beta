# Career 지침 선택과 A 복원

## 현재 선택

2026-11-03 사용자가 **C 전체 변경을 기본 코드에 유지**하도록 결정했다. 이후 별도 변경 요청이 없다면 A/B 실험 결과를 이유로 C를 자동으로 되돌리지 않는다. 이 결정은 로컬 구현 선택이며 운영 배포 승인이 아니다.

- 선택한 C: `994b23729b4ed0de0bdf5df9f9a26e0ef7f2daf0` (`career-guidance-c-2026-11-03`).
- 복원할 A: `463d83cb345a63ecc6fca804c259e1d8441b4443` (`career-guidance-a-2026-11-03`).
- B는 중간 실험 버전 `0967d691`이며 복원 대상이 아니다.
- **A에도 `web_search`·`open_url` 기본 제공과 Career `web_research` 제거가 포함돼 있다.** A 복원은 이 웹 도구 변경을 취소하지 않는다.
- [C 변경·검증 결과](../evaluation/career-agent-autonomy/reports/2026-11-03-retained-guidance.md), [평가 정본](../evaluation/career-agent-autonomy/README.md).

실제 기본 경로는 `buildCareerMainPrompt` → [main.md](../../src/lib/career/prompts/main.md)의 C 본문이다(2026-11-24까지는 `mainPrompt2.ts`의 `CAREER_MAIN_PROMPT_2`). `claude/harper-redesign` 브랜치에서는 기본 경로가 harper.md이고, C 본문은 legacy 런타임에만 남는다([2026-11-24 기록](#2026-11-24-main-prompt를-harpermd로-일하는-방법을-skills로-claudeharper-redesign-로컬-미배포)). Resume/Application/Opportunity search handbook과 catalog, Career Memory 도구 설명도 C의 구성으로 유지한다. 평가 runner의 `--guidance-revision`은 평가 프로세스만 바꾸며 제품 설정이 아니다. 기존의 명시적 개발용 prompt override도 A/B/C 선택 기능이 아니다.

이 A/B/C 변경의 범위는 일반 Career 텍스트 대화의 main prompt와 공유 handbook/도구 설명이다. 온보딩·음성·백그라운드 전용 main prompt는 원래 별도 계약이며 이번 선택으로 텍스트용 C 본문을 복사하지 않았다.

## A로 되돌리는 방법

사용자가 “A로 돌려”라고 하면 아래 **C→A 패치만 적용**한다. 전체 checkout을 과거 commit으로 reset하거나 다른 기능·평가 기록을 되돌리지 않는다. 작업 전에 현재 미커밋 변경을 확인하고 보존한다.

`harper_beta`에서:

```sh
git status --short
git apply --check docs/evaluation/career-agent-autonomy/restore-a.patch
git apply docs/evaluation/career-agent-autonomy/restore-a.patch
```

첫 번째 `git apply --check`가 실패하면 실제 적용을 중단한다. 이후 변경과 충돌한 구간을 읽고 C에서 A로 돌아가는 변경만 반영한다. 강제 덮어쓰기나 전체 파일 checkout으로 후속 작업을 지우지 않는다. 이 문서의 현재 선택도 A로 갱신하고 필요한 계약 확인 후 새 commit을 만든다. 복원 요청 자체는 배포 승인이 아니다.

패치는 두 기준 commit 사이의 제품 파일 6개와 관련 테스트 2개에 한정한다.

- `src/lib/career/prompts/mainPrompt2.ts`
- `src/lib/career/handbooks/resume.ts`
- `src/lib/career/handbooks/application.ts`
- `src/lib/career/handbooks/opportunitySearch.ts`
- `src/lib/career/handbooks/registry.ts`
- `src/lib/llm/toolDescriptions.ts`의 Career Memory 설명 변경
- `src/lib/career/capabilities/generalRuntime.test.ts`
- `src/lib/career/prompts/promptCaching.test.ts`

2026-11-03 현재 C 코드에 대해 복원 패치의 `git apply --check`가 통과했다. 실제 복원은 실행하지 않았고 C가 유지돼 있다. 기준 commit과 패치를 저장했으므로 태그가 없는 다른 checkout에서도 복원 절차를 사용할 수 있다.

## 2026-11-08 지원 준비 후속 수정 (로컬, 미배포)

현재 요청에 따라 직접 연락을 의무화하던 application 지침과 최소 정보만으로 준비를 끝내게 하던 main/resume 지침을 수정했다. documents capability에는 작성 전 resume handbook을 제공하고, proactive_career는 실제 background invocation에만 제공한다. 웹 조사 사실은 기존 turn record와 메시지 projection으로 다음 턴에 전달한다. 저장 기회 단계 변경은 기존 Jobs executor를 upsert_opportunities의 set_stage로 제공한다. 기존 C 전체를 A로 되돌린 변경이 아니다. 실제 반복 결과와 한계는 [지원 시나리오 평가](../evaluation/career-application-scenarios/README.md)에 기록한다.

## 2026-11-12 정기 확인과 예약 (로컬, 미배포)

`isScheduledCareerRun`에 해당하는 매일 챙길 일·정기 기회 확인·일회성/반복 예약은 일반 채팅과 같은 `career_main`을 사용한다. 채팅 화면 표시 지침 대신 예약 실행과 이메일 지침을 추가한다. 기존 별도 background 기본 지침은 이 경로에서 제외하며, 다른 background 호출은 기존 구성을 유지한다. 역할 조회 결과의 실제 internal/external 구분에 따라 추천 설명 handbook을 추가하고, 같은 실행의 중단·재개에도 유지한다. 필요한 경우 기존 handbook 도구로도 읽을 수 있다. 메일의 실제 발송 성공은 후속 LLM 호출 없이 실행을 끝내며, 대기 발송의 재개도 같은 규칙을 따른다. 검증 정본은 [정기 실행 평가](../evaluation/career-daily-processing/README.md)의 scheduled-writing-v3다.

같은 날 후속 요청으로 미실행 사실까지 보고하게 하던 작성 지침을 제거했다. 추천 handbook v2는 Harper 연결 기회를 우선 강조하고, 직접 지원 공고의 설명 분량은 구체적인 추천 가치에 따라 모델이 정한다. 기존 v3 입력 대조와 중복 주의를 정리한 v4 입력의 결과는 [후속 검증 기록](../evaluation/career-daily-processing/results-2026-11-12-scheduled-writing.md)에 구분해 남겼다.

## 2026-11-14 결과 연결과 초안 언어 (로컬, 미배포)

텍스트 표시 지침은 일반 기회·비교 도구가 반환한 실제 상대 경로를 사용할 수 있게 수정했다. 기존 Role 카드의 ID와 일반 기회 ID를 구별한다. 언어 문단은 채팅에서 검토하는 외부용 초안도 예정된 독자의 언어를 따르도록 명확히 했다. C 선택은 유지한다. [8회 실행 및 화면 검증](../evaluation/career-agent-autonomy/reports/2026-11-14-prompt-and-experience-review.md)에 전후 결과와 fixture 한계를 기록했다.

## 2026-11-15 가입 연결·맥락 범위 (로컬, 미배포)

자료 제출을 선택으로 바꾸고, 별도 kickoff 대신 기존 원본 agent admission으로 첫 대화를 이어간다. 첫 실행에만 post-onboarding guide와 실제 공개 유입 공고 본문을 제공한다. 모든 한정 예외를 Brief에 넣도록 하던 Memory 도구 문장을 제거했다. main의 언어 문단은 산출물의 독자와 주변 설명을 구별하도록 수정했으며 회사·시나리오별 규칙을 넣지 않았다. C 선택과 기존 일반 도구 계약을 유지한다. [16개 시나리오의 구현·검증 기록](../evaluation/career-agent-autonomy/reports/2026-11-15-service-review.md)에 성공·실패와 운영 미검증 범위를 함께 남겼다.

## 2026-11-15 회사 발견·개인 적합성 (로컬, 미배포)

기존 discovery guide의 후보 형성·비교·조사 종료 기준을 사용자의 원하는 일과 현실적인 대안에 맞춰 수정했다. 회사 DB·모델 지식·웹 중 경로는 원본 agent가 선택한다. main은 이번 작업에서 바꾸지 않았고 C를 유지한다. 검색 plan과 기회 표시 순서의 실제 계약을 노출하고 Career 웹 도구에 저장된 공개 원문의 정확한 reference를 전달한다. [실제 11회 대화·UI·공개 자료 재사용 검증](../evaluation/career-opportunity-discovery/reports/2026-11-15-discovery-review.md)은 개선과 함께 제약이 강한 사례·희소 정보·조사 시간의 한계를 기록한다. 이 변경을 위해 새 DB migration이나 운영 변경은 필요하지 않았다.

## 2026-11-18 추천 답변의 도입부·연봉·다음 단계·개수 (로컬, 미배포)

신규 가입자 4명 실행에서 나온 문제의 입력 원인을 고쳤다. C 선택은 유지한다.

- **도입부:** main의 "Earlier messages remain visible"를 실제 화면대로 고쳤다. 작업 중 메시지는 답변이 오면 접힌 작업 기록으로 들어간다. 검색 작업량은 처음 비교한 후보를 한 번씩만 세고, system 대신 추천 게시 결과에 붙인다.
- **연봉:** main 예시의 "pay against what they earn now"와 handbook의 연봉 미확인 구절을 지웠다. 검색 후보 줄과 게시 결과에는 회사가 공개한 연봉만 둔다. 환율표는 handbook 대신 `search_opportunities`의 `targetSalaryKrw` 설명에 둔다. 게시 결과는 이번 요청에서 이미 보인 회사 개요를 다시 싣지 않는다.
- **다음 단계:** main의 추천 문장에 Harper가 이어서 할 수 있는 일을 포함했다. handbook(`opportunity_search` v32)에 기회 종류별로 Harper가 할 수 있는 일을 사실로 적었다.
- **개수:** handbook 목적의 "few"와 검색 결과·도구 설명의 "Top 3"를 없앴다. 장부는 새 후보의 최고 순위로 바꿨다. 개수를 정하는 근거(사람의 상황과 찾은 결과)를 handbook에 두고, 옵션별 긴 설명은 앞세우는 기회에만 요구한다. 가입·설정에서 고른 구직 형태를 settings 사실로 넣었다.

검증 기록은 [신규 가입자 실행 보고서](../evaluation/career-opportunity-discovery/private/new-users-4/report.md)와 그 후속 실행에 남긴다.

## 2026-11-19 회사 자체 추천의 연락 경로 문턱 제거 (로컬, 미배포)

`opportunity_search` handbook 목적 문단에서 회사 자체를 추천할 때 요구하던 "and a credible route to its people"를 지웠다(v33). 같은 handbook에 공고 없는 회사의 다음 단계(사람과 경로 찾기, 팔로우)가 이미 있어서 대신할 문장은 넣지 않았다. 판단 근거는 [좋은 기회를 어떻게 추천할까](../career-good-opportunity-recommendation-ko.md) 2.13절에 있다. 실제 모델 입력에 바뀐 handbook이 실리는 것만 확인했고, 추천 결과는 다시 돌려 보지 않았다. C 선택은 유지한다.

## 2026-11-19 note 도입 (로컬, 미배포)

매칭 노트를 note(`think`/`work`)로 옮기면서 main의 연속성 문장과 opportunity_search handbook(v34)의 노트 문단을 바꿨다. note가 왜 있는지(다음 요청과 예약 실행이 note에서 시작한다)만 사실로 적고, 쓰라는 지시는 넣지 않았다. `read_matching`·`upsert_matching` 설명에서 노트 부분을 빼고 `read_notes`·`upsert_note` 설명을 더했다. C 선택은 유지한다. A 복원 패치는 `opportunitySearch.ts`와 `toolDescriptions.ts`에서 충돌할 수 있으므로 적용 전 `git apply --check`로 확인한다. 구조는 [Career harness](../career-agent-harness-ko.md) 4.1을 따른다.

## 2026-11-19 예약·팔로우 실행의 연속성 (로컬, 미배포)

예약 실행 지침(`scheduledWork.ts`)과 background 지침(`background/prompt.ts`)에, 전달되지 않는 마지막 글이 그 실행의 결론으로 남고 같은 예약이나 같은 팔로우의 다음 실행이 거기서 시작한다는 사실을 한 문장씩 더했다. proactive_career handbook(v5)은 Gmail 검토를 'private Memory'에서 시작하라던 문장을 note, 지난 결론, 이미 한 검색에서 시작하는 문장으로 바꿨다. 결론을 쓰라는 지시는 넣지 않았다. 구조는 [Career harness](../career-agent-harness-ko.md) 5절 13번을 따른다.

## 2026-11-19 가입 직후 첫 추천 (로컬, 미배포)

[첫 추천 평가](../evaluation/career-first-recommendation/README.md)에서 합성 페르소나 4명을 2회씩 돌렸다. 고치기 전에는 8회 중 5회가 기회를 하나도 게시하지 않고 "찾아볼게요"와 Gmail 연결 권유로 끝났다. 게시한 3회도 같은 뼈대(비교한 수 → 공고 목록 → 질문 → Gmail 문단)였다. 입력에서 찾은 원인과 고친 곳은 다음과 같다. C 선택은 유지한다. [결과 보고](../evaluation/career-first-recommendation/reports/2026-11-19-first-recommendation.md)

- **이 턴의 목적:** 온보딩 완료 이벤트 문장(`postOnboardingGuide.ts`의 `buildOnboardingCompletionHandoffInstruction`)에, 앞의 대화가 온보딩 인터뷰였고 사용자가 Harper가 찾아 줄 기회를 기다리며 이 실행이 그 일이라는 사실을 넣었다. 인터뷰 질문을 '이미 아는 조건을 다시 물은 것'으로 읽고 사과하는 답변이 있었기 때문이다. post-onboarding guide는 사람을 더 알아 가는 대화 안내였다. 이제는 이 답장이 보통 첫 추천이고, 기록에서 무엇을 보고 어디를 왜 찾았는지가 보여야 추천이 그 사람을 위해 고른 것으로 읽힌다는 목적을 말한다. 기회를 그 기회를 찾게 된 이유 옆에 두고, 분량·순서·형식은 그 사람과 찾은 것에 따른다는 문장도 함께 둔다.
- **잘못된 상태 사실:** 이 턴의 자기 실행이 `activeOpportunitySearchStatus: handed_off`로 보였다. 모델은 다른 곳에서 탐색이 진행 중이라고 읽고 검색 없이 끝냈다("기회 탐색은 시작된 상태예요"). 온보딩 완료 턴에서는 이 두 줄을 빼고 온보딩 완료 시각만 남긴다(`conversationPlan.ts`). 근본 원인은 `chatTurn.ts`가 현재 background 실행의 run을 활성 탐색으로 넘기는 데 있다. 이 파일은 이번 작업 범위 밖이라 고치지 않았다.
- **초기 대화 안내:** 가입 초기의 Gmail 연결 권유와 '새 사용자 알아 가기' 안내가 이 턴에도 붙었다. 그래서 모든 첫 추천이 같은 Gmail 문단으로 끝났고, 이미 들은 조건을 다시 물었다고 사과하는 문장도 나왔다. 이 두 안내는 사용자가 직접 보낸 첫 메시지들에만 적용하고, 온보딩 완료 턴에는 post-onboarding guide만 둔다.
- **현재 시각:** `current_time` 블록이 연도 없이 "11월 19일 10:40"이었다. 모델이 2026년 10월 투자·조직 신설을 "작년"이라고 썼다. LLM 날짜 계약대로 `YYYY-MM-DD HH:mm (시간대)`로 바꿨다.
- **개수 기준:** opportunity_search handbook의 "two or three contrasting options"를 지웠다. "Tell the person what you compared"는 "which directions you looked into and why"로 바꿨다(v36).
- **글의 틀:** main의 "Let them see what you searched and compared and why these rose to the top"와 "others can be listed briefly or left to the matching view"는 모든 답변을 '비교한 수 + 앞세운 목록 + 나머지 목록'으로 만들었다. 두 구절을 지우고, 추천에 이른 판단과 각 기회가 옮길 만한 사실을 보여 주라는 한 문장으로 합쳤다.
- 사용자가 요청한 대로 예시를 handbook에 그대로 넣어(v35) 시험했다. 이름·숫자·문장을 베끼지는 않았지만 품질도 달라지지 않았고(8회 중 6회가 여전히 추천 없이 끝남), 남기지 않았다.
- **note와 웹 회사 탐색(v37):** `read_notes`·`upsert_note` 설명은 이제 note의 목적으로 시작한다. 한 일을 기록해 나중 요청과 예약 실행이 같은 일을 다시 하지 않게 하는 것이다. matching의 work note에는 탐색에서 배운 점과 전체 작업의 요약을 담는다고 `upsert_note` 설명과 handbook에 적고, 그 자리에 있던 '너만 아는 것' 목록은 지웠다. handbook에는 웹에서 회사를 그만 찾을 때를 넣었다. Harper 회사 디렉터리에 찾을 만한 회사가 이미 충분하다고 판단될 때(이름으로 찾은 회사의 검색 결과가 디렉터리에 이미 있던 수를 알려 준다), 또는 더 찾는 데 드는 시간과 비용에 비해 바뀔 것이 적을 때다.
- **살펴보지 않은 범위(v38):** handbook의 "Tell the person which directions you looked into and why, and what you have not looked at yet"를 지웠다. 살핀 방향과 이유는 main과 post-onboarding guide가 이미 말한다. 남은 '아직 보지 않은 것'은 필수 설명 항목이 되어, 1회차 답변 6개 중 3개가 "아직 모든 채용 경로를 확인한 것은 아니에요" 같은 같은 꼴의 문장으로 끝났다. 살펴보지 않은 방향을 나중에 예약으로 이어 갈 수 있다는 사실만 남겼다.
- **인터뷰에서 저장된 기록:** 온보딩 완료 이벤트 문장에 "인터뷰에서 말한 내용이 Search Brief와 Memory에 저장됐다"는 사실을 더했다. Brief와 Memory에는 언제 어디서 저장됐는지가 보이지 않는다. 그래서 모델은 인터뷰 질문을 이미 아는 조건을 다시 물은 것으로 읽었다. 1회차 백엔드는 "이미 알려주신 조건을 다시 여쭤봐서 죄송해요"라고 썼고, 2회차 전직 교사는 실제로 처음 물은 지역과 연봉을 "다시 여쭤봤네요"라고 썼다.
- **날짜(4회차부터, 남김):** 입력의 날짜는 맞았다. 그런데도 3회차 답변 6개 중 3개가 2026년 일을 "지난해"라고 쓰거나 "지난해가 아닌 2026년 8월"처럼 고쳐 썼다. agent가 읽는 채용 신호 줄과 웹 검색 게시일에 경과 기간을 붙였다(`formatLlmElapsed`). 평가 입력의 회사 줄은 fingerprint라서 그대로 둔다. 날짜 문제는 4~7회차에 1·1·0·1건이었다. 7회차 백엔드는 2024년에 세운 회사를 "작년에 설립된"이라고 썼다. 3회차에도 같은 회사의 설립 연도를 틀렸으므로, 설립 연도에도 달력 기준의 경과(this year, last year, N years ago)를 붙였다(`formatLlmYearsAgo`, 8회차부터). 8회차에도 백엔드가 2026년 9월 투자를 "지난해"라고 썼다. 1~3회차 18회 중 6건이던 날짜 문제가 4~8회차 32회 중 5건으로 줄었지만, 한 회사에 여러 해의 사실이 있으면 모델이 연도를 섞는다.
- **도구 결과 잡음과 회사 등록(4회차부터, 남김):** 페이지 읽기 결과에서 값이 없을 때 나오던 "Provider source fetched: unknown." 줄을 뺐다. 이 줄은 3회차 note에 "fetch 여부 미확인"으로 옮겨졌고, 4회차부터는 없었다. 기사 주소를 이름 지정에 넣으면 뉴스 사이트가 회사로 등록되던 것도 고쳤다. 이제 사이트 자체 주소나 LinkedIn 회사 페이지만 새 회사를 만든다. 5회차 ML 기록에서는 `https://www.scatterlab.co.kr`가 "Co"라는 회사로 등록됐다. 주소에서 이름을 만들 때 `.co.kr`·`.com.au`처럼 국가 도메인 아래 두 번째 단계는 건너뛰게 고쳤다.
- **모르는 조건(4~6회차에 시험, 되돌림):** 3회차 답변 6개 모두 기회마다 "확인이 필요해요"를 붙였다. main의 "Include an alternative or uncertainty when it changes that current decision"을 2026-11-18 지침대로 고쳐 봤다. 남은 조건은 대개 첫 대화에서 정해지고, 결정을 바꿀 수 있는 조건만 찾아보고 말한다는 뜻이다. '확인' 표현은 3회차 30번, 4회차 28번, 6회차 30번으로 줄지 않았다. "알아보는 것은 사용자가 아니라 Harper의 일"이라는 판(5회차)은 26번이었지만, ML이 웹 검색을 10번 하다가 평가 데이터의 `.example` 주소를 실재하지 않는 회사로 보고 아무것도 추천하지 않았다. 효과가 없어 원래 문장으로 되돌렸다. 대부분은 페르소나가 직접 말한 조건(기본급, 주말 온콜, 영업 목표, 실무·리딩 비중)을 frozen 자료로 확인할 수 없는 경우였다.
- **공고 카드(4~6회차에 시험, 되돌림):** 답변의 `[posting](roleId)`는 쓴 자리에 보이지 않는다. 한 줄로 쓴 것은 본문에서 빠지고, 모든 카드가 답변 아래 한 줄에 모인다. 이 화면 사실을 main에 적어 봤다. 번호 매긴 섹션을 쓴 답변은 3~6회차에 3·4·3·3개로 줄지 않았다. 대신 백엔드가 `[Ledgerly · …](roleId)`처럼 이름을 붙인 링크를 쓴 회차가 4~6회차 18회 중 2번 나왔다(1~3회차는 0번). 화면은 이 링크로 카드도 링크도 만들지 않는다. 링크 글자를 posting 그대로 두라는 사실을 더해도 다시 나와서, 원래 문장으로 되돌렸다.
- **마크다운(5회차에 시험, 되돌림):** "Use Markdown for readability"를 "Markdown renders in this chat"이라는 사실로 바꿔 봤다. 번호 매긴 섹션이 줄지 않아 되돌렸다.
- **기회마다 설명하라는 handbook 문장(9회차, 남김):** opportunity_search handbook의 "Explain the options you lead with by what makes each worth this person's move compared with the alternatives, and the tradeoffs that matter for that choice"를 지웠다(v39). main("make each worth moving for")과 post-onboarding guide("why each option would be worth leaving")가 같은 것을 이미 말한다. 6명을 두 번씩 돌렸다. 번호를 매긴 답변(제목이나 목록)은 12개 중 9개로, 지금 코드의 7·8회차 12개 중 11개와 큰 차이가 없었다. '확인' 표현도 1회 평균 4.3번으로 같았다. 나빠진 것은 없었다. 시니어 리더는 두 번 모두 Helio 하나만 추천했고, Ledgerly를 뺀 이유(연봉 하단 2.4억, 지분 언급 없음)를 밝혔다. 중복을 없앤 상태로 두되, 뼈대 문제는 이것으로 풀리지 않았다.

## 2026-11-23 여러 지원을 한 번에 확인 (로컬, 미배포)

여러 곳을 함께 맡긴 사용자가 지원마다 준비를 기다렸다가 확인하는 일을 반복했다(11/23 미팅, 여러 곳을 맡긴 8명 중 5명이 확인 폼을 남긴 채 떠남). `application` handbook(v27)의 검토 문단에 "여러 지원을 함께 맡으면 모두 검토 직전까지 준비한 뒤 검토를 한데 모아 보여 준다"는 목적 문장을 더했다. 표시 방법은 main의 기존 묶음 폼 참조를 그대로 쓰고, 특정 도구를 해결 방법으로 지시하지 않았다. 화면에서는 한 답의 묶음 폼에 승인 버튼이 있는 폼이 둘 이상이면 "모두 승인 (N)"으로 폼마다 자기 승인을 한 번에 보낸다. 사용자가 보류를 고른 폼은 보류로 남는다. C 선택은 유지한다. 실제 모델로 여러 지원을 맡겨 한 답에 모아 보여 주는지는 아직 돌려 보지 않았다. 이 문서의 A 복원 패치(`restore-a.patch`)는 이 변경 전 dev에서도 `application.ts`·`opportunitySearch.ts`에서 이미 적용되지 않는다.

## 2026-11-23 알 수 있는 칸은 채우고, 필수는 표시 (로컬, 미배포)

11/18 이후 "제출 안 됨"으로 끝난 웹 지원 42건 중 8건은 준비 때 본 필수 칸을 빈칸으로 승인한 뒤 실행에서 막혔다(연봉·추천인·후리가나 등). 이력서에 있는 학교도 빈칸으로 둔 사례가 있었다. `application` handbook(v28)의 "그래도 모르는 사실은 비워 두고"를, 프로필·이력서·문서·Memory에 있는 사실은 출처로 채워 확인받고 어디에서도 확인할 수 없는 사실만 비운다는 문장으로 바꿨다. 양식이 필수로 표시한 질문은 폼 항목에도 필수(`required`)로 표시한다는 사실을 더했다. 화면은 필수 칸에 '필수'를 붙이고, 필수 칸이 빈 채로 승인하면 한 번 알려 준 뒤 같은 답으로 다시 누르면 보낸다(막지 않음). 모델에게 가는 응답에는 비어 있는 필수 칸이 사실로 붙는다. C 선택은 유지한다. 실제 모델로는 아직 돌려 보지 않았다.

## 2026-11-23 웹 지원의 후보 요약 링크는 폼 체크 상태로 (로컬, 미배포)

웹 지원 64건 중 15건만 링크가 들어갔고, 빠진 49건 중 19건은 하퍼가 실행 때 `profile_link`를 넘기지 않았다. 그중 12건은 사용자가 채팅으로 승인한 것을 "체크 안 됨"으로 읽은 경우였다. `application` handbook(v29)에서 웹 지원은 그 역할에 연결된 폼의 체크 상태를 코드가 실행 때마다 따른다는 사실로 바꾸고, 하퍼는 사용자가 채팅으로 링크를 빼거나 넣어 달라고 했을 때만 `profile_link`(false 또는 회사·공고)를 넘긴다. 메일은 지금처럼 하퍼가 넘긴다. C 선택은 유지한다. 실제 모델로는 아직 돌려 보지 않았다.

## 2026-11-23 지원 메일 서명에 전화번호를 넣지 않기 (로컬, 미배포)

최근 30일 후보 Gmail로 보낸 첨부 메일 39통 중 5통의 본문에 휴대폰 번호가 있었다. 지원 메일은 서명 아래에 후보 요약 링크 P.S.가 붙으므로 서명은 이름으로 끝내기로 했다(팀 결정). `application` handbook(v30)의 초안 문장 뒤에 지원 메일의 서명은 후보자 이름으로 끝내고 전화번호는 사용자가 넣어 달라고 할 때만 쓴다는 한 문장을 더했다. 실제 모델로는 아직 돌려 보지 않았다.
## 2026-11-23 답변 끝맺음 (로컬, 미배포)

운영 대화에서 Harper가 결과 보고, "이해했어요", 사과로 끝나면 사용자가 "그래서 다음은?"이라고 되물었다. main prompt 끝에 `## Ending a reply` 절을 더했다. 현재 요청과 기존 위임 안의 다음 일은 제안하지 말고 한다. 사람이 필요하면 그 요청으로 끝내되 채널의 답변 수단으로 쉽게 답하게 한다. 결과나 새 정보가 무엇을 바꾸고 다음에 무엇이 오는지(열려 있는 관련 작업 포함) 말한다. 마무리하는 대화는 닫는다. "항상 질문으로 끝내라"는 규칙은 바로 할 일을 허락받는 질문을 늘리므로 넣지 않았다. 같은 내용을 Communication 문단 안에 넣은 두 안은 효과가 없었다. 첫 문단의 "A clear small request can finish within that scope"를 바꾸는 실험도 효과가 분명하지 않아 되돌렸다. C 선택은 유지한다. A 복원 패치는 `mainPrompt2.ts`에서 충돌할 수 있으니 `git apply --check`로 먼저 확인한다. 전후 결과와 남은 문제(CV 수정 보고 사례, 남아 있는 "원하시면" 제안)는 [답변 끝맺음 평가](../evaluation/career-reply-continuation/reports/2026-11-23-ending-a-reply.md)에 있다.

## 2026-11-24 대화의 목표를 '결정 돕기'에서 '회사와의 대화'로 (로컬, 미배포)

사용자는 Harper가 추천하고 끝내지 않고, 마음에 드는지와 이유를 듣고 지원과 연결까지 이끌기를 바랐다. 강압적인 규칙은 원하지 않았다. main `## Work toward the outcome`의 첫 문단에서 "Help the candidate decide what to do next."와 "the candidate decides whether to approach anyone."을 지웠다. 그 자리에 성공을 '원하는 회사와 실제로 이야기하게 되는 것'으로 정의하는 문장을 넣었다. 끌리는 기회가 있으면 그 기회로 가는 일과 회사가 답할 확률을 높이는 일을 돕는다는 내용이다. 다른 문장은 지우지 않았다. 목적이 범위를 정한다는 문장과 권한 문장은 그대로다.

같은 대본으로 페르소나 네 명을 변경 전·후 한 번씩 돌렸다(기록 이름 "11/24 적극성 · 변경 전/후", `localhost:3200`, 운영 DB). 대본은 가입, 상황 답, 첫 추천, "○○ 괜찮네요", "나머지는 좀 별로예요" 순서다.

- **변경 후 늘어난 것:** 호진·Javier에서 관심 기회의 연락 경로를 찾았다. Suno 연구원이 공개 글에서 연락하라고 한 경로를 찾아 미국 취업 자격을 물었다. 'Suno 지원 조건 확인', 'AIsa 지원 준비하기' 같은 할 일도 만들었다. 변경 전 같은 자리에는 'Sierra 역할 확인하기' 정도였다.
- **그대로인 것:** 채팅은 여전히 "어떤 점이 끌리세요?" 같은 선호 질문으로 끝났다. 다음 메시지가 다른 기회 이야기("나머지는 별로예요")면 세 명 모두 그 이유만 묻고, 관심 기회의 흐름을 놓았다. Shaun은 변경 전에만 '지원 준비' 선택지 버튼이 나왔다.
- **부작용:** 시장만 보려는 Chris에게는 두 조건 모두 지원을 권하지 않았고 마무리 말에 대화를 닫았다.
- **한계:** 사람마다 한 번씩만 돌렸고 웹 검색 결과가 실행마다 달라, 차이의 일부는 흔들림일 수 있다.

## 2026-11-24 main prompt를 마크다운으로 (로컬, 미배포)

사용자 요청으로 Career main prompt 본문을 [main.md](../../src/lib/career/prompts/main.md)로 옮겼다. `mainPrompts.ts`는 이 파일을 import해 `{internal_opportunities}`(공유 문단 [internal-opportunities.md](../../src/lib/career/prompts/internal-opportunities.md)), `{output_language}`, `{positions_tab_label}`만 채운다. 화면 표시 계약은 `mainPrompt2.ts`에서 [textChatDisplay.ts](../../src/lib/career/prompts/textChatDisplay.ts)로 이름을 바꿨다. 안 쓰던 옛 main prompt(`CAREER_MAIN_PROMPT`)와 다른 미사용 프롬프트는 `prompts/archive/`, dev 말투 실험(friendly)과 끝맺음 평가의 `light` 변형은 `prompts/experiments/`로 옮겼다. 조립 결과는 맨 앞 빈 줄 하나가 빠진 것 말고 글자까지 같다(professional·friendly, 한국어·영어). C 선택은 유지한다.

- A 복원 패치(`restore-a.patch`)와 `scripts/evaluation/careerAutonomyGuidance.ts`의 과거 commit 재생은 `mainPrompt2.ts`를 기준으로 한다. 이 변경 이후 commit에는 그 파일이 없으므로, 복원하려면 A의 본문을 main.md에 옮겨 적는다.

## 2026-11-24 정기 실행이 기회 도구로 시작 (로컬, 미배포)

사용자는 Haiku 정기 추천이 웹 검색만 하다 끝나고, 저장된 검색이나 후보를 읽고 역할을 한 번에 본 뒤 골라 추천하는 흐름으로 간 적이 없다고 했다. 원인은 도구였다. background 실행은 selector 없이 고정 묶음(`CAREER_BACKGROUND_PRELOAD`: 예약·발송·회사 연락)으로 시작하고, 늘 열린 도구 가운데 탐색 수단은 `web_search`·`open_url`뿐이었다. `search_opportunities`·`read_matching`·`get_role_context`·`upsert_opportunities`는 모델이 직접 불러와야 열렸다.

- 정기 실행은 `careerBackgroundPreload`로 `opportunities`와 `opportunity_search`를 더해 시작한다. 다른 background 실행은 그대로다. 같은 고정 입력에서 첫 호출 도구가 23개에서 32개가 되고, 위 다섯 도구가 처음부터 들어간다. 입력은 도구 설명 약 2.9만 자와 handbook 약 5천 자만큼 늘었다.
- 탐색을 잇는 정기 실행(정기 확인 예약, 매칭을 이어 가는 예약, 공개 자료 변화: `isCareerDiscoveryRun`)은 재방문 호출과 같은 함수로, 그 매칭에서 아직 추천하지 않은 상위 후보 10개와 검색 상태를 함께 받는다. 실행이 특정 매칭을 이어 가면 그 매칭을 읽고, 검색 기록이 없으면 옛 후보를 대신 넣지 않는다.
- 순서를 지시하는 문장은 넣지 않았다. LLM 지도와 run debug 미리보기, 정기 실행을 쓰는 평가 두 개(`evalCareerAgentAutonomy`, `evalCareerFirstMessage`)도 같은 선택을 쓴다.
- 확인: 첫 호출 도구 목록을 변경 전후로 조립해 비교했고, 후보 읽기는 실제 SQL 테스트에 매칭 지정 사례를 더했다. 실제 Haiku 정기 실행을 다시 돌려 행동이 바뀌는지는 확인하지 않았다.

## 2026-11-24 main prompt를 harper.md로, 일하는 방법을 skills로 (`claude/harper-redesign`, 로컬, 미배포)

[재설계 구현 계획](../harper-redesign/implementation-plan-ko.md)에 따라 Harper 런타임의 기본 지침을 [harper.md](../../src/lib/career/prompts/harper.md) 하나로 바꿨다. 채팅·메일·음성·백그라운드의 모든 호출이 이 글로 시작한다. `mainPrompts.ts`의 `buildHarperPrompt`는 `{output_language}`만 채운다.

- **skills:** handbook, capability 목록, 상황별 지침이 하던 일은 [skills/](../../src/lib/career/skills/)의 skill 14개가 맡는다. 색인(이름과 쓰는 때 한 줄)은 늘 들어가고, 런타임이 일의 종류를 알면 본문을 처음부터 넣는다. 어느 사건에 어느 skill을 넣는지는 LLM 지도 `redesign.json`의 표를 `skills/preload.ts`로 옮겼고, 둘이 같은지는 테스트가 확인한다. `first-conversation`은 첫 연락, 웹 채팅의 사용자 메시지 6개까지, 재방문, 가입 양식을 마치지 않은 사람에게도 넣는다.
- **덜지 않은 것:** 초기 대화의 "Getting to know a new user" 블록은 11/24 사용자 결정대로 한 글자도 바꾸지 않고 `first-conversation`으로 옮겼다. `first-conversation.test.ts`가 원문과 같은지 확인한다.
- **dev 실험:** 대화 버전 ‘friendly’는 harper.md `## How you talk`의 첫 문단을 바꾼다. 그 자리에 맞게 [friendly-voice.md](../../src/lib/career/prompts/experiments/friendly-voice.md)를 같은 뜻으로 새로 썼고, 옛 문단은 legacy용 `friendly-voice-legacy.md`로 남겼다. 끝맺음 평가의 `light` 변형은 `### Ending a reply`를 바꾼다. 프롬프트 실험 파일은 `harper` section이 있을 때만 harper.md를 바꾼다.
- **되돌리기:** `CAREER_AGENT_RUNTIME=legacy`로 두면 한 release 동안 main.md(C 본문)와 handbook을 쓰는 옛 경로로 돌아간다. 코드는 되돌리지 않아도 된다. 이 문서 위쪽의 C 선택과 A 복원 패치는 legacy 경로에만 해당한다.
- **확인한 것:** harper.md에서 `{output_language}`만 바뀌는지, friendly가 그 문단만 바꾸는지, 14개 skill의 frontmatter와 본문 크기(o200k 5천 토큰 이하, 가장 큰 `first-conversation`이 약 2,400토큰)를 테스트로 확인했다. legacy friendly와 legacy `light` 변형은 글자까지 예전과 같다. 실제 모델로는 돌려 보지 않았다.

## 2026-11-26 지원은 시작 폼에서 한 번에 묻고 진행을 보여 주기 (로컬, 미배포)

최근 7일 공고가 연결된 지원 요청 399건 중 67건만 제출됐다. 159건은 확인 폼에 답이 없었고, 28건은 폼에 답한 뒤 로그인·Gmail을 다시 물어 멈췄다. 한때 시작 폼 없이 준비 뒤 한 장으로 묻는 안을 골랐지만(폼이 뜬 시점별 답한 비율이 1분 안 58%, 1~10분 44~55%로 비슷함, 11/12~25, 801장), 사용자가 11/26 16:39에 확인 폼을 다시 넣고 대신 제출까지 어느 단계인지 실시간으로 보여 주는 패널을 두기로 했다. 진행을 따라갈 수 없는 것이 사용자 쪽의 가장 큰 문제라는 판단이다. `application` handbook(v33):

- 지원을 맡으면 그 자리에서 시작 폼 하나로 묻는다. 공고 목록, 맡기는 범위(`submit_scope`: 새로 물을 게 없으면 제출까지 맡기기 / 제출 전에 한 번 보기), 프로필·문서·지난 답으로 알 수 없는 공통 사실(희망 연봉 등), 'Harper 후보 요약 링크 넣기', 필수 동의는 필요한 범위로 맡기고 선택 동의는 체크하지 않는다는 안내. 계정으로만 지원받는 사이트가 있으면 로그인 기억하기(`save_login`)를 체크된 채 담는다(사용자가 끌 수 있음).
- 이력서가 둘 이상이면 공고마다 보낼 이력서를 document 항목으로 담고, 가장 맞는 파일을 미리 골라 이유를 한 줄로 적는다(사용자가 말한 파일, 근거가 없으면 가장 최근 파일). "영문/국문" 같은 정해진 선택지는 쓰지 않는다(사용자 11/26: 국문 이력서가 여러 개인 사람도 있음). 최근 30일 Harper로 지원을 진행한 585명 중 291명이 저장된 이력서가 둘 이상이고 141명은 셋 이상이다.
- 제출까지 맡겼고, 답이 모두 사용자가 준 사실(시작 폼 포함)에서 왔으며, 새 질문·Harper가 새로 쓴 서술형 답이 없으면 검토 폼 없이 시작 폼 답으로 제출한다. 제출 전에 보겠다고 했으면 검토 폼에 채운 답 전체를, 그 밖에는 새 질문(같은 질문은 한 번)과 새로 쓴 답만 담는다. 프로필·이력서·Memory·지난 답에서 채운 칸은 다시 확인받지 않는다(예전 v28의 "채워 확인받는다"를 이 기준에 맞춤). 지원 폼 464장 중 224장에는 Harper가 채운 150자 넘는 글이 있어 그런 지원은 계속 검토 폼이 나온다(글자 수로 센 대략값).

코드:
- 역할이 연결된 새 준비는 브라우저를 열기 전에 공고가 닫혔는지 본다(`browser/postingCheck.ts`: Harper에서 이미 마감, HTTP 404·410, 분명한 마감 문구). 닫혔으면 브라우저를 열지 않는다.
- `save_login`은 폼 답이 권한일 때 그 답에서 `save_login`을 실제로 체크한 경우에만 켠다.
- 시작 폼(역할 + `submit_scope`, `save_login` 또는 `apply_postings`)에도 후보 요약 링크 칸을 코드가 넣는다(`shareLinks/formGuard.ts`). 검토 없이 제출하면 이 칸의 선택이 링크를 정한다. 시작 폼에서 이미 물었으면 그 웹 지원의 검토 폼에는 칸을 다시 넣지 않고, 링크는 그 역할에 연결된 폼 가운데 칸이 있는 가장 최근 폼의 선택을 따른다(v32 전에는 새 질문만 담은 검토 폼이 가장 최근이면 링크가 빠졌다).
- 맡기는 범위(`submit_scope`)는 "제출까지 맡기기"를 고른 채로 둔다(v33; 11/26 15:16 사용자 결정. v32까지는 기본값을 적지 않아 실제 실행에서 "먼저 보기"가 골라진 채 왔다).
- 공고 목록은 id가 `apply_postings`인 multiselect(option id = role ID, 모두 선택된 채)로 담고, 사용자가 선택을 푼 공고는 시작하지 않는다. 진행 패널은 그 답을 읽어 뺀 공고를 목록에서 지운다(v32).
- 지난 답 뒤에 저장된 지원 검토 폼을 이번 웹 답이 `[[form:id]]`로 놓지 않았으면 답 끝에 붙인다(`forms/replyFormMarkers.ts`). 11/19~25 새 검토 폼 418장 중 21장이 어느 답에도 안 나왔다. 같은 대화의 다른 브라우저 준비가 30분 안에 시작해 아직 돌고 있으면 한데 모아 보여 주도록 붙이지 않는다(나중에 묶어 보여 준 12장).
- 입력창 위 진행 패널은 Harper의 말이 아니라 기록(폼과 답, 브라우저 실행·세션, 발송)으로 공고마다 단계를 계산해 `/api/talent/work`와 함께 준다(`career/applicationProgress/`). 큰 단계는 지원 확인 → 회사 양식 채우기 → 내 답 확인 → 제출 4개로 고정하고, 로그인·메일 인증 코드·새 질문·다시 시도는 그 안의 작은 줄로 끼워 진행률이 뒤로 가지 않게 한다.

C 선택은 유지한다. 실제 모델로는 아직 돌려 보지 않았다.

## 2026-11-26 준비 때 칸 채우기, 여러 공고 준비를 한 번에 (로컬, 미배포)

제출 단계에서 멈춘 50건 중 13건은 칸을 채워야 보이는 질문(고르면 생기는 칸, 2페이지 질문, 글자 수 제한)을 제출하면서 처음 만났다(11/12~25). 제출된 74건 중 36건이 검토 폼을 두 번 이상 받았다. 여러 공고를 맡겨도 준비는 하나씩 돌았다: 11/24 뒤 준비 358번 중 함께 시작한 것은 1쌍이다. 모델이 공고마다 조사와 준비를 끝내고 다음 공고로 갔다. 사용자가 11/26 둘 다 "진행"으로 정했다. `application` handbook(v32):

- 준비 task에 프로필·이력서·문서·Memory·이 대화의 지난 답에서 확인한 사실을 담는다.
- 맡은 공고들의 공식 지원 경로를 먼저 모두 확인하고, 준비는 `use_browser` 한 번에 `runs` 목록으로 시작한다.

코드(`browser/tool.ts`):
- 준비 지시문: 주어진 사실로 칸을 채우며 마지막 페이지까지 간다. 파일 첨부, 동의 체크, 인증 요청, 최종 제출은 하지 않는다. 모르는 칸은 비워 두고 추측하지 않는다. 결과에 채운 값, 비운 칸, 채우다 새로 나온 질문, 마지막 페이지에 남은 것을 적는다. 준비가 제출했다고 보고하면 다시 내지 말고 사실대로 알리라는 줄을 결과에 붙인다. 제출 여부를 기록한 뒤 준비 960번 중 제출된 것은 0번이다.
- `runs`: 준비 목록(최대 10개)을 받아 각각 새 브라우저로 동시에 돌린다(한 번에 최대 5개). 항목마다 요청 id가 따로라 이어 하기에서 같은 실행을 다시 찾는다. 같은 역할이나 같은 항목이 두 번 있으면 아무것도 시작하지 않는다. 답은 시작한 준비가 모두 끝날 때까지 기다린다(`careerContinuations`).
- 도구 설명: 제출은 준비한 브라우저가 열려 있으면 그 `session_id`로 이어서 파일·동의만 더하고, 닫혔으면 새 브라우저에서 승인받은 답을 다시 채운다(다시 묻지 않음).

실제 모델로는 아직 돌려 보지 않았다.

## 2026-11-27 같은 질문 다시 묻지 않기, 계정·동의·작은 차이로 멈추지 않기 (로컬, 미배포)

11/26~27 실제 제출 측정에서 같은 사실(출생 연도, 알게 된 경로, GitHub 등)을 공고마다 다시 물었고, 계정이 있는지 묻지 않고 로그인 창부터 열었다. "선택"이라 표시됐지만 없으면 제출이 막히는 동의, 링크 넣을 칸이나 'Harper' 선택지가 없는 양식에서 멈추고 다시 물었다(prod 7건). 막히는 질문 하나를 채팅 문장으로만 묻고 3시간 기다린 지원도 있었다. 회사마다 계정을 만드는 ATS의 공고 23건과 로그인이 필요한 한 채용 플랫폼의 공고 89개(62명)는 제출이 0건이었다(11/12~25). `application` handbook(v35):

- 로그인이 필요한 채용 플랫폼의 공고는 회사 공식 채용 페이지·ATS에 같은 공고가 열려 있으면 그 경로로 낸다. 같은 공고의 다른 경로는 대안이 아니다. 마감 공고의 비슷한 기회는 제안만 하고, 사용자가 고르기 전에는 다른 공고(같은 회사의 다른 공고 포함)를 준비하지 않는다.
- 시작 폼: 공식 경로가 없는 계정 사이트마다 select 하나(id `account_…`: 계정 있음 / 새로 만들기, 회사가 메일 지원을 받으면 메일로 지원). 계정 없이 공고를 빼는 것은 공고 목록(apply_postings)에서 선택을 푸는 것 하나로 둔다. 코드의 제출 확인과 진행 패널이 그 목록만 읽기 때문이다. Workday처럼 회사마다 계정이 따로인 ATS는 회사마다 묻는다. 로그인 창은 "계정 있음"일 때만 열고, 새 계정의 비밀번호는 사용자가 브라우저에 넣는다. 성별·인종·보훈·장애처럼 답하지 않아도 되는 신원 질문은 기본값 "답하지 않음"인 select 하나로 묻고 모든 준비·제출 task에 넣는다. 자격 요건과의 차이(경력 연수 등)는 그 공고 option 설명에 한 번 적고, 사용자가 남긴 공고는 그 차이로 멈추거나 다시 묻지 않는다.
- 동의: 필수인지는 표시가 아니라 없으면 제출이 막히는지로 본다. 제출까지 맡겼으면 묻지 않고 체크해 결과에 적고, 마케팅·인재풀 같은 선택 동의는 체크하지 않는다. 민감정보 처리 동의는 맡긴 범위와 상관없이 검토 폼에서 회사마다 한 줄로(어떤 정보, 목적, 보관 기간, 동의하지 않으면 어떻게 되는지) 묻고, 여러 공고를 함께 맡았으면 한데 모은 검토 폼에서 한 번에 묻는다. 제출 때 처음 나온 것만 그때 따로 묻는다(11/27 사용자 결정: 민감정보 동의는 다른 동의와 따로 받아야 해서 Harper가 알아서 체크하지 않음). 정책이 바뀌면 이 한 문장만 고친다.
- 지원자에게 불리하지 않은 차이는 가장 가까운 사실로 답해 진행하고 결과에 적는다. 지원을 막는 질문은 하나뿐이어도 검토 폼 항목으로 묻는다(채팅으로만 물은 질문은 진행 패널과 다시 알림에 사용자 차례로 보이지 않는다). 지원 경로 질문은 묻지 않고 Harper로 답한다.
- 준비 전에 이 대화의 지난 답과 이 지원의 앞선 브라우저 실행이 입력한 값을 찾아 채운다. 실행 직전 접수 기록은 Harper의 실행 기록·접수 메일·사이트의 지원 내역으로 보고, 새 브라우저에 다시 불러온 초안은 제출 기록이 아니다. 메일 링크 인증은 Gmail이 연결돼 있으면 그 메일의 링크를 같은 브라우저 세션의 새 탭에서 열고, 아니면 링크를 붙여 달라고 한 번 분명히 묻고 Gmail 연결을 제안한다.

코드:
- 시작 폼과 웹 지원 검토 폼(`shareLinks/formGuard.ts`의 판정)을 저장할 때 빈 text·select 항목을 이 대화의 지난 답(`readCareerFormAnswers`, 같은 질문 키)으로 채운다(`forms/prefill.ts`). select는 선택지 이름이 그 답과 같을 때만 채운다. 동의·체크박스·문서·긴 글·여러 선택 항목과 시작 폼 자체의 선택(공고 목록, 맡기는 범위, 로그인 기억하기, `account_…`)은 채우지 않고, Harper가 넣은 값은 그대로 둔다. 채운 항목은 "Filled from earlier answers: …"로 Harper에게 알려 맞지 않으면 지우게 한다.
- 후보 요약 링크 지시문(`shareLinks/siteInstruction.ts`): 지원 경로 질문은 자유 입력이면 "Harper (<링크>)", 목록이면 "Harper", 없으면 "Other/기타"에 "Harper (<링크>)". 그 답에 링크가 들어가면 그것이 링크의 한 자리다. 넣을 곳이 없는 것은 멈출 이유가 아니다.
- `use_browser` 설명: 채팅으로 받는 것은 한 번 쓰는 코드뿐이고, 빠진 답·선택은 역할에 연결한 폼으로 묻는다. 메일 링크 인증(`verificationCode` email_link)을 처리한다. 그만두는 지원의 브라우저는 사용자에게 넘긴 중이어도 닫는다. 브라우저는 마지막 실행 뒤 30분 열려 있다(`browser/lifetime.ts`). 사이트가 제출을 확인한 실행 뒤에는 완료 화면 사진(`browser/receiptScreenshot.ts`)을 남긴 다음 바로 놓는다(`releaseAfterConfirmedSubmission`). 그 브라우저로 다른 공고도 다뤘고 그 지원이 아직 제출되지 않았으면 로그인째로 30분 열어 둔다. 브라우저를 멈추는 길은 이 서버가 찍고 있는 사진이 끝난 뒤에 멈춘다.
- 지난 답 읽기(`readCareerFormAnswers`)는 동의(consent) 항목도 뺀다. 한 회사에 준 동의는 다른 회사 지원에 다시 쓰지 않는다.
- 제출 브라우저 지시문(`browser/tool.ts`): 선택이라 표시됐지만 없으면 제출되지 않는 일반 동의는 체크하고 결과에 적는다. 민감정보 동의는 그 회사에 동의했다고 task에 있을 때만 체크하고, 아니면 체크하지 않는다. 그 때문에 제출이 막히면 멈추고 문구·정보·목적·보관 기간·거절하면 어떻게 되는지를 보고한다. 고르지 않은 공고의 제출은 코드가 거절한다(시작 폼의 apply_postings).

실제 모델로는 아직 돌려 보지 않았다.

## 2026-11-30 origin/dev 병합 뒤 Harper 런타임으로 옮긴 것 (로컬, 미배포)

origin/dev의 11/26~28 지원·연락 변경은 옛 경로(main.md, application handbook, 옛 도구 설명, 옛 배경 실행 지시문)에만 들어 있었다. 로컬 기본인 Harper 런타임은 이것들을 읽지 않으므로 같은 계약을 Harper 쪽 원본에 옮겼다.

- `browser` 도구: `ignore_closed`(마감 공고 확인을 넘기기), `resubmit_confirmed_by`(결과가 불확실한 지원을 다시 낼 때 사용자 메시지 ID)를 받는다. 실행기가 이 두 값으로 막고 안내하는데 Harper 도구에 칸이 없었다. 설명의 "준비는 읽기만 한다"를 "주어진 사실로 마지막 페이지까지 채운다"로 고쳤다. `runs`(준비 목록)는 옮기지 않았다. Harper는 한 답 안의 여러 `browser` 준비를 이미 함께 돌린다.
- `message` 폼: select·multiselect 선택지가 role ID이면 그 role의 이름을 보여 주고 id는 role ID로 둔다. 시작 폼의 `apply_postings`를 코드(`approvedRoles.ts`, 진행 패널)가 role ID로 읽기 때문이다.
- `update_settings` none: 메일까지 멈춘다는 사실과, 범위를 말하지 않은 중단 요청은 none이라는 계약(11/26 사용자 결정).
- application skill: 한 번에 묻는 시작 폼(`apply_postings`, `submit_scope`, 이력서, `save_login`, `account_…`), 검토 없이 제출하는 조건, 동의, 막는 질문은 폼으로, 메일 인증 링크, 불확실한 제출의 재제출.
- harper.md: 일하는 중 받은 질문에는 기다리는 작업 전에 먼저 짧게 답한다.
- 사건 입력: 남은 질문 메일 실행(`career_form_unanswered`)이 정기 실행으로 떨어지지 않고 폼과 함께 들어간다. /jobs 공고(Harper 자리 없음)에 준비된 공고는 첫 연락에 사실로만 넣었다. 첫 메시지에서 보여 줄지는 로컬 first-conversation skill("가입 직후 첫 메시지는 추천하지 않는다")과 origin 지침("맞는 2~3개를 보여 주고 대신 지원을 제안")이 부딪쳤고, 사용자가 origin 쪽을 골라 first-conversation skill에 그 경우를 예외로 적었다.

도구 설명 전체 30,278 → 30,847자(예산 31,000). 실제 모델로는 아직 돌려 보지 않았다.

## 2026-11-30 대화 중 추천을 빠르게, dev controls로 11/30 지침과 비교 (로컬, 미배포)

11/30 운영의 추천 요청 다섯 번이 각각 7~11분 걸렸다. 원인은 매 답에서 시장 전체를 확인하게 한 지침이었다([설계](../career-recommendation-speed-design-ko.md), [정본 2.20](../career-good-opportunity-recommendation-ko.md)). 바꾸기 전 지침 전체를 [snapshot](../../src/lib/career/prompts/snapshots/2026-11-30/README.md)에 저장했다.

- 빠르게(로컬 기본): harper.md `## Good opportunities`·`## Whether an opportunity is worth moving to`, `opportunity-search`·`recommendation-writing` skill, 답하기 전 확인을 고쳤다. 목표의 남은 후보, 경로를 한 번에 담은 검색 한 번, 회사 카드로 가져오고, 깊은 확인은 사람이 고른 기회에 한다.
- 꼼꼼하게: dev controls '추천 방식'에서 고르면 위 다섯 곳만 snapshot 글을 그대로 넣는다. 나머지 지침은 두 방식이 같다. 고른 값은 사용자 메시지 payload의 `careerRecommendationPace`로 이어 실행·큐 답장까지 간다. dev controls가 없는 경로는 기본값(`recommendationPace.ts`)을 쓴다.
- 추천 저장(`upsert_opportunities`)의 `target`이 공고 URL(새 공고는 가져온 뒤), 회사 사이트·LinkedIn 회사 페이지, 한 곳으로 정해지는 회사 이름, 결과에 찍힌 참조도 받는다. 저장은 회사 조사를 기다리지 않는다. 도구라서 두 방식에 같이 적용된다([설계 3.3](../career-recommendation-speed-design-ko.md)).
- 확인: 두 방식의 입력을 조립해 비교했다(`recommendationPace.test.ts`). 실제 모델로는 아직 돌려 보지 않았다.

## 2026-12-01 지원 양식은 open_url로 읽기, 로그인 플랫폼은 공식 경로부터, 메일 인증은 Gmail 연결로 (로컬, 미배포)

사용자는 지원 양식을 파악하려고 매번 `use_browser` 준비 실행을 여는 것이 너무 오래 걸린다고 했다. 11/30 측정에서 준비 실행은 지원 턴 시간의 38%였다(1회 중앙값 57초). 최근 21일 브라우저로 최종 제출한 공고 140건 가운데 113건(81%)이 Ashby·Greenhouse·Lever·Greeting·Ninehire에 있었고, 이 다섯 곳은 로그인 없이 공개 데이터로 양식을 준다. 같은 14일 동안 준비 실행 1,648건 중 199건(12%)은 원티드·리멤버·LinkedIn 같은 로그인 플랫폼에서 시작해 대부분 로그인 화면에서 멈췄다.

- `open_url`이 이 다섯 ATS의 공고를 읽으면 공고 본문 앞에 지원 양식(질문, 선택지, 필수 표시, 조건부 항목, 동의 원문)을 함께 돌려준다(`career/applicationForms.ts`). Ashby·Greenhouse는 공개 API, Lever·Greeting은 서버가 그린 지원 페이지, Ninehire는 사이트의 양식 endpoint를 읽는다.
- 같은 날 사용자가 더 넣을 ATS를 찾아보라고 해서 21일 준비 실행 전체의 지원 사이트와 공고 색인 규모를 보고 넓혔다. Workable(양식 endpoint), Rippling·Breezy(페이지의 서버 데이터), JazzHR·Teamtailor·Recruitee(서버가 그린 HTML 양식, 공통 파서)와, 회사 도메인에 Greenhouse를 넣은 공고(`gh_jid`, 쿠팡·인스타카트 등)를 더했다. 회사 도메인은 주소의 회사 이름으로 보드를 찾고, Greenhouse가 그 공고를 같은 도메인에 올려 둔 경우에만 쓴다. 넣지 않은 곳: SmartRecruiters(양식 API가 봇 차단), Personio(맞춤 질문 라벨을 누를 때 불러옴), RoundHR(칸이 코드로만 옴), 토스(Greenhouse 데이터 위에 자기 양식을 그림), Pinpoint(이력서 칸이 HTML에 없음), Workday·SuccessFactors(로그인 뒤 양식), hrmos·Dover(화면에서만 그림).
- 재생으로 확인하니 Ashby 공고 지원 요청에서 Harper는 공고를 `get_role_context`로 이미 읽어 `open_url`을 부르지 않고 바로 준비 실행으로 갔다. 그래서 역할 전문 읽기(jd full)도 공개 공고면 같은 양식을 붙인다(`talentOnboarding/tools.ts`). 요약 읽기는 검색·추천에서 자주 쓰여 붙이지 않는다. 양식이 붙은 뒤에도 Harper는 "확인된 사실을 미리 채워 두려고" 준비 실행을 불렀다. 원인은 준비를 브라우저 단계로 읽히게 한 기존 문장이었다: handbook의 "실제 지원 양식은 use_browser 준비 모드에서 채워 보며 확인하고, 준비 task에는 … 사실을 담는다"와 "준비는 use_browser 한 번에 runs 목록으로 함께 시작한다", skill의 "The actual form … is seen by preparing it in Harper's browser", "start the preparations together", 리뷰 절의 브라우저 괄호, 도구 설명과 겹치는 준비·제출 실행 설명, use_browser 설명의 task에 넣을 사실 목록(profile, resume, …). 처음에는 반대 문장(준비 실행은 양식을 읽을 수 없을 때만)을 덧댔다가, 사용자 지적으로 되돌리고 이 문장들을 지웠다. 양식을 어디서 읽는지는 open_url 설명 한 문장과 도구 결과가 알린다. 지운 뒤 handbook은 47자, skill은 403자, use_browser 설명은 112자 짧아졌다. 지운 상태로 재생하면 원티드 공고는 브라우저를 열지 않고 공식 경로부터 찾았다(1/1). FuriosaAI(Greenhouse)는 양식을 받고도 준비 실행을 불렀다(2/2). 양식 머리말에 출처별 사실(정의 데이터는 전체 필드, HTML은 답하기 전 화면)을 넣고, browser 설명에 제출 실행이 새 브라우저에서도 채운다는 계약을 넣어도 2/2였다. 남은 끌림은 도구 계약 자체다. 지원하기 버튼 문구가 "준비해서 보여줘"이고, browser의 기본 모드 이름이 prepare이며 설명이 "task의 사실로 칸을 끝까지 채운다"이다. 덧댄 지침("준비 실행은 양식을 읽을 수 없을 때만")만 2/2로 막았다.

이어서 사용자는 browser는 그냥 browser이고 도구 설명에 안내를 넣지 말라고 했다. 모델에게는 `mode`(prepare/execute) 대신 `submit` 하나만 보인다(넣지 않으면 아무것도 내보내지 않음, `browser/submitFlag.ts`가 실행기의 두 모드로 바꾼다). 운영 `use_browser` 설명은 실행 계약만 남겨 7,495자에서 약 2,500자, Harper `browser` 설명은 960자에서 702자가 됐다. 같은 날 사용자는 원티드 같은 로그인 플랫폼 공고는 계정을 묻지 말고, 사용자가 그 링크에서 직접 지원하게 하고, 이력서와 회사 최근 소식에 비춘 직접 지원 메일을 준비해 같이 보낼지 묻게 하라고 했다(작은 회사는 직접 메일에 더 잘 답한다). handbook과 skill의 플랫폼 로그인·계정 문장을 그렇게 바꾸고, 계정 select는 Workday처럼 회사마다 계정을 만드는 ATS에만 남겼다. 재생 결과: FuriosaAI는 준비 실행 없이 1/2(나머지 1번은 양식 화면 확인 실행), 원티드는 2번 모두 계정을 묻지 않고 직접 지원을 안내하며 이력서와 담당자 메일 초안을 만들었다. 메일은 아직 회사 최근 소식을 담지 않았고, 한 번은 보낼지 카드로 물었지만 한 번은 경험을 묻는 질문으로 끝났다.
 이 기능 전에 저장된 같은 주소의 페이지는 한 번 다시 읽어 양식을 붙인다(contract `public-application-form-v1`). 실제 공고로 돌려 보니 0.2~0.8초가 걸렸고, Granola 공고는 준비 실행(75초)이 본 9개 항목과 같았다.
- 지원 지침(handbook v36, application skill): open_url 결과에 양식이 있으면 그것으로 확인하고, 없을 때만 준비 실행으로 확인한다. 로그인 플랫폼은 "로그인 전에는 브라우저로 열어도 양식을 볼 수 없다"는 사실을 적고, 웹 검색으로 공식 채용 페이지나 ATS부터 찾게 했다.
- 메일 인증: 사이트가 지원자 메일로 코드나 링크를 보내면 Gmail이 없는 사람에게 코드·링크를 붙여 달라고 하지 않고, 인증은 Harper가 할 테니 Gmail 읽기를 연결해 달라고 부탁한다. 연결되면 기존 `gmail_connected` 사건(`background/gmailReview.ts`)이 같은 지원을 깨운다. 사용자가 채팅으로 보낸 코드·링크도 그대로 쓴다. `use_browser` 도구 설명의 "링크를 여기에 붙여 주세요" 예시 문장은 지웠다.

제출 실행은 준비 실행 없이도 시작된다(지난 21일 제출의 절반은 새 브라우저에서 다시 채웠다). 준비 실행이 하던 마감 확인은 준비를 건너뛴 공고에서는 제출 실행 때 드러난다.

기준 점검(같은 날 마지막): '공고 읽기(open_url, get_role_context full)에 양식이 오면 그것을 쓰고, 안 오면 브라우저로 열어 양식을 확인한다.' 앞서 원인 문장을 지울 때 이 기준까지 지워져 handbook·skill에 양식을 어디서 보는지가 없었고, harper.md는 브라우저를 '쓰고 제출하는 데'로만 소개했다. 기준을 한 문장씩 제자리에 되돌리고 harper.md의 브라우저 소개를 '공고 읽기에 없는 양식을 보고, 채우고 제출하는 데'로 고쳤다. EU Greenhouse 공고는 `boards-api.eu`가 없어 읽지 못하던 것을 고쳤다. 코드 판정 규칙으로 21일 준비 실행 1,323건을 나누면 양식을 읽는 ATS 38%, 로그인 플랫폼 18%, 계정 ATS(Workday 등) 6%, 확인했지만 못 읽는 ATS 3%, 그 밖의 회사 사이트 35%다. 표본 22개 중 18개를 읽었고, 못 읽은 4개는 내려간 공고 2개, gh_jid 없는 회사 사이트 1개, 고치기 전 EU Greenhouse 1개였다. 재생(쓰기 없음, gpt-6.1-terra): 새 런타임과 운영(legacy) 런타임 모두 Greenhouse 공고는 역할 읽기의 양식으로 시작 폼을 만들고 브라우저를 열지 않았고(각 1/1), 토스 공고는 양식이 없어 브라우저로 지원 양식만 조사했다(새 런타임 1/1, legacy 2/2. legacy 1번은 첫 안내만 하고 도구 없이 끝나 따로 셌다). 재생 환경은 브라우저 결과를 실제로 받지 않으므로, 브라우저가 본 양식으로 그다음을 잘 잇는지는 확인하지 못했다.

규칙을 harper.md로 옮김(같은 날 밤): 로컬 Thinking Machines Lab(Ashby) 지원에서 Harper가 양식을 브라우저 준비 실행(109초)으로 열었다(메시지 540592). 사람이 공고 화면을 보며 "그럼 지원해줘"라고 써서 런타임이 그 공고의 요약(`get_role_context` summary)을 넣었는데, 요약에는 양식이 붙지 않는다. harper.md는 브라우저를 '공고 읽기에 없는 양식을 보는 데'로 소개했고, `get_role_context`가 준 공고를 `open_url`로 '다시 읽지' 말라고 했다. 사용자는 지원에 양식이 필요하면 그 URL을 먼저 `open_url`로 읽고, 양식이 같이 오면 그것을 쓰고, 없으면 브라우저로 보는 규칙을 두기로 했다. ATS 목록은 지침에 두지 않는다. 처음에는 이 규칙을 skill에 넣었지만 재생 3번 모두 browser를 먼저 불렀다. 지원 버튼이나 보던 공고로 온 턴은 application skill을 미리 싣지 않아, 모델이 skill을 읽기 전이나 같은 단계에서 도구를 골랐다. 그래서 규칙은 harper.md의 Browser 소개 줄에 두었다. skill의 같은 문장과 harper.md의 '공고 읽기에 없는 양식', '다시 읽지'는 지웠다(harper.md +65자, skill −151자). 재생 결과(쓰기 없음, Sonnet 5.5)는 다음과 같다. Thinking Machines Lab은 3/3 `open_url`로 양식을 받았고, 브라우저 없이 35~37초에 확인 폼까지 갔다. 리멤버 새 요청은 2/2 웹 검색으로 회사 채용 페이지(Greeting)를 확인했다. 같은 공고가 없자 리멤버에서 직접 지원하라고 안내하고 이력서를 준비했으며, 계정을 묻거나 브라우저를 열지 않았다. 원티드 공고 둘 중 회사 자료에 지원 메일이 있던 곳은 메일 경로로 갔다(2/2). Anthropic 공고는 웹 검색으로 Greenhouse 공고를 찾아 `open_url`의 양식으로 확인 폼까지 갔다(2/2). 앞 턴이 원티드 로그인 브라우저를 이미 연 대화와 이전 준비가 남은 리멤버 대화는 그 상태를 이어 가서 판단에서 뺐다. 재생 환경은 Ashby 양식 조회(읽기 전용 GraphQL POST)를 막았고, 페이지 갱신 lease RPC에 null을 돌려 저장본이 있는 URL에서 읽은 양식을 버렸다. 둘 다 운영과 같게 고쳤다(`scripts/workspaceFit/env.ts`). 운영 코드도 같은 URL을 다른 요청이 읽는 중이면 이미 읽은 양식을 버리고 저장본을 준다(`talentOnboarding/openUrlTool.ts`의 lease 실패 분기).

## 2026-12-01 지원은 한 번만 확인받기: 다 준비한 뒤 한 장으로 묻고 승인하면 제출 (로컬, 미배포)

khj6051 계정의 David AI 지원에서 폼이 두 번 나왔다. 첫 턴(Sonnet 5.5)은 `open_url`로 Ashby 양식을 읽고 이력서까지 쓴 뒤, 답이 다 채워진 시작 폼을 보였다. 그런데 `submit_scope` 기본값이 '제출 전에 한 번 더 보여주세요'였다. 지침은 시작 폼 → 준비 → 검토를 다른 단계로 두었고, Harper가 새로 쓴 것(이력서)이 있으면 검토를 한 번 더 하라고 했다. 폼 답변 턴은 기본 모델(gpt-6.1-terra)로 돌았고, 같은 내용의 검토 폼을 다시 만들었다. 사용자는 지원이 '양식을 읽고 제출할 것을 전부 준비한다 → 한 번 확인받으면 제출한다'여야 한다고 했다. 정한 것과 이유는 [한 번 확인 설계](../career-apply-one-confirmation-design-ko.md)에 있다.

- application skill: "Taking it on"을 한 번 확인 계약으로 바꿨다. 준비를 먼저 끝내고 지원 확인 폼 한 장을 보인다. 폼에는 실제로 나갈 내용(웹 양식의 질문과 답, 메일의 받는 사람·제목·본문, 첨부)과 어디서도 못 찾은 사실만 담는다. 승인이 곧 제출 결정이고 승인 버튼도 그렇게 쓴다. `submit_scope`, 시작 폼의 `save_login`·`account_…`, "새로 쓴 게 있으면 검토를 한 번 더" 문장, 서술형 답 재료를 미리 묻는 단계를 지웠다. 계정 ATS는 양식을 보기 전에 로그인을 넘긴다. 메일 지원은 승인하면 그 사람의 Gmail로 보내므로, 보낼 수 없는 상태면 보내기 연결 카드를 폼과 함께 둔다. 11/26 "확인 폼은 둔다"는 확인 폼을 준비 뒤로 옮겨 검토와 합치는 것으로 바뀐다.
- `harper.md` "Delegating"과 `delegate` 도구 설명: "여러 공고의 지원 준비를 공고마다 다른 실행으로" 예시를 지웠다. 맡긴 실행은 폼을 저장할 수 없어서 한 장 확인과 부딪쳤다.
- 코드: 폼·통화 답변처럼 요청 선택이 기록되지 않은 원문으로 시작한 턴은 사람이 마지막으로 보낸 요청의 선택(모델 등)을 따른다(`chatTurn.ts`, `readCareerConversationChoicePayload`). Harper 답장은 그 턴이 돈 모델만 남기므로 읽지 않는다. 진행 패널은 '지원서 준비 → 내 확인 → 제출' 3단계다(`applicationProgress/build.ts`). Gmail 대기 카드는 지원 브라우저가 돌 때(읽기·제출) 뜨고, '지원 정보 확인 중' 문구는 제출이 아닌 실행에만 붙는다(`toolThinkingLog.ts`). legacy handbook은 바꾸지 않았다.
- 재생(쓰기 없음, 메시지 539618, 요청 1초 전 시점): 재생 환경의 열린 폼 읽기가 기준 시각 뒤 폼까지 보여 줘서 첫 재생이 나중 턴의 검토 폼을 내밀었다. `scripts/workspaceFit/env.ts`에서 고쳤다. 고친 뒤 Sonnet 5.5는 2/2, gpt-6.1-terra는 2/2가 확인 폼 한 장을 냈고 `submit_scope`는 없었다. Sonnet 1번은 Ashby 양식의 필수 항목(Preferred Full Name, LinkedIn 포함)을 그대로 담고 승인 버튼을 "이대로 제출"로 썼다. 승인 턴은 그 답장의 마지막 모델 입력에 '이대로 제출' 폼 답을 이어 붙여 시험했다(실제 턴 입력과 같지 않은 근사). Sonnet 3/3, terra 3/3이 다시 묻지 않고 승인한 값과 이력서 첨부로 바로 `browser` 제출을 불렀다. terra는 처음에 3/3 모두 이력서를 다시 물었는데, 재생에서 이력서 저장이 막혀 폼의 이력서 칸이 비어 있었기 때문이다.
- 재생에서 찾은 것 1, 브라우저 재확인: 새 지침에서 terra는 `open_url`로 Ashby 양식을 받은 뒤에도 2/2가 브라우저 준비 실행으로 같은 양식을 다시 '확인'했다(Sonnet 1/2). 바꾸기 전 지침(revision `425e3554d30b`를 모델 입력에만 끼워 재생)에서는 0/2였다. 시작 폼은 대략이어도 됐지만, 한 장 확인은 나갈 내용을 확정해야 해서 확인하려 드는 것으로 본다. skill 한 문장을 바꾼 두 후보는 2/2, 1/2로 거의 그대로였다. 공고 읽기 결과의 머리글을 "these are all its fields, including those shown only after earlier answers, and opening it in a browser shows no more"로 사실을 더 적자 1/3이 됐다(`applicationForms.ts`). 남은 재확인은 이 사례에서 사람에게 묻는 횟수를 늘리지 않지만 시간이 1분 남짓 더 든다. 운영 기록에서 다시 본다.
- 재생에서 찾은 것 2, 승인 버튼: terra는 승인 버튼을 "내용 확인하기", "검토 완료"처럼 써서 누르면 제출된다는 것이 드러나지 않았다(9번 중 6번. Sonnet은 2번 모두 제출을 말했다). 승인이 곧 제출이라 동의의 경계다. 모델 문구를 검사하지 않고, 지원 확인 폼(역할 + `apply_postings`, `submit_scope` 없음)이면 화면이 버튼 위에 "승인하면 Harper가 이 내용 그대로 지원서를 제출해요."를 붙인다(`formGuard.ts` `approvalSubmitsApplication`, `CareerInlineForms.tsx`). 재생한 폼 11장 중 1장(terra)은 `apply_postings`를 빠뜨려 이 안내가 붙지 않는다. 그 폼도 역할에는 연결돼 진행 패널과 제출 범위 확인은 그대로 돈다.


## 2026-12-01 첫 메시지는 추천 먼저, 기다리는 연결 소식, 끝난 진행은 늘 알리기 (로컬, 미배포)

사용자가 이탈 분석(3·4·5·10번)을 보고 정했다. 공고 없이 가입하고 말을 걸지 않은 사람은 첫 메시지에 추천이 없었고, 11/30 배포 뒤 Harper 자리가 없는 공고로 가입하고 준비된 공고가 있던 22명 중 9명(41%)도 첫 메시지에 추천이 0개였다. 결정과 근거는 [추천 정본](../career-good-opportunity-recommendation-ko.md) 3절 2026-12-01, 구조는 [하네스](../career-agent-harness-ko.md) 3.5 '가입 직후 첫 추천과 연결 뒤 기다림'에 있다.

- `first-conversation` skill: 첫 메시지는 소개 → 읽었다는 것 → 추천(첫 검색에서 가장 좋은 1~3개를 게시) → 질문 하나(선택지 버튼) 순서다(같은 날 채팅은 두 통으로 바꿨다, 아래). 맞는 게 없어도 가장 가까운 것 하나 이상을 보낸다. 자료가 없을 때만 질문 하나가 먼저이고, 그 답이 추천으로 이어진다고 말한다. Harper 연결 공고로 온 사람은 그 공고 뒤에 Harper가 고른 한두 곳을 덧붙인다. 가입 양식을 마치지 않은 사람에게는 멈춘 단계와 'LinkedIn·이력서를 답장이나 양식으로 주면 바로 추천, 없으면 하는 일 몇 줄'을 말한다. 메일로 가입을 마친 사람의 답장도 추천이 먼저다. "Getting to know a new user"의 둘째 문단(첫 검색 전에 다섯 개까지 묻기, 11/27)을 "추천이 먼저, 알게 되는 것은 다음 추천을 다듬는다"로 바꿨다. legacy 런타임의 같은 블록(`conversationPlan.ts`)은 그대로다(`first-conversation.test.ts`가 둘을 따로 고정한다). 예시 셋을 이 순서로 고쳤고, 회사 이름은 지어낸 것이다.
- `proactive-contact` skill: 가입 뒤 첫 기본 실행은 하루 뒤의 후속이고, 그사이 말을 나눈 사람에게는 건너뛴다는 사실. 하루 확인이 가져오는 것에 '회사에서 기다리는 연결의 소식'을 더했다.
- `follow-through` skill: 3일·7일 기다리는 연결에 말할 것(언제 닿았는지, 프로필을 열었는지, 결정이 없다는 것, 보통 걸리는 시간, 그사이 Harper가 하는 일)과 말하지 않을 것(누가 몇 번 봤는지, 다른 후보, 회사 메모). 회사가 진행을 끝내면 사유 없이 늘 알린다.
- skill 미리 넣기(`preload.ts`, `redesign.json`): `kickoff`·`onboarding_done`에 `recommendation-writing`을 더했다. 새 사건 `introduction_waiting`은 `follow-through`를 받는다.
- 입력 사실: 가입 뒤 첫 검색 결과(채팅은 결과 메시지에, 메일은 그 답장에), 가입 양식을 마치지 않은 사람의 멈춘 단계와 고른 것, 하루 뒤 후속이라는 사실, 기다리는 연결의 사실은 코드가 준다. skill은 이 사실이 있을 때 어떻게 쓰는지만 말한다.
- 같은 날 제3자 검토로 고친 문장: 첫 메시지에서 직접 검색하는 것은 첫 검색이 실패했거나 시간 안에 끝나지 않았거나 아무것도 못 찾았을 때뿐이다(자료가 없으면 질문이 먼저). 자료가 이미 있는데 양식만 남은 사람에게는 "가입이 이것으로 끝난다"가 아니라 "양식을 마치면 내 기회로 간다"고 쓴다. 하는 일 몇 줄은 프로필의 소개나 경력에 저장한다. 하루 뒤 후속에서 검색할 자료가 없으면 그 한 가지를 다시 묻는다.
- 같은 날 이어서 바꾼 것(사용자 결정, 첫 메시지가 검색 시간만큼 늦었기 때문): 채팅의 첫 메시지는 검색을 기다리지 않는다. 첫 메시지는 소개 → 읽었다는 것 → 지금 찾고 있고 찾는 대로 따로 보낸다는 말 → 질문 하나다. 갖지 않은 기회를 늘어놓거나 약속하지 않고, 스스로 검색하지 않는다. 저장된 검색이 이미 있으면 그 후보를 첫 메시지에서 가져간다. 결과 메시지는 다시 소개하거나 같은 질문을 되풀이하지 않고, 그사이 그 사람이 쓴 말을 몇 마디로 받아 반영하며 이미 답한 것은 다시 답하지 않는다. 검색이 실패했거나 끝나지 않았거나 아무것도 못 찾았으면 결과 메시지가 직접 검색한다. Harper 연결 공고로 온 사람은 첫 메시지가 그 공고를 다루고, 결과 메시지가 첫 메시지와 겹치지 않게 Harper의 한두 곳을 더한다. 메일로 가입을 마친 답장은 그대로 한 통이다. 새 사건 `first_recommendations`는 `first-conversation`과 `recommendation-writing`을 받는다. 결과를 기다리는 동안의 채팅 답장은 '첫 검색이 돌고 있고 결과는 따로 간다'는 사실을 받고, skill도 그 답장은 말에 답하고 후보는 결과 메시지에 맡긴다고 말한다("Getting to know a new user"의 '찾은 것을 가져간다'에도 이 예외를 괄호로 붙였다). 결과 메시지의 직접 검색은 검색이 실패했거나 아무것도 못 찾았을 때만이고, 아직 도는 검색이었으면 저장된 검색부터 읽는다. 예시는 첫 메시지와 결과 메시지 둘로 나눴다. `proactive-contact`: 하루 뒤 후속이 '최근 채팅 메시지를 못 봤다'는 사실을 받으면, 거기서 추천한 것도 그 사람에게는 새것이라 가장 좋은 것을 앞세울 수 있다. 같은 날 제3자 검토로 이 셋을 넣었다.

되돌리기: skill 셋과 `preload.ts`·`redesign.json`·테스트 두 개를 `36227457`의 내용으로 되돌리면 첫 메시지가 질문 먼저로 돌아간다. 그때 첫 메시지 입력(`background/runStart.ts`의 `firstMessageInput`)과 결과 메시지 실행(`queueFirstRecommendations`)도 함께 빼야 한다. 남기면 후보를 받고도 쓰지 말라는 지침과 부딪친다. 두 통 흐름만 되돌리려면 `firstMessageInput`이 다시 첫 검색(`firstRecommendationsInput`)을 부르게 하고, `server.ts`의 `finishCompletedCareerRun`에서 `queueFirstRecommendations`를 빼고, skill의 첫 메시지 문단과 예시를 한 통으로 되돌린다. 실제 모델로는 아직 돌려 보지 않았다.

## 2026-12-02 끝맺음 조건을 걷고 짧은 지침과 예시로 (로컬, 미배포)

추천 답이 매번 "A와 B 중 어느 쪽이 끌리세요?"로 끝났다. 사용자 결정에 따라 끝맺음 조건을 지우고, Muse식 한 문장과 사용자 예시 세 가지만 남겼다. 바꾼 곳은 harper.md `Ending a reply`·`How you work`, 빠르게 방식의 답하기 전 확인(`events/channels.ts`), `recommendation-writing`의 첫 예시 끝과 반응 절이다. 중간·꼼꼼하게 방식의 스냅샷과 legacy main.md는 그대로다. 근거와 남은 확인은 [추천 정본](../career-good-opportunity-recommendation-ko.md) 8절의 2026-12-02 항목에 있다.

## 2026-12-02 지원은 뒤에서, 이력서는 새로 쓰고 바뀐 점을 남기기 (로컬, 미배포)

[뒤에서 도는 지원 설계 9절](../career-background-apply-and-resume-tailoring-design-ko.md)을 구현하며 지침을 지금 구조에 맞게 고쳤다. 덧댄 예외 문장은 없다.

- `harper.md` "Delegating": 기본은 직접 하되, 몇 분 걸리고 단계마다 사람이 필요 없는 일(지원 준비, 여러 회사 깊은 조사)은 뒤에서 돌려 대화를 비운다. 같은 목적으로 열린 일이 있으면 `replaces`로 그 일에 더한다. "조각마다 실행 하나"를 지웠다.
- application skill: "In the background" 절을 더했다(대화에서는 맡기고, 맡긴 실행이 확인 폼까지 하고 `message`의 `form_items`만으로 저장). "Preparing"의 맞춤 이력서를 resume skill에 따라 이 공고용으로 쓰는 이력서로 바꾸고, 확인 폼의 이력서 줄은 맞는 이유만 쓴다(바뀐 점은 폼에서 열림).
- resume skill "Deliver and save": 역할·지원용 버전은 통째로, 필요한 만큼 자유롭게 쓰고 `built_from`과 `notes`(어디를 왜)를 남긴다. 확정 단계는 없다. 업로드 원본에서 만든 문서도 `built_from`에 원본을 둔다.
- 도구 설명: `delegate`에 `title`과 진행 중 변경 계약, `upsert_document`에 `notes`. 맡긴 실행 채널 규칙에 폼 저장과 진행 줄(`_uiStatusMessage`)이 그 사람에게 보인다는 사실을 더했다.
- 도구 JSON 총량은 31,690자로 예산 31,000자를 넘는다. 이번 변경이 약 300자를 더했고, 그 전에 다른 변경으로 이미 약 390자가 넘어 있었다(registry.test.ts).

## 2026-12-03 지원 버튼 턴은 판단·제안부터, 일하는 방식은 말하지 않기 (로컬, 미배포)

MangoBoost 원티드 공고의 지원 버튼 턴에서 Harper는 이 답장 안에서 공식 경로를 찾다가 놓쳤다. 그러고는 "원티드는 계정으로만 지원할 수 있어서요" 같은 내부 제약을 설명했다. 원인과 시험은 [뒤에서 도는 지원 설계 10.7절](../career-background-apply-and-resume-tailoring-design-ko.md)에 있다. 덧댄 예외 문장은 없다.

- `harper.md` Narration: Harper가 일하는 방식(도구, 파일, 내부 상태, 따르는 규칙과 한계, 스스로 하는 실행과 확인)은 사람이 할 일이나 결정이 바뀔 때만, 그 말로 한다. How you work의 앞글 문장에서 "and why, then do it in the same reply"를 덜었다.
- 빠르게 방식의 답장 전 확인(`events/channels.ts`): "도구가 알아서 하는 일"을 "일하는 방식: 도구가 알아서 하는 일과 따르는 규칙"으로 넓혔다. 중간·꼼꼼하게 스냅샷은 그대로다.
- application skill: 첫 절 "Taking it on"이 이 답장(가진 것으로 제안하고 묻기)과 뒤 실행(답을 받은 뒤 경로·양식·사람 찾기)을 나눈다. "In the background"는 이 절로 합쳤고, 확인 폼 명세는 "One look before it goes out"으로 옮겼다.
- application skill 첫 절(같은 날 다시 고침): 지원 요청은 준비 전체의 동의다. 직접 메일과 이력서 보강은 첫 답장에서 회사와 사람을 보고 정해 말한다. 메일 판단 근거는 '이 사람이 이 자리에 내세울 근거의 강도'에서 '서류로는 전해지지 않을, 이 사람이 거기서 말할 수 있는 것'으로 바꿨다. 이력서는 본문이 없으면 읽고, 그 사람만 말해 줄 수 있는 것은 지금 묻는다. '지원 범위 밖의 제안'과 '가진 것으로만'은 지웠다.
- application skill "The route": 플랫폼 공고의 내부 규칙 이유("Harper doesn't apply through it")를 지우고 방법만 남겼다. 메일은 위 판단을 따라 결정하는 사람과 주소를 찾아 준비한다. "고르지 않은 것은 준비하지 말라"는 "고르지 않은 공고"로 좁혔다.
- 이력서: "지원 요청은 준비 전체의 동의"를 "준비는 지원 요청으로 시작한다"로 바꿨다. 이력서는 그 사람이 자신을 내보이는 것이라, 고치겠다고 이유와 함께 말하고 괜찮은지 묻는다. 지원 skill이 실리고 대상 공고가 있는 턴에는 주 이력서 본문을 공고 사실 뒤에 넣는다(`harper/input.ts` `buildWorkBundle`).

## 2026-12-06 인증 화면에서 멈춘 지원: 같은 브라우저에서 잇기와 코드 처리의 재료

11/27~12/4 Harper 브라우저가 낸 Greenhouse 지원의 약 80%에서 메일 인증 코드 화면이 떴다. 코드 화면에서 멈춘 직후 Harper의 답을 보면 terra는 21번 중 13번, Sonnet은 26번 중 4번 "브라우저에 직접 넣어 달라"고 했다. 그렇게 답한 턴 4개에는 모두 application skill이 실리지 않았다. 늘 실리는 browser 설명에는 "Passwords, sign-in, CAPTCHAs and QR codes are done by the person"만 있었고, 실행 결과는 인증 화면(`verificationCode`)을 보여 주지 않았다. 12/01 지침(browser 도구에 안내를 넣지 않는다)에 따라 설명에 코드 처리 문장을 더하지 않았다.

- browser 설명: "QR codes"를 skill·legacy 설명과 같은 "QR scans"로 고쳤다. 글자 수는 같다.
- 실행 결과(`formatBrowserToolResult`): 인증 화면을 연 채 끝난 실행에 사이트가 무엇을 어디로 보냈는지, 이 세션의 제출이 그 코드나 링크를 넣는다는 것, 화면이 브라우저와 함께(마지막 실행 30분 뒤) 닫힌다는 사실을 적는다. 브라우저가 멈췄으면 화면이 없어 새로 보내야 한다고 적는다.
- skill 싣기: 대화의 지원이 인증 화면에서 기다리면(브라우저마다 가장 최근 실행이 그 화면을 연 채 끝났고 브라우저가 아직 살아 있을 수 있음) 그 턴에 application skill을 싣는다(`chatTurn.ts`, `conversationAwaitsVerification`).
- 실행기: 제출 뒤 인증 화면에서 receipt `unclear`로 멈춘 시도를 같은 브라우저에서 이어 가면, 제출 방지 규칙이 그 화면을 가리키는 키로 따로 예약한다. 이 화면은 12/4 두 지원에서 "이미 보냈다"로 막혔다(두 모델 모두).

재생으로 확인하지 않았다. 실행 결과 문장과 skill 싣기가 terra의 답을 바꾸는지는 배포 뒤 코드 화면 직후 답을 다시 세서 본다.
