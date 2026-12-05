# 링크드인 공고 현황 업데이트 (Chrome 확장)

Ops `/ops/gtm-plays?tab=6`(링크드인 공고 현황)의 **업데이트 하기** 버튼이 쓰는 Chrome 확장이다. 버튼을 누른 사람의 Chrome에 로그인된 LinkedIn Recruiter에서 열린 공고의 프로젝트 리포트를 읽고, Ops 페이지가 그 숫자를 현황판에 저장한다. 그래서 정기 업데이트를 돌리는 컴퓨터가 꺼져 있어도, Recruiter에 로그인한 팀원 누구나 자기 Chrome에서 바로 업데이트할 수 있다.

- LinkedIn에서는 읽기만 한다. 공고를 열거나 닫거나 고치지 않는다.
- 저장은 Ops 페이지가 그 페이지의 Ops 로그인으로 한다. 확장은 Ops 요청을 받아 리포트를 읽어 돌려줄 뿐이다.

## 설치 (Chrome마다 처음 한 번)

1. 이 폴더(`tools/linkedin-board-updater`)를 받는다. 저장소를 받았으면 그 안의 폴더를 쓰고, 아니면 받은 zip을 풀어 둔다.
2. Chrome 주소창에 `chrome://extensions`를 열고 오른쪽 위 **개발자 모드**를 켠다.
3. **압축해제된 확장 프로그램을 로드합니다**를 눌러 이 폴더를 고른다.
4. 열려 있던 Ops 페이지를 새로고침한다.

## 쓰는 법

1. 이 Chrome에서 LinkedIn Recruiter에 로그인되어 있는지 확인한다.
2. Ops 링크드인 공고 현황에서 '마지막 업데이트' 옆의 **업데이트 하기**를 누른다.
3. 작은 LinkedIn 창이 열려 열린 공고의 리포트를 하나씩 읽고 닫힌다(공고 하나에 10초 안팎). 버튼에 `읽는 중 3/31`처럼 진행이 보인다.
4. 다 읽으면 저장하고, 표와 '마지막 업데이트'가 바뀐다. 못 읽은 공고가 있으면 버튼 옆에 개수와 이유가 보인다.

창을 닫거나 **중단**을 누르면 그때까지 읽은 공고만 저장한다. Recruiter 로그인 화면이 나오면 멈추고 알려 준다.

## 업데이트하는 것과 하지 않는 것

| 업데이트함 | 정기 업데이트가 반영함 |
| --- | --- |
| 열린 공고의 날짜별 조회·지원 클릭한 횟수, 공고 목록(게시일·닫은 날) | 새로 연 프로젝트, Recruiter에서 닫힌 프로젝트 |
| Harper 숫자(도착·가입·맡김, 서버가 다시 셈) | 공고 직함·본문·Harper 페이지, 다시 올린 공고의 기록, 칸 수, Jobs 목록의 누적 조회 |
| '마지막 업데이트' 시각 | TL;DR |

다시 올린 공고(리포트에 현황판보다 새 게시가 보이는 공고)는 숫자만 업데이트하고 게시 기록은 정기 업데이트에 맡긴다. 리포트에 열린 공고가 없는 프로젝트는 그대로 두고 정기 업데이트가 닫는다. 리포트 읽는 방법은 [동기화 계약](../../docs/scheduled/linkedin-jobs-board-sync-ko.md) 2단계와 같다.

## 고칠 때

- 페이지 쪽: `src/components/ops/gtmPlays/LinkedinBoardUpdate.tsx`(버튼), `src/lib/gtmPlays/linkedinBoard/manualUpdate.ts`(읽은 것을 저장 요청으로 바꾸는 규칙, 테스트 `manualUpdate.test.ts`).
- 확장 쪽: `background.js`(리포트 읽기), `content.js`(Ops 페이지와 주고받기). 고친 뒤 `manifest.json`의 `version`을 올리고, 설치한 Chrome의 `chrome://extensions`에서 이 확장의 새로고침을 누른 뒤 Ops 페이지도 새로고침한다.
- 권한: `scripting`과 `https://www.linkedin.com/*`뿐이다. Ops 페이지(`matchharper.com`, `dev.matchharper.com`, `localhost`의 `/ops/`)에서 온 요청만 받는다.
