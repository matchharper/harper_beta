# company_roles 검색 테이블 설계

2026-11-28 작성, 2026-11-30 구현. **운영 DB에는 테이블·트리거·검색 함수를 적용했고, 이를 쓰는 웹 코드는 로컬 dev에만 있다(미배포).** 구현과 측정은 맨 아래 10절에 있다. 대상은 `company_roles`의 Career 외부 공고 검색(`search_opportunities`의 공고·채용 글 검색)이다. 회사 검색(`career_company_search`)은 다루지 않는다.

## 1. 결정할 것

살아 있는 외부 공고만 담은 `role_search` 테이블을 만들고, **벡터 근사 인덱스(HNSW) 없이 조건에 맞는 공고를 모두 비교한다.**

- 벡터는 지금 쓰는 1536차원을 그대로 쓴다(`halfvec`). 후보를 고르는 기준이 같고, 근사가 없어진다.
- 키워드 점수는 제목과 본문 앞 1,500자로 만든 작은 색인으로 계산한다.
- 원본(`company_roles`)이 바뀌면 DB 트리거가 같은 트랜잭션에서 고친다.
- 전환한 뒤 조건별 HNSW 160개를 지운다.

## 2. 지금 느린 이유

2026-11-28 운영 DB에서 읽기 전용으로 확인했다.

| 관측 | 값 |
| --- | --- |
| 검색 DB 함수(최근 24시간 213번) | 중앙값 10.9초, 느린 5% 32.5초 이상, 50초 초과 실패 3번 |
| 같은 SQL 반복 | 16.0초 → 12.5초, 다른 벡터 10.4초 → 1.9초 |
| 실험 중 실제 검색 3건의 후보 탐색(HNSW)만 | 17.9~26.6초(실험 부하 포함) |
| `company_roles` | 32만 행, 11GB, 반영 전 인덱스 197개 4.7GB |
| 서버 | 설정값으로 보아 메모리 8GB·CPU 2개, `shared_buffers` 2GB |

HNSW는 그래프를 따라 한 곳씩 읽는다. 메모리에 없는 부분을 만나면 디스크에서 하나씩 읽고, 검색어가 바뀌면 다른 부분을 지난다. 조건(국가·고용 형태·원격)마다 인덱스를 따로 만들어야 해서, 새 조건은 새 인덱스가 된다. 공고 한 건을 쓰면 해당하는 인덱스를 모두 고친다.

### 2026-11-28에 먼저 반영한 것

| 반영 | 결과 |
| --- | --- |
| `external_jd_url` 인덱스 | URL 200개 조회 5ms·6MB. 전에는 호출마다 531MB |
| 안 쓰던 옛 HNSW 19개 삭제 | 인덱스 4.7GB → 3.0GB. 공고 수정 1건이 건드리는 양 평균 44MB → 17MB(반영 뒤 385건), 등록 요청 630MB → 250MB(54건) |
| 수집기 조회 조건(다른 작업에서 같은 날 배포) | 기존 인덱스를 쓴다. 새 인덱스는 필요 없다 |

이 반영은 읽기·쓰기 낭비를 줄인 것이다. **검색 방식은 바뀌지 않았다.**

## 3. 목표와 아닌 것

목표

- 어떤 조건·검색어 조합에도 인덱스를 새로 만들지 않는다.
- 처음 보는 검색어도 비슷한 시간에 끝난다. 후보 탐색은 1초 안을 기준으로 한다.
- 결과는 지금과 거의 같다. 후보 선택은 더 정확해지고, 키워드 색인을 줄이는 만큼 일부 순위가 바뀐다.
- 마감·테스트 공고·차단 회사·내부 회사 격리는 그대로다.

아닌 것

- 평가(LLM) 시간 단축. 최근 102건 중앙값은 후보 조회 3.9초, 평가 완료 26초다.
- 순위 공식 변경. 연봉·경력 수준·게시일·키워드 점수는 그대로다.
- 회사 검색, 내부 Role 검색, `/ops` 검색 화면의 개편.

## 4. 방법 비교

