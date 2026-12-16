# AI 헤드헌터를 고치기 전에

1. [desk/PRINCIPLES.md](desk/PRINCIPLES.md): 호진이 직접 말한 기준. 무엇으로 풀지(입력, 지침, 예시, 도구, 조사, 코드) 고르는 표가 있다. 새로 말한 중요한 기준은 여기에 더하고, 바뀐 것은 고친다.
2. [docs/headhunter-harness-ko.md](../docs/headhunter-harness-ko.md): 구조, 경계, 시험법, 지금까지 본 것.

**모델을 API로 부르지 않는다.** 실제 일도 시험도 Claude Code 세션과 그 하위 에이전트가 한다. 이 폴더에 모델 SDK나 API 키를 쓰는 코드를 다시 넣지 않는다.

행동을 고치면 `npm run check`를 돌리고, 그 상황을 가상 세계에서 한 번 일으켜 실제 행동을 본다([sim/README.md](sim/README.md)). 상태가 어떤지는 `npm run hh -- show <작업 공간> <깨우기> --input`으로 입력부터 본다.
