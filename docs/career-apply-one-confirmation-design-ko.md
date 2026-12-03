# 지원은 한 번만 확인받는다

작성일: 2026-12-01. 상태: 로컬 구현(같은 날, 미배포). 정한 것과 구현은 9·10절에 있다.

**2026-12-02 저녁에 바뀐 것.** 사용자가 흐름을 다시 정했다([뒤에서 도는 지원 설계](career-background-apply-and-resume-tailoring-design-ko.md) 10절). 이력서를 고치거나 담당자 메일을 찾는 등 길어질 일이면 Harper는 클릭 순간 이유와 함께 먼저 물을 수 있다. 그럴 일이 없으면 묻지 않고 바로 폼까지 간다. 확인 폼은 지금처럼 한 장이다. 3절의 "Harper가 모르는 사실은 빈칸"은 "기록이 가리키는 답(사는 곳, 근무 국가의 자격)은 근거와 함께 채우고, 근거가 없는 것만 비운다"로, "실제 질문을 그 순서대로"는 "보낼 답과 사람이 답할 질문만"으로 바뀐다. 필수 동의는 체크된 채로 보인다(전에는 폼 코드가 체크를 지웠다). 다듬은 이력서는 document 항목 대신 변경 목록을 담은 `resume` 항목으로 들어간다.

기준은 로컬 `harper_beta` `dev`의 Harper 런타임이다(`harper.md`, skills, 고정 도구). 함께 읽을 정본은 [application skill](../src/lib/career/skills/application/SKILL.md), [지침 기록](agent-guidance/career-guidance-selection.md)의 11/26·11/27·12/1 절, [뒤에서 도는 지원 설계](career-background-apply-and-resume-tailoring-design-ko.md)다.

## 0. 요약

1. 'Harper와 지원하기'를 누르면 Harper는 먼저 제출할 것을 전부 준비한다. 양식을 읽고, 이력서를 고르거나 맞추고, 답과 메일을 쓴다. 메일로 지원한다면 받을 사람도 찾는다.
2. 그다음 **지원 확인 폼 한 장**을 보인다. 이 폼에는 실제로 나갈 내용이 그대로 담긴다. Harper가 어디에서도 찾지 못한 사실만 빈칸으로 남는다.
3. 사람이 이 폼을 승인하면 그것이 제출 결정이다. Harper는 다시 묻지 않고 제출한다.
4. 맡기는 범위를 고르는 선택(`submit_scope`)과, 준비 전에 묻던 시작 폼을 없앤다. 준비 뒤에 따로 띄우던 검토 폼도 확인 폼 한 장으로 합친다.

사람이 확인하는 일은 한 번이다. 그 밖에 사람이 직접 해야 하는 일은 세 가지만 남는다. 로그인 비밀번호·QR 입력, Gmail이 연결되지 않았을 때의 인증 코드, 제출하다 처음 나온 질문 가운데 지원을 막는 질문이다.

## 1. 지금 두 번 묻는 이유

### 1.1 사례: 2026-12-01 khj6051 계정, David AI Research Engineer

| 시각(KST) | 일어난 일 |
| --- | --- |
| 20:18 | 'Harper와 지원하기'를 눌렀다(메시지 539618, Sonnet 5.5). |
| 20:19 | Harper가 `open_url`로 Ashby 양식 전체를 읽고, 이력서를 새로 쓴 뒤, 모든 답이 채워진 폼 539627을 보였다. 그런데 '제출 방식' 기본값이 '제출 전에 한 번 더 보여주세요'였고, 승인 버튼 이름은 '지원 준비 진행'이었다. |
| 20:27 | 사람은 빈칸 세 개를 채우고 승인했다. 제출 방식은 기본값 그대로였다. |
| 20:29 | 폼 답변 턴은 기본 모델인 gpt-6.1-terra로 돌았다. 브라우저 준비 실행을 띄웠지만 Browser Use 잔액 부족으로 거절됐다. Harper는 거의 같은 내용의 '제출 전 최종 검토' 폼 539719를 다시 보였다. |

### 1.2 원인

