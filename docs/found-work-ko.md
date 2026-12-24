# 밖에서 찾은 일(found/): 정규직이 아닌 일을 Harper가 읽고 기회 화면에 올리기

2026-12-23, Shaun 쪽 작업(브랜치 `matching/found-work-1223`, 호진님 `career/harper-connections-1223`에서 가름). 로컬 코드이고 어디에도 배포하거나 적용하지 않았다. 연결 기능(`connections`)이 켜진 사람에게만 동작하고, 운영 빌드에서는 그 기능이 꺼져 있다.

## 1. 한 줄 요약

수집기(`data_sc/opportunities`)가 모은 외주·계약·파트타임·자문 글을, 회원 한 명의 Harper가 `found/<이름>.md` 파일로 읽는다. 그 사람에게 가까운 순서로 보이고, Harper가 올릴 만하다고 본 것만 `upsert_opportunities`로 기회 화면에 올린다. 열어 둔 요청(`open/`)과 같은 방식이다.

## 2. 왜 필요한가

[추천 정본 2.23](career-good-opportunity-recommendation-ko.md)의 "재료의 한계"가 이 일의 출발점이다. 색인된 공고 가운데 계약직과 파트타임은 4.3%이고 한국의 파트타임은 네 건뿐이라(12/22), 가벼운 일의 카테고리는 자주 빈다. 12/23에 수집 쪽이 확인한 것:

- 지금 일을 하며 할 수 있는 일(부업·자문)을 원하는 활동 회원은 510명이다(30일 안 로그인, `talent_setting.engagement_types` 집계). 그런데 파트타임·프리랜서 추천을 받은 회원은 주당 0~10명이었다.
- 새 수집처에서 12/23 하루에 읽은 열린 글: 위시켓 121건, 원티드 긱스 45건, 알바천국 전문직 여섯 분류 33,175건, Himalayas 계약 1,075건(한국에서 지원 가능), AI 평가 일감 공개 파일 5,695건. 모두 수집한 곳이 보여 준 건수이고, 회원에게 맞는 비율은 재지 않았다.

## 3. 흐름

```
수집기(data_sc)  →  found_posts 표  →  found.ts(읽기·순서·글)  →  Harper가 found/ 파일을 읽음
                                                                        →  upsert_opportunities(target: found/<이름>.md, explanation)
                                                                        →  기회 화면(전체 또는 카테고리)에 카드
```

- **읽기와 순서** (`src/lib/connections/found.ts`). 열려 있고 회원에게 보여도 되는 글만 읽는다. 순서는 글 제목의 뜻과 그 사람 카드(프로필과 `MATCHING.md`)의 가까움이다. 사람 찾기가 이미 만들어 둔 512차원 벡터를 그대로 쓰고, 글 제목은 `role_search`와 같은 1536차원으로 저장해 앞 512개만 견준다. 카테고리를 채울 때는 카테고리 글도 절반만큼 본다. 모델을 부르지 않는다.
- **Harper가 읽는 것** (`src/lib/career/workspace/adapters/found.ts`). `list found/`는 가까운 20개, `search`는 낱말로 찾기, `read`는 글 하나다. 파일에는 글에 적힌 것만 적고, 적히지 않은 것은 "not stated"라고 적는다. 보수는 글의 통화와 단위 그대로다. 글이 적은 금액이 아니면 그렇다고 붙인다(목록 사이트가 추정한 값, 목록 사이트가 적었지만 원래 글과 대조하지 않은 값). 원격이라고만 적히고 어느 나라에서 할 수 있는지 없는 글은 "which countries it is open to is not stated"라고 적는다. AI 평가 일감 5,695건 중 3,006건이 그렇다(12/23).
- **기회 화면에 올리기** (`tools/categories.ts`의 `placeFound`). 새 도구는 없다. `upsert_opportunities`의 target이 `found/<이름>.md`이면 추천 행을 만들지 않고 카테고리(또는 전체)의 참조로만 넣는다. 열어 둔 요청과 같다. `explanation`은 꼭 받는다. 회원이 카드 아래에서 읽는 한 줄이기 때문이다.
- **들고 시작하는 것**. 더보기와 새 카테고리 실행(`categoryRuns.ts`)은 채점된 공고 12개, 열어 둔 요청 5개 옆에 밖에서 찾은 일 8개를 들고 시작한다. 그 밖의 실행에는 폴더가 있다는 한 줄만 들어간다(`FOUND_INDEX_LINE`, DB를 읽지 않음). 11/30 지침(서버가 골라 고정으로 넣지 말고 이름 있는 파일로 찾게)에 맞췄다.
- **정기 실행이 들고 시작하는 것** (12/23 밤 추가, `periodicInput.ts`의 `found`, `adapters/found.ts`의 `foundForDefaultRun`). 연결 기능이 켜진 사람의 정기 실행은 채점된 공고 목록 바로 뒤에 밖에서 찾은 일 5개를 들고 시작한다. 이 사람의 정기 실행이 아직 들고 시작한 적 없는 글 가운데 가까운 것부터다. 그런 글이 5개보다 적으면, 전에 들고 갔지만 화면에 올리지 않은 글 가운데 가까운 것으로 채우고 그렇다고 적는다. 어떤 글을 들고 갔는지는 `people/<id>/found.json`의 `weighed`에 남는다(이름과 실행 id, 최근 300개). 같은 실행이 입력을 다시 만들어도 같은 목록이 나온다.
  - 이렇게 한 까닭: 가까운 순서만 쓰면 Harper가 맞지 않는다고 본 같은 5개가 매주 다시 나온다. 그러면 새 글이 있어도 정기 실행에는 닿지 않는다.
  - 바꾸는 것은 Harper에게 보이는 글이다. 올릴지, 몇 개를 올릴지, 메일에 무엇을 쓸지는 Harper가 정한다. 연결 기능이 꺼진 사람의 실행에서는 읽지 않는다.
  - 카테고리로 나뉜 화면에서도 사람 기준 5개를 한 번만 준다. 카테고리마다 나눠 주지는 않았다(`readDividedCandidates`는 고치지 않았다). 어느 카테고리에 넣을지는 Harper가 올릴 때 정한다.
- **화면** (`screens.ts`). `ScreenOverview.found`에 카드가 쓸 값이 온다. `respond`가 `interest`면 [관심 있어요], `apply_link`면 [지원하러 가기]다. 회원의 답은 `answer_found`(interested, applied, dismissed)로 저장하고, 답한 글은 기다리는 목록에서 빠진다.

## 4. 코드가 지키는 것과 Harper가 정하는 것

코드가 지키는 것(판단과 상관없이 틀리면 안 되는 것):

