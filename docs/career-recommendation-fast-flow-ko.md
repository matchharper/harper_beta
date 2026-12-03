# 추천을 두세 단계로: 추천 방식 세 가지

- 시작: 2026-12-01
- 상태: 로컬에 구현했다(미배포). 실제 모델로 세 방식을 돌려 비교하지는 않았다.
- 다루는 질문: "기회 더 찾아줘" 한 번이 왜 모델 단계 5~10번, 도구 호출 8~22번을 쓰는가. 어떻게 두세 단계로 줄이는가.
- 관계: [대화 중 추천을 빠르게](career-recommendation-speed-design-ko.md)의 다음 단계다. 판단 기준은 [좋은 기회를 어떻게 추천할까](career-good-opportunity-recommendation-ko.md) 2.20에 있다.

## 1. 목표

추천 요청 한 번은 이렇게 끝나야 한다(사용자 정의).

1. 이전 추천 기록과 남은 후보를 본다. 필요하면 같은 단계에서 `search_opportunities`를 부른다.
2. 다섯 개 안팎을 골라 `upsert_opportunities`로 공개하고 답한다. 후보 줄만으로 가르기 어려우면, 그 앞에 열 개 정도를 `read_companies`·`get_role_context`로 한 단계에서 함께 읽는다.

dev controls의 '추천 방식'은 세 가지가 됐다.

| 방식 | 추천 지침 | 성격 |
| --- | --- | --- |
| 빠르게 (기본) | 지금 파일 | 위 두세 단계 |
| 중간 (12/1 지침) | [`snapshots/2026-12-01/`](../src/lib/career/prompts/snapshots/2026-12-01/README.md) | 남은 후보·검색 한 번·회사 카드로 고르되, 확인 읽기가 많다 |
| 꼼꼼하게 (11/30 지침) | [`snapshots/2026-11-30/`](../src/lib/career/prompts/snapshots/2026-11-30/README.md) | 경로를 모두 돌 때까지 찾는다 |

## 2. 무엇이 일어났나: khj 계정 기록

로컬 Harper 런타임('빠르게', 지금의 '중간')이 운영 DB에 남긴 기록이다. 11/30 20:44~12/1 16:22(KST)의 "기회 더 찾아줘" 다섯 턴을 `talent_messages.payload.agentTurn.record.toolResults`와 `llm_logs`의 `career/chat` 행으로 다시 그렸다. 모델은 `gpt-6.1-terra`(medium 네 번, low 한 번)였다. 공고 요약 줄과 답을 한 단계로 끝내는 규칙은 12/1에 들어왔으므로, 앞의 턴들은 그것 없이 돌았다.

| 턴 (KST) | 걸린 시간 | 모델 단계 | 도구 | 기회 검색 | 공고 읽기 | 회사 읽기 | 파일 읽기·찾기 | 공개 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 11/30 20:44 | 129초 | 6 | 14 | 1 | 2 (8만 자) | 2 + 웹 검색 1 | 4 | 2 (1번 실패) |
| 11/30 20:50 | 112초 | 5 | 8 | 0 | 2 (7만 자) | 2 | 2 | 1 |
| 11/30 21:36 | 176초 | 10 | 12 | 1 | 2 (9만 자) | 3 | 2 | 3 (따로따로) |
| 12/1 10:33 | 92초 | 7 | 12 | 0 | 4 (8만 자) | 2 | 5 | 1 |
| 12/1 16:22 | 173초 | 8 | 22 | 0 | 4 (11만 자) | 5 | 11 | 1 (1개 거부) |