- **지침이 시작 폼과 검토 폼을 서로 다른 단계로 둔다.** application skill은 시작 폼으로 묻고, 준비하고, 검토하는 순서를 정해 두었다. 그리고 Harper가 새로 쓴 것이 하나라도 있으면 검토를 한 번 더 하라고 한다(SKILL.md 44행). 이 순서는 브라우저로 준비해야만 양식이 보이던 때에 쓰였다. 12/1부터는 `open_url`과 역할 전문 읽기가 공개 ATS 양식을 먼저 돌려준다. 그래서 첫 턴에 준비를 다 끝낼 수 있게 되었는데도 지침은 확인을 두 번 받게 한다.
- **맡기는 범위를 사람이 고르게 한다.** '제출 전에 한 번 더 보기'라는 선택지가 있으면 두 번째 폼이 생길 여지가 남는다. 이번 사례에서는 Harper가 그 선택지를 기본값으로 골라 두었다. 지침은 다른 쪽을 기본으로 하라고 했지만, 이력서를 새로 썼으니 검토가 필요하다는 규칙과 부딪쳤다(추론이다. 모델의 판단 과정은 저장되지 않는다).
- **폼 답변 턴은 사람이 고른 모델을 잃는다.** Harper 런타임 경로는 저장된 폼 답변 메시지를 그대로 재사용한다([route.ts:871](../src/app/api/talent/chat/route.ts)). 그래서 요청의 모델 선택이 그 메시지에 기록되지 않고, 턴은 기본 모델로 돈다([chatTurn.ts:543](../src/lib/career/chatTurn.ts)). 이전 경로는 이 값을 저장한다(route.ts 1118행).

운영 기록에서도 같은 모양이 보인다. 11/26 측정에서 제출된 74건 가운데 36건이 검토 폼을 두 번 이상 받았다. 11/26까지 7일 동안 공고가 연결된 지원 요청 399건 중 159건은 확인 폼에 답이 없었다([11/26 기록](agent-guidance/career-guidance-selection.md)).

### 1.3 준비를 먼저 해도 되는가

시작 폼을 준비 앞에 둔 이유는 사람이 떠나기 전에 묻기 위해서였다. 그런데 운영 기록으로는 폼이 늦게 뜬다고 답이 크게 줄지 않았다.

- 폼이 뜬 시점별 응답률은 1분 안 58%, 1~10분 44~55%였다(11/12~25, 폼 801장).
- 폼을 기다린 시간별 실제 제출률은 3~5분 28%, 5~7분 20%, 7~10분 25%, 10~15분 21%였다. 뚜렷한 추세가 없다. 60분 안에 폼이 뜨지 않은 경우만 0~7%로 낮았다(11/18~12/1).
- 공개 ATS는 브라우저 없이 양식을 읽는다(최근 21일 브라우저로 제출한 공고의 81%). 그 밖의 회사 사이트도 준비 실행 한 번이면 된다. 준비 실행 시간은 중앙값 73초, p90 174초다(12/1, 91건).

따라서 준비를 끝낸 뒤 한 번 묻는다. 다만 폼이 60분 넘게 늦어지지 않게 하는 것은 계속 지켜본다(8절 지표).

## 2. 목표 흐름

| 순서 | Harper | 사람 |
| --- | --- | --- |
| 1 | 'Harper와 지원하기' 요청을 받는다. 보내는 문장("…지원 방법을 알아보고 필요한 자료를 준비해서 보여줘.")은 그대로 둔다. | 누른다 |
| 2 | 지원 경로를 찾는다. 웹 양식인지, 지원 메일인지, 채용 담당자인지 본다. 로그인 플랫폼 공고라면 같은 공고의 공식 경로를 찾는다. | |
| 3 | 양식을 읽는다. 공고 읽기에 양식이 오면 그것을 쓰고, 오지 않으면 브라우저로 연다. 로그인해야 양식이 보이는 사이트는 브라우저를 넘긴다. | 로그인한다(그런 사이트만) |
| 4 | 이력서를 고르거나 그 자리에 맞게 다듬는다. 서술형 답을 쓰고, 메일이라면 받는 사람·제목·본문을 쓴다. 알려진 사실로 칸을 채운다. | |
| 5 | 지원 확인 폼 한 장을 저장하고 보인다. 여러 공고면 함께 보인다. | 고칠 것을 고치고 빈칸을 채운 뒤 승인한다 |
| 6 | 승인된 값과 고정된 첨부로 하나씩 제출하고, 접수 화면이나 영수증으로 확인한다. | (인증 코드: Gmail이 없을 때만) |
| 7 | 무엇이 접수됐는지 사실대로 알린다. | |