- 닫혔거나 마감이 지난 글, 수집기가 보여 주지 말라고 표시한 글(`member_view`가 `interest`·`apply_link`가 아닌 것)은 읽지 않는다.
- 그 사람이 지금 다니는 회사의 글, 제외한 회사의 글은 내지 않는다.
- 공고 검색이 이미 역할로 추천한 글(`role_id`가 같은 것)은 내지 않는다. 같은 글이 화면에 두 번 나오지 않게 하려는 것이다.
- 글쓴이의 연락처는 읽지 않는다. 연락처는 `found_post_contacts` 표에 따로 있고, 이 코드는 그 표를 읽지 않는다.
- 보수가 없거나 정해지지 않은 글은 한 번에 건네는 것의 5분의 1까지이고 돈 되는 글보다 뒤다(12/24 추가). 아래 "함께할 사람을 찾는 글" 절.
- 나라: 그 사람의 나라에서 할 수 있는 글, 어디서나 되는 글, 나라를 적지 않은 글을 읽는다. 나라를 가늠할 근거가 없는 글은 뒤로 놓는다. 다른 나라만 되는 글은 읽지 않는다. 그 사람의 나라를 모르면 거르지 않는다.
- 할 수 있는 일인가(12/24 추가): 글이 적어 둔 조건을 프로필이 확실히 못 채우는 글은 Harper에게 건네지 않는다. 아래 "할 수 있는 일인가" 절.

Harper가 정하는 것: 어느 글이 그 사람에게 시간을 쓸 만한지, 몇 개를 올릴지, 어느 카테고리에 넣을지, 뭐라고 쓸지. 기준은 이미 있는 글(`work-beside-a-job.md`, categories skill)이고 이번에 프롬프트를 더하지 않았다. 바꾼 문장은 도구 설명의 한 문장뿐이다(`open/`, `asks/` 옆에 `found/`를 적음, 80자쯤 늘어남).

순서를 정하는 숫자(`FOUND_NUMBERS`)는 처음 값이고 아무도 확인하지 않았다: 더보기 8개, 목록 20개, 한 글쓴이 1개(정본 2.22와 같음), 카테고리 글의 몫 0.5.

### 한 곳의 글이 자리를 다 차지하지 않게 (12/24 추가)

가까운 순서로만 고르면 한 곳의 글이 자리를 다 차지한다. 12/24에 실제 임베딩으로 쟀다(지어낸 사람 24명, 열린 글 3,627건, 한 사람에 5개씩): 5자리의 65%가 AI 평가 일감이었고, 24명 중 11명은 5개가 모두 한 곳의 글이었다.

그래서 Harper가 묻지 않고 건네받는 목록(더보기, 정기 실행, `list found/`)에서는 다른 곳에 보여 줄 글이 있는 동안 한 곳이 자리의 4분의 1(적어도 2개)까지만 차지한다(`FOUND_NUMBERS.perSource`, `sourceShare`, `spread`). 넘치는 글은 뒤로 미뤄 두었다가 다른 곳의 글이 모자랄 때 채운다. 순서는 그대로 가까운 순이다. Harper가 낱말로 찾는 검색에는 적용하지 않는다.

같은 자료에서 이 규칙을 두면 AI 평가 일감이 65%에서 35%로 줄고, 5개가 모두 한 곳인 사람이 0명이 되며, 평균 가까움은 0.526에서 0.499로 내려간다. 한국에서 된다고 적힌 글 678건만으로는 0.472에서 0.465다. 숫자 2와 4분의 1은 처음 값이다.

### 함께할 사람을 찾는 글과 보수 유무 (12/24 밤 추가)

Shaun의 결정이다(12/24 20:13, 20:14): 사이드 프로젝트·초기 팀의 팀원, 공동창업자, 커피챗 글도 모아서 보여 준다. 보수가 있는지는 따로 저장해 둔다.

- **읽는 종류**에 `cofounder`, `team`, `coffee_chat`을 더했다(`TOGETHER_KINDS`). 수집기가 규칙과 모델로 가른 글이다.
- **보수 줄**은 수집기가 남긴 값(`extra.pay_status`)대로 말한다. 금액이 있으면 전처럼 금액이다.

| 수집기의 값 | 파일과 카드의 말 |
| --- | --- |
| `stated`인데 숫자 칸이 비었음 | an amount is written in the post ("사례비 7만원") |
| `paid` | paid, but the amount is not stated in the post |
| `commission` | commission only, nothing fixed is paid |
| `share` | no pay: a share of the equity or the income instead |
| `unpaid` | unpaid, the post says so |
| `unknown` | the post does not say whether it pays |

- **몇 개를, 어디에** (`handOver`, `FOUND_NUMBERS.withoutPayShare` 0.2). Harper가 묻지 않고 건네받는 목록에서 이 종류와, 무급·지분·성과급뿐이라고 적힌 글은 5개 가운데 1개까지다(8개를 건네면 1개, 목록 20개면 4개, 5개보다 적게 건네면 0개). 늘 돈 되는 글 뒤에 선다. 돈 되는 글로 자리가 차 있으면, 맨 뒤의 글보다 그 사람에게 더 가까울 때만 그 자리를 받는다. 금액이 적힌 팀원 모집은 돈 되는 글로 친다.
- Harper가 낱말이나 종류로 찾으면 이 상한이 없다. 회원이 원하지 않는다고 한 말이 있으면 빼는 것은 Harper의 판단이다. `FOUND_NOTE`에 한 문장을 더했다: 이런 글을 화면에 올릴 때는 보수가 어떤지 회원에게 분명히 적는다.
- **나라**: 모델이 글에서 읽은 나라는 "(as read from the post)"를 붙인다. 가늠할 근거가 없다고 본 글(`extra.who`가 `unclear`)은 다른 글 뒤에 놓는다. 숫자 0.05와 0.2는 처음 값이고 재지 않았다.
- 화면 코드(`screens.ts`)는 고치지 않았다. 카드의 보수 칸은 같은 함수(`payLine`)를 써서 새 말이 그대로 나온다. 카드의 종류 칸에는 값 이름(`team` 등)이 그대로 가므로, 화면이 종류를 한국어로 옮길 때 이 셋을 더해야 한다.

## 5. 만든 것과 확인한 것

| 파일 | 하는 일 |
| --- | --- |
| `src/lib/connections/found.ts` | 읽는 SQL, 한 사람용 후보, Harper가 읽는 글, 회원의 답 저장 |
| `src/lib/career/workspace/adapters/found.ts` | `found/` 폴더(list, read, search), 더보기 실행이 들고 시작하는 글 |
| `src/lib/career/harper/tools/categories.ts`, `opportunities.ts` | `upsert_opportunities`가 `found/` 파일을 받음 |
| `src/lib/connections/categories.ts`, `screens.ts` | 카테고리에서 기다리는 것 계산, 화면에 보낼 값과 회원의 답 |
| `src/lib/career/harper/categoryRuns.ts`, `adapters/connections.ts`, `registry.ts` | 더보기 재료, 색인 한 줄, 폴더 등록 |

