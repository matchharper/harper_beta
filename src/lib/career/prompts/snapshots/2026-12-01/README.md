# Harper 추천 지침 snapshot (2026-12-01)

추천을 두세 단계로 줄이기 전([설계](../../../../../../docs/career-recommendation-fast-flow-ko.md)), dev controls의 '빠르게'가 쓰던 추천 지침을 그대로 저장했다. 지금은 '추천 방식 → 중간'이 이 파일들을 넣는다. 11/30 지침(꼼꼼하게)에서 남은 후보·검색 한 번·회사 카드로 고르게 바꾼 단계다([대화 중 추천을 빠르게](../../../../../../docs/career-recommendation-speed-design-ko.md) 3.1).

| 위치 | 내용 |
| --- | --- |
| `harper.md` | 기본 지침 전체 사본. 코드는 추천 두 절(`## Good opportunities`, `## Whether an opportunity is worth moving to`)만 읽는다 |
| `skills/opportunity-search/SKILL.md`, `skills/recommendation-writing/SKILL.md` | 추천 skill 두 개 |
| `rendered/reply-check/` | 답하기 전 확인(`reply_check`): 웹 채팅, 메일, 백그라운드 |
| `rendered/skills-index.md` | 이 방식의 `skills_index` 블록(비교 테스트용) |

**코드가 읽는 파일.** `harper.md`(추천 두 절), 두 skill, `rendered/reply-check/*.md`를 그대로 넣는다(`recommendationPace.ts`, `mainPrompts.ts`, `skills/registry.ts`, `events/channels.ts`). 이 파일들을 고치면 비교 기준이 바뀌므로 고치지 않는다. 도구 설명·도구 결과·후보 목록 형식은 세 방식이 함께 쓰므로 여기에 없다.