| 방법 | 새 조건·검색어 | 쓰기 부담 | 운영 부담 | 판단 |
| --- | --- | --- | --- | --- |
| A. 조건별 인덱스를 계속 추가 | 깨진다 | 인덱스만큼 커진다 | 없음 | 하지 않는다 |
| B. **검색 테이블 + 전부 비교** | 영향 없음 | 작은 행 하나 | 트리거 하나 | **추천** |
| C. 검색 테이블 + HNSW 1개 | 좁은 조건에서 결과가 모자랄 수 있고, 캐시에 없으면 느리다 | HNSW 유지 | 낮음 | 공고가 몇 배로 늘면 검토 |
| D. 외부 검색 엔진 | 영향 없음 | 별도 동기화 | 마감·차단·권한을 두 곳에서 맞춰야 한다 | 지금 규모에는 과하다 |

B를 고르는 근거는 규모다. 검색 대상은 12만 건(누락을 채우면 약 17만 건)이고, 검색은 최근 10일 최대 분당 13번, 시간당 127번이었다.

## 5. 설계

### 5.1 테이블

```sql
create table public.role_search (
  role_id uuid primary key references public.company_roles(role_id) on delete cascade,
  company_workspace_id uuid not null,
  country_code text,
  is_intern boolean not null,
  is_parttime boolean not null,
  is_contract boolean not null,
  is_remote boolean not null,
  is_hiring_post boolean not null,
  name text not null,
  seniority_level text,
  posted_at timestamptz,
  expires_at timestamptz,
  salary_min numeric,
  salary_max numeric,
  salary_currency text,
  salary_period text,
  embedding public.halfvec(1536) not null,
  keyword_tsv tsvector not null
);
alter table public.role_search alter column embedding set storage plain;
create index role_search_country_idx on public.role_search (country_code);
alter table public.role_search enable row level security;
revoke all on public.role_search from public, anon, authenticated;
```

인덱스는 기본 키와 국가 하나다. 고용 형태·원격은 행을 읽으며 거른다. 새 조건이 생기면 열을 더한다.

### 5.2 들어가는 공고

지금 검색 자격과 같다.

- 외부 공고(`source_type = 'external'`)
- 만료 표시가 없고 상태가 마감 계열이 아니다
- 사용자가 붙여 넣은 비공개 공고(`user_submitted`)가 아니다
- 테스트 공고가 아니다
- 현재 제목의 벡터가 있다(`title_embedding_text = name`)

`expires_at`이 지난 공고는 검색할 때 거른다. 정확한 공고 ID로 평가하는 경로는 지금처럼 `company_roles`를 읽는다.

### 5.3 동기화

`company_roles`에 트리거를 둔다.

- 등록: 자격이 있으면 행을 만든다.
- 수정: 검색에 쓰는 열의 값이 실제로 달라졌을 때만 실행한다. 자격이 있으면 덮어쓰고 없으면 지운다. 대상 열은 `name`, `description`, `title_embedding`, `title_embedding_text`, `company_workspace_id`, `country_code`, `type`, `work_mode`, `status`, `is_expired`, `expires_at`, `source_type`, `source_provider`, `information`, `posted_at`, `seniority_level`, `salary_*`다. 수집기가 `updated_at`만 갱신하면 실행하지 않는다.
- 삭제·보관: 외래 키로 함께 지워진다.

같은 트랜잭션이라 마감한 공고가 검색에 남는 구간이 없다. 트리거가 실패하면 원본 쓰기도 실패하므로, 함수는 값 계산과 행 하나의 쓰기만 한다. 하루 변경은 약 2만 건, 등록은 약 1만 건이다.

### 5.4 검색 SQL

지금의 `buildFilterFirstRoleSql`에서 후보를 고르는 앞부분만 바꾼다.