- `found.database.test.ts`: 읽는 SQL을 pgvector가 있는 Postgres(PGlite)에서 운영과 같은 함수(`search_external_roles_v2`, search path 없음)로 실행했다. 가까운 순서, 나라, 이미 올린 글 빼기, 역할로 추천된 글 빼기, 낱말 찾기를 본다.
- `adapters/found.test.ts`, `periodicInput.test.ts`(12/23 밤 추가): 정기 실행이 아직 들고 간 적 없는 글부터 들고 시작하는 것, 같은 실행을 다시 만들어도 같은 목록인 것, 화면에 올렸거나 답한 글은 다시 오지 않는 것, 연결 기능이 꺼진 사람의 실행에서는 읽지 않는 것, 읽기가 실패해도 실행은 그대로인 것.
- `found.test.ts`: 한 글쓴이 하나, 다니는 회사와 제외 회사 빼기, 뜻을 견줄 수 없을 때 낱말로 세우기, 글의 문장, 답 저장.
- 수집기가 쓴 행을 이 코드가 읽는 것은 시험용 Postgres 16 + pgvector 0.8에서 확인했다(`data_sc`의 `test_store_postgres.py`).
- 확인하지 못한 것: 실제 모델이 `found/`를 읽고 올리는지(모델을 부르는 시험은 하지 않았다), 운영 크기에서의 속도, 1536차원의 앞 512개가 512차원 임베딩과 같은지(OpenAI 문서의 설명에 기댔고 직접 재지 않았다. 키가 없어서다).

### 범위로 적힌 주당 시간 (12/23 밤 추가)

Fractional Jobs처럼 주당 시간을 범위로 적는 곳("10 - 20 hrs")이 있다. 한 숫자로 줄이지 않고 수집기가 `extra.hours_text`에 글 그대로 남기며, Harper가 읽는 글에는 `Time: 10 - 20 hrs a week`로 적힌다. 숫자 하나로 적힌 글만 `hours_per_week`에 들어간다.

### 전일 근무 계약 (12/23 밤 추가)

수집한 곳이 전일 근무라고 밝힌 계약 프로젝트(이랜서의 상주 프로젝트 80건이 이렇다)는 `time_slots`에 `full_time`이 들어온다. Harper가 읽는 글에는 `Time: full-time hours for its length · 12개월`로 적힌다. 종류는 계약이라 `found/`에 그대로 나오고, 지금 일을 하면서 할 수 있는 일로 권할지는 Harper가 이 줄을 읽고 정한다. 코드로 빼지는 않았다. 일을 쉬고 있거나 계약 일을 찾는 회원에게는 맞는 기회이기 때문이다.

## 6. 호진님께: 정해 주실 것과 이어서 만들 것

정해 주실 것:

1. **11/17 지침과 다르다.** 그 지침은 추천 기록을 `talent_opportunity_recommendation` 한 곳에 두고, 새 채용 글도 `company_roles`에 저장하라고 한다. 이 구현은 추천 행 없이 카테고리 참조로만 올린다. 그렇게 한 까닭은 셋이다. 회사가 없는 글이 많아 `company_workspace`를 만들어야 하고(12/3 지침과 부딪침), 추천 표는 "역할 아니면 회사"를 전제한 파일이 131개이며, 열어 둔 요청이 이미 같은 방식(파일 참조)으로 올라간다. 물러설 자리는 회사가 확인되는 글만 `company_roles`에 넣는 것이다(수집기에 `company_roles_bridge.py`가 있다).
2. **폴더 이름 `found/`와 표 이름 `found_posts`.** 표 이름은 `found.ts`의 `FOUND_TABLE` 한 곳에 있다.
3. **정규직이 아닌 공고가 두 길로 온다.** `company_roles`의 계약직·파트타임은 지금처럼 공고 검색(`work`)으로 오고, 같은 글이 수집기를 거쳐 `found/`에도 올 수 있다. 이미 역할로 추천된 글은 뺐지만, 한쪽으로 모을지는 정하지 않았다.

이어서 만들 것(이 브랜치에 없음):

- **카드와 버튼.** `ConnectionOpportunities.tsx`가 `overview.found`를 그리는 부분. 값은 `ScreenFound`에 다 있다.
- **[관심 있어요] 뒤.** 지금은 답만 저장한다. 그 사람의 Harper를 깨우는 길(기회 반응과 같은 대화 inbox, 11/27 지침)은 잇지 않았다. `respond`가 `interest`인 글은 글에 메일이 있거나 누구나 낼 수 있는 지원 양식이 있는 글이다. Harper가 그 메일로 대신 쓰게 할지, 연락처를 Harper에게 줄지는 Chris 12/22 문서의 결정이 필요하다.
- **표와 임베딩.** 표 migration(초안: [opportunity-collection-tables-draft-ko.md](opportunity-collection-tables-draft-ko.md)), 수집 뒤 제목 임베딩을 채우는 실행(`data_sc/opportunities/embed.py`, 실제 호출은 하지 않았다).

## 첫 2주 기준 (12/24 회의 반영)

출시 뒤 첫 2주는 Harper의 연락이 상대에게 확실히 닿는 길만 쓴다. 1순위는 글에 적힌 메일이다.

- `FoundWork.address`: 글 자체에 Harper가 쓸 수 있는 메일이 적혀 있으면 참이다(수집 표의 `contact_route = posted_email`).
- Harper가 묻지 않고 건네받는 목록(더보기, 정기 실행, `list found/`)에서는 메일이 적힌 글이 앞에 온다(`FOUND_NUMBERS.addressFirst`, `addressFirst`). Harper가 낱말로 찾은 검색은 순서를 바꾸지 않는다.
- 꺼 둔 스위치 둘 (12/25, Shaun이 정하기를 기다림). `ownWordsAnyKind`: 뽑는 쪽이 직접 쓴 정규직 글을 메일이 없어도 [자세히 보기] 후보로 읽는다. `addressLead`(0): 0이면 메일 있는 글이 가까움과 상관없이 모두 앞에 오고, 0.08이면 그만큼만 가까운 것으로 친다. 지어낸 한국 회원 24명에게 10건씩 건네고 모델에 맞는지 물은 값: 맞는 글이 한 사람에 1.08건 → 1.50건, 1건이라도 맞는 사람 14명 → 16명, 메일로 닿으면서 맞는 글이 있는 사람 14명 → 14명. `ownWordsAnyKind`만 켜면 메일 있는 글이 자리를 다 채워 거의 달라지지 않는다.
- 글 밖에서 찾아낸 메일(`found_email`)도 Harper가 쓸 수 있는 길로 친다(`FOUND_NUMBERS.foundAddressCounts = true`, Shaun 12/24 13:26: "찾아낸 메일도 관심있어요 로 설정하는게 맞는거같아"). 다만 닿는지 확인된 적이 없는 주소라 셋을 달리 다룬다: (1) Harper가 받는 목록에서는 글에 적힌 주소가 먼저, 찾아낸 주소가 그 다음이다(`addressFirst`). (2) 실행에는 "글에는 주소가 없고 다른 곳에서 찾은 주소이며 닿는지 확인된 적이 없다"고 알려 준다(`describeWanted`의 세 번째 인자). (3) 글에 적힌 주소가 하나라도 있으면 찾아낸 주소는 읽지 않는다(`addressFor`). 두 종류의 전달 성공률은 따로 센다(수치는 아직 만들지 않았다).
- 플랫폼에서만 지원하는 글의 설명 문장에 "Harper는 그것이 상대에게 닿았는지 알려 줄 수 없다"를 더했다. 화면의 단추 이름("자세히 보기")은 호진님 화면 쪽에서 정한다.
- 12/24 수집 파일 기준으로 한국에서 되는 글 671건 중 메일이 적힌 글은 0건이다. 메일이 적힌 글은 검색 수집처(`post_search`)에서 들어온다.