사람이 채팅으로 "보여 주지 말고 바로 내 줘"라고 분명히 맡겼다면 지금처럼 그 말이 결정이다(harper.md "When they clearly asked for the action, that is the decision"). 그때도 모르는 사실을 지어내지 않는다.

## 3. 지원 확인 폼에 담는 것

지금의 시작 폼과 검토 폼을 합친다. 항목 id 가운데 코드가 읽는 것은 `apply_postings` 하나만 남긴다.

- **공고 목록.** id `apply_postings`인 multiselect다. 공고가 하나여도 담는다. 선택지 id는 role ID이고 모두 선택된 채로 둔다. 사람이 선택을 풀면 그 공고는 제출하지 않는다. 경력 연수처럼 요건과 차이가 나는 점은 그 선택지 설명에 한 번만 적는다.
- **실제로 나갈 내용.** 웹 지원이면 양식의 실제 질문을 그 순서대로 두고 Harper의 답을 넣는다. 양식이 필수로 표시한 질문은 폼에서도 필수다. 메일 지원이면 받는 사람, 제목, 본문을 넣는다. 긴 답은 따로 묶는다.
- **첨부.** 공고마다 보낼 이력서를 document 항목으로 넣고, 고른 이유를 한 줄 적는다. 다듬은 이력서라면 바뀐 점 목록이 이 자리에 들어간다([뒤에서 도는 지원 설계 4.5](career-background-apply-and-resume-tailoring-design-ko.md)). 자기소개서나 포트폴리오도 같은 방식으로 넣는다.
- **Harper가 모르는 사실.** 희망 연봉, 시작일, 취업 자격, 비자, 이주 여부처럼 어디에서도 확인하지 못한 사실은 빈칸으로 둔다. 이 대화의 지난 답에 있으면 코드가 채운다(`forms/prefill.ts`, 지금과 같다). 답하지 않아도 되는 신원 질문은 기본값이 '답하지 않음'인 select 하나로 묻는다.
- **동의.** 없으면 제출이 막히는 동의는 체크한 채로 두고 그 사실을 적는다. 마케팅·인재풀 동의는 체크하지 않는다. 민감정보 동의는 회사마다 한 줄로 묻는다(11/27 결정 그대로).
- **Harper 후보 요약 링크 넣기.** 체크된 채로 둔다. 사람이 고른 값이 제출 때 링크를 정한다(`approvedLink.server.ts`, 지금과 같다).
- **맨 위와 버튼.** 맨 위에는 대상과 아직 아무것도 제출하지 않았다는 사실을 둔다. 승인하면 제출되므로 승인 버튼 이름도 그렇게 쓴다(예: "이대로 제출"). 문구는 Harper가 쓴다.

없애는 것:

- `submit_scope`: 승인이 곧 제출이다.
- `save_login`: 로그인 유지는 사람이 브라우저에서 로그인할 때 그 화면의 '다음 지원부터 로그인 유지하기'로 고른다(`BrowserSessionCard`, 11/23 결정). 로그인할 일이 없는 지원에는 물을 이유가 없다.
- `account_…`: 계정이 필요한 ATS는 양식을 읽기 전에 브라우저를 넘긴다. 사람은 그 화면에서 로그인하거나 계정을 만든다. 회사가 메일 지원도 받는다면 Harper가 그 경로를 함께 제안한다.
- "몇 줄 적어 주시면 제가 다듬을게요"처럼 서술형 답 재료를 미리 묻는 단계: Harper가 아는 사실로 초안을 써서 폼에 넣는다. 사람은 폼에서 바로 고친다. 근거가 전혀 없는 질문만 문항을 보인 채 빈칸으로 둔다.

## 4. 경로별 흐름

