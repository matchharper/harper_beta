# company_workspace 중복 병합

한 회사가 `company_workspace`에 여러 줄로 들어가면 공고와 조사 자료가 갈라진다. 그러면 회사 카드에 일부만 보이고, 채용 확인(`read_companies` check)도 같은 회사를 줄마다 다시 검색한다. 매주 도는 Claude 예약 작업(`company-workspace-dedupe`)이 중복을 찾아 대표 한 줄로 합친다.

## 역할 나누기

- **같은 회사인지와 대표 기록은 사람이나 agent가 정한다.** 이름이 같아도 다른 회사일 수 있다(Agora, Luminary, Astro, Daydream, "Freelance | Self-Employed" 등). 공식 사이트, LinkedIn 회사 페이지, 딸린 공고의 원문 주소와 내용을 보고 판단한다.
- **데이터 이동은 `merge.ts`가 한다.** 계획 파일을 받아 회사 하나씩 트랜잭션으로 처리한다.

## 사용법

`harper_beta`에서 실행한다. `--apply`가 없으면 모든 처리를 실제로 해 본 뒤 되돌리므로, 결과가 적용할 때와 같다.

```bash
node --env-file=.env.local --import tsx scripts/company-workspace/merge.ts plan.json
```

```bash
node --env-file=.env.local --import tsx scripts/company-workspace/merge.ts plan.json --apply
```

계획 파일 형식:

```json
[{ "keep": "<대표 workspace id>", "drop": ["<합칠 id>"], "reason": "같은 회사로 본 근거" }]
```

## 하는 일

1. 두 줄을 잠근다. 병합 중에 들어오는 공고 저장은 기다렸다가 실패한다.
2. 대표나 합칠 줄이 고객 workspace면(`is_internal`, 결제, 팀원, Slack 연동, 슬롯·크레딧) 합치지 않고 건너뛴다. 고객 workspace는 사람이 직접 정한다.
3. `company_workspace`를 가리키는 모든 외래 키와, 키 없이 id를 담는 열(`company_roles_archive`, `company_slack_channels`, `company_talent_followups`, `external_recommendation_runs.candidate_company_workspace_ids`)을 대표 id로 바꾼다.
4. 유일 제약 때문에 대표 쪽에 이미 같은 행이 있으면 대표 쪽을 남긴다. 합칠 줄의 그 행은 함께 지워진다. 결과의 `leftBehind`가 이 수다. 보통 회사 개요, 채용 확인 기록, 크롤 상태처럼 회사마다 하나인 행이다.
5. 대표에 비어 있는 홈페이지·LinkedIn·로고·설명·채용 페이지·`company_db_id`를 합칠 줄의 값으로 채운다.
6. 합칠 줄을 지운다.

결과는 `output/company-workspace-merge/<run>.json`에 남는다. 지운 줄의 전체 값과 판단 근거(`reason`)가 들어 있다. 기존 `company_workspace_merge_audit` 테이블은 `target_company_db_id`가 필수라서 쓰지 않는다.

## 알아 둘 점

- JSON·텍스트 안에 적힌 workspace id(대화 기록, note 등)는 바꾸지 않는다. 지워진 id를 읽는 쪽은 회사를 찾지 못한다.
- 중복이 계속 생기는 원인은 따로 고쳐야 한다. 주소 없이 이름만 있는 줄이 공고 수집 때마다 새로 생기는 것으로 보인다(2026-11-26 기준 이름만 있는 줄 10,770개, 같은 이름 묶음 2,032개).