```sql
with excluded_companies as materialized (
  -- Harper 연결 회사와 이 사용자의 차단 회사
  select w.company_workspace_id from public.company_workspace w
  left join public.company_db d on d.id = w.company_db_id
  where w.is_internal or <차단 회사 이름 조건>
),
candidates as materialized (
  -- 국가마다 정해진 몫만큼, 거리순
  select c.* from (values ('KR', 2400), ('US', 600)) q(country_code, quota)
  cross join lateral (
    select s.*, s.embedding <=> :query as distance
    from public.role_search s
    where s.country_code = q.country_code
      and (s.expires_at is null or s.expires_at > now())
      and (:include_intern or not s.is_intern)      -- 계약직·파트타임·원격도 같은 방식
      and s.company_workspace_id not in (select company_workspace_id from excluded_companies)
    order by distance, s.role_id
    limit q.quota
  ) c
)
-- 이후 키워드·연봉·경력·게시일 점수, 회사별 한도, 국가 배분은 지금과 같다.
-- 마지막에 고른 공고만 company_roles와 회사 표를 join해 본문을 읽는다.
```

지금은 후보 3,000개를 먼저 고른 뒤 마감·차단·게시 기간 조건으로 줄인다. 새 방식은 **조건을 먼저 적용하고 고른다.** 후보가 모자라 결과가 줄어드는 일이 없다.

새 DB 함수를 만든다. 기존 함수의 `enable_sort=off`와 HNSW 설정은 전부 비교에 해롭다. 실행 시간 제한은 둔다.

### 5.5 키워드 점수

지금 색인(`opportunity_search_tsv`)은 공고당 6.7KB라 그대로 옮기면 약 1.1GB다. `제목(A) + 본문 앞 1,500자(B)`는 2.2KB다. 영향은 6절에 있다. 키워드가 없는 검색(최근 10일의 57%)에는 이 점수가 쓰이지 않는다.

### 5.6 메모리

| 항목 | 17만 건 기준 추정 |
| --- | --- |
| 필터 열 + 벡터 | 약 670MB |
| 키워드 색인(행 밖 저장, 후보 3,000건만 읽음) | 약 380MB |

서버 메모리 8GB 안이다. 테이블이 `shared_buffers`의 1/4(512MB)을 넘으면 순차 읽기가 버퍼에 남지 않으므로, `pg_prewarm`을 몇 분마다 실행한다. 실제 테이블을 만든 뒤 캐시 적중을 재서, 필요하면 국가별 파티션으로 바꾼다.

### 5.7 동시 요청

전부 비교는 CPU를 쓴다. 한 번에 0.1~0.3초라면 CPU 2개로 초당 6건 이상이다. 관측한 최대는 분당 13건이다. 공고가 5배가 되면 C나 D를 다시 검토한다.

## 6. 실험

### 6.1 속도

운영 서버에 임시 테이블(세션 종료 시 삭제, 무작위 벡터)을 만들고 후보 3,000개를 고르는 SQL을 4번씩 쟀다. CPU 하나를 쓴다.

| 벡터 | 행 수 | 전체 국가 | 한국만 |
| --- | ---: | ---: | ---: |
| 512 | 170,000 | 143~182ms | 76~129ms |
| 768 | 170,000 | 166~199ms | 80~110ms |
| 1536 | 100,000 | 169~196ms | 78~92ms |

1536차원도 17만 건에서 약 0.3초다(비례 계산). 차원을 줄여 얻는 시간은 작다.

임시 테이블이 메모리에 있는 상태의 값이다. 키워드 점수와 마지막 본문 읽기는 들어 있지 않다.

### 6.2 결과 품질

최근 7일의 실제 한국 검색 계획 15건(키워드 있음 12건)을 썼다. 테스트 계정과 회사 지정 검색은 뺐다. 후보 3,000개를 방식별로 고른 뒤, 순위 계산은 모두 지금의 SQL로 했다. 아래는 **지금 벡터와 키워드 색인을 그대로 두고 전부 비교한 최종 목록**과 겹치는 비율이다.

