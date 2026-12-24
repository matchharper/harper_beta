# LLM evaluation registry

Reusable evaluations live in the task directories below. Each task README owns its objective, frozen data and review criteria, production input path, runner, model configuration, privacy boundary and limitations. Existing task folders remain independent; a run does not authorize deployment.

- [Career onboarding dialogue](career-onboarding-dialogue/README.md): original-model question selection and completion in text and live voice.
- [Career conversation versions](career-conversation-version/README.md): general text conversation styles.
- [Career agent autonomy](career-agent-autonomy/README.md): general Career agent behavior.
- [Career opportunity discovery](career-opportunity-discovery/README.md): live company discovery from personal goals, original evidence, persistent opportunities and the product UI; contrasting goals and transfer cases without supplied employer answers.
- [드림 컴퍼니와 원하는 기회를 얻는 카드](career-dream-opportunity/README.md): 가상 프로필 네 개와 검토자용 기준 출력 v1. 숨긴 skill을 넣은 제품 모델로 도구 없이 한 사례의 답변을 확인했다. 실제 탐색·사용자 반응·공유·20명 파일럿은 미실행이다.
- [Career conversation quality](career-conversation-quality/README.md) includes [six first conversations](career-conversation-quality/reports/2026-11-16-notion-first-six-v10.md), the actual replies before and after changes, verified public sources, and the [six-conversation cost and quality comparison](career-conversation-quality/reports/2026-11-17-six-dialogue-efficiency.md). Earlier cases cover ongoing conversations, company comparisons and scheduled messages.

Keep source fixtures synthetic or de-identified. Save exact provider inputs, outputs and manifests in each task's ignored `runs/`, with owner-only permissions. Human review of the full conversation decides qualitative success; test keyword counts are not conversational quality gates. Do not mutate a frozen dataset for a new prompt run. All other registered tasks are discoverable by their directory README.

This index was absent in the existing checkout and HEAD and was added with the onboarding task on 2026-11-08.

- [Career application scenarios](career-application-scenarios/README.md): fixed account state, application actions and human review, registered in harper_eval.

- [Career onboarding continuation](career-onboarding-continuation/README.md): direct web continuation, entry opportunity and first search probes.

- [Career context completeness](career-context-coverage/README.md): compact list coverage and paired scheduled-run tool-use measurements.

- [Career agent Decisions 채점](career-agent-decisions-feedback/README.md): 11월 Career agent 추천의 👍·👎 쌍과 운영이 저장한 채점 입력 그대로, Decisions 모델 비교.

- [Career 적합도 질문(워프스페이스)](career-workspace-fit/README.md): 한 계정의 “이 자리가 나랑 맞나”를 쓰기 없는 고정 환경에서 반복해, 연봉·회사 수준·커리어 가치로 판단하는지 본다. 2026-11-27.
- [Career 회사 scoring](career-company-scoring/README.md): 한 사람에게 맞는 수준의 회사와 일만 비슷한 회사를 평가기가 가르는지 운영 입력 그대로 잰다(AUC). 2026-11-26 평가 모델을 luna에서 terra로 바꾼 근거.

- [정기 탐색 미발송 재생](career-scheduled-no-send/README.md): 11/22 20시 뒤 미발송으로 끝난 운영 정기 run 15개를 고정해 prompt·context 수정 전후를 비교.

## 2026-11-09 되살린 평가

2026-11-02 커밋 463d83cb에서 아래 폴더가 지워졌다. 같은 커밋이 넣은 `docs/agent-guidance/evaluations.md`는 평가를 이 폴더에 등록하라고 하므로, 그 직전 내용(463d83cb^)으로 되살렸다. 그 뒤 새로 만들어진 13개 폴더는 지금 내용을 그대로 두었다. 공개 레포라 `internal-recommendation-binary`의 후보 실명만 사례 번호로 바꿨다(해당 README 변경 기록 참고). 각 폴더의 README가 목적·입력·runner·한계를 가진다.