| 경로 | 확인 폼 앞에서 하는 일 | 승인 뒤 |
| --- | --- | --- |
| 공개 ATS(Ashby, Greenhouse, Lever 등. 21일 준비 실행의 38%, 브라우저로 제출한 공고의 81%) | 공고 읽기로 양식을 받는다. 브라우저는 열지 않는다. | 새 브라우저로 승인된 답을 채우고 첨부해 제출한다. 준비 실행 없이 시작하는 제출은 지금도 된다. |
| 양식을 읽지 못하는 회사 사이트(준비 실행의 35%) | 준비 실행으로 마지막 페이지까지 채워 보며 양식을 본다. | 준비한 브라우저가 열려 있으면 그 세션에서 첨부·동의만 더하고 제출한다. 닫혔으면 새로 채운다. |
| 계정이 필요한 ATS(Workday 등, 준비 실행의 6%) | 브라우저를 넘겨 사람이 로그인하거나 계정을 만들게 한 뒤 양식을 본다. 회사가 메일 지원을 받으면 그 길도 확인 폼에서 고를 수 있게 한다. | 같은 세션에서 제출한다. |
| 로그인 플랫폼에만 있는 공고(원티드, 리멤버, LinkedIn 등. 준비 실행의 18%) | 공식 경로가 없으면 사람이 그 링크에서 직접 지원한다. Harper는 이력서와 채용 담당자에게 보낼 직접 지원 메일을 준비한다(12/1 결정). | 확인 폼이 곧 메일 검토다. 승인하면 그 사람의 Gmail로 보낸다. |
| 지원 메일 | 가장 좋은 받는 사람을 찾고 메일을 쓴다. | 승인하면 보낸다. Gmail 보내기 권한이 없으면 확인 폼과 함께 연결을 안내한다(6절 C4). |
| 여러 공고 | 모두 준비한 뒤 함께 보인다(`[[forms:[…]]]`, 30분 안에 시작한 다른 준비는 기다렸다 묶는다). | "모두 승인" 한 번으로 승인하고, 하나씩 제출한다. |
| 마감된 공고 | 확인 폼을 만들지 않고 알린다. 비슷한 열린 기회는 제안만 한다. | |

제출하다가 처음 나온 질문(앞 답을 고르면 생기는 칸, 2페이지 질문)이 지원을 막을 때만 그 질문 하나로 된 폼을 다시 띄운다. 막지 않는 차이(링크를 넣을 칸이 없음, 'Harper' 선택지가 없음)는 지금처럼 가장 가까운 사실로 답하고 결과에 적는다.

## 5. 지침에서 고칠 곳

### 5.1 application skill

문장을 덧대지 않는다. 두 번 묻게 만드는 문장을 지우고, 같은 자리에 한 번 묻는 계약을 쓴다. 바꿀 원문은 부록에 있다.

- "Taking it on: ask once" 절: 시작 폼 목록을 3절의 확인 폼 목록으로 바꾼다. `submit_scope`·`save_login`·`account_…` 항목은 지운다. 로그인이 필요한 사이트는 양식을 보기 전에 브라우저를 넘긴다는 문장으로 바꾼다.
- "Preparing" 절: "New personal substance … invite a few rough notes"를 '아는 사실로 초안을 써서 폼에 보인다'로 바꾼다. "Work that doesn't depend on a missing fact goes ahead while you ask for it"은 지운다. 모르는 사실은 같은 폼의 빈칸이므로 준비가 멈출 일이 없다.
- "Review and approval" 절: 승인 뒤에 할 일로 바꾼다. "When they handed over the submission in the start form … submit with the start form as their authority and no review. Otherwise the review holds …" 문장은 통째로 지운다. 두 번째 검토를 만드는 원본이 이 문장이다. 승인 뒤 처음 나온 막는 질문만 폼으로 묻는다는 문장과, 채팅으로 분명히 맡겼으면 그 권한으로 진행한다는 문장은 남긴다.
- "Harper's candidate summary link" 절: "In a new review", "Once the start form asked it, a web application's review doesn't ask it again"을 확인 폼 기준으로 고친다.

### 5.2 그대로 두는 것

