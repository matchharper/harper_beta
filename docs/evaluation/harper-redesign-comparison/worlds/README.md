# 세계: 시간을 넘기며 여러 사람으로 Harper를 써 보는 도구

사례 하나를 한 번 돌리는 평가(`../README.md`)로는 며칠에 걸친 일을 볼 수 없다. 누가 부탁하고, 다른 사람이 받고, 며칠 뒤 Harper가 스스로 다시 움직이는 일은 여러 사람이 한 시계 위에 있어야 보인다. 세계는 그 환경이다.

## 무엇이 실제이고 무엇이 가짜인가

| 실제 | 가짜 |
|---|---|
| 모든 모델 호출 (채팅은 Gemini, 정기 실행은 Haiku 등 운영과 같은 모델) | 사람, 회사, 공고, 웹 페이지 (`../cases-v1.json`, `../scenarios-connections-2.json`, 세계 파일) |
| 채팅 턴·백그라운드 실행·깨우기의 운영 코드 | 메일 발송 (보내지 않고 기록만 한다) |
| 무엇이 언제 돌지 정하는 스케줄러 (`collectCareerProcessing`, DB 함수는 migration 정의 그대로 PGlite에서 실행) | Google Meet 방 (만들지 않고 주소만 지어낸다) |
| 사람 사이 요청의 순회 (`tickConnections`), 가입하지 않은 사람의 메일 스레드 (`guestTurn`) | 채용 데스크가 찾는 사람들 (세계 파일의 `desk.candidates`: 공개 프로필 폴더와 지어낸 메일 주소) |
| 채용 데스크의 표·도구·세션 명령 (`headhunter/src`의 `next`/`do`/`done`, 내장 DB)과 운영의 `playbook/` 지침 | 데스크가 보낸 메일의 발송 (기록만 하고, 답장은 역할자가 `desk reply`로 넣는다) |

세계 안의 모든 사람에게 각자의 Harper가 있고 모두 실제 모델로 돈다. 시계는 명령으로만 넘어가고, 넘어가는 동안 30분마다 운영 cron이 하는 순회를 그대로 한다.

## 쓰는 법

```bash
scripts/world.sh up people 4630 2.5     # worlds/people.json을 4630 포트에 띄운다. 마지막 숫자는 모델 비용 한도(달러)
scripts/world.sh 4630 help              # 명령 목록
scripts/world.sh 4630 say seoyun "요즘 정산 개편 때문에 혼자 다 하고 있어요"
scripts/world.sh 4630 screen seoyun     # 기회·요청·방·설정 화면과 누를 수 있는 버튼
scripts/world.sh 4630 wait 3d           # 사흘이 흐른다. 누군가에게 무언가 도착하면 거기서 멈춘다
scripts/world.sh 4630 wait 3d through quiet   # 멈추지 않고 사흘을 다 보낸다. 도착한 것은 읽지 않고 남겨 둔다(각자 inbox로 읽게)
python3 scripts/worldTranscript.py people   # 지금까지의 전체 과정을 worlds/people.md로
python3 scripts/worldPersonView.py <world.jsonl> seoyun <나올 파일.md>   # 한 사람이 보고 말한 것만. 맥락 없는 에이전트에게 후기를 받을 때 이 파일만 준다
```

세계 하나는 프로세스 하나다. 로그는 `${TMPDIR}/harper-worlds/<이름>.txt`, 기록은 `../runs/worlds/harper/<이름>/world.jsonl`에 남는다.

명령은 사람이 하는 일(`say`, `act`, `react`, `mail`, `guest`, `signup`), 보는 일(`screen`, `inbox`, `guests`, `people`, `now`), 시간(`wait`), 채용 데스크 역할(`desk …`), 돌리는 사람이 보는 것(`cost`, `state`, `errors`, `workspace`, `scan`, `rpc`, `stop`)으로 나뉜다.

세계는 메모리에만 있다. 프로세스가 죽으면 이어서 할 수 없으니 오래 쓸 세계는 `nohup`으로 띄운다.

### 채용 데스크

