# LLM 설계·입력·검증 계약

회사·Career·온보딩·음성·이메일·Worker의 LLM prompt, context, tool, formatter, schema를 설계·수정·리뷰할 때 적용한다. 공통 판단·검증 원칙은 [Workspace Instructions](../../../AGENTS.md)를 따른다. 코드·문서 경로는 `harper_beta/` 기준이며, workspace 접두사가 있는 경로는 workspace 기준이다.

## 지적·확인 요청을 프롬프트 문장으로 옮기지 않는다 — 가장 먼저 지킨다

**사용자의 지적, 예시, "이런 상황에서 잘 동작하는지 확인해" 같은 요청은 참고할 거리다. 그 말에 맞춰 프롬프트를 한 문장씩 고치지 않는다.** 목표는 지금까지의 대화 전체와 설계 의도에 따른 이상적인 구현이다. 한 상황을 통과시키려고 덧댄 문장은 다른 모든 상황에서도 똑같이 읽힌다. 그런 문장이 쌓이면 프롬프트와 설계 문서가 조금씩 어긋나고, 모델은 서로 당기는 지시 사이에서 판단을 잃는다.

- 확인하다 문제를 찾으면 원인부터 찾는다. 원인은 대개 틀린 사실, 서로 부딪치는 문장, 실행기와 다른 계약, 입력에 없는 재료, 시험 환경이다. 그 원본을 고친다.
- 프롬프트를 고쳐야 하면 모델이 받는 입력 전체를 본다. 기본 지침, skills, 도구 설명과 결과, 채널 규칙, 사건 사실이 모두 들어간다. 같은 내용이 이미 어디에 있는지, 어디에 두어야 맞는지 정한다. 바꾼 문장이 다른 사람과 다른 상황에서 어떻게 읽힐지(부작용)도 따진다.
- 정본 설계 문서와 다르게 고쳐야 하면 문서를 먼저 고치고 이유를 남긴다. 사용자의 말 하나에 따라 고쳤다가 다음 말에 따라 되돌리지 않는다.
- 사례(2026-11-25, 재설계 브랜치). "부족한 정보를 알아서 찾는지" 확인 요청을 받고 지원 skill에 "연결된 메일과 전 직장의 공개 자료"를, 연락 경로 skill에 "회사 카드의 전 동료·메일 속 사람"을 덧붙였다. 둘 다 한 동작만 겨냥한 문장이라 지웠다. 메일은 이미 기본 지침의 연결 서비스로 쓸 수 있고, 사람을 통한 소개는 연락 경로 skill에 이미 있었다.

## 기능별 책임 원본

- Company-side LLM의 tool policy·schema·result·loader·기능 목록·기본 context 설계·수정·리뷰 전에는 [도구 정보 설계 가이드](../company-side-tool-information-guide-ko.md)를 읽는다. 로딩 전 기능 인식, 실행 계약, 결과 사실, 미호출 도구의 기존 효과와 후속 대화의 정보 배치는 이 정본을 따른다.
- Company-side LLM의 prompt·context·tool·model·evaluation 변경 전에는 [Company-side agent 변경 정본](../company-side-agent-engineering-contract-ko.md)을 읽는다. 해당 책임 원본을 수정하고 관련 frozen 평가를 재실행하며 한계와 실패를 기록한다.
- 회사 대화 기반 Role 검색·평가 이력·범위별 Memory는 [회사 agentic Role 검색](../company/company-agentic-role-search-implementation-ko.md)과 연결된 평가 계약을 함께 따른다.
- Career main prompt 본문은 [main.md](../../src/lib/career/prompts/main.md)에 있고 코드는 이를 텍스트로 import한다. 프롬프트를 고칠 때는 `.md`를 고친다. 쓰지 않는 프롬프트는 같은 폴더의 `archive/`, 실험·비교용은 `experiments/`에 둔다. 폴더 구성과 `.md` import 방법은 [prompts/README.md](../../src/lib/career/prompts/README.md)에 있다. 재설계 브랜치(`claude/harper-redesign`, 미배포)에서는 채팅·메일·음성·백그라운드의 모든 Harper 호출이 [harper.md](../../src/lib/career/prompts/harper.md)로 시작한다. 이전 구조로 되돌리는 스위치(`CAREER_AGENT_RUNTIME=legacy`)를 켜면 지금 프롬프트를 쓴다.