- **다섯 턴 모두 버튼이었다**(`open_position_recommendation_request`). 버튼은 서버가 남은 후보 10개를 처음부터 입력에 넣는다(`readSearchCandidates`). 그런데도 네 턴은 첫 도구가 `candidates.md` 읽기였고, 남은 한 턴도 중간에 읽었다.
- **같은 후보를 턴마다 다시 읽었다.** 입력의 앞 네 후보(OpenAI FDE Seoul, Anthropic Applied AI Architect, OpenAI Applied AI Architect, Baseten AI Engineer)는 앞선 턴들이 이미 보고 넘긴 것이다. 12/1 16:22은 이 넷의 공고 전문(3만 6천 자)을 다시 읽었다. `GOAL.md`에는 "직접 개발 범위를 별도로 봐야 한다", "Baseten은 서울 기반 선택지로 다루지 않는다"가 이미 적혀 있었다.
- **후보 목록을 더 읽은 뒤 전문을 읽었다.** 12/1 10:33은 `candidates.md` 100~179줄을 읽고 거기서 고른 4개의 전문을, 11/30 21:36은 105~205줄을 읽고 4개의 전문을 읽었다.
- **같은 회사를 여러 번 읽었다.** 12/1 16:22은 Sierra를 이름, 사이트, ID로 세 번 읽었고, Harper 연결 회사라 결국 공개도 거부됐다. 이 턴은 검색 없이 Cursor·Perplexity·Sierra를 하나씩 읽고 소식을 찾았다.
- **입력이 불었다.** 12/1 16:22의 모델 입력은 첫 단계 3만 8천 토큰에서 마지막 단계 12만 2천 토큰이 됐다. 모델 한 단계는 11~28초였다.

12/1 15:31 턴은 검색 평가(92건)가 끝난 뒤 5분 가까이 아무 기록 없이 이어지다 빈 답으로 끝났다. 원인은 보지 않았다.

## 3. 왜 그렇게 움직였나

모델은 입력이 시킨 대로 일했다. 행동마다 그것을 부른 입력을 찾았다.

| 행동 | 부른 입력 |
| --- | --- |
| 남은 후보를 읽고 또 읽기 | 남은 후보의 앞쪽은 점수가 높은데 Harper가 넘긴 것들이라, 턴마다 같은 얼굴이 맨 위에 온다. 그 아래를 보려면 `candidates.md`를 읽어야 했다. 버튼 입력은 roleId로, 파일과 `GOAL.md`는 옵션 번호나 이름으로 후보를 가리켜, 같은 후보인지 맞춰 보기도 어려웠다. 버튼 입력에는 11/26의 끝나지 않은(`partial`) 검색 4개가 "아직 진행 중"으로 보였다. |
| 공고 전문 읽기 | `candidates.md`는 앞 10개 후보에만 회사 카드를 붙였고, 그 뒤 줄에는 회사 이름·공고 제목·점수·근무지·연봉뿐이었다. 공고가 무슨 일인지 알려면 전문을 읽어야 했다. skill은 깊은 확인을 사람이 고른 기회로 미루면서도 "옵션이 들어갈지조차 판단할 수 없는 사실"이면 예외로 두었고, 같은 문단이 `full`로 전문을 읽는 법을 알려 줬다. |
| 후보 밖 회사를 따로 읽고 소식 찾기 | 답하기 전 확인의 "Bring companies themselves alongside postings, at least one they would want to join, told through what is happening there"(11/25 결정). 매 답에 회사 자체를 하나 이상 넣어야 해서 따로 찾았다. |
| 많이 가져오려 하기 | skill의 "Bring every option you would stand behind: a strong option costs them a line", 답하기 전 확인의 "A line costs them little, so a strong option needn't be dropped". 가져올 것이 많을수록 확인할 것도 늘었다. |
| `search.md` 읽기 | skill의 "What each search did is in the goal's `search.md`". 검색 요약은 기본 입력의 목표 줄에 이미 있다. |

## 4. 바꾼 것

### 4.1 세 방식

'꼼꼼하게'에 쓰던 교체 방식을 방식 → snapshot 표 하나로 넓혔다. 바뀌는 것은 harper.md의 추천 두 절, 추천 skill 두 개(본문·색인·작업 공간 파일), 답하기 전 확인이다. 도구 설명, 도구 결과, 후보 줄 형식, 런타임은 세 방식이 함께 쓴다. '빠르게'가 살아 있는 파일을 쓰므로, 다른 작업이 고친 지침은 기본 방식에 바로 반영된다.