- `harper.md` 222행 "Confirm exactly what they approved, and show it again if the content changes after approval"은 그대로 맞다. 승인 뒤 사람이 채팅으로 고쳐 달라고 하면 폼의 새 revision을 보인다.
- `browser`·`message`·`send_as_user` 도구 설명은 이미 "submit carries out what the person approved"라는 실행 계약만 말한다. 고칠 것이 없다.
- 이전 런타임의 `handbooks/application.ts`는 되돌리기(`CAREER_AGENT_RUNTIME=legacy`)용이라 바꾸지 않는다. 되돌리면 두 번 묻는 흐름으로 돌아간다(9절).

## 6. 코드에서 고칠 곳

| 번호 | 바꿀 것 | 이유 | 위치 |
| --- | --- | --- | --- |
| C1 | 요청 선택이 기록되지 않은 원문(폼·통화 답변)으로 시작한 턴은, 이 대화에 마지막으로 기록된 선택(모델, 대화 버전, 추천 방식, 평가 모델, 프롬프트 실험)을 따른다. 폼 답변의 payload는 DB 함수(`respond_career_forms`)가 만들고, 답장은 큐와 채팅 요청 중 먼저 잡은 쪽이 시작한다. 그래서 채팅 요청에서 payload를 고치지 않고, 두 경로가 함께 지나는 턴 코드에서 읽는다. | 승인 턴은 제출하는 턴이다. 확인 폼을 만든 모델과 다른 모델이 돌면 같은 폼을 다시 해석하고 다시 확인하려 든다. 1.1 사례가 그랬다. | [chatTurn.ts](../src/lib/career/chatTurn.ts), [conversationTextChatModel.server.ts](../src/lib/career/conversationTextChatModel.server.ts) |
| C2 | 진행 패널을 3단계로 바꾼다. '지원서 준비 → 내 확인 → 제출'이다. '준비'는 요청부터 확인 폼이 저장될 때까지다(로그인·다시 시도는 작은 줄). '내 확인'은 제출을 시작하기 전 마지막 확인 폼이다(열려 있으면 진행 중, 승인되면 완료). '제출'은 지금과 같다(새 질문, 인증 코드·링크, 다시 시도). 예전 지원의 기록은 '제출 시작 전 마지막으로 승인한 지원 폼'을 '내 확인'으로 읽는다. | 지금은 "브라우저 실행 전에 만든 폼은 시작 폼"이라는 규칙으로 4단계를 계산한다. 그래서 준비 뒤에 만든 한 장은 검토로 읽히고, 사람이 아무것도 확인하지 않았는데 '지원 확인'이 완료로 보인다. 준비 실행이 없는 공개 ATS에서는 '회사 양식 채우기'가 건너뜀으로 보인다. | [build.ts](../src/lib/career/applicationProgress/build.ts) 536~613행, [CareerApplicationProgressPanel.tsx](../src/components/career/chat/CareerApplicationProgressPanel.tsx), `lang/ko.ts`·`en.ts`의 `career.applicationProgress.*` |
| C3 | 지원 폼 판정은 지금의 '역할 + 시작 폼 항목(`apply_postings` 등)' 그대로 둔다. 새 확인 폼은 `apply_postings`가 있어 이 판정에 든다. 함수 이름은 바꾸지 않고, 진행 패널만 예전 시작 폼을 `submit_scope`·`save_login`으로 가린다. | 후보 요약 링크 칸 자동 추가, 지난 답으로 빈칸 채우기, 고르지 않은 공고의 제출 거절이 모두 이 판정을 쓴다. 공고가 하나뿐인 폼에도 `apply_postings`가 있으면 세 기능이 그대로 돈다. | [formGuard.ts](../src/lib/shareLinks/formGuard.ts), [approvedRoles.ts](../src/lib/career/browser/approvedRoles.ts), [prefill.ts](../src/lib/career/forms/prefill.ts), [approvedLink.server.ts](../src/lib/shareLinks/approvedLink.server.ts) |
| C4 | Gmail 연결 카드는 지원 브라우저가 돌 때(양식을 읽을 때와 제출할 때) 뜬다. 지금 카드 조건(`isCareerApplicationCheckTool`)은 "제출이 아닌 실행"을 뜻하지만, Harper 도구는 `mode` 대신 `submit`을 보내서 제출 실행에서도 참이었다. 카드 조건과 '지원 정보 확인 중' 문구 조건을 나눈다. 메일 지원은 확인 폼과 함께 보내기 연결 카드를 둔다(skill). | 준비 실행이 없는 지원에서는 브라우저가 제출 때 처음 돈다. 인증 코드는 그때 온다. 메일 지원은 보내기 권한이 없으면 아무것도 보내지 못한다. | [toolThinkingLog.ts](../src/lib/career/toolThinkingLog.ts), [chatTurn.ts](../src/lib/career/chatTurn.ts), [CareerGmailWaitOffer.tsx](../src/components/career/chat/CareerGmailWaitOffer.tsx) |
| C5 | (하지 않기로 함, 9절) 지금 준비 실행 앞에서만 도는 마감 확인(`closedPostingBeforePreparation`)을 지원 확인 폼을 저장하기 전에도 돌린다. Harper가 이미 마감으로 아는 공고, HTTP 404·410, 분명한 마감 문구일 때 폼을 저장하지 않고 그 사실을 돌려준다. | 준비 실행을 건너뛰는 공고는 마감 여부가 제출 때에야 드러난다. 그러면 사람의 유일한 확인이 헛일이 된다. 확인은 몇 초 걸린다. | [postingCheck.ts](../src/lib/career/browser/postingCheck.ts), [forms/server.ts](../src/lib/career/forms/server.ts) |
| C6 | `/ops` 지원 지표는 정의를 그대로 두되, 바뀐 날짜를 기록에 남긴다. '확인 제안'은 이제 준비가 끝난 뒤의 폼이다. 그래서 클릭부터 폼까지의 시간은 길어지고, 폼부터 제출까지의 시간은 짧아진다. | 배포 전후를 같은 줄에서 비교하면 오해한다. | [signupFunnel.sql.ts](../src/lib/ops/signupFunnel.sql.ts), [rollout-history.md](agent-guidance/rollout-history.md) |