## 모든 LLM tool result의 텍스트화 — 필수

- 회사·Career·온보딩·음성·이메일·Worker를 포함해 **모든 LLM 도구 결과는 모델이 바로 읽고 판단할 수 있는 전용 텍스트 projection을 거친다.** DB 행·API 응답·실행 객체를 통째로 `JSON.stringify`해서 전달하지 않는다. 사용자 화면에 JSON을 숨기는 것만으로 충족되지 않는다.
- 다음 판단·호출에 필요한 사실과 정확한 ID·revision·cursor·실행 결과만 남긴다. 내부 중첩 객체·중복 메타데이터·후보마다 반복되는 기준 설명은 제거한다. 짧은 구조화 목록을 쓰더라도 내부 값은 사람이 읽을 수 있는 문자열·간단한 수치로 표현한다.
- 후보 목록은 `info`에 이름·headline·location을 모으고, 경력·학력은 직함/학위·회사/학교·기간의 문자열 목록으로 제공한다. `assessment`에는 fit 수치와 `criteria1: excellent` 같은 기준별 라벨을 둔다. criteria 번호·정의·점수 의미는 응답 앞에서 한 번만 설명한다. 상세 근거·확률분포는 일반 read 도구로 별도 조회한다.
- 관계·자격 내부 객체를 그대로 노출하지 않는다. 신규 추천 가능 후보만 반환하는 목록에는 동일한 자격 플래그를 반복하지 않는다. 과거/현재 구분이나 다음 행동에 실제 필요한 관계는 뜻이 분명한 짧은 문장으로 제공한다.
- 전용 formatter를 우선하고 웹 공통 fallback은 `src/lib/llm/promptText.ts`를 사용한다. 단순 JSON→들여쓰기 변환만으로 정보 설계를 완료했다고 보지 않는다. 원본 결과는 저장·UI·실행·trace용으로 보존하고, 코드가 소비할 값은 텍스트를 재파싱하지 않고 원본에서 읽는다. 날짜·시각은 공통 formatter를 사용하며 승인·사용자 원문, 식별자, 실패·미완료·페이지 경계는 보존한다.
- 변경 시 실제 provider에 들어갈 결과를 렌더링해 확인한다. 문서에 규칙을 추가하거나 formatter만 만든 것으로 적용 완료를 주장하지 않는다. 이 규칙은 입력 설계 계약이며 LLM 답변을 키워드·정규식·길이로 검열하는 로직을 만들라는 뜻이 아니다.

## LLM 날짜 입력 계약

- LLM에 제공하는 시스템 날짜·시각은 반드시 공통 formatter를 거친다. 원본 ISO timestamp(초·소수점·`T`·`Z`·offset 포함)를 prompt/context/tool result에 직접 보간하거나 JSON으로 덤프하지 않는다. 시각이 필요하면 `YYYY-MM-DD HH:mm`, 날짜만 필요하면 `YYYY-MM-DD`까지만 제공한다. 시간대는 context에 한 번 명시한다.
- 웹 정본은 `harper_beta/src/lib/llm/promptDateTime.ts`다. 새 경로도 이 함수를 재사용한다. DB 원본·정렬·cursor·revision·멱등성 값과 사용자/승인 원문은 변형하지 않고 모델용 사실 projection만 포맷한다. 상세 계약은 [도구 정보 설계 가이드](../company-side-tool-information-guide-ko.md)의 날짜·시각 절을 따른다.
- 사용자에게 다시 말할 사건 날짜(채용 신호, 웹 게시일 등)에는 `formatLlmElapsed`로 경과 기간을 함께 줄 수 있다(`2026-08-20 (3 months ago)`). 입력의 날짜가 맞아도 모델이 연도를 스스로 계산하다 틀린 일이 있었다. 2년 미만은 개월로 주어 연도 경계를 흐리지 않는다. 설립 연도처럼 연도만 있는 사실은 `formatLlmYearsAgo`로 달력 기준(this year, last year)을 준다. 날마다 바뀌는 값이므로 캐시 fingerprint나 정적 prompt에는 넣지 않는다.