### [관심 있어요] 뒤에 Harper가 글쓴이에게 쓰는 흐름 (12/24 구현, 실제 모델로 글 4건 확인)

회원이 글에 관심 있다고 누르면, 그 글에 답할 주소가 적혀 있을 때 그 회원의 Harper를 한 번 깨운다. 코드는 상황만 알리고 무엇을 쓸지는 정하지 않는다.

1. `screens.ts`의 `answer_found`가 답을 적은 뒤, 답이 `interested`이면 글의 이름을 돌려준다(`wanted`).
2. 경로(`api/talent/connections/route.ts`)가 응답을 보낸 뒤 `startWantedRun`을 부른다(`career/harper/foundRuns.ts`).
3. `startWantedRun`은 글이 아직 열려 있고 주소가 있는 글(`FoundWork.address`: 글에 적힌 주소 또는 찾아낸 주소)일 때만 실행을 만든다. 주소는 이때 한 번 `found_post_contacts`에서 읽는다(`found.ts`의 `addressFor`: 글에 적힌 메일이 먼저이고, 없으면 글쓴이의 것으로 찾아낸 메일). 어느 쪽인지는 실행에 함께 알린다(`describeWanted`의 `from`). 목록에는 주소가 실리지 않고, 파일(`found/<이름>.md`)에는 그 회원이 원한다고 한 글에만 실린다(`wantedLines`).
4. 실행이 받는 것(`describeWanted`): 무엇을 눌렀는지, 글의 한 줄 요약, 주소와 그 주소가 글에 적힌 것인지 찾아낸 것인지(찾아낸 주소에는 "글쓴이에게 닿는다고 확인된 적 없다"가 붙는다), 글쓴이가 회원이 아니고 아직 아무 연락도 받지 않았다는 것, 그 주소에 어떻게 쓰는지(`FOUND_WRITING`: Harper 이름의 메일이고, 이 회원의 요청으로 그 주소 하나에 묻는 것이며, 회원의 메일 계정을 쓰지 않고, 회원이 좋다고 답한 턴의 `set_request asking`이 시작한다), 누른 것이 "원한다"는 뜻일 뿐 무엇을 전해도 되는지는 말하지 않았다는 것.
5. 사건 종류는 `connection_found`이고 미리 읽는 지침은 `people-request` 하나다. 그 지침이 이미 "메일 주소가 있는 사람에게는 회원이든 아니든 메일로 묻는다"를 다루므로 새 지침 문장을 쓰지 않았다. 글쓴이에게 가는 메일, 수신 거부, 답장 처리는 회원이 아닌 사람에게 쓰는 기존 길(`guests.ts`)을 그대로 탄다.
6. 같은 회원이 같은 글을 다시 눌러도 실행은 한 번이다(`career-found-wanted:<회원>:<글>`).

**실제 모델에서 메일이 가지 않던 문제 (12/24 저녁).** 기본 모델(google/gemini-3.8-flash)로 처음 돌렸을 때 주소가 있는 글 6건 모두 글쓴이에게 간 메일이 0통이었다. 실행이 받는 사실에 주소만 있고 그 주소에 쓰는 길이 없어서, 모델은 이것을 "회원 이름의 지원 메일"로 읽었다. 회원이 좋다고 답한 턴에 다섯 건은 회원이 직접 보낼 초안을 주거나 주겠다고 했고(한 건은 먼저 `send_as_user`로 회원의 Gmail을 시도했다), 한 건은 "바로 연락하겠다"고 답하고 아무것도 보내지 않았다. 그 턴에는 단서도 없었다. 관심을 누른 글은 `found/` 목록과 검색에서 빠지고 요청 초안도 없었기 때문이다. 고친 것은 둘이다.

- 주소가 가는 곳마다 쓰는 길을 함께 준다(`FOUND_WRITING`): 버튼이 깨운 실행의 사실과, 원한다고 한 글의 파일.
- `found/` 검색은 이미 페이지에 있거나 답한 글도 찾는다(최근 30건). 목록에서는 전처럼 뺀다.

고친 뒤 같은 모델로 글 4건을 여섯 번 돌려 여섯 번 모두 초안 1개 → 회원 답 → 글쓴이에게 메일 1통이었다. 회원이 답하기 전에 나간 메일은 없다. 기록과 비용은 [found-wanted 평가](evaluation/found-wanted/README.md)에 있다.

확인하지 못한 것:

- 글쓴이가 답장한 뒤의 흐름, 회원이 "조금 고쳐 달라"고 답하는 흐름.
- 운영 DB에는 `found_posts`·`found_post_contacts` 표가 아직 없다. 표가 생기기 전에는 이 흐름이 돌지 않는다. 표를 만드는 파일은 `supabase/migrations/20261224120000_found_posts.sql`에 초안으로 있다(수집 코드의 Postgres 시험이 쓰는 정의와 같은 내용, 기존 표는 건드리지 않음). 어디에도 적용하지 않았고, 파일이 있다는 것이 적용하라는 뜻이 아니다. 표 이름은 Shaun이 정하기로 했고 아직 정하지 않았다.

#### 누른 뒤 어디까지 가는가 (12/24 저녁에 확인, 앞서 적은 문장을 고침)

이 절에는 "이 실행에서 묻기 도구를 쓸 수 있다는 것까지는 코드로 확인했다"고 적혀 있었다. 틀렸다. 가짜 모델로 세계를 끝까지 돌려 보니 누른 것만으로는 글쓴이에게 아무것도 가지 않는다.