바꾸지 않는 실행 경계:

- 제출 권한은 지금처럼 "그 턴 뒤에 사람의 메시지가 있는가"로 막는다(`authority.ts`의 `personBehindTurn`). 확인 폼 승인이 그 메시지다.
- 고르지 않은 공고의 제출 거절(`rolesNotChosen`), 같은 지원의 중복 제출 방지(`effect_key`), 결과가 불확실한 지원의 재제출 확인(`resubmit_confirmed_by`), 첨부 고정(폼 답의 `selectedFiles`), 테스트 계정 격리는 그대로다.

## 7. 뒤에서 도는 지원 설계와의 관계

[뒤에서 도는 지원 설계](career-background-apply-and-resume-tailoring-design-ko.md)는 시작 폼까지 대화에서 묻고, 그 답부터 맡긴 실행으로 넘긴다. 한 번 확인으로 바꾸면 대화와 맡긴 실행이 나누어 맡는 일이 이렇게 바뀐다.

| 대화 | 맡긴 실행 |
| --- | --- |
| 요청을 받고 무엇을 시작했는지 한두 문장으로 알린다. 공개 ATS 한 건처럼 1분 안에 끝날 준비라면 Harper가 직접 해도 된다. | 양식 읽기, 로그인 브라우저 열기, 이력서 다듬기, 답 쓰기, 준비 실행, 확인 폼 저장(R1), 보고 |
| 보고를 받아 확인 폼과 함께 전한다. | 승인 뒤 하나씩 제출하고 접수를 확인한다. |

- R1(맡긴 실행이 폼을 저장한다)은 이 흐름에서 꼭 필요하다. 확인 폼을 만드는 실행이 준비를 한 실행이기 때문이다.
- 진행 중에 다른 지원을 맡기면 열린 작업에 더한다(R2). 확인 폼은 함께 모아 보인다.
- 구현 순서는 이 문서의 5·6절을 먼저 한다. 지금처럼 대화 안에서 준비하는 구조에서도 한 번 확인이 된다. 뒤에서 도는 구조는 그 위에 올린다.

## 8. 확인 방법

실제 진입점과 사람이 쓰는 채팅 모델(Sonnet 5.5, gpt-6.1-terra)로 돌린다. 마지막 메시지만 보지 않고, 클릭부터 제출까지 사람에게 무엇을 몇 번 물었는지 센다.

**재생(쓰기 없음, `scripts/workspaceFit/`)**

