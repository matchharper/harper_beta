# Career Memory·Search Brief 작업 계약

Career 사용자 정보 저장·조회·추천을 설계·수정·리뷰할 때 적용한다. 코드·문서 경로는 `harper_beta/` 기준이며, workspace 접두사가 있는 경로는 workspace 기준이다. 아래 계약은 운영 기준이다. 재설계 브랜치(`claude/harper-redesign`, 미배포)에서 바뀌는 것은 맨 아래 절에 있다.

## Career Memory / Search Brief design contract

- Career 사용자 정보 저장·조회·추천 설계를 다룰 때는 `harper_beta/docs/talent-unified-memory-implementation-plan-ko.md`를 먼저 읽는다. 이 문서는 목표 설계이며, 실제 구현·배포 여부는 코드로 별도 확인한다.
- Memory 행은 회사 하나에 연결할 수 있다(`company_workspace_id`, `write_talent_context`의 `company`). 그 회사 정보가 이 사용자의 Career 입력(검색 결과, 회사 읽기, 채팅 평가)에 들어갈 때 연결된 Memory가 날짜와 함께 붙는다. Behavior Context 빌더는 회사에 연결된 Memory를 읽지 않는다. Harper의 추론과 작업 기록은 Memory가 아니라 note(`think`/`work`, `talent_notes`)에 둔다. 구조와 남은 결정은 [Career harness](../career-agent-harness-ko.md)를 따른다. 2026-11-20 운영에 배포했다([Career harness](../career-agent-harness-ko.md) 6절).
- 온보딩 이후에는 사용자와 대화하는 원본 LLM이 공통 read/write tool로 Brief와 Memory 사실을 관리한다. 별도 intent classifier, turn별 extractor, 숨은 write-tool 내부 LLM을 추가하지 않는다. 채팅·음성 온보딩의 별도 extraction은 사용자가 말한 사실을 저장하는 예외다. 질문 선택·답변 충분성·완료 판단은 대화 모델이 실제 대화와 저장된 사실로 결정하며, extraction이나 Brief 존재 여부로 coverage를 만들거나 완료를 판정하지 않는다.
- Memory는 사용자에 대해 알아두고 다음 대화·작업에 재사용할 사실과 맥락의 기본 저장소다. 사용자의 자연스러운 대화·폼 답변이나 확인된 원본에서 얻은 정보를 재사용에 필요한 정확도·범위·불확실성과 함께 보존하며 명시적인 보존 제한을 따른다. 기존 Profile·Documents·설정 등에서 소유하는 정보는 그 원본을 수정하고 복제하지 않는다. 여러 추천·지원·대화 행동을 종합해 도출한 잠정적 선호를 Memory 사실로 쓰지 않는다. 추천 Worker에 한해 이런 반복 추론을 줄이는 `talent_behavior_contexts`를 재생성 가능한 파생 cache로 유지한다. builder는 Brief·Memory와 기존 행동 원본을 증거로 읽지만 추론을 Memory에 되쓰지 않는다.
- Career에서 `search_resources`, `web_search`, `search_connected_gmail`을 호출하면 검색 시점, 범위, 결과 수, 실패나 다음 페이지 유무가 개인 실행 기록(`talent_external_operations`)에 남는다. 예약 조사의 지시가 있으면 이유도 남긴다. 새 대화에는 가장 최근 검색 한 건이 보인다. 이전 조사는 `read_talent_activity_events(scope="searches")`로 날짜나 단어를 넣어 찾는다. 검색 결과가 0건인 경우도 기록하며, Gmail 연결을 끊으면 그 연결에서 쓴 검색어와 참조를 지운다.
- 추천 Worker의 모든 production V2 run은 Profile + 전체 Search Brief + 같은 version의 Behavior Context를 단계별 LLM에 재사용한다. Worker prompt에는 Memory 행, 과거 대화·추천·지원 이력을 기본으로 직접 반복 주입하지 않는다. 다만 회사에 연결된 Memory는 그 회사 정보와 함께 넣는다([Career harness](../career-agent-harness-ko.md) 4.2). Worker에서는 내부 기회를 이 사용자에게 제안할지 고르는 단계와 이번에 연락할 기회를 고르는 단계가 회사마다 연결된 Memory와 note 제목을 날짜와 함께 받는다(`harper_worker/opp/matching/company_personal_context.py`). 제안 단계는 그 회사 기회에 남긴 반응도 받는다. 연락 단계는 반응을 추천 이력으로 이미 받는다. 외부 공고의 점수와 선택은 Worker가 부르는 웹 엔진(`src/lib/externalRecommendationsV2/engine.ts`)이 맡는다. 새로 매기는 점수와 매번 새로 하는 최종 선택(rerank)이 회사마다 이 정보를 받는다. 이미 매긴 점수는 명시적으로 갱신할 때만 다시 매기므로, Memory가 바뀐 회사의 저장된 점수는 그대로이고 최종 선택에서 반영된다. 회사 측 검색과 결과를 함께 쓰는 내부 적합도 평가에는 넣지 않는다. 2026-11-20 운영에 배포했다. Behavior Context는 soft ranking/해석 신호일 뿐 Brief를 덮어쓰거나 hard constraint·권한·동의를 만들 수 없다. 50:50 legacy/behavior cohort는 두지 않는다.
- 무엇을 기억할지, Brief/Memory 구분, 중요성, 선호의 강도, 기존 내용과의 관계, 추천에 어떻게 적용할지는 LLM이 대화 의미로 판단한다. 이를 정규식·키워드·단어 목록·휴리스틱 점수·시나리오별 분기로 대신하지 않는다. 품질 문제는 prompt, 제공 context, tool 계약과 검증으로 개선한다. 인증·식별자·타입·동시 수정·동의·공유 권한 등 구조적 계약과 안전 경계는 코드가 책임진다.
- Brief와 Memory는 모두 행 기반이며 공통 변경 계약을 쓴다. 일반 Brief 추가는 자유 형식 label·content, 수정·삭제는 짧은 숫자 ref로 처리한다. Brief 주제·label·호환 key를 enum으로 제한하지 않는다. key는 온보딩 진행·옛 선호 화면 같은 reader가 쓰는 선택적 text metadata다. 대화 도구 `write_talent_context`도 Brief를 추가하거나 고칠 때 key를 줄 수 있지만 요구하지 않는다. 활성 Brief 하나에 key 하나이며, 다른 행이 가진 key를 요청하면 그 행을 덮어쓰지 않고 해당 ref를 알려 준다. 과거 coverage는 채팅·음성의 질문 제한이나 완료 근거가 아니다. 사례별 timeline·별도 기억 원본·필수 복제/동기화 구조·중간 판단 상태 머신을 추가하지 않는다.