- **누른 것만으로는 초안과 제안까지다.** 버튼이 깨운 실행에서 Harper는 요청 초안(`requests/<이름>/REQUEST.md`, `SHARE.md`)을 쓸 수 있고, 회원에게 그 초안을 제안할 수 있다. `ask_people`은 거절된다. 도구가 돌려주는 말: "Not done: requests/…/ is a draft of yours: the person it is for has not asked for it. Offer it to them; set_request with asking, in the turn where they say they want it, starts the looking."
- **왜 거절되는가.** 도구가 "회원의 말"로 치는 것은 그 턴에 회원의 메시지가 있거나 회원이 방에 있는 경우뿐이다(`src/lib/career/harper/tools/connections.ts:75`의 `theirWord`). 버튼이 깨운 실행에는 둘 다 없다. `describeWanted`가 붙이는 `theirWord: true`(`foundRuns.ts:42`)는 작업 공간 범위에만 전해지고(`src/lib/career/harper/input.ts:252`) 이 도구들은 읽지 않는다. 그래서 이 실행의 `set_request asking`은 범위만 바꾸고 찾기를 시작하지 않으며(`src/lib/connections/requests.ts:381`, `byPerson`이 거짓), 찾기가 시작되지 않은 요청으로는 아무에게도 묻지 못한다(`requests.ts:404~409`의 `shareToTell`).
- **회원이 채팅에서 답한 턴에 찾기와 메일이 시작된다.** 회원이 "네, 연락해 주세요"처럼 답하면 그 채팅 턴의 `set_request asking`이 찾기를 시작한다(`tools/connections.ts:420~421` → `requests.ts`의 `startLooking`, 사건 `request_started`). 채팅 턴에는 `ask_people`이 없다(`tools/connections.ts:116`). 이어서 따로 도는 찾기 실행이 글쓴이의 주소에 `ask_people`로 묻고, 글쓴이 쪽 실행(`guestTurn.ts`, 지침 `outside-people`)이 메일을 쓴다. 글 하나에 모델 실행이 네 번까지 든다(버튼 실행, 채팅 턴, 찾기 실행, 글쓴이 쪽 실행).
- **메일은 연락 시간대(08~20시)에 쓴다.** 글쓴이를 깨우는 일(`ask_received`)은 그 사람의 연락 시간대를 기다린다(`connectionWakes.ts:20~22`, `schedules/contactHours.ts:8`, 글쓴이의 시간대는 물은 회원의 것을 따른다). 가짜 모델 실행에서 세계 시계로 20시와 22시에 답한 두 건은 한 시간 안에 메일이 쓰이지 않았다.
- **거절된 묻기도 주소를 기록에 남긴다.** 버튼 실행에서 `ask_people`을 한 번 시도하면, 묻기는 거절되지만 그 주소로 가입하지 않은 사람 기록(`guests/`)이 생기고 이유를 다듬는 모델 호출이 한 번 든다(`tools/connections.ts:199`의 `guestFor`와 `wordReason`이 `askPeople`보다 먼저다). 메일은 가지 않는다.
- **지원 링크만 있는 글은 눌러도 실행이 없다.** `startWantedRun`이 주소를 찾지 못해 시작하지 않는다.

이 관문을 버튼에도 열지(누른 것을 "회원의 말"로 칠지)는 Shaun의 결정으로 올렸고, 코드는 고치지 않았다. 회원이 글쓴이에게 무엇을 알려도 되는지는 버튼이 말해 주지 않으므로, 지금 동작(초안을 보여 주고 회원이 답하면 보냄)이 그 물음을 한 번 거치게 한다는 점이 함께 걸려 있다.

확인한 방법: 지어낸 글 8건과 회원 4명의 세계(`docs/evaluation/harper-redesign-comparison/worlds/found-b9.json`)를 가짜 모델로 돌리는 테스트 `scripts/evaluation/harperComparison/foundWork.test.ts`(2개 통과). 주소가 있는 글 6건은 누른 뒤 초안 1개·찾기 시작 안 됨·메일 0통, 회원이 답한 뒤 찾기 시작·글쓴이에게 물음·메일 1통이었고, 링크만 있는 글 2건은 실행이 시작되지 않았다. 실제 모델로 같은 세계를 돌리는 방법과 안전 검사는 [found-wanted 평가](evaluation/found-wanted/README.md)에 있다.

### 글쓴이에 대해 이미 아는 것 (12/25, `src/lib/connections/foundPosters.ts`)

모은 글은 수집 쪽에서 닫힐 때까지(사람이 쓴 글은 30일) 열려 있다. 그 사이 글쓴이가 Harper의 메일에 "이미 구했다"고 답해도 다음 회원에게 같은 글이 갔다. 이제 건네기 직전의 글 몇 개만, 그 주소와 주고받은 메일을 보고 아래면 빼고 다음으로 가까운 글을 넣는다. 처음 쓰는 주소는 없는 파일 하나를 보는 것으로 끝난다. 모델은 부르지 않는다.

| 까닭 | 무엇을 보나 | 지금 |
|---|---|---|
| 자리가 찼다 | 글이 올라온 뒤 글쓴이가 보낸 메일의 말("이미 구했습니다", "we filled this"). 애매하면 빼지 않는다 | 켬 |
| 그만 쓰라고 했다 | `guests.ts`의 `stoppedAt` | 켬 |
| 메일이 닿지 않는다 | 보낸 메일이 모두 실패했고 받은 답도 없음 | 켬 |
| 답을 기다리는 사람이 많다 | 14일 안에 소개했는데 답이 없는 사람 수 (`POSTER_NUMBERS.waiting`) | 0 = 끔. Shaun이 정함 |
| 이미 여러 명에게 건넸다 | 30일 안에 그 글을 건넨 회원 수 (`POSTER_NUMBERS.shownTo`). `found-shown/<글>/<회원>` 빈 파일로 센다. 끈 상태에서도 센다 | 0 = 끔. Shaun이 정함 |

회원의 페이지에 이미 올라간 글을 누른 경우에는 버튼 실행에 앞의 셋을 한 줄로 알린다. 다른 회원을 소개했다는 말은 하지 않는다.

정하지 않은 것: 주소가 없는 글에서 관심 있다고 한 회원에게 무엇을 말할지, 위 두 숫자, 버튼을 누른 것만으로 글쓴이에게 쓰게 할지(위 관문).

## 12/28에 합칠 때 볼 것

호진님 브랜치(`career/harper-connections-1223`)에 있던 파일 가운데 이 브랜치가 고친 파일이다. 충돌은 여기서 난다.