| 곳 | 바꾼 것 |
| --- | --- |
| [recommendationPace.ts](../src/lib/career/recommendationPace.ts) | `fast`, `balanced`, `thorough`와 방식별 snapshot 날짜. dev controls만 `balanced`·`thorough`를 고른다. payload 키(`careerRecommendationPace`)는 그대로다 |
| [snapshots/2026-12-01/](../src/lib/career/prompts/snapshots/2026-12-01/README.md) | 바꾸기 직전의 harper.md, 두 skill, 렌더한 답하기 전 확인(웹 채팅·메일·백그라운드), skills 색인 |
| [mainPrompts.ts](../src/lib/career/prompts/mainPrompts.ts), [skills/registry.ts](../src/lib/career/skills/registry.ts), [events/channels.ts](../src/lib/career/events/channels.ts) | `thorough`만 보던 분기를 방식별 snapshot 표로 바꿨다 |
| [CareerHomeDevControls.tsx](../src/components/career/CareerHomeDevControls.tsx), [useCareerWorkspaceUiStore.ts](../src/store/useCareerWorkspaceUiStore.ts) | 버튼 세 개. 저장된 값은 세 값 중 하나일 때만 읽는다 |

### 4.2 남은 후보 줄 (세 방식 공통)

빠진 사실을 채웠다. 후보를 고르고 이유를 쓰는 데 필요한 것이 줄에 있으면, 전문을 읽을 이유가 없다.

- **`candidates.md`의 앞 30개**는 검색 결과와 같은 줄로 보인다. 공고 요약(`Posting:`), 회사 사실(팀 규모와 증감, 최근 합류자의 이전 회사, 리더, 투자, 날짜 있는 채용 신호, 열린 공고 수), 그 사람과 회사 사이의 일(지난 추천과 반응)이다. 회사 카드는 붙이지 않는다. 같은 회사가 다시 나오면 "company as at [837]"처럼 앞의 줄을 가리킨다([candidatePool.ts](../src/lib/career/matching/candidatePool.ts)의 `companyOnce`, [notes.ts](../src/lib/career/workspace/adapters/notes.ts)의 `CANDIDATE_DETAIL_OPTIONS`). 31번째부터는 지금처럼 한 줄씩이다.
- **버튼 입력**은 `candidates.md`의 앞 30개와 같은 글을 넣는다([agentTurnRuntime.server.ts](../src/lib/career/agentTurnRuntime.server.ts)의 `readGoalCandidates`). 옵션 번호가 파일·검색 결과·`GOAL.md`와 같아진다. 끝나지 않은 옛 검색 줄은 더 보이지 않는다. 차단한 회사는 검색과 같은 기준(이름에 포함)으로 뺀다. 목표의 검색이 없으면 예전 블록을 그대로 쓴다. 최근 추천과 반응 목록도 그대로 둔다.
- **크기와 시간(khj 계정, 운영 DB 읽기만).** 버튼 입력은 30개 2만 8,543자다. 예전 10개 블록은 2만 2천 자였다. 회사 사실을 한 번만 보이기 전에는 4만 1,798자였다. 만드는 데 후보 0.4초, 사실 1.3초가 걸렸다. `candidates.md` 첫 읽기(160줄)는 3만 7,621자, 2.0초다.

### 4.3 빠르게의 글

행동을 부른 문장을 지우거나 사실에 맞게 고쳤다. 새 지시는 더하지 않았다.

| 곳 | 전 | 후 |
| --- | --- | --- |
| [opportunity-search](../src/lib/career/skills/opportunity-search/SKILL.md) "Choosing from the cards" | 깊은 확인의 예외 구절, `full`로 전문 읽는 법 | 절 이름을 "Choosing from the lines"로 바꿨다. 줄에 있는 사실을 적고, 그것으로 고르고 이유를 쓴다고 했다. 예외 구절과 `full` 안내를 지웠다 |
| 같은 skill "Companies without a posting" | "sits on its card" | "sits on its line" |
| 같은 skill "Choosing what to bring" | "Bring every option you would stand behind: a strong option costs them a line…" | "Bring about five at a time, the strongest you would stand behind; the rest wait in `GOAL.md` for their next request."(사용자 결정) |
| 같은 skill "Carrying a search" | "What each search did is in the goal's `search.md`…" | 지웠다 |
| 같은 skill 설명(색인) | "the company cards they carry" | "what their lines show about each posting and company" |
| [답하기 전 확인](../src/lib/career/events/channels.ts) `renderReplyCheck` | "at least one they would want to join", "A line costs them little…" | 둘 다 지웠다. "Bring companies themselves alongside postings, told through what is happening there."는 남았다(사용자 결정) |