## 웹 reader·writer의 추가 계약

- 호환 key가 없는 Brief도 사용자측 채팅·검색·추천·UI에 포함한다. label과 key를 식별자나 의미 분류 규칙으로 사용하지 않는다. 행은 ref로 고친다. 원하는 조건 화면은 key로 칸을 고정하거나 빈칸을 만들지 않고, 저장된 Brief를 ref 순서대로 모두 보여 준다(2026-11-23, 대화로 저장한 key 없는 조건이 상단 빈칸 아래로 밀려 수정도 안 되던 문제).
- Memory add에는 원본 LLM이 매칭·판단 중요도 1·2·3을 정한다. Brief에는 importance를 두지 않는다. 새 발화로 기존 행이 더 이상 사실이 아니게 되면 상충 행을 추가하지 말고 기존 행을 수정하거나 삭제한다. 중요도나 stale 여부를 키워드·휴리스틱으로 정하지 않는다.

## 재설계 브랜치(`claude/harper-redesign`) — 2026-11-24, 미배포

[Harper 재설계](../../../research_notes/harper-agent-redesign/README.md)를 구현한 브랜치에서 바뀌는 것이다. 운영은 배포 전까지 위 계약대로 돈다. 작업 공간 전체는 [Career harness](../career-agent-harness-ko.md) 3.5에 있다.

