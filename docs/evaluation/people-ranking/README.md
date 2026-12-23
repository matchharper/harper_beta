# 사람 찾기 순위 비교 (people-ranking)

2026-12-23, Shaun 쪽 작업. 아직 실제 임베딩 모델로 돌린 결과가 없다. 도구와 사례만 있다.

## 무엇을 재나

`find_people`은 요청에 가까운 사람부터 Harper에게 카드를 보여 준다(`src/lib/connections/peopleSearch.ts`의 `rankByMeaning`). Harper는 앞쪽 몇 명을 읽고 누구에게 물을지 정한다. 그래서 순서가 할 일은 하나다. **맞는 사람이 Harper가 읽는 앞쪽 다섯 명 안에 있는가.** 이 평가는 그것만 잰다. 누구에게 물을지, 몇 명에게 물을지는 재지 않는다. 그것은 Harper의 판단이다.

순위 계산을 바꾸려면 여기서 먼저 비교한다. 근거 없이 운영 코드의 식을 바꾸지 않으려고 만들었다.

## 단위와 자료

- 단위: 요청 하나와 사람 전체의 순서.
- 자료: [cases-v1.json](cases-v1.json). 사람 24명과 요청 10건이고 모두 지어낸 것이다. 실제 회원, 회사, 운영 데이터는 쓰지 않았다.
- 정답: 요청마다 `ideal`(이 요청이 찾는 사람), `acceptable`(물어도 되는 사람), `avoid`(경력은 맞지만 MATCHING.md에 이런 일을 받지 않는다고 적은 사람). Claude가 붙였고 사람이 검토하지 않았다. 사례나 정답을 바꾸면 `cases-v2.json`으로 새로 만든다.
- 일부러 넣은 어려운 경우: 경력이 같은데 한 명은 사이드 일을 받지 않는 경우(3건), 요청과 프로필의 언어가 다른 경우(2건), 경력보다 "무엇을 반기는지"가 맞아야 하는 경우(1건), 같은 분야의 다른 직무(1건).

## 실행

```bash
OPENAI_API_KEY=... pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/peopleRanking/run.ts
pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/peopleRanking/run.ts --fake   # 네트워크 없이 도구만 점검. 결과가 아니다
```

실행기는 [scripts/evaluation/peopleRanking/run.ts](../../../scripts/evaluation/peopleRanking/run.ts)이고, 운영과 같은 모델(`text-embedding-3-small`, 512차원)과 운영의 `rankByMeaning`을 그대로 부른다. 임베딩 호출은 100건 안팎이다. DB를 읽거나 쓰지 않는다. 결과를 남기려면 `--out runs/<날짜>.md`를 준다(`runs/`는 커밋하지 않는다).

## 비교하는 순위

| 이름 | 계산 | 운영 코드인가 |
| --- | --- | --- |
| `current` | 카드 전체(프로필, 설정, MATCHING.md)를 벡터 하나로. 뜻 85%, 드문 낱말 15% | 예 (`rankByMeaning`) |
| `profile_only` | 프로필만. MATCHING.md가 순위에 보태는지 빼는지 본다 | 아니오 (실행기 안) |
| `two_sided` | "할 수 있나"(프로필)와 "반기나"(MATCHING.md)를 따로 견줘 곱의 제곱근. MATCHING.md가 없으면 앞의 것만 | 아니오 (실행기 안) |

## 보는 숫자

- 찾는 사람이 앞쪽 다섯 명 안에 있는 요청의 비율
- 찾는 사람의 순위의 역수 평균(MRR), nDCG@5
- 받지 않는다고 적은 사람이 앞쪽 다섯 명에 든 횟수(전체 6번 가운데)

통과 기준은 정하지 않았다. 사람 24명으로는 차이 0.1이 요청 한 건이다. 방향만 본다.

## 알고 있는 한계

- 임베딩은 부정을 모른다. "사이드 일은 받지 않는다"는 문장은 사이드 일 요청과 가깝게 나온다. 그래서 `avoid` 숫자는 어느 순위에서도 0이 되기 어렵다. 이 숫자가 높으면 해법은 식이 아니라 Harper가 카드를 읽고 건너뛰는 것이거나, 받지 않는다는 말을 코드가 아는 사실로 따로 두는 것이다.
- 사람이 24명뿐이라 운영(활동 회원 2,921명, 12/23 집계)의 순위 문제를 그대로 보여 주지 못한다.
- 답이 온 요청이 운영에 아직 없다. 실제 수락·거절로 정답을 만들 수 있게 되면 그것으로 v2를 만든다.