- [agents-hosted-resume-upload](agents-hosted-resume-upload/README.md)
- [application-browser-server](application-browser-server/README.md)
- [application-form-inspection](application-form-inspection/README.md)
- [application-simulation-legacy](application-simulation-legacy/README.md)
- [application-suggestions](application-suggestions/README.md)
- [career-capability-loading](career-capability-loading/README.md)
- [career-coaching-dialogue](career-coaching-dialogue/README.md)
- [career-company-research](career-company-research/README.md)
- [career-job-link-import](career-job-link-import/README.md)
- [career-job-search-plan](career-job-search-plan/README.md)
- [career-priority-review](career-priority-review/README.md)
- [career-request-intro-reply](career-request-intro-reply/README.md)
- [career-voice-onboarding](career-voice-onboarding/README.md)
- [company-agentic-role-search](company-agentic-role-search/README.md)
- [company-candidate-introduction](company-candidate-introduction/README.md)
- [company-candidate-writing-playground](company-candidate-writing-playground/README.md)
- [company-email-connection](company-email-connection/README.md)
- [company-first-talent-selection](company-first-talent-selection/README.md)
- [company-onboarding-pitch](company-onboarding-pitch/README.md)
- [company-role-salary-estimation](company-role-salary-estimation/README.md)
- [company-side-background-result-writing](company-side-background-result-writing/README.md)
- [company-side-conversational-qa](company-side-conversational-qa/README.md)
- [company-talent-contacts](company-talent-contacts/README.md)
- [creator-content-performance-conclusion](creator-content-performance-conclusion/README.md)
- [creator-outreach-reply-triage](creator-outreach-reply-triage/README.md)
- [email-channel-reply](email-channel-reply/README.md)
- [external-decisions-summary-ranking](external-decisions-summary-ranking/README.md)
- [external-fit-playground](external-fit-playground/README.md)
- [external-fit-qualitative](external-fit-qualitative/README.md)
- [external-opportunity-value](external-opportunity-value/README.md)
- [external-recommendation-online](external-recommendation-online/README.md)
- [external-recommendations-v2](external-recommendations-v2/README.md)
- [external-role-salary-retrieval](external-role-salary-retrieval/README.md)
- [external-v2-weight-replay](external-v2-weight-replay/README.md)
- [final-delivery-generation](final-delivery-generation/README.md)
- [internal-external-fit-model-benchmark](internal-external-fit-model-benchmark/README.md)
- [internal-fit-abc](internal-fit-abc/README.md)
- [internal-recommendation-binary](internal-recommendation-binary/README.md)
- [internal-role-conversation-qa](internal-role-conversation-qa/README.md)
- [interview-checkin-email](interview-checkin-email/README.md)
- [recommendation-feedback-outcomes](recommendation-feedback-outcomes/README.md)
- [resume-company-resolution](resume-company-resolution/README.md)
- [role-criteria-writing](role-criteria-writing/README.md)
- [role-scoring-list-retrieval](role-scoring-list-retrieval/README.md)
- [role-start-discovery](role-start-discovery/README.md)
- [slack-reply-routing](slack-reply-routing/README.md)
- [talent-behavior-context](talent-behavior-context/README.md)
- [unified-talent-role-fit](unified-talent-role-fit/README.md)
- [wonderful-internal-role-ranking](wonderful-internal-role-ranking/README.md)

- [사람 찾기 순위 비교](people-ranking/README.md): 지어낸 사람 24명과 요청 10건으로, 요청에 맞는 사람이 Harper가 읽는 앞쪽 다섯 명 안에 드는지를 운영 순위와 변형으로 비교한다. 2026-12-23, 실제 모델 결과는 아직 없다.
- [밖에서 찾은 일: [관심 있어요] 뒤 실행](found-wanted/README.md): 지어낸 글 8건과 회원 4명의 세계에서, 누른 뒤 Harper가 회원 답 없이 어디까지 가고 회원 답 뒤에 글쓴이에게 무엇을 쓰는지 사람이 읽어 본다. 2026-12-24, 실제 모델 결과는 아직 없다.