- David AI 사례(메시지 539618): 폼이 한 장인지, 양식의 필수 질문(Preferred Full Name, LinkedIn URL 포함)이 모두 들어갔는지, `submit_scope`가 없는지, 승인 버튼이 제출을 말하는지 본다.
- 같은 사례의 승인 턴: 폼 답변으로 재생했을 때 다시 묻지 않고 첫 도구 호출이 제출(`browser` `submit`)인지 본다.
- 양식을 읽지 못하는 회사 사이트, Workday, 원티드 공고, 서술형 질문이 있는 공고, 이력서가 셋인 사람, 공고 세 개를 연달아 맡긴 경우.

**끝까지(로컬, 테스트 계정)**

- fixture Role과 `/simple` 양식으로 클릭 → 확인 폼 → 승인 → 제출 접수까지 간다([격리 문서](test-internal-role-isolation-ko.md)). 진행 패널이 '지원서 준비 → 내 확인 → 제출'로 움직이는지 본다.

**지표**

- 사람에게 물은 횟수: 클릭부터 제출까지의 폼 수, 로그인 넘김 수, 채팅으로 받은 코드 수. 공개 ATS에서는 폼 1장이 목표다.
- 확인 폼을 두 번 이상 받은 제출의 비율. 11/12~25에는 74건 중 36건이었다.
- 맡긴 요청 대비 실제 제출 비율(11/26 목표).
- 클릭부터 확인 폼까지의 시간. 60분을 넘긴 비율을 따로 본다.

## 9. 정한 것 (2026-12-01, 사용자가 판단을 맡김)

1. **11/26 결정과의 관계.** 11/26 16:39에 "확인 폼(시작 폼)은 둔다"고 정했다. 확인 폼은 남기되 준비 뒤로 옮기고 검토와 합친다. 그때 함께 정한 진행 패널은 그대로 두고 3단계로 바꾼다.
2. **로그인 유지.** 확인 폼에서 묻지 않는다. 로그인 화면의 '다음 지원부터 로그인 유지하기'는 11/23 결정대로 미리 체크하지 않는다. 바꾼 코드는 없다.
3. **Gmail 카드.** 지원 브라우저가 돌 때(양식을 읽을 때와 제출할 때) 뜬다. 지금도 Harper 도구의 제출 실행에서 떴다. Harper 도구는 `mode` 대신 `submit`을 보내서 판정이 제출을 걸러 내지 못했기 때문이다. 그래서 A/B(`career_gmail_wait_offer_v1`)는 이어 가고, 노출 정의가 이 날 분명해졌다는 것만 기록한다. 메일 지원은 확인 폼과 함께 보내기 연결 카드를 둔다(application skill).
4. **되돌리기 경로.** legacy handbook은 바꾸지 않는다. 되돌리면 두 번 묻는 흐름으로 돌아간다.
5. **C5(확인 폼 전 마감 확인)는 하지 않는다.** 공개 ATS는 양식을 읽을 때 닫힌 공고가 드러난다. 브라우저로 준비하는 공고는 지금의 준비 전 확인이 그대로 돈다. 확인 폼을 낸 뒤 마감으로 실패한 사례가 나오면 그때 넣는다.
6. **C6(지표)은 코드를 바꾸지 않는다.** 배포할 때 운영 적용 기록에 날짜를 남긴다.

## 10. 구현 (2026-12-01, 로컬)