| 비교 대상 | 건수 | 중앙값 | 최저 |
| --- | ---: | ---: | ---: |
| 지금 운영 방식(HNSW) | 15 | 98.8% | 92.2% |
| 키워드 색인을 제목 + 본문 앞 1,500자로 | 12 | 97.5% | 92.0% |
| 키워드 점수 없음 | 12 | 67.9% | 21.0% |
| 키워드 색인을 제목·위치만으로 | 3 | 93.6% | 68.4% |
| 벡터 768차원 | 3 | 92.1% | 87.9% |
| 벡터 512차원 | 3 | 84.6% | 76.4% |

판단

- 전부 비교로 바꿔도 결과는 거의 같다. 달라지는 1% 안팎은 HNSW가 놓치던 후보다(후보 3,000개 기준 재현율 95.5~99.3%, 3건).
- 키워드 점수는 필요하다. 없애면 어떤 검색은 5분의 4가 바뀐다.
- 본문 앞 1,500자 색인은 최종 목록의 2~3%를 바꾼다. 제목만으로는 부족하다.
- 벡터 차원은 줄이지 않는다. 512·768차원은 최종 목록의 8~24%를 바꾸고, 얻는 시간은 작다.

겹치는 비율은 어느 쪽이 더 좋은 추천인지를 말하지 않는다. 평가 점수 상위 후보가 빠지는지는 단계 2에서 확인한다.

같은 실험에서 지금 방식의 전체 SQL은 중앙값 21.8초, 최대 54.9초였다. 실험의 읽기 부하가 겹친 값이라 평상시(중앙값 10.9초)보다 느리다. 후보를 이미 고른 상태에서 나머지 단계(3,000건을 `company_roles`에서 읽어 점수 계산)만도 중앙값 3.6초였다. 새 구조는 이 3,000건을 검색 테이블에서 읽는데, 그 시간은 아직 재지 못했다.

## 7. 같이 고쳐야 하는 누락: 제목 벡터

마감 전 외부 공고 중 **약 4만 6천 건에 제목 벡터가 없어 지금 검색에 한 번도 나오지 않는다.**

| 출처 | 마감 전 | 벡터 없음 |
| --- | ---: | ---: |
| `vc_portfolio` | 85,424 | 41,488 |
| `career_public_discovery` | 398 | 398 |
| `zighang` | 36,322 | 188 |
| `linkedin_jobs_scraping` | 41,586 | 130 |

원인: VC 공고 수집의 직접 INSERT(`data_sc/jobpostings/vc_jobs_transition.py`의 `insert_new_role`)가 `title_embedding`을 넣지 않는다. 10/26 주부터 만든 VC 공고는 모두 비어 있다. 한국 공고의 누락은 349건이라 해외 검색의 영향이 크다.

`career_public_discovery`는 `indexCareerJobLink`가 부르는 `career_index_public_job_v1`이 벡터 없이 저장한다. 직행은 종료 공고를 다시 살리며 제목이 바뀌면 벡터가 지워질 수 있었다. 두 경로는 2026-11-28 로컬에서 고쳤고 아직 배포하지 않았다. 직행의 이름 변경은 `20261128120000_keep_supplied_title_vector_on_rename.sql`을 운영에 적용해야 새 벡터가 남는다. 저장할 때 임베딩이 실패한 `career_public_discovery` 공고는 비어 있게 되고, 빈 벡터를 채우는 route(`/api/internal/external-recommendations/embeddings`)의 정기 호출은 2026-10-16에 없앴다.

**2026-11-30 확인.** 제목이 바뀌면 새 벡터까지 지우던 DB 트리거는 11/28에 고쳤고 VC 저장 코드도 같은 날 배포했다. 배포 뒤 만든 VC 856건과 직행 302건은 모두 벡터가 있다. 기존의 빈 행은 남아 있다(VC 40,820건, `career_public_discovery` 411건). `career_public_discovery` 쓰기 경로 수정은 배포되지 않았다.

고칠 것

1. 수집 경로에서 저장할 때 벡터를 만든다.
2. 빈 행을 채운다(`harper_worker/scripts/generate_missing_role_title_embeddings.py`). 제목 약 4만 6천 개의 임베딩 비용은 작다. 전환 전에 채우면 조건별 HNSW에도 쓰이므로 새벽에 나눠 넣는다.
3. 벡터 없는 마감 전 공고 수를 정기 확인에 넣는다.