**회사 자체에 대한 사용자 판단.** 회사 자체는 같은 검색의 회사 경로(하는 일, 비슷한 회사, 이름 지정)에서 공고와 함께 평가되고 줄에 사실이 붙는다. 그래서 회사 자체를 가져오는 데 시간이 더 들 이유가 없다. "적어도 하나"만 빼고, "회사 추천은 안 해도 된다" 같은 문장은 더하지 않았다.

**바꾸지 않은 것.** harper.md의 두 절, `recommendation-writing`, 도구 설명, 검색 실행기. 답을 한 단계로 끝내는 규칙(속도 설계 3.4)은 이미 있다.

## 5. 예상 흐름과 시간

측정이 아니다. 지금 관측한 단계당 시간(11~28초)과 검색 시간(25~26초)으로 셈했다.

| 경우 | 단계 | 예상 |
| --- | --- | --- |
| 버튼, 입력의 30개로 충분 | 고르고 공개·답 | 30~50초 |
| 버튼, 검색 함께 | 검색 → 공개·답 | 60~80초 |
| 직접 입력 | `candidates.md` 읽기와 검색 → 공개·답 | 60~90초 |

## 6. 잃는 것

- **공고 요약이 틀리거나 없으면 설명이 틀리거나 얇다.** 요약은 검색이 끝난 뒤 상위 20개에만 만들고, 다음 읽기부터 보인다.
- **공고 없는 회사의 "지금"이 줄의 채용 신호에 머문다.** 11/30처럼 이미 아시아 책임자가 합류한 회사를 걸러 내는 확인이 빠진다.
- **강한 후보가 많아도 다섯 개 안팎만 간다.** 나머지는 `GOAL.md`에 남고, 사람이 더 원할 때 간다.
- **입력이 조금 커진다.** 버튼 입력이 2만 2천 자에서 2만 8천 자가 됐다. 대신 첫 단계의 `candidates.md` 읽기(2만~3만 자)가 빠질 것으로 본다.

## 7. 확인과 남은 일

- **확인한 것.** `recommendationPace.test.ts` 5개: 중간·꼼꼼하게는 각 snapshot과 글자까지 같고, 빠르게만 바뀐 곳이 다르다. `workspace/candidates.test.ts`·`workspace.test.ts` 23개: 후보 목록 읽기는 이전 결과와 같고, 앞 30개만 상세 줄이 붙는다. 상세를 못 읽으면 한 줄로 남고 그 사실을 적는다. 타입 검사에서 새 오류는 없다(남은 3건은 이 변경과 무관한 `NewOpportunityCard.feedback.test.tsx`). khj 계정의 버튼 입력과 `candidates.md`를 운영 DB 읽기만으로 그려 4.2의 크기와 시간을 쟀다.
- **확인하지 않은 것.** 실제 모델로 세 방식을 돌린 비교. 같은 대화에 같은 요청을 거듭 넣으면 "더 다른 곳"으로 읽히므로, 읽기를 시험 전 시점으로 묶는 실행기(`scripts/evalCompanyRequestE2E.ts`)로 돌린다. 볼 것은 모델 단계 수, 도구 호출, 걸린 시간, 모델 입력 크기, 고른 다섯 개가 좋은지(사용자 판단)다.
- **남은 일.**
  - Sierra는 Harper 연결 회사(`bf3d5855`)와 연결되지 않은 중복 행(`40f1d003`)이 함께 있다. 중복 행이 Harper 연결 회사 제외를 빠져나가 후보에 오르고, 공개할 때에야 거부된다. 회사 중복 병합에 넘긴다.
  - 정기 실행 입력(`readCareerReengagementOpportunities`)에는 끝나지 않은 옛 검색이 여전히 "진행 중"으로 보인다.
  - 맡긴 실행(`delegate`)은 대화에서 고른 추천 방식을 물려받지 않고 기본값으로 돈다.