- application skill: 3절과 부록대로 고쳤다. 메일 지원 줄에 "승인하면 그 사람의 Gmail로 보내므로, 보낼 수 없는 상태면 보내기 연결 카드를 폼과 함께 둔다"를 이었다.
- `harper.md` "Delegating"과 `delegate` 도구 설명에서 "여러 공고의 지원 준비를 공고마다 다른 실행으로" 예시를 지웠다. 맡긴 실행은 폼을 저장할 수 없어서, 한 장 확인과 부딪쳤다.
- C1: `chatTurn.ts`. 요청 선택이 기록되지 않은 원문(폼·통화 답변)으로 시작한 턴은 사람이 마지막으로 보낸 요청의 선택(모델, 대화 버전, 추천 방식, 평가 모델, 프롬프트 실험)을 따른다(`readCareerConversationChoicePayload`). Harper 답장은 읽지 않는다. 답장에는 그 턴이 돈 모델만 남아서, 기본 모델로 돈 답장(1.1 사례의 539723)이 다음 턴에 그 모델을 물려주고 다른 선택은 기본값으로 돌렸다. 서버 사건이 모델을 읽는 `readCareerConversationTextChatModel`도 같은 조회를 쓴다. 폼 답변의 payload는 DB 함수가 만들기 때문에 거기 쓰지 않았다. 큐와 채팅 요청 두 경로가 모두 같은 턴 코드를 지난다.
- C2: `applicationProgress/build.ts`가 '지원서 준비 → 내 확인 → 제출'을 계산한다. 제출 전 폼이 확인이고, 가장 최근 폼이 그 단계를 대표한다. 예전 시작 폼(`submit_scope`·`save_login`)은 답한 뒤에는 준비해도 된다는 허락이므로 확인으로 세지 않는다. 화면 문구와 테스트도 바꿨다.
- C3: 판정 함수 이름은 그대로 두었다. 새 확인 폼은 `apply_postings`가 있어 지금 판정으로 지원 폼이 된다.
- C4: `toolThinkingLog.ts`에서 카드 조건(지원 브라우저 실행 전부)과 '지원 정보 확인 중' 문구 조건(제출이 아닌 실행)을 나눴다.
- 지원 확인 폼에는 화면이 승인 버튼 위에 "승인하면 Harper가 이 내용 그대로 지원서를 제출해요."를 붙인다(`approvalSubmitsApplication`). terra가 승인 버튼을 "내용 확인하기"처럼 써서 제출이라는 것이 드러나지 않았기 때문이다.
- 공고 읽기 결과의 양식 머리글에 "조건부 항목까지 전부이고 브라우저로 열어도 더 나오지 않는다"는 사실을 더했다(`applicationForms.ts`). 한 장 확인에서 terra가 받은 양식을 브라우저로 다시 확인하던 것이 2/2에서 1/3으로 줄었다.
- 재생 환경(`scripts/workspaceFit/env.ts`): 열린 폼 읽기(`read_open_career_forms`)가 기준 시각 뒤에 만든 폼도 보여 줘서, 재생한 첫 턴이 나중 턴의 검토 폼을 다시 내밀었다. 기준 시각으로 거르게 고쳤다.

## 부록: application skill에서 바꿀 원문

지울 문장:

- "How far they hand it over, a select with id `submit_scope`: submit without review when nothing new needs asking, or look once before submitting. The first is selected."
- "The candidate summary link checkbox (below), and keeping them signed in as a checkbox with id `save_login`, checked, …" 가운데 `save_login` 부분
- "For a company whose route is an ATS that needs an account of its own, such as Workday, a select with an id starting `account_` …"
- "After they answer, open a browser only for the sites where they have an account, for their sign-in; …"
- "New personal substance, such as a motivation statement or a "why us" answer, needs their input. Show the actual prompt, invite a few rough notes, and write the answer yourself."
- "Work that doesn't depend on a missing fact goes ahead while you ask for it."
- "When they handed over the submission in the start form, every prepared answer comes from facts they gave …, submit with the start form as their authority and no review. Otherwise the review holds only the new questions … and everything when they asked to look before submitting."

대신 쓸 계약(영문 초안, "Taking it on" 절의 머리):

> Every separate question (a confirmation, a sign-in, a code) is a chance for them to leave, and requests made after they leave mostly go unanswered. So when they hand applications to you, get each one ready to go out first, then ask once: one form tied to those roles that shows exactly what will be sent and asks only what nothing they gave you answers. Approving it is their decision to submit, and its approve action says so.
>
> Where the form shows only after signing in, such as an ATS with its own account, their sign-in in Harper's browser comes first; there they sign in or create the account, and only the password is theirs to type.

"Preparing"의 서술형 답:

> New personal substance, such as a motivation statement or a "why us" answer, is drafted from what they have told you and shown on the form for them to edit; when nothing you know speaks to it, the form shows the prompt with the answer left to them.

"Review and approval"을 바꾼 "After they approve":

> Submit what they approved: the form's values and pinned attachments, for the postings left selected, one at a time. A question that appears only while submitting and blocks the application goes into a form with just that question.