| 파일 | 고친 것 |
| --- | --- |
| `src/lib/connections/screens.ts` | `answer_found` 동작과, 관심 있다고 한 글의 이름을 돌려주는 `wanted` |
| `src/app/api/talent/connections/route.ts` | `wanted`를 받아 `startWantedRun` 호출 |
| `src/lib/career/events/builders.ts` | 사건 종류 `connection_found` |
| `src/lib/career/skills/preload.ts`, `src/lib/ops/careerLlmMap/redesign.json` | `connection_found`가 미리 읽는 지침 |
| `src/lib/career/background/periodicInput.ts` | 정기 실행이 `found/`의 글을 후보로 들고 감 |
| `src/lib/career/harper/categoryRuns.ts`, `src/lib/connections/categories.ts` | 페이지 채우기가 `found/`의 글을 함께 봄 |
| `src/lib/career/harper/tools/categories.ts`, `tools/opportunities.ts`, `src/lib/llm/toolDescriptions.ts` | `found/` 글을 페이지에 올리는 대상으로 받음 |
| `src/lib/career/workspace/registry.ts`, `adapters/connections.ts` | `found/` 폴더 등록 |
| `src/lib/connections/leaving.ts` | 탈퇴할 때 `found/` 상태 삭제 |
| `.gitignore`, `AGENTS.md`, `docs/evaluation/README.md` | 문서와 설정 |
| `scripts/evaluation/harperComparison/connectionSteps.ts` (+6 −2, 12/24 저녁) | 평가 세계의 `page` 단계가 `wanted`를 받으면 운영 경로처럼 `startWantedRun`을 부르고, 시작된 실행을 세계가 받아 돌림. 새 로직은 `foundWork.ts`에 있다 |
| `scripts/evaluation/harperComparison/world.ts` (+2, 12/24 저녁) | 세계 명령 `found`(안전 검사, 글 올리기, 누르기, 기록) 한 줄 |

새 파일은 커밋된 것이 19개이고(2f91cf95 기준) 호진님 파일과 겹치지 않는다(`src/lib/connections/found.ts`, `connections/foundAbility.ts`, `career/harper/foundRuns.ts`, `career/workspace/adapters/found.ts`, `scripts/evaluation/peopleRanking/` 등). 12/24 저녁에 더한 [관심 있어요] 실행 확인용 새 파일 6개는 아직 커밋하지 않았다(`scripts/evaluation/harperComparison/foundWork.ts`·`foundWork.test.ts`·`foundWorkFakeModel.mjs`, `scripts/found/foundWorldRun.mjs`, `docs/evaluation/harper-redesign-comparison/worlds/found-b9.json`, `docs/evaluation/found-wanted/README.md`).

## 회원이 찾았는데 모자랐던 낱말을 수집에 돌려주기 (12월 24일에 만듦)

Shaun 12/24: "이건 우리의 크롤러 및 검색 알고리즘에 좀 중요한 부분인거같은데, 이건 구현에 포함되어야한다고 생각해".

1. 적는 곳: Harper가 `found/`를 낱말로 찾았을 때(`adapters/found.ts`의 `closest`) 돌려준 글이 3건 미만이면 `noteShortSearch`가 센다. 연결 저장소의 파일 하나(`system/found-short-searches.json`)에 날짜 → "나라|낱말" → 횟수와 사람 수를 적는다.
2. 남기지 않는 것: 누가 찾았는지. 같은 사람이 같은 날 같은 낱말을 되풀이한 것을 가려내려고 짧은 해시를 두지만, 날짜와 낱말이 바뀌면 값이 달라져 서로 이을 수 없고 파일 밖으로 나가지 않는다. 메일 주소·링크·긴 숫자가 든 낱말과 60자를 넘는 낱말은 세지 않는다. 14일이 지난 날은 다음 쓰기 때 지운다.
3. 내보내기: `shortSearchRequests`가 지난 7일을 낱말별로 합쳐, 두 사람 이상이 모자랐던 낱말만 `{"requests": {"낱말": 사람 수}}`로 낸다. `scripts/found/exportShortSearches.ts`가 이것을 출력한다(읽기만 함).
4. 수집 쪽: `python -m data_sc.opportunities.run collect --sources post_search --requests <그 파일>`. 이 낱말이 검색 수집의 맨 앞에 온다(`Demand.add_requests`).

숫자(3건, 7일, 두 사람, 14일)는 `SHORT_SEARCH`에 있고 Claude가 정한 첫 값이다.

수집 서버까지 옮기기(12/25): 모은 글을 운영의 새 표로 옮기는 매일 실행(`data_sc`의 `publish`)이 운영 DB에서 이 파일을 읽기만 해서, 3번과 같은 규칙으로 합친 낱말과 사람 수만 서버에 남긴다(`data_sc/opportunities/short_searches.py`). 해시는 서버에 적지 않는다. 다음 새벽의 검색 수집이 그 낱말을 먼저 묻는다.

아직 없는 것: 같은 낱말로 그 자리에서 검색해 채우는 것(요청 시점 검색).

## 표 이름 (12월 24일에 정함)

Shaun이 12/24에 이름을 정해 달라고 해서("너가 보기에 적절한것으로 수정해줘. 부작용 없는것으로") 이렇게 정했다. 아직 어느 DB에도 만들어지지 않았다.

| 표 | 무엇 | 전에 쓰던 작업 이름 |
| --- | --- | --- |
| `found_posts` | 밖에서 모은 글 하나가 한 줄 | `opportunity_items` |
| `found_post_contacts` | 그 글의 연락처(글에 적힌 것 `in_post`, 다른 곳에서 찾은 것 `found`) | `opportunity_contacts` |
| `found_post_sightings` | 같은 글을 어느 수집처에서 봤는지 | `opportunity_sightings` |
| `found_sources` | 수집처별 마지막 실행과 이어 읽을 자리 | `opportunity_source_state` |

두 번째·세 번째 표의 연결 칸은 `opportunity_id`에서 `post_id`로 바꿨다.

왜 바꿨나: 운영 DB에는 예전 커리어 피드의 `opportunity_…` 표가 이미 여섯 개 있다(`opportunity_discovery_run`, `opportunity_ingestion_run`, `opportunity_scheduler_checks`, `opportunity_scheduler_state`, `opportunity_source_document`, `opportunity_source_registry`). 작업 이름 `opportunity_source_state`가 그 사이에 끼면 같은 시스템으로 읽히고, 예전 피드 표를 접두어로 정리할 때 함께 지워질 수 있다. `opportunity_id`라는 칸 이름도 이 저장소에서 이미 예전 추천의 id를 뜻한다. 12/24 기준 운영 DB에 `found`로 시작하는 표는 없고, 이 표를 읽는 코드의 이름(`found.ts`, `FoundWork`, `found/`)과 같다.

견준 다른 이름: 그대로 두기(위의 헷갈림이 남는다), `harper_found_…`(호진님의 `harper_files`·`harper_ledger`와 줄이 맞지만 그 표들은 Harper가 쓰는 표이고 이 표는 수집기가 쓴다), `collected_posts`(뜻은 정확하나 읽는 코드와 낱말이 달라진다).

## 수치: 모은 글이 답장까지 가는 길 (12월 24일)

Shaun 12/24: 전체 글, 실제로 닿는 글, 연결되는 것을 종합해서 보고 출시 뒤에도 추적한다. 어디에 보여 줄지(옵스 페이지 등)는 보류.