## 8. 12/1 저녁 점검: 실제로 돌려 본 단계와 시간

사용자가 로컬에서 직접 쓴 두 턴(테스트 계정, '빠르게', `gpt-6.1-terra-medium`)은 92초와 102초가 걸렸고 추천은 3개였다. 두 턴 모두 모델 단계가 다섯 번이었다. 순서도 같았다. skill 파일 읽기, 검색, 읽기, 공개, 답 글이다. 공개 자체는 2초였다.

**원인.**

1. **추천 skill 본문이 입력에 없었다.** 직접 입력한 요청은 일반 채팅이라 skill을 미리 넣지 않는다. 그래서 첫 단계마다 `skills/opportunity-search/SKILL.md` 등을 읽었다(11~16초). 이전 턴의 도구 결과는 대화 이력에 남지 않아, 다음 요청도 또 읽었다. 4.3의 두세 단계 흐름도 이 skill 안에만 있어, 모델은 첫 단계를 쓴 뒤에야 그 흐름을 봤다.
2. **모델이 쓰기를 한 응답에 하나씩 냈다.** `GOAL.md` 수정, 공개, 답 글을 각각 다른 단계에 썼다. 같은 응답에 함께 내면 끝나는 실행 계약(속도 설계 3.4)이 있다. skill과 도구 설명의 문구를 세 번 바꿔 8번 돌렸지만, 한 번도 합치지 않았다. 읽기는 한 단계에 묶는데, 쓰기는 결과를 보고 다음으로 넘어간다.
3. **"가장 강한 것만"이라는 조건이 개수를 줄였다.** "about five, the strongest you would stand behind"에서 모델은 뒤쪽을 따라 3개를 골랐다.
4. **버튼 입력의 앞 30개 상당수가 이미 보고 넘긴 공고였다.** 그래서 `candidates.md`를 더 읽었다. 그 줄에 공고 요약이 없어, 거기서 고른 공고의 전문을 한 단계 더 읽었다.

**고친 것(로컬).**

- 웹 채팅 입력은 `opportunity-search`와 `recommendation-writing` 본문을 skills 색인 뒤, 캐시되는 자리에 늘 싣는다([harper/input.ts](../src/lib/career/harper/input.ts)의 `WEB_CHAT_CORE_SKILLS`). 이제 skill을 읽는 단계가 없다.
- skill 첫머리에 실행 사실을 적었다. 한 단계는 10~30초 걸리고, 한 단계에 함께 낸 읽기는 동시에 돈다. 그리고 두세 단계 흐름을 적었다. `GOAL.md`에는 넘긴 후보도 옵션 번호와 이유로 남긴다. 다섯 개를 가져온다(사용자 결정).
- 후보 풀의 첫 페이지(100행)는 공고 요약을 함께 읽어, 앞쪽 옵션 줄에 `Posting:` 한 줄을 붙인다. 추가 조회는 없다.
- 버튼 입력에는 `candidates.md`를 이어 읽을 위치를 적는다. 모델은 실제로 그 위치(offset 98)부터 읽었다.
- 멈춘 턴의 도구 목록에서, 기회 검색 결과는 목표의 `candidates.md`에 있다고 적는다(세 방식 공통). 전에는 8만 자짜리 대화 기록을 읽었다.

**측정(계정에 쓰지 않는 재현, `scripts/workspaceFit/moreOpportunities.ts`).** 모두 khj 계정의 12/1 16:22 '기회 더 찾아줘'를 그 직전 시점으로 돌렸다. 원래 그 턴은 173초, 모델 단계 8번이었다. 공개와 파일 쓰기는 실제 시간(1~3초)을 세지 않았다.