## 8. 전환 순서와 되돌리기

| 단계 | 내용 | 필요한 승인 | 되돌리기 |
| --- | --- | --- | --- |
| 0 | 벡터 누락 수정과 채우기 | 수집기 배포, 운영 쓰기 | 직전 release |
| 1 | 테이블·트리거·새 DB 함수, 새벽 채우기(5천 건씩) | 운영 DB 변경 | 트리거와 테이블 삭제 |
| 2 | 새 검색 SQL(환경 변수로 선택), 실제 검색 계획으로 두 방식의 결과·시간 비교 | 없음(로컬) | 해당 없음 |
| 3 | 웹 배포 후 새 방식으로 전환 | 배포 | 환경 변수를 되돌린다 |
| 4 | 1~2주 뒤 조건별 HNSW 160개, 옛 후보 SQL, 인덱스 생성 스크립트 삭제 | 운영 DB 변경, 배포 | `titleBucketIndexSql`로 다시 만든다(수 시간) |

단계 4까지는 옛 인덱스의 쓰기 부담이 남는다.

바뀌는 코드: `externalRecommendationsV2/filterFirstSql.ts`, `indexedTitleSearch.ts`, `retrieval.ts`, 새 migration, `scripts/buildJobSearchEmploymentIndexes.ts`(삭제), `/ops` 검색 비교 화면. Worker는 웹의 검색 API를 부르므로 바뀌지 않는다.

## 9. 아직 확인하지 않은 것

- 실제 테이블에서의 전체 검색 시간과 캐시 적중. 단계 2에서 잰다.
- 한국 외 국가의 결과 품질.
- 마감·차단 조건을 후보 선택보다 먼저 적용하는 변경이 결과에 주는 영향. 6.2 실험에는 넣지 않았다.
- 키워드 GIN 인덱스 4개(1.9GB)는 11/25 이후 사용 0회였다. Worker의 `new_role_search.py`와 내부 Role 검색이 이 열을 읽으므로, 호출 경로를 확인한 뒤 정한다.
- 운영 `/ops`의 제목 유사도·국가 조건 없는 검색 비교는 옛 인덱스를 지워 느려졌다.

## 10. 구현과 측정 (2026-11-30)

사용자가 `search_opportunities`를 입력부터 결과까지 10초 안에 끝내라고 했다(Supabase는 XL로 올림, 공유 메모리 4GB). 이 설계대로 만들고, 검색의 나머지 단계도 함께 줄였다.

### 10.1 무엇을 만들었나

- **운영 DB.** [migration](../supabase/migrations/20261130190000_role_search_table.sql)으로 `role_search`(133,027행, 본체 520MB, 전체 1.38GB), 트리거 2개, 검색 함수 `career_search_role_table_v1`, 1분마다 메모리에 다시 올리는 pg_cron 작업을 만들었다. 키워드 색인은 본문 전체로 만든 기존 `opportunity_search_tsv`를 그대로 옮겼다(5.5절의 1,500자 축소는 하지 않음). 회사 제외 목록을 위해 `company_workspace` 부분 인덱스도 더했다. 적용 기록은 [운영 적용 기록](agent-guidance/rollout-history.md).
- **검색 SQL.** [roleSearchSql.ts](../src/lib/externalRecommendationsV2/roleSearchSql.ts). 조건(국가, 원격, 고용 형태, 게시 기간, 회사, 제외 회사·이미 추천한 공고)을 먼저 적용하고 남은 벡터를 전부 비교한다. 그 뒤 순위 공식은 옛 SQL과 같다. 결과는 두 번에 읽는다: 순위가 정해진 ID(메모리, 0.5~0.6초), 그다음 그 공고들의 본문을 50개씩 동시에(본문은 `company_roles` TOAST라 디스크 읽기다). 옛 HNSW 검색은 `EXTERNAL_ROLE_SEARCH=hnsw`로 돌아간다.
- **검색 밖의 단계.** 판정 묶음을 한 번에 보낸다(`DECISIONS_CONCURRENCY` 64, 묶음 10개). 묶음마다 DB를 기다리던 일(실행 확인, 사용량 기록, 실행 행 갱신)을 없애거나 판정 호출과 겹쳤다. 평가 행마다 넣던 사람 맥락(묶음당 약 300KB)은 실행 행에 이미 있어 뺐다. 실행 앞뒤의 차례로 하던 DB 읽기·쓰기를 줄이고, 결과 화면에 쓰지 않는 평가 전체 읽기를 없앴다. 평가 자료와 결과 화면을 읽는 함수들(회사 목록·규모·채용 신호·카드·결과 렌더링)은 출력을 바꾸지 않고 2~3배 빠르게 했다. 회사 정보 보강은 검색 뒤에 하고, 검색은 기다리지도 다시 평가하지도 않는다. 회사 자체를 평가할 때 넣던 '가까운 열린 공고 제목 3개'와 그 제목 임베딩은 뺐다([추천 정본](career-good-opportunity-recommendation-ko.md) 열린 질문 9). 아래 10.2의 시간은 이 두 변경 전에 쟀다.