## 범용 도구·구조화 출력·저장

- Structured model output should contain only the minimum machine-consumed identifiers or commands. Keep qualitative judgment in a small amount of human-readable text, preferably in an existing field such as `reason`, instead of decomposing it into many semantic fields.
- Do not create a new persistence table for transient model judgment, recommendation rationale, or conversation plans when the needed behavior can be reconstructed from existing durable facts, current context, recommendation history, tool calls, or ordinary traces. Before proposing a table, name the irreducible durable fact that is otherwise unavailable and the concrete reader that needs it; if neither exists, do not add the table.
- Prefer extending an existing general tool and existing prompt context over adding `review`, `decide`, `switch`, `replacement`, or scenario-named tools. A new tool is justified only by a genuinely new external capability or side effect, not by a new conversational situation.
- 새 능력이 필요하면 이 순서로 간다. 앞에서 풀리면 다음으로 가지 않는다([재설계](../../../research_notes/harper-agent-redesign/README.md) 6.3, Hermes). (1) 기존 코드를 넓힌다. (2) skill과 서버 기능으로 만든다. 코드 실행(`run`)을 채택하기 전까지 서버 기능은 기존 도구를 넓혀 쓴다. (3) 바깥에 효과를 내는 일만 새 도구로 만든다. 승인과 영수증이 도구 경계에 붙어야 하기 때문이다.
- 늘 쓰는 도구는 숨기지 않는다. Hermes는 도구 19개를 숨겨 schema를 56% 줄였지만, 같은 평가에서 작업마다 턴이 1~2번 늘었고 숨긴 도구 대신 보이는 비슷한 도구를 썼다. Harper에서 역할 읽기 도구를 불러와야 하는 동안 `open_url`로 공고를 다시 열던 것도 같은 현상이다(재설계 1절 문제 4). 도구 목록은 답장 중에 바꾸지 않는다. 바꾸면 캐시가 깨지고 모델이 헷갈린다(Manus). 고정한 도구 설명 전체는 지금 한 턴 수준(약 2.9만 자) 안에 둔다. 운영은 capability를 불러와야 열리는 도구가 있다. 재설계 브랜치(미배포)는 도구 목록을 고정하고, 로더와 도구를 고르는 LLM을 없앴다.
- Keep context compact: provide a short candidate-specific index of relevant opportunities in the normal agent context, then let a general tool retrieve full details on demand. Do not inject every role and every historical event into every turn.
- 런타임이 일의 종류를 이미 알면 그 일의 재료는 처음부터 넣는다. 카드·버튼에 실린 대상, 직전 턴의 매칭, 하나뿐인 매칭, 예약에 걸린 매칭이 그 길이다. 대상의 사실과 맞는 skill 본문을 함께 넣어, 할 일이 분명한데 재료를 읽느라 턴을 쓰게 하지 않는다. 읽기 도구는 예상하지 못한 것을 찾을 때 쓴다([Career harness](../career-agent-harness-ko.md) 2.4).

## 도구 schema 규칙