| 상태 | 걸린 시간 | 모델 단계 | 첫 공개 | 추천 수 |
| --- | --- | --- | --- | --- |
| 고치기 전(재현 경로에 버튼 입력이 빠진 상태) | 115초, 155초 | 7, 10 | 96초, 82초 | 4, 5 |
| skill 흐름·버튼 입력 | 90초, 95초 | 4, 5 | 70초, 73초 | 4, 3 |
| 위 + skill 본문을 입력에 | 86초 | 4 | 60초 | 5 |
| 위 + 쓰기 합치기 문구 | 91초, 113초, 68초, 76초, 74초 | 5~7 | 56~86초 | 4~5 |

마지막 줄의 편차는 대부분 모델 응답 속도에서 왔다. 같은 단계 구성에서 한 단계가 4~30초로 달랐다.

**남은 것.** 시간의 대부분은 모델이 글을 쓰는 데 든다. 한 요청의 출력은 약 2,600토큰이다. 생각 약 600, `GOAL.md` 300~650, 공개 설명 약 500, 답 글 600~700이다. 쓰기가 한 응답씩 나뉘는 한 마지막 세 단계(`GOAL.md` 수정, 공개, 답 글)에 35~40초가 든다. 이것은 지시로 고쳐지지 않았다. 구조로 줄일 방법은 둘이다. 하나는 넘긴 후보를 서버가 사실로 남겨 `GOAL.md` 수정이 답 앞에 오지 않게 하는 것이다. 다른 하나는 답 글을 도구로 내게 해 공개와 한 응답에 묶이게 하는 것이다. 어느 쪽도 아직 하지 않았다.

### 8.1 쓰기를 왜 한 응답에 묶지 않나 (12/1 판단, 8.2에서 바뀜)

사용자는 마지막 세 호출(`GOAL.md` 수정, 공개, 공개)을 답 글과 함께 한 모델 호출에서 내야 한다고 했다. 실행기는 이미 그렇게 할 수 있다. 같은 응답의 호출은 적은 순서대로 이어서 돌고, 답 글과 함께 낸 공개·파일 고침이 모두 성공하면 거기서 턴이 끝난다(`closesReply`). 도구 자체는 1~3초라, 결과를 기다리는 시간은 문제가 아니다. 문제는 모델이 그렇게 내지 않는다는 것이다.

재현 기록에 남은 3번째 호출의 요청(읽기를 마친 직후)을 OpenAI에 그대로 다시 보냈다(`gpt-6.1-terra`, effort medium).

| 보낸 것 | 횟수 | 결과 |
| --- | --- | --- |
| 그대로 | 4 | `edit`만 3번, 읽기 1번. 글 0자 |
| 끝에 "이 응답에서 답 글과 남은 호출을 모두 내라" | 4 | `edit`만 4번. 글 0자 |
| `parallel_tool_calls: true` | 4 | `edit`만 2번, 읽기 2번 |
| "`GOAL.md`는 고치지 말고 답 글과 공개를 이 응답에" | 3 | 공개만 3번. 글 0자 |
| 위 + `edit`·`write` 도구를 뺌 | 3 | 공개만 3번. 글 0자 |
| "`edit`와 공개를 둘 다 이 응답에" | 3 | `edit`만 1번, 읽기 2번 |

이 모델은 최종 답 글을 도구 호출과 한 응답에 쓰지 않는다. 쓰기 호출도 한 응답에 하나만 낸다. 지시를 입력 맨 끝에 직접 넣어도, 도구를 줄여도 같다. 짧은 진행 문구는 호출과 함께 쓰지만, 답 글은 마지막 도구 결과를 본 뒤에만 쓴다.

같은 버튼 요청을 Claude Sonnet 5.5(`claude-sonnet-5-5`, 앱의 채팅 모델 목록에 있다)로 돌리면 모델 호출 한 번에 끝났다(25초, 26초). 한 응답에 생각, 답 글 전체, 공개(두 번째는 `GOAL.md` 수정까지)를 함께 냈다. 읽기 없이 버튼 입력의 30개에서 골랐다. 첫 번째는 3개, 두 번째는 5개를 가져왔다. 품질 비교는 하지 않았다.

