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