- **Brief와 Memory는 `USER.md` 한 파일로 보인다.** 새 테이블은 없고, 파일은 `talent_contexts` 행 위의 view다. 행마다 Brief인지 Memory인지와 ref가 붙는다. 회사에 연결하지 않은 Memory만 여기에 보이고, 회사에 연결한 Memory는 `companies/<회사>.md`로 보인다.
- **쓰기는 행 단위다.** 한 행을 고치거나 지울 수 있고, 끝에 덧붙이면 새 Memory 행이나 Brief 행이 된다. 한 행의 내용을 다 지우면 그 행이 지워진다. 파일을 통째로 다시 쓰는 것은 받지 않는다. 모든 쓰기는 기존 `write_talent_context` 실행 경로를 거쳐 key 충돌, 회사 연결, 출처, embedding을 지금처럼 처리한다. 위의 행 계약(ref로 고치기, 상충 행을 더하지 않고 기존 행을 고치기, label·key를 식별자로 쓰지 않기)도 그대로다.
- **기본 입력.** Brief 전부와 Memory를 중요도·최근순으로 넣는다. 크기 예산과 넘칠 때의 머리말은 [LLM 설계](llm-engineering.md)를 따른다. 답장 중에는 바꾸지 않는다. 쓴 결과는 도구 결과로만 보이고, 다음 답장이 다시 읽는다.
- **출처는 서버가 단다.** 한 실행이 웹 페이지나 메일을 읽은 뒤 `USER.md`나 `companies/`에 쓴 행에는 서버가 web·gmail 출처를 붙인다. 모델은 출처를 정하지 못한다. 이런 행은 확인되기 전까지 기본 입력에 넣지 않고, 몇 개인지만 사실로 보인다. 처음 보는 글이 확인 없이 매 턴 들어가는 기억이 되지 않게 하려는 것이다([재설계](../../../research_notes/harper-agent-redesign/README.md) 6.2·6.8).
- **원본 LLM이 대화 중에 관리한다.** 위 계약 그대로다. 브랜치는 별도 호출을 더 줄인다. 채팅·음성 온보딩의 사실 추출(위의 예외)과 통화 기록 정리 호출을 없앴다. Harper가 대화 중에, 또는 통화가 끝났다는 사건을 받고 `USER.md`에 직접 쓴다. 대화 밖에서 기억을 고치는 돌아보기는 대화 중 기록이 실제로 빠뜨리는 것이 평가나 사례로 확인될 때만 둔다. 브랜치에는 없다([재설계](../../../research_notes/harper-agent-redesign/README.md) 6.6).
- **Behavior Context는 Career 평가 입력에 들어가지 않는다.** 남겨 둔 평가 호출(외부 공고 적합성 평가, 내부 공고 1·2차 평가)의 사용자 맥락은 `USER.md`, `GOAL.md`, 그 회사의 `companies/` 기록에서 만든다. 평가 모델이 Harper와 같은 사용자를 다르게 이해하지 않게 하려는 것이다([재설계](../../../research_notes/harper-agent-redesign/README.md) 6.7). 추천 Worker의 검색 계획과 최종 선택 호출은 3일 Harper 실행으로 모인다. 회사에 연결한 Memory를 평가 입력에 붙이는 동작은 유지한다.
- **회사 측은 그대로다.** 회사 측 company-first 검색은 계속 Behavior Context를 읽는다. Career 실행은 더 이상 Behavior Context를 갱신하지 않는다. 그래서 Worker의 회사 측 scheduler(`scheduled_runner.refresh_candidate_behavior`)가 입력을 읽기 전에 갱신한다. 대상은 맥락이 없거나 바뀐 내용이 쌓인 후보다. 작업 공간은 회사 측에 가지 않는다.
- **평가 입력의 사용자 맥락은 같은 제목으로 그린다.** web의 내부 평가(`internalScoring/evidence.ts`)와 Worker(`company_requested.py`)는 `workspaceContext`를 "후보자 작업 공간 — Harper가 기록한 사실·이 회사 기록 (USER.md)" 절로 넣는다. 외부 평가 입력은 "Talent workspace — USER.md and company records" 절이다. 활성 목표의 `GOAL.md`는 넣지 않는다(2026-12-01, 사용자 결정). Harper가 거의 매 턴 고치는 판단이라, 넣으면 고칠 때마다 저장된 평가를 모두 다시 해야 하고 Harper의 앞선 판단이 점수에 섞인다. 그 사람의 기준은 USER.md에 둔다. 재설계 Worker 브랜치(`harper_worker-redesign`의 `career_user_context.py`)는 아직 `GOAL.md`를 넣으므로, 합칠 때 같이 뺀다. 작업 공간을 읽지 못하면 저장된 Behavior Context로 돌아간다. 메일이나 웹 페이지에서 온 확인 안 된 행은 평가 입력에 넣지 않는다.
- **검색 기록.** 검색·실행 영수증은 `records/activity/` 읽기 전용 파일로 읽는다. 기본 입력에는 한 줄 색인만 들어간다.