그래서 `gpt-6.1-terra`로는 지시를 고쳐도 마지막 쓰기와 답 글이 세 단계(35~40초)로 남는다. 줄이려면 채팅 모델을 바꾸거나(11/28 사용자 결정은 terra), 이 모델의 습관에 맞춰 구조를 바꿔야 한다. 구조를 바꾼다면 넘긴 후보를 서버가 기록해 `GOAL.md` 수정을 답 앞에서 빼는 것이 먼저다. 그래도 공개와 답 글은 두 단계로 남는다.

## 8.2 12/2: 쓰기를 묶고 답 글을 먼저 (로컬)

**계기.** 12/1 23:45(KST) 호진님 테스트 계정의 "기회 더 찾아줘"(`gpt-6.1-terra-medium`, 로컬)는 2분 17초가 걸렸다. 사용자는 `edit`와 `upsert_opportunities`가 왜 차례로 도는지, terra는 왜 Sonnet처럼 쓰기와 함께 답을 먼저 못 보내는지, `read_companies` 줄의 29초는 왜인지를 물었다.

**그 턴의 시간(`llm_logs`와 도구 완료 시각으로 다시 그림).**

| 구간 | 걸린 시간 |
| --- | --- |
| 첫 모델 단계(검색과 읽기 둘을 냄, 앞말 포함) | 22.7초 |
| 기회 검색 실행 | 22초 |
| 읽기 둘(`GOAL.md` 0.4초, `candidates.md` 2.4초) | 2.4초 |
| 모델 2단계(`get_role_context`·`read_companies`를 냄) | 9.7초 |
| 그 두 읽기 실행 | 1.4초, 1.9초 |
| 모델 3단계(`GOAL.md` 고침만 냄, 출력 832토큰) | 27.5초 |
| 모델 4단계(공개만 냄) | 17초 |
| 모델 5단계(답 글) | 31초 |

`read_companies` 줄의 29초는 그 도구가 아니라 다음 모델 단계였다. 개발용 작업 패널은 줄마다 시작 시각만 기록해, 한 줄이 다음 줄이 시작될 때까지로 보였다. 이제 도구 줄에 끝난 시각(`endedAt`)을 남기고, 도구 시간과 그 뒤 모델의 생각 시간을 따로 보인다([ThinkingLogPanel.tsx](../src/components/career/chat/elements/ThinkingLogPanel.tsx)). 코드가 데이터를 읽는 데는 이 턴에서 2.4초를 넘은 곳이 없었다.

**원인 1: 쓰기를 따로 낸 것은 skill 문장이었다.** 3단계가 "Calls in one response run one after another in the order you give them"이라고 적었고, 실행기도 실제로 쓰기를 하나씩 돌렸다. 문장을 "None of them needs another's result, so make them in one response, where they run at the same time"으로 바꾸자, 같은 입력(pace-f04-button 3번째 호출)에서 terra-medium이 6번 모두 공개와 `GOAL.md` 고침을 한 응답에 냈다. 8.1의 21번은 이 문장을 그대로 둔 채 끝에 지시를 덧붙인 시험이었다. 실행기도 한 응답의 호출을 모두 함께 돌린다. 같은 파일, 같은 도구, 같은 브라우저를 건드리는 호출만 기다린다([harness 3.6](career-agent-harness-ko.md)).

**원인 2: terra는 답 글을 호출과 함께 쓰지 않는다.** 이것은 지시로 바뀌지 않았다(8.1). 그래서 OpenAI 모델의 웹 채팅에는 답 글을 내는 `reply` 호출을 준다. 그 글은 쓰이는 대로 보이고, 턴은 답이 말한 일을 하러 이어진다. 같은 입력에서 6번 모두 답 글이 응답 맨 앞에 왔다. 3번은 공개·고침과 함께였고, 3번은 답을 먼저 보내고 다음 응답에 공개·고침을 함께 냈다.

**재현(계정에 쓰지 않는 `moreOpportunities.ts`, 메시지 541354, terra-medium, 3번씩).**

| 상태 | 모델 단계 | 끝 |
| --- | --- | --- |
| 실제 12/1 턴 | 5 | 고침 → 공개 → 답 글, 각각 따로 |
| skill 문장 고침 + 동시 실행 | 4, 4, 5 | 공개+고침 한 응답, 그 뒤 답 글 |
| 위 + `reply` 호출 | 4, 5, 6 | 3번 모두 [답 글, 공개, 고침] 한 응답으로 끝 |