운영에서 데스크는 모델 API가 아니라 Claude Code 세션이 `hh next`로 깨어나 일한다. 세계에서도 같은 세션 코드(`headhunter/src/session.ts`)를 쓴다. 데스크 역할은 깨우기 하나에 하위 에이전트 하나가 맡는다.

```bash
scripts/world.sh 4611 desk wakes                      # 데스크마다 깨울 일이 몇 건인지
scripts/world.sh 4611 desk next                       # 깨우기 하나를 맡는다: 읽을 파일(guides.md, wake.md)과 깨우기 폴더를 알려 준다
scripts/world.sh 4611 desk tools <wake>               # 이 깨우기의 도구와 인자
scripts/world.sh 4611 desk do <wake> <도구> <인자 파일>   # 도구 실행 (인자는 깨우기 폴더 안의 JSON 파일)
scripts/world.sh 4611 desk done <wake> <결론 파일>      # 깨우기를 끝낸다
scripts/world.sh 4611 desk mails                      # 데스크가 밖으로 보낸 메일
scripts/world.sh 4611 desk reply <메일 주소> "<답장>"   # 그 사람의 답장을 넣는다
scripts/world.sh 4611 desk files [경로 앞부분]          # 데스크의 파일 목록
```

데스크가 찾을 수 있는 사람은 세계 파일의 `desk.candidates`다. 각 사람의 `public`은 `runs/worlds/harper/<세계>/public/people/` 아래 공개 프로필이 되고, `private`은 답장하는 역할자만 본다. `desk.pages`는 같은 폴더의 회사 자료가 된다. `playbook/` 지침은 운영 DB에서 읽기 전용으로 한 번 받아 둔 `headhunter/workspace/world-seed/guides.json`(git에 올리지 않음)에서 온다.

## 세계 파일

```json
{
  "name": "quiet",
  "desk": false,
  "personas": { "jian": { "…": "새 인물. 모양은 ../cases-v1.json의 personas와 같다" } },
  "cast": {
    "jian": {},
    "seoyun": { "periodic": false },
    "jihoon": { "firstRunInDays": 2 },
    "eunji": { "periodic": false, "played": false }
  },
  "market": [ { "url": "…", "title": "…", "text": "웹 검색에 걸리는 페이지" } ],
  "include": ["market-kr.json"],
  "seed": [ { "as": "yuna", "do": "request", "slug": "…", "open": true, "request": "REQUEST.md", "share": "SHARE.md" } ]
}
```

- `periodic: false`는 그 사람의 첫 정기 실행을 1년 뒤로 미룬다 (정기 실행 한 번에 약 0.2달러가 든다). 연락 설정은 그대로라 Harper의 메일은 간다.
- `include`는 여러 세계가 함께 쓰는 시장 파일이다. `market-kr.json`에는 회사 12곳과 공고 22개(정규직 15, 파트타임·단기 계약 7)가 있다. 세계의 회사·공고는 검색 색인에 들어가므로 Harper의 검색에 걸린다.
- `seed`는 세계가 시작할 때 이미 있는 것이다. 다른 회원이 열어 둔 요청을 넣으면 기회 화면과 카테고리에 사람의 요청이 보인다.
- `played: false`는 세계에 있지만 직접 움직이지 않는 사람이다. Harper는 그 사람에게도 실제로 묻고, 답이 없을 뿐이다. `wait`는 이 사람에게 온 것으로는 멈추지 않는다.
- `desk`가 있으면 채용 데스크가 함께 뜬다 (위 '채용 데스크').
- 가입하지 않은 인물(`is_onboarding_done: false`)은 `signup <이름>`으로 가입을 마친다. 첫 정기 실행은 운영과 같이 하루 뒤다.

## 있는 세계