### 10.2 시간

시험 계정으로 운영과 같은 실행기(`search_opportunities` → 실행 → 결과 렌더링)를 한국에서 돌렸다. 한국↔뭄바이 DB 왕복은 약 170ms로, 운영(버지니아↔뭄바이 약 220ms)보다 조금 짧다. 판정 모델은 운영 기본값(`pplx-decider-v1.3`)이다.

| | 바꾸기 전 운영(11/27~30 넓은 검색 67건) | 바꾼 뒤 로컬(처음 쓰는 600개 계획 3건) |
| --- | --- | --- |
| 검색 전체 | 중앙값 57.4초, 평균 62.5초 | 9.1초, 8.2초, 9.5초 |
| 후보 조회 | 중앙값 20.1초 | 1.4~1.7초 |
| 평가 자료 준비 | 중앙값 4.3초 | 0.9~1.0초 |
| 판정 | 중앙값 8.3초 | 3.1~3.6초(호출 하나가 최장 2.2~2.8초) |
| 결과 만들기 | — | 1.1~1.6초 |

1,000·1,200개 검색은 각각 9.1초(결과 읽기를 뺀 시간), 10.3초였다. 같은 계획을 옛 HNSW 검색과 비교하면 최종 목록이 98.2~99.6% 겹치고 상위 50개 중 48~50개가 같다(계획 5개).

### 10.3 남은 것

- 웹을 배포해야 운영 검색이 이 테이블을 쓴다. 배포 뒤 운영 실행의 `metrics.phaseMs`·`materialMs`로 다시 잰다.
- 판정이 가장 큰 남은 구간이다. 호출 하나가 2~3초라, 모델을 바꾸지 않는 한 이보다 크게 줄지 않는다. `gpt-6-luna`는 호출당 약 0.3초였다(같은 날 다른 분석).
- 처음 보는 회사의 결과 줄을 만들 때 `career_company_facts_v1`가 경력 데이터를 디스크에서 읽어 1초 넘게 걸릴 수 있다. 공고 제목을 빼면서 공고 벡터 읽기는 없어졌다(DB 함수는 제목을 계산하지만 벡터 없이 최신순이라 가볍다). 판정 중에 미리 읽어 두는 방법은 DB 부하가 겹쳐 오히려 결과 읽기를 늦춰서 넣지 않았다.
- 결과 화면이 DB의 평가 행을 읽으므로, 검색은 마지막 묶음의 평가 저장(약 10행)과 끝의 실행 행 쓰기 한 번은 기다린다. 이것까지 없애려면 결과 화면을 메모리의 평가로 만들어야 한다.
- 6절에서 미뤘던 조건별 HNSW 160개 삭제는 배포 뒤 1~2주 지나서 한다.
- 제목 벡터가 없는 마감 전 공고(7절, VC 약 4만 건)는 아직 검색에 나오지 않는다.