재현에서는 검색이 늘 실패해(쓰기를 막은 환경의 기존 문제, 12/1 pace-f01에도 있음) 모델이 읽기를 더 하는 경우가 있었다. 단계 수의 차이는 대부분 그 때문이다. 재현 환경은 응답을 통째로 기록하므로, 답 글이 화면에 처음 보이는 시각은 재지 못했다. 운영 경로의 추적(`providerTrace.ts`)은 스트림을 건드리지 않는다.

**같은 날 지운 지침.** 쓰기 결과를 본 뒤에 답하게 하거나, 더 읽고 더 찾게 당기거나, 답하기 전 확인과 겹치던 문장이다. harper.md에서 지운 것은 다음과 같다. "Before saying what was saved, check that it actually was", "Brevity applies to your final reply, not to the research…", "go get it yourself", "Choose how many to show…"(다섯 개 결정과 부딪침), "I'll let you know…"(답하기 전 확인과 같음), 공용 자료 저장의 중복, `get_role_context` full 안내 중복. opportunity-search에서는 "together with every read on the options you are weighing", 열린 공고 확인 중복, 공개 설명 중복, 공용 자료 저장 중복을 지웠다. recommendation-writing에서는 답하기 전 확인과 같은 "문단으로", "카드는 한두 개", "얼마나 살펴봤는지"와 공용 자료 저장 중복을 지웠다. `search_opportunities` 설명의 "Scores are for your judgment…"(답하기 전 확인과 같음)도 지웠다. '중간'·'꼼꼼하게'는 harper.md의 추천 절과 두 skill을 snapshot에서 가져오므로 그 부분은 그대로다. harper.md의 나머지와 도구 설명의 변경은 세 방식 모두에 적용된다.

**실제 앱 확인(12/2 01:01 KST, 테스트 계정, terra-medium, 로컬 3000).** 대화가 짧은 계정이라 첫 '기회 더 찾아줘'에는 보상 질문만 했다(가입 뒤 4개 이하 규칙). 넘어가 달라고 하자 추천했다. 보낸 때부터 답 글이 보이기 시작하기까지 2분 2초, 다 보이기까지 2분 26초, 기회 목록에 들어가기까지 3분 1초였고, 3분 13초에 턴이 끝났다.

| 구간 | 시간 |
| --- | --- |
| 1단계: 앞말, 보상 기준 고침, 읽기 셋 | 21.5초 |
| 2단계 → 기회 검색(699개 평가) | 11초 → 33초 |
| 3단계: 역할·회사 읽기, 기록 찾기 둘 | 17.7초 + 2.8초 |
| 4단계: 회사 다시 읽기, 웹 검색 | 11.6초 + 2.2초 |
| 5단계: `reply` (16초 생각 뒤 글이 24초간 759조각으로 흘러나옴) | 40초 |
| 6단계: 공개·파일 쓰기·회사 자료·`GOAL.md` 고침을 한 응답에, 동시에 | 32초 + 3.7초 |
| 7단계: 보이지 않는 마무리(31토큰) | 9초 |

- 4단계는 3단계 `read_companies` 때문에 돌았다. 이름 다섯이 회사 11곳으로 풀렸고, 그중 10곳을 요약까지 읽어 3만 3,893자가 됐다. 결과가 파일로 빠져 모델은 앞 2,000자(한 회사)만 받았다. 이제 회사 읽기도 역할 읽기처럼 파일로 빼지 않는다(`offloads.ts`). 비슷한 이름을 모두 비교하는 이름 해석(`resolveNamed`)은 검색과 함께 쓰는 규칙이라 그대로 두었다.
- 7단계를 없앴다. 답이 보인 뒤에는 기록만 담긴 응답이 성공하면 끝난다(harness 3.6).
- 작업 패널에는 `reply`도 한 줄("답을 보냈어요")로 남아, 답 글을 쓴 시간이 앞의 "생각"에 따로 보인다.