| 파일 | 무엇을 보나 |
|---|---|
| `people.json` | 사람 연결: 지나가듯 말한 필요에서 요청, 받는 쪽, 고르기, 일정, Meet, 만난 뒤까지. 밖에서 찾은 사람 포함 |
| `quiet.json` | 이직 생각이 없는 사람의 2주: 정기 실행이 무엇을 가져오는지, 카테고리, 더보기 |
| `signup.json` | 가입 직후: 개인 메일, 회사 메일, 끝까지 답하지 않는 사람 |
| `hiring.json` | 정규직 채용: 대표 쪽 경험과 채용 데스크 |
| `verify.json` ~ `verify7.json` | 고친 뒤 같은 상황만 1~3시간 다시 본 것. `verify`: 아무도 못 찾았을 때 하는 말, 처음 말 거는 부탁. `verify2`: 메일 답장으로 Meet까지. `verify3`: 회사 메일 가입자에게 공고를 언제 보내나. `verify4`: 가입하지 않은 사람과 메일만으로 Meet까지. `verify5`: 대표에게 수수료·소개 글·"실제로 연락했느냐"에 답하기. `verify6`·`verify7`: 계약서·조기 퇴사 환불을 물을 때(팀에 전하는 도구가 실패하는 경우) |

세계 파일에 `personas`를 두면 그 세계에만 있는 사람을 만들 수 있다(`signup.json`의 세 사람, `hiring.json`의 대표). `cast`에 적은 이름이 공용 데이터에 없으면 `personas`에 있어야 세계가 뜬다.

각 세계의 전체 과정은 `<이름>.md`, 유저 역할 에이전트의 피드백은 `feedback-<이름>.md`에 있다. `hiring`은 대표의 말을 설계를 아는 Claude가 쳤기 때문에, 끝난 뒤 대표가 본 말과 메일만 뽑아 설계를 모르는 에이전트에게 읽히고 후기를 받았다(`feedback-hiring.md`). 평가 기준과 결과는 `research_notes/Linkedin v2.0/docs/7-evaluation.md`.

## 기록에 남는 것

`world.jsonl`의 줄마다 누가 무엇을 했고 Harper가 무엇을 했는지가 남는다. Harper의 실행에는 모델 호출 수, 비용, 부른 도구와 **도구가 돌려준 결과**, 보낸 메시지와 메일이 있다. 스케줄러가 줄 세운 실행을 운영 규칙이 취소하면 그 사유(`calledOff`)가 남는다. 데스크는 깨어난 것(`desk_next`), 도구 실행(`desk_act`), 보낸 메일(`desk_mail`), 받은 답장(`desk_reply`), 끝낸 결론과 고친 파일(`desk_done`)이 남는다. `worldTranscript.py`가 이것을 읽기 좋은 마크다운으로 만든다.

## 세계가 아직 못 하는 것

- 데스크가 찾는 사람이 Harper 회원인 경우는 없다 (`careerAccount`가 비어 있다). 회원에게 그 사람의 Harper가 대신 묻는 길은 세계에서 볼 수 없다.
- 하루의 기억 정리(밤 돌아보기)는 스케줄러가 줄 세우면 돌지만, 그 결과를 따로 보여 주는 명령은 없다 (`workspace <이름>`으로 파일을 본다).
- 방의 대화(`room_chat`)를 넣는 명령이 없다.
- 팀 Slack에는 읽는 사람이 없다. Harper가 팀에 전하는 `message`(to: harper_team)는 전해진 것으로 처리되고 그 글이 기록의 `team`과 실행 기록 문서("Harper → Harper 팀")에 남는다. 팀이 답한 뒤의 일은 볼 수 없다.
- 브라우저가 없다. 대신 지원하기는 "지원 폼이 없다"에서 멈춘다. 지원까지 보려면 실계정 시험이 필요하다.
- 답이 길어 끊긴 턴을 이어받는 실행기가 없다. 기록에 `CareerReplyContinuation` 오류가 남고 그 말의 답은 다음 깨우기 때까지 오지 않는다.
- 직접 움직이지 않는 사람(`played: false`)이 요청한 건은 그 사람이 답하지 않아 끝까지 가지 않는다.

## 돌릴 때 주의

- 스킬·프롬프트·도구 목록은 세계를 띄울 때 읽힌다. 고친 뒤에는 세계를 다시 띄워야 반영된다.
- 비용은 `cost`로 본다. 2026-12-23 전에 띄운 세계는 `cost`가 멈춰 있었으니 `world.jsonl`의 `usd`를 더해서 본다.
- 정기 실행 한 번이 약 0.2달러다. 볼 사람만 `periodic`을 켠다.