| 단계 | 어디서 세나 | 명령 |
| --- | --- | --- |
| 모은 글 → 되풀이를 뺀 글 → 보여 줄 수 있는 글 → 닿는 길별(글에 적힌 메일, 찾아낸 메일, 지원 창구, 링크만, 숨김), 나라별 | 수집 표 (data_sc) | `python -m data_sc.opportunities.run scorecard --funnel --json` (`--append <파일>`로 날마다 한 줄씩 쌓는다) |
| Harper가 글을 따져 본 회원 수와 글 수, 회원의 답(관심·지원함·넘김), 연락을 시작한 수, 메일을 쓴 수, 답장이 온 수(글에 적힌 주소 / 찾아낸 주소), 전달되지 않은 수 | 회원별 `people/<id>/found.json`과 그 주소의 메일함 `guest-mail/<id>/` (`foundFunnel`) | `npx tsx --tsconfig scripts/tsconfig.json scripts/found/funnel.ts` |
| 연결된 수(통화가 잡힌 수) | 호진님의 기록(ledger의 connected) | 아직 잇지 않았다. 출시 뒤 첫 답장이 오면 무엇이 기록되는지 보고 잇는다 |

숫자만 낸다. 누구인지는 나가지 않는다. 연락을 시작한 수는 `startWantedRun`이 실행을 만든 뒤 `noteWanted`로 적는다.

## 댓글·DM으로만 닿는 글 (12월 24일)

Threads·링크드인 글처럼 주소가 없는 글은 수집 쪽에서 숨기지 않고 링크 글로 보낸다(12/24 회의: Harper가 대신 지원할 수 없는 글은 "자세히 보기"). 이런 글은 `FoundWork.replyThere`가 참이고, Harper는 "링크로 그 글에 가서 쓴 사람에게 직접 답한다. Harper는 거기서 대신 쓸 수 없다"고 읽는다(`respondLine`).

## 할 수 있는 일인가 (12월 24일)

Shaun 12/24: 밖에서 모은 글은 "그 회원이 지원할 수 있는가"로 보이고 숨긴다. 나라가 안 적혔다고 모두 보이거나 모두 숨기지 않는다.

`src/lib/connections/foundAbility.ts`가 글 하나와 회원 한 명을 놓고 **할 수 있음 / 할 수 없음(이유) / 모름** 가운데 하나를 낸다. 모델은 부르지 않는다. `foundFor`(found.ts)가 후보를 고를 때 "할 수 없음"인 글만 뺀다. 그 자리는 다음으로 가까운 글이 채운다. Harper가 낱말로 찾은 검색, 목록, 더보기, 정기 실행에 모두 같게 적용된다. 이름으로 파일을 직접 읽는 것은 막지 않는다.

| 글의 조건 (어디서 읽나) | 회원 쪽에서 보는 것 | 할 수 없음이 되는 때 | 모름이 되는 때 |
| --- | --- | --- | --- |
| 닫힌 나라 (`extra.barred`, Mercor) | 나라(`talent_location_facets`) | 회원의 나라가 닫힌 나라 목록에 있음 | 회원의 나라를 모름 |
| 일하는 언어 (`extra.languages`, AI 평가 일감) | 프로필 글 전체(한 줄 소개, 소개, 사는 곳, 모든 경력·학력)와 나라 | 영어가 아닌 언어를 요구하는데, 그 언어의 흔적(언어 이름, 시험, 그 말을 쓰는 나라·도시, 글자)이 프로필에 하나도 없음. 여러 언어가 적혀 있으면 하나도 없을 때만 | 영어만 요구하는데 영어 흔적이 없음, 이 파일이 모르는 언어, 프로필이 비어 있음 |
| 최소 학위 (`extra.min_degree`) | 모든 학력 줄의 학위 | 모든 학력 줄에 학위가 읽히고, 그중 가장 높은 것이 요구보다 낮음. MD·JD는 그 학위나 의료·법률 흔적이 없음 | 학력이 없음, 학위가 안 읽히는 줄이 하나라도 있음 |
| 최소 경력 연수 (`extra.career_years_min` 원티드 긱스, `extra.experience` 이랜서, 요건 줄의 "N년 이상") | 첫 경력의 시작일부터 오늘까지의 햇수 | 그 햇수 + 1년이 요구보다 적음 | 시작일이 적힌 경력이 없음 |
| 면허가 필요한 직업 (제목의 영어 직업명: physician, attorney, nurse, pharmacist, dentist, veterinarian, CPA) | 프로필 글 전체 | 그 직업의 흔적이 프로필에 없음 | 프로필이 비어 있음 |

- 조건이 하나도 안 적힌 글은 "모름"이다. 나라만 적혀 있고 회원의 나라가 그 안이면 "할 수 있음"이다.
- 프로필에 없다는 것은 약한 근거라서 모든 규칙을 보이는 쪽으로 기울였다. 언어는 흔적이 하나라도 있으면 통과시키고, 영어는 없다고 숨기지 않는다. 학위가 안 읽히는 줄이 하나라도 있으면 숨기지 않는다. 경력은 관련 분야가 아니라 전체 햇수(위쪽 한계)로 본다.
- 직종이 맞는지(디자이너에게 개발 일)는 여기서 가르지 않는다. 가까운 순서와 Harper의 판단이 맡는다. 본업과 같이 할 수 있나도 Harper가 본다.
- 스위치(`FOUND_ABILITY`): `on`을 끄면 경력·학력을 더 읽지 않고 결과가 전과 같다(테스트로 확인). `unknownShown`을 끄면 "모름"도 숨긴다. 지금은 켜져 있어 "모름"은 보인다. 이 값과 `yearsSlack`(1년)은 Claude가 정한 첫 값이고 Shaun이 검토한다.
- 숨긴 이유는 그 회원의 `people/<id>/found.json`의 `unable`에 글 이름별로 남는다(최근 300개, 이유가 바뀔 때만 다시 씀). 아무에게도 보이지 않는다. 목록·검색은 기록을 기다리지 않는다.
- Harper가 읽는 글에 한 줄이 늘었다: 수집처의 항목이 준 조건이 있을 때만 `- Its listing states: done in English, Korean · a master's degree or higher · 3 or more years of work`. 규칙이 못 가린 것을 Harper가 읽고 가리게 하려는 것이다. 스위치가 꺼져 있으면 이 줄도 없다.

### 실측 (12/24, 집계만)

글은 12/24 14:04 수집 사본(열린 글 5,489건), 회원은 운영 DB에서 30일 안에 로그인한 한국 회원 1,485명이다(12/24 17:25, SELECT, 직종 묶음별 평균만 읽음). 규칙으로 센 값이다.

- 정규직이 아닌 종류(계약·파트타임·프리랜서·자문)로 보여 줄 수 있는 글은 4,043건이고, 한국 회원에게 읽히는 글은 2,166건이다.
- 그 2,166건 가운데 조건이 하나도 안 적힌 글은 553건(26%), 나라만 적힌 글은 895건(41%), 언어·학위·경력·직업 조건이 적힌 글은 718건(33%)이다(언어 377, 그중 영어 밖 139 / 학위 268 / 경력 126 / 직업 60).
- 한국 회원 한 명에게 숨겨지는 글은 평균 235건(10.8%)이다. 1,485명 중 1,431명에게 한 건 이상 숨겨진다.

