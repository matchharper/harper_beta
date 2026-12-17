# LLM 평가 레지스트리 계약

LLM 평가·모델 benchmark를 생성·수정·실행·비교할 때 적용한다. 문서 경로는 workspace 기준이다.

**평가는 확인하는 일이다. 사례 하나를 통과시키려고 프롬프트에 문장을 덧대지 않는다.** 실패하면 원인(틀린 사실, 부딪치는 문장, 빠진 재료·계약, 시험 환경)을 찾고, 입력 전체에서 자리와 부작용을 따져 고친 뒤 다시 잰다([LLM 설계](llm-engineering.md) 첫 절, 2026-11-25).

## LLM evaluation registry

- Before creating, changing, running, or comparing an LLM evaluation or model benchmark, read `harper_beta/docs/evaluation/README.md` and the relevant task folder's `README.md`.
- Keep every reusable LLM evaluation registered under `harper_beta/docs/evaluation/<task>/`. Each task folder must document the objective, evaluation unit, frozen input and gold version, prompt/input contract, canonical runner, metrics and release gate, model/run configuration, data provenance, privacy boundary, and known limitations.
- Keep the de-identified gold set and reproducibility manifest in the task folder. Raw production candidate/company data, model raw outputs, secrets, and other private artifacts belong only in that task's ignored `private/` or `runs/` directory and must never be committed. Use read-only production access for capture and set private files to owner-only permissions.
- Do not overwrite a frozen dataset or gold labels to compare a new model. A model, provider, reasoning, or prompt experiment creates a new run against the same dataset version; changed examples, inputs, or labels create a new version with provenance and label-review history.
- Keep executable runners canonical in the repository that owns the runtime path and link to them from the evaluation task README instead of copying implementation code into the registry.
- Evaluation examples define expected behavior and regression coverage; do not translate them into scenario-specific runtime branches or state machines. Production test fixtures must also follow the test-only isolation rules below.

## Persona tests

For “페르소나 테스트해봐” requests, follow `harper_eval/personas/README.md` (https://github.com/matchharper/harper_eval/blob/main/personas/README.md). It owns the personas, scope judgment, test-account creation, the evaluation checklist, where reports are stored (`career_persona_test_runs`) and what to report. Persona runs use real public profiles, so their names and links stay in the private harper_eval repository.

## Prepared Career scenarios

For “이 시나리오대로 실행/평가해” requests, inspect `harper_eval/scenarios/README.md`, the selected frozen cases, and `harper_beta/docs/evaluation/career-application-scenarios/README.md`. This registry separates fixed setup/action from reviewer-only expectations. Reuse the canonical runtime runner, inspect actual user-visible outputs and durable effects, record failures, fix their source paths when requested, and repeat the same cases before reporting a conclusion. Live account resets require that account's testing authorization; ordinary production capture remains read-only.

## 모델 교체 시험(llm-testset)

모델을 바꾸기 전 비교는 비공개 저장소 harper_eval의 `llm-testset/`으로 한다. harper_beta 폴더에서 `node ../harper_eval/llm-testset/run.mjs <모델>`로 돌린다. 사용법과 주의점은 그 폴더의 `README.md`에 있다. 예전 `llm-testset.zip`은 쓰지 않는다. 지켜야 할 것을 여기에도 적어 둔다.

- **보고하기 전에 실제로 답한 모델을 센다.** 결과 폴더의 `*/record/exchanges.jsonl`에서 `model`을 센다. 2026-12-17에 Career 모델을 환경변수에서 코드 상수로 옮긴 뒤, 시험셋이 환경변수로 모델을 바꾸던 자리가 조용히 빠졌다. 그래서 Gemini로 돌렸다고 본 44개(그중 3개는 보고까지 함)가 실제로는 Sonnet 결과였다. 이 확인은 llm-testset 밖의 평가에도 똑같이 한다.
- **모델을 고르는 코드를 옮기거나 이름을 바꾸면 `llm-testset/lib/places.json`의 교체 자리도 같이 고친다.** `run.mjs`는 판정 전에 바꿀 모델이 사례마다 불렸는지 확인하고, 아니면 멈춘다. 다시 푼 zip에 이 확인이 없으면 위의 셈으로 대신한다.
- **비용 한도에 막힌 사례(`error: "budget"`, 답장은 `Connection error`)는 결과로 세지 않는다.** 한도를 올려 같은 명령을 다시 치면 그 사례만 이어서 돈다.
- **시간은 기록의 `ms`로 비교하지 않는다.** 평가기의 PGlite가 같은 프로세스에서 이벤트 루프를 50~60초씩 막아, 요청이 늦게 나가거나 `fetch failed`로 턴이 일찍 끝난다. 모델 시간은 OpenRouter generation 기록(`generation_time`, `created_at`)으로 재고, 멈춤이나 `fetch failed`가 난 사례는 비교에서 뺀다. 2026-12-17 전 시험 자료는 id 앞 8자가 같아 짧은 id 읽기·쓰기가 실패하고 재시도가 붙었다. 지금 자료는 앞 8자가 서로 다르고, 자료를 더할 때도 그렇게 만든다([재설계 비교 README](../evaluation/harper-redesign-comparison/README.md) v2 절).
- **틀린 사례를 모델 탓으로 세기 전에 원인을 가른다.** 현재 모델로 같은 사례를 돌려 같은 방식으로 틀리면 모델 차이가 아니다. 그다음 실제 입력(`record/exchanges/*.json`의 `request`)에 정답이 요구하는 사실이 있는지 본다. 그 행동을 불러온 도구 설명·예시·표시 문구가 있는지도 찾는다. 사례마다 모델·하네스·시험 자료·시험 세팅 중 하나로 근거와 함께 적는다. 2026-12-17에 Gemini 실패 7개를 모델 품질로 보고했지만, Gemini만의 잘못은 하나 반쯤이었다. 나머지는 메일 검색 예시 `newer_than:30d`, 회원 탈퇴 위치가 없는 제품 문서, 대화 기록에 없는 전제(S35), 시드가 모든 공고를 `KR`·51–500명·연차 없음으로 넣은 것 탓이었다. 절차는 llm-testset `README.md` 3-1절에 있다. 호출 수 차이도 도구·경로별로 세고, 그 호출을 하게 만든 입력을 찾는다.
