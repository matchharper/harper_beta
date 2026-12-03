# Harper 지침 snapshot (2026-11-30)

대화 중 추천을 빠르게 바꾸기 전([설계](../../../../../../docs/career-recommendation-speed-design-ko.md)), Harper 런타임이 모델에 주던 지침을 그대로 저장했다. 기준 commit은 `8057d38f`(dev, 2026-11-30 17:44)이고, 운영 11/30 배포(#485)의 Harper 런타임과 같은 계열이다.

| 위치 | 내용 |
| --- | --- |
| `harper.md` | 기본 지침 원본 |
| `skills/` | skill 16개와 references 원본(`skills/README.md` 포함) |
| `rendered/harper.ko.md` | `{output_language}`를 Korean으로 채운 `harper` 블록 |
| `rendered/skills-index.md` | `skills_index` 블록 |
| `rendered/channel-rules/` | 채널 규칙(`event_channel`): 웹 채팅(한·영), 메일 답장·먼저 보내는 메일, 음성, 백그라운드, 맡긴 실행 |
| `rendered/reply-check/` | 답하기 전 확인(`reply_check`): 웹 채팅, 메일, 백그라운드 |
| `rendered/tools/` | Harper 도구 설명 원문과 채널별로 모델에 주는 도구 목록(JSON) |

사건(`event`)과 작업 공간(`workspace`) 블록은 사람과 상황마다 달라 넣지 않았다. legacy 런타임(main.md, handbooks)은 git 기록으로 본다.

**코드가 읽는 파일.** dev controls의 '추천 방식 → 꼼꼼하게'는 이 폴더의 `harper.md`(추천 두 절), `skills/opportunity-search/SKILL.md`, `skills/recommendation-writing/SKILL.md`, `rendered/reply-check/*.md`를 그대로 넣는다(`recommendationPace.ts`). 이 파일들을 고치면 비교 기준이 바뀌므로 고치지 않는다. 다른 파일은 참고용이다.