| 회원 직종 (한 줄 소개로 가름) | 회원 수 | 판단 전 | 판단 후 (평균) | 가장 적은 사람 ~ 많은 사람 | 언어로 | 학위로 | 경력으로 | 직업으로 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 데이터·AI | 424 | 2,166 | 1,929 | 1,722 ~ 2,072 | 98 | 62 | 36 | 44 |
| 기타 | 362 | 2,166 | 1,965 | 1,722 ~ 2,166 | 83 | 50 | 28 | 43 |
| 개발 | 279 | 2,166 | 1,898 | 1,723 ~ 2,062 | 100 | 79 | 44 | 51 |
| PM·기획·전략 | 123 | 2,166 | 1,925 | 1,749 ~ 2,073 | 96 | 69 | 32 | 49 |
| 디자인·영상 | 98 | 2,166 | 1,910 | 1,743 ~ 2,064 | 99 | 65 | 43 | 53 |
| 영업·사업개발 | 70 | 2,166 | 1,943 | 1,767 ~ 2,081 | 94 | 68 | 19 | 46 |
| 마케팅·콘텐츠 | 68 | 2,166 | 1,940 | 1,749 ~ 2,067 | 94 | 68 | 18 | 52 |
| 경영지원·재무·법무 | 34 | 2,166 | 1,921 | 1,731 ~ 2,065 | 97 | 79 | 29 | 45 |
| 운영·CS | 27 | 2,166 | 1,926 | 1,707 ~ 2,038 | 96 | 67 | 33 | 49 |

- "판단 전"은 그 회원에게 읽히는 글 전체(풀)이고, 실제로 건네는 5~20개가 아니다. 뒤 네 열은 그 조건으로 숨겨진 평균 건수이고 한 글이 두 조건에 걸리면 양쪽에 센다.
- 숨겨지는 글의 대부분은 AI 평가 일감이다. 학사·경력 7년·한국어 프로필 하나로 세면 376건이 숨겨지고 그중 314건이 AI 평가 일감, 45건이 이랜서, 11건이 원티드 긱스다. 한 곳 쏠림을 줄이는 쪽으로도 작용한다.
- 회원 쪽 빈칸: 1,485명 중 프로필이 빈 사람 54명, 학위가 하나도 안 읽히는 사람 302명, 안 읽히는 학력 줄이 섞인 사람 458명, 경력 시작일이 없는 사람 132명. 이 사람들은 해당 조건에서 "모름"이라 글이 보인다.
- 검산: 운영 DB에서 돌린 SQL은 코드의 규칙을 옮겨 적은 것이다. 지어낸 회원 400명으로 SQL과 코드(`ableTo`)의 결과를 견줘 400명 모두 같았다. SQL은 글자(가나·키릴 등)로 보는 언어 흔적과 MATCHING.md를 보지 않아, 실제 코드보다 숨김을 조금 많게 센다.

확인하지 못한 것: 한국 밖 회원(30일 활동 1,377명)과 나라를 모르는 회원(205명)의 수치, 직종 묶음을 한 줄 소개의 낱말로 가른 것이 맞는 비율("기타" 362명), 숨긴 글 가운데 실제로는 할 수 있었던 글의 비율(사람이 읽어 본 표본 없음), 운영 DB에 `found_posts` 표가 생긴 뒤의 실제 동작.

## 사람이 쓴 글을 후보에 올리는 규칙 (12월 24일 저녁)

링크드인 검색과 글쓴이 따라가기로 모은 글은 게시판 공고와 다르다. 회사 이름이 따로 없고, 종류가 안 적힌 글이 많고, 하루하루 낡는다. 12/24 자료로 다시 보니 이 글들이 후보에 거의 못 오르고 있어 넷을 고쳤다.

| 무엇 | 전 | 지금 | 스위치 (`FOUND_NUMBERS`) |
| --- | --- | --- | --- |
| 한 글쓴이의 글 수 | 회사 이름이 없는 글은 수집처 이름으로 세어, 검색으로 모은 글 전부에서 한 번에 1건만 나왔다(12/24 사본의 검색 글 1,906건 모두 회사 이름이 없다) | 글을 쓴 프로필로 센다. 글쓴이마다 1건 | 없음 (고친 것) |
| 한 수집처의 몫 | 어느 수집처든 자리의 4분의 1(최소 2) | 회사 사람이 직접 쓴 글(창업자, 재직자, 회사 페이지) 중 메일로 닿는 글은 이 몫에 매이지 않는다. 서치펌과 남의 공고를 전하는 계정은 수집처와 상관없이 한데 묶어 4분의 1까지. 다른 글이 모자라도 그 이상은 채우지 않는다(Shaun 12/24 18:18: 수집은 하되 보이는 것은 줄임) | `ownPeopleFree` (켬), `forOthersShare` (0.25) |
| 순서 | 가까운 순 | 사람이 쓴 글은 올라온 지 오래될수록 조금 뒤로(30일이면 가까움에서 0.05). 게시판 공고는 그대로 | `ageWeight` (0.05, 재 보지 않은 첫 값) |
| 종류 | 계약·파트타임·프리랜서·자문만 | 켜면 메일로 닿는 글은 정규직·인턴·종류 모름도 후보가 된다 | `addressedAnyKind` (**켬**, Shaun 12/24 19:23. 기존 정규직 추천은 그대로다) |

- 글쓴이 유형은 수집기의 모델 분류(`data_sc/opportunities/classify.py`, `extra.poster_role`)에서 온다. 분류가 없는 글은 전처럼 수집처의 몫에 매인다. Harper가 읽는 글에는 "Posted by: … (a search firm, for a client)"처럼 한 줄로 나온다. 프로필 주소는 세는 데만 쓰고 적지 않는다.
- 근거(12/24 모델 분류, 2,589건): 글에 적힌 메일로 닿는 글 841건 중 서치펌 729건(87%), 회사 사람이 직접 쓴 글 82건(10%). 그대로 두면 회원이 보는 글이 대부분 서치펌 글이 된다.
- 종류 스위치를 켠 근거(12/24 19:10, 지어낸 회원 24명에게 10건씩, 모델 판정): 맞고 메일로 닿는 글이 1건 이상인 사람이 0명에서 5명이 된다. 맞는 글의 수는 1.1건에서 1.2건으로 거의 같다.
- 종류 스위치를 켜면 Harper가 읽는 설명도 "정규직이 아닌 일"에서 "글쓴이에게 메일을 쓸 수 있는 정규직 글 포함"으로 바뀐다(`FOUND_WHAT`).
- 오래된 글을 닫는 일은 수집기가 한다(올라온 지 30일, `store.close_aged`).