도구를 만들거나 고칠 때 따른다. 2026-11-24 사용자 지침(도구 schema가 비효율적이다, 꼭 필요하지 않은 값은 빠져도 실행된다)을 규칙으로 옮겼다([재설계](../../../research_notes/harper-agent-redesign/README.md#도구-schema-규칙)). 재설계 브랜치(미배포)의 고정 도구는 기존 executor를 감싸고 model 쪽 schema만 이 규칙으로 새로 쓴다.

1. 인자는 executor가 실제로 쓰는 것만 받는다. 서버가 알거나 찾을 수 있는 값(사용자, 대화, workspace ID, ref 종류)은 받지 않는다.
2. 평평하게 둔다. 중첩은 배열 안의 객체 한 단계까지만 둔다.
3. 한 건과 여러 건을 두 모양으로 받지 않는다. 배열 하나로 받는다.
4. 식별자는 문자열 하나로 받는다(이름, URL, ID). revision이 필요하면 `id@revision`으로 받는다.
5. 필수는 실행이 불가능한 값에만 붙인다. 빠지면 무엇이 필요한지 오류로 돌려준다. 입력 오류를 일시 장애처럼 안내하지 않는다.
6. 어떤 필드를 쓰느냐로 다른 동작을 고르게 하지 않는다. 동작 이름 하나로 여러 일을 하는 묶음 도구도 만들지 않는다.
7. 설명은 한 곳에만 쓴다. 필드 설명은 이름만으로 모호할 때만 단다.
8. 결과는 다음 판단에 필요한 것만 준다. 이름을 우선한다. 잘렸으면 남은 수와 이어 읽을 cursor를 사실로 주고, 읽으라고 권하지 않는다(아래 읽기와 맥락 계약).
9. 바꾸면 실제 모델 입력에서 크기를 전후로 잰다.

## 읽기와 맥락 계약

모델이 작업 공간, 기록, 도구 결과를 읽는 방식이다. 레퍼런스와 근거는 [재설계 문서](../../../research_notes/harper-agent-redesign/README.md#읽기와-맥락-계약)에 있다. 재설계 브랜치(미배포)의 `read`·`search`와 큰 결과 넘기기가 이 계약을 따른다. 운영은 아직 문서마다 4천 자 발췌와 전문 읽기(`read_all`)를 쓰고, 도구마다 목록·발췌 방식이 다르다.

- **보통 크기의 파일은 한 번에 다 온다.** 상한은 글자 수가 아니라 토큰으로 잰 컨텍스트 예산이다. 한 번 읽기 상한은 채팅 25,000토큰, 정기 실행 10,000토큰이다. 정기 실행 모델(Haiku)은 프롬프트가 10만 토큰을 넘으면 입력 단가가 다섯 배가 되므로, 읽기를 몇 번 더해도 그 아래에 머물게 한다. 상한 안이면 전부 주고, 넘으면 앞에서부터 상한만큼 준다. 전문만 따로 읽는 옵션은 두지 않는다.
- **넘치면 사실과 계산된 다음 위치를 준다.** 머리말 한 줄에 보여 준 범위, 전체 크기, 다음 offset을 준다. 예: `1–180줄 / 전체 640줄 · 9,800 / 31,200토큰 · 다음 offset 181`. "더 읽어라" 같은 권유는 붙이지 않는다. 잘리지 않은 결과에 다른 것을 읽으라는 안내를 붙이면 읽기 턴이 는다. 한계는 정확한 이름과 수로 말한다.
- **목록은 위치와 크기를 준다.** 폴더는 최근 수정순으로 50개까지, 깊이 2단계까지 보여 준다. 항목마다 경로, 종류, 토큰 수, 수정 시각, 한 줄 설명을 준다. 넘으면 전체 개수와 다음 cursor를 붙인다. 쌓이기만 하는 기록은 항목마다 파일 하나로 두고 최신부터 보여 준다.
- **검색은 위치를 돌려주고, 사실은 원문에서 읽는다.** 결과는 경로, 줄 범위, 날짜, 500자 안팎의 발췌다. 기본 10개, 최대 50개다. 낱말 일치와 의미 일치를 함께 쓴다. 날짜가 붙은 기록은 오래될수록 순위를 낮추되, 사용자가 확인한 사실은 낮추지 않는다. 검색과 읽기는 같은 줄 번호를 쓴다.
- **읽기가 아닌 도구의 큰 결과는 파일로 넘긴다.** 3만 자를 넘으면 그 실행에 저장하고 경로와 앞 2천 자만 준다. 저장한 결과는 같은 `read`로 읽는다. `read` 자신의 결과는 넘기지 않는다.
- **쌓임은 지난 결과를 다시 읽을 수 있는 위치로 바꿔서 막는다.** 작게 읽어서 막지 않는다. 가장 최근 결과 3개는 그대로 둔다. Claude 모델은 Anthropic 서버의 도구 결과 정리(`clear_tool_uses`)를 쓴다. 브랜치는 입력이 8만 토큰을 넘으면 정리를 시작하고, 한 번에 2만 토큰 이상 지우며, 진행 체크리스트(`upsert_plan`)는 지우지 않는다. OpenAI 모델은 지난 도구 결과를 고치지 않는다. 고치면 캐시가 끊기므로 처음 보낼 때 상한과 넘기기로 줄인다. "바뀌지 않았다"만 돌려주는 응답은 두지 않는다.
- **쓰기.** 일부 교체는 정확히 한 번 맞는 문장으로 하고, revision이 없어도 된다. 통째로 덮어쓰려면 그 답장에서 끝까지 읽은 최신 revision이어야 한다. 읽지 않은 부분을 모르고 지우지 않게 하려는 것이다. 그 답장이 직접 쓴 파일은 서버가 revision을 알므로 경로만으로 다시 쓸 수 있고, 그사이 다른 쪽이 바꿨으면 거절한다(2026-12-01, 직접 만든 `GOAL.md`를 revision 없이 다시 써 거절된 일). 행 파일은 경로만 주면 지금처럼 행을 더한다.
- **값은 재서 고친다.** 문서·기록·조사의 실제 길이 분포, 이어 읽기 호출 수, 정리된 뒤 필요한 사실을 검색으로 되찾는지를 본다.

## 늘 들어가는 입력과 skills·docs의 자리

- **늘 들어가는 것은 작게 둔다.** 작고, 자주 바뀌지 않고, 늘 쓰는 것만 전문으로 넣는다. 길어지는 폴더는 색인(경로, 종류, 크기, 수정 시각, 한 줄 설명)만 넣는다. 크기가 보이면 모델이 통째로 읽을지, 범위로 읽을지, 검색할지를 미리 고른다.
- **늘 들어가는 파일에는 크기 예산을 둔다.** 매 턴 비용이 들고, 입력이 길수록 판단이 나빠진다([Career harness](../career-agent-harness-ko.md) 9절). 그래서 이 예산은 아래 '출력 자원과 검증 범위'가 말하는 확인된 자원 한계에 해당한다. 값은 재서 정한다. 재설계 브랜치(미배포)의 시작 값은 `USER.md` 6,000토큰, `HARPER.md` 2,000토큰, `PREFERENCES.md` 2,000토큰, `GOAL.md` 3,000토큰이다. 넘으면 상한까지 넣고, 보여 준 범위와 전체 크기를 머리말에 사실로 준다.
- **기본 입력은 답장 중에 바꾸지 않는다.** 바꾸면 그 뒤의 캐시가 깨진다. 쓴 결과는 도구 결과로만 보이고, 다음 답장이 다시 읽는다. 운영은 도구 뒤에 프로필·Brief·Memory·할 일 블록을 다시 조립한다(`refreshAfterTool`). 재설계 브랜치는 이것을 없앴다.
- **무엇을 어디에 두나.**

| | 담는 것 | 누가 쓰나 | 언제 보이나 |
| --- | --- | --- | --- |
| 기본 지침 | Harper가 누구이고 어떻게 일하는지 | 팀 | 늘 |
| skills | 한 종류의 일을 잘하는 법 | 팀 | 색인은 늘, 본문은 필요할 때나 일의 종류를 알 때 |
| docs | Harper 제품 사실(화면, 기능, 정책) | 팀 | 필요할 때 |
| 작업 공간 | 이 사용자에 대한 것 | Harper, 사용자 | 핵심 파일은 늘, 나머지는 필요할 때 |
| 도구 | 실행 계약 | 팀(코드) | 늘(고정) |

- **skill은 팀이 쓴다.** skill은 [Agent Skills](https://agentskills.io) 형식의 폴더다(`SKILL.md`와 필요할 때 읽는 `references/`). 모든 사용자가 같은 skill을 쓰므로 저장소에 버전으로 두고, 코드처럼 검토하고, 평가로 고친다. skill은 방법을 알려 줄 뿐 권한을 주지 않는다. 한 사용자에게서 배운 방법은 그 사용자의 `HARPER.md`에 둔다.
- **지침을 skill로 옮길 때 대본, 필수 항목 목록, 분량 지시, 상황별 분기는 버린다.** 그 일의 목적, 쓸 수 있는 능력과 재료, 실제 실행 계약만 담는다. 특정 도구를 해결 방법으로 내세우지 않는다(2026-11-18 지침). 예외로, 첫 연락 계약과 "Getting to know a new user" 블록은 사용자 결정에 따라 덜지 않고 그대로 옮긴다(2026-11-24).
- 재설계 브랜치(미배포)의 skills는 [src/lib/career/skills](../../src/lib/career/skills/README.md)에 14개 있다. 제품 문서는 화면 용어로 만든 `docs/product.md`를 읽는다. 운영은 handbook, capability 목록, 상황별 지침 블록을 쓴다.

## 출력 자원과 검증 범위

- 큰 비용 누수가 예상되지 않는 한, LLM 출력 토큰 상한(`max_tokens`, `max_output_tokens`, `max_completion_tokens` 등)은 명시하지 않거나 모델이 지원하는 범위 안에서 매우 크게 설정하는 것을 기본으로 한다. 상한 설정이 꼭 필요한 경우에도 긴 입력·추론·구조화 출력이 중간에 잘리지 않도록 항상 충분한 여유를 둔다. 상한을 생략할 때도 provider/SDK의 기본값이 작은 제한을 적용하지 않는지 확인한다.
- 길이·개수 상한은 실제 외부 API 계약이나 확인된 자원 한계가 있을 때만 해당 실행 경계에 최소한으로 둔다. 보기 좋은 분량이나 예상 사례에 맞추기 위한 상한을 schema·DB·validator에 넣지 않는다. 원문과 PDF 추출문의 문자열·순서 일치처럼 출력 품질을 간접 추정하는 검사로 사용 가능한 결과물의 전달을 막지 않는다.

## Prompt·도구·최종 작성의 책임

- Treat a prompt as a general decision and writing contract, not a collection of answers for the current fixture, entity, role, interview type, or E2E scenario. Define the agent's role, goal, observable success criteria, evidence hierarchy, tool policy, output responsibility, and stop conditions. Examples illustrate judgment only; never make their names, values, length, paragraph count, or wording the rule.
- Apply context minimization before prompt instructions. If the final-writing LLM must not expose an internal value, do not provide that raw value and then tell it not to mention it. Omit unnecessary implementation data entirely; when a fact is needed, transform internal IDs, enums, booleans, queue states, tool names, and provider diagnostics into the smallest user-safe semantic fact before it enters the final-generation context.
- Keep code and prompt responsibilities separate. Code owns authorization, state transitions, verified facts, exact user-authored content, and required links. The LLM owns the surrounding explanation and conversational judgment. On successful actions, do not replace the whole LLM response with a deterministic success narrative. Deterministic text may be appended only for exact content or verified links that must not be changed. Server-authoritative failure and uncertainty boundaries may still override unsupported success claims.
- Tool descriptions define when a tool is appropriate, required inputs, effects, and continuation rules. They must not carry final-answer templates, hidden implementation vocabulary, or wording instructions that belong to the final-writing contract. Tool results for final generation should contain user-safe facts that are sufficient to write an accurate answer, including timing and incomplete states when they materially affect the experience.
- Whenever a tool, background job, or asynchronous run produces a result that must be communicated to a company user, pass a compact user-safe result and the relevant conversation context back through the company-side LLM. Do not turn success, zero-result, partial, skipped, or failed outcomes into deterministic prose templates, and do not instruct the model to emit an exact sentence. Code owns verified facts, authorization, idempotency, and delivery; the company-side LLM chooses the natural wording, amount of context, and format from a light outcome-oriented instruction.
