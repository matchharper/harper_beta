# 실험·비교용 Career 프롬프트

운영 기본 경로에는 들어가지 않는다. 정본은 [../harper.md](../harper.md)이고, legacy 런타임(`CAREER_AGENT_RUNTIME=legacy`)에서는 [../main.md](../main.md)다.

| 파일 | 쓰는 곳 |
| --- | --- |
| [friendly-voice.md](./friendly-voice.md) | dev controls의 대화 버전 ‘friendly’. harper.md `## How you talk` 아래 첫 문단을 이 문단으로 바꾼다([mainPrompts.ts](../mainPrompts.ts)의 `buildHarperPrompt`). |
| [friendly-voice-legacy.md](./friendly-voice-legacy.md) | legacy 런타임의 ‘friendly’. main.md에서 같은 첫 문장으로 시작하는 말투 문단을 이 문단으로 바꾼다. main.md를 `archive/`로 옮길 때 함께 지운다. |
| [ending-a-reply-light.md](./ending-a-reply-light.md) | [끝맺음 평가](../../../../../scripts/evalCareerReplyContinuation.ts)의 `light` 변형. harper.md의 `### Ending a reply` 절을 이 절로 바꿔 비교한다. legacy 런타임에서는 같은 본문을 main.md의 `## Ending a reply` 자리에 넣는다. |
