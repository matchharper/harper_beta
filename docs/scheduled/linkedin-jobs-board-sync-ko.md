# 링크드인 공고 현황 동기화 — 예약 작업 실행 계약

문서 기준: 2026-12-06. 첫 데이터(12/3 16:05 KST까지)는 운영 DB에 직접 넣었다. 화면은 `/ops/gtm-plays?tab=6`(링크드인 공고 현황), 저장은 운영 DB `ops_linkedin_job_board`, 계산은 `src/lib/gtmPlays/linkedinBoard/`에 있다.

## 누가 언제 업데이트하나 (2026-12-06부터)

| 무엇 | 누가 | 언제 |
| --- | --- | --- |
| 링크드인 숫자와 Harper 숫자 | 화면의 **업데이트 하기**를 누른 사람의 Chrome 확장([tools/linkedin-board-updater](../../tools/linkedin-board-updater/README.md)) | 누를 때 |
| 같은 것 | **자동 업데이트**를 켠 Chrome의 확장(1.2.0부터, Claude 없이) | 아침·저녁 9시 무렵(08:47·20:47 KST). Chrome이 꺼져 있었으면 다음에 켤 때 한 번. 아침에는 모든 공고 본문도 읽는다 |
| TL;DR | 클라우드 예약 작업 "링크드인 공고 현황 업데이트"(Claude 앱, Chrome 안 씀) | 09:17·21:17 KST. 운영 DB에 저장된 현황판을 읽고 새로 할 말이 있을 때만 `advice` 행을 다시 쓴다 |

12/4~12/6의 예약 작업은 Claude가 사용자 Chrome을 원격으로 조작해 아래 1~4단계를 하는 방식이었는데, 12/4에 만든 뒤 한 번도 저장하지 못했다(Chrome 연결). 그래서 읽기는 확장으로 옮기고, 예약 작업은 TL;DR만 쓴다. 아래 1~4단계는 확장이 그대로 따르는 읽기 계약이다.

화면 맨 위의 '마지막 업데이트'가 마지막으로 읽은 시각이다.

- **LinkedIn에서는 읽기만 한다.** 공고를 열거나 닫거나 고치지 않는다(그 일은 [LinkedIn Jobs GTM 계약](./linkedin-jobs-marketplace-gtm-ko.md)).
- 읽는 브라우저는 확장을 설치한 Chrome이다. Recruiter와 `matchharper.com` Ops에 이미 로그인되어 있어야 한다. 로그인 화면이 나오면 멈추고 알린다.
- 용어: 공고 = LinkedIn Job, 프로젝트 = Recruiter 프로젝트(현황판 한 줄), 칸 = Recruiter job slot, Harper 페이지 = `matchharper.com/jobs/{slug}`.
- 화면의 **업데이트 하기** 버튼은 누른 사람의 Chrome에서 1단계 목록, 2단계 리포트, 3단계 공고 내용(새 프로젝트, 다시 올린 공고, 직함이 바뀐 공고만)을 읽어 이 예약 작업과 같은 동기화로 저장한다([Chrome 확장](../../tools/linkedin-board-updater/README.md) 1.1.1부터, 더 옛 확장은 버튼이 바꾸라고 안내하고 읽지 않는다). 목록을 다 읽었을 때만 `complete: true`로 보내 목록에 없는 프로젝트를 닫는다. 목록을 다 읽지 못했거나, 목록대로라면 열린 프로젝트의 절반(최소 4개)을 넘게 닫게 되면 닫지 않고 리포트 숫자만 저장한다. 버튼은 목록에 없는 프로젝트의 리포트도 읽어 `closedReads`로 보낸다: 리포트의 공고가 모두 닫혔으면 LinkedIn이 닫은 날(`Job data in view`의 Closed)로 닫고 그날까지의 숫자를 남긴다. 목록이 다 읽히지 않았어도 리포트가 모두 닫혔다고 하면 닫는다(한 번에 절반 넘게면 닫지 않음). 게시 중 본문만 고친 공고는 아침 자동 업데이트가 모든 공고 본문을 읽어 찾는다. 주말처럼 아무도 업데이트하지 않아도 다음 업데이트가 빠진 날을 모두 채우므로 숫자가 틀어지지 않는다(아래).

## 업데이트가 없을 때 화면

주말처럼 아무도 업데이트하지 않아도 숫자를 지어내거나 비율을 섞지 않는다. 다음 업데이트가 빠진 날을 모두 채운다: 리포트는 지난 30일 날짜별 숫자를 다시 읽고, Harper 숫자는 매번 처음부터 다시 센다.

- 숫자는 마지막으로 읽은 그대로다. '마지막 업데이트' 옆에 하루가 넘었으면 "어제", "2일 전"이 붙는다.
- 공고마다 마지막으로 읽은 시각(`readAt`)을 저장한다. 그 시각의 UTC 날짜는 아직 집계 중이라 하루 평균에서 빼고 그래프에 '집계 중'으로 보인다. 마지막 업데이트에서 못 읽은 공고는 그 줄에 'M/D HH:MM 기준'이 붙고, 맨 위에 몇 개인지(마우스를 올리면 공고와 못 읽은 이유) 보인다.
- 공고 목록(새 게시·닫힌 공고·칸 수·마감일)을 마지막 업데이트보다 전에 읽었으면 그 시각을 맨 위에 보인다(`listAt`).
- 마감까지 남은 날은 오늘 날짜로 센다. 목록을 다시 읽기 전에 마감일이 지난 공고는 '지남'으로 보인다.
- '최근 7일' 같은 기간은 마지막 업데이트 날로 끝난다. 숫자가 그 날짜까지의 것이라, 읽지 않은 날을 0으로 세지 않는다.

## 순서

### 1. 열린 프로젝트 목록 (Recruiter Jobs)

[Recruiter Jobs 화면 가이드](./linkedin-recruiter-jobs-ui-guide-ko.md)대로 Jobs의 `Open` 공고를 모든 페이지에서 읽는다.

- `n of n job slots in use` → `slots: { used, total }`
- 행마다: 프로젝트 id(프로젝트를 열었을 때 URL `talent/hire/{id}`), 프로젝트 이름, 원 게시일(`posted`, YYYY-MM-DD), 누적 `Views`(`listViews`), 남은 기간으로 계산한 마감일(`expires`)

모든 Open 공고를 읽었을 때만 `complete: true`로 보낸다. 그러면 지난번에 열려 있었는데 이번 목록에 없는 프로젝트는 '닫힌 공고'로 옮겨진다(기록은 남는다). 이 예약 작업은 그 프로젝트의 리포트를 읽지 않으므로 닫은 날을 이번 실행의 날로 둔다(화면에는 'M/D 또는 그 전'). 리포트로 확인하지 않은 닫힘(12/6 전에 닫힌 것 포함)은 14일 안에 업데이트 하기 버튼이 그 리포트를 읽어 LinkedIn이 닫은 날로 고친다(`closeChecked`). 중간에 막히면 읽은 것만 `complete: false`로 보낸다.

### 2. 프로젝트 리포트 (날짜별 조회·지원 클릭한 횟수, 공고 목록)

프로젝트마다 `https://www.linkedin.com/talent/reports/projects/{id}/jobs`를 열고 아래 스크립트를 그 탭에서 실행한다. 차트의 날짜별 `Total views`와 `Total apply clicks`, `Job data in view`의 공고 목록(게시일·닫은 날)을 돌려준다.

```js
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(4500);
const labels = () => [...document.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label")).filter((s) => /^\d+\. Total .* on /.test(s));
const M = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const now = new Date();
const iso = (s) => {
  const m = s.match(/ on ([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?/);
  if (!m) return null;
  const mon = M[m[1]];
  let y = m[3] ? Number(m[3]) : now.getUTCFullYear();
  if (!m[3] && mon > now.getUTCMonth() + 1) y -= 1;
  return `${y}-${String(mon).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`;
};
const num = (s) => Number(((s.match(/(?:views|clicks) ([\d,]+) on/) || [])[1] || "0").replace(/,/g, ""));
const views = {};
for (const s of labels().filter((s) => s.includes("views"))) { const d = iso(s); if (d) views[d] = num(s); }
const tab = [...document.querySelectorAll("button,[role=tab],a,li,div")].filter((e) => { const t = e.innerText || ""; return t.includes("Total apply clicks") && t.length < 40; }).pop();
if (tab) tab.click();
await wait(2000);
const clicks = {};
for (const s of labels().filter((s) => s.includes("apply clicks"))) { const d = iso(s); if (d) clicks[d] = num(s); }
const button = [...document.querySelectorAll("button")].find((x) => /Job data in view/.test(x.innerText));
if (button) button.click();
await wait(1200);
const text = document.body.innerText;
const start = text.indexOf("Selected");
const seg = start >= 0 ? text.slice(start, text.indexOf("Total views", start)) : "";
const toIso = (s) => { const [m, d, y] = s.split("/").map(Number); return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; };
const periods = [];
const re = /(Open|Closed)\s*\n\s*Posted (\d+\/\d+\/\d+)(?:\s*\n\s*Closed (\d+\/\d+\/\d+))?/g;
let m;
while ((m = re.exec(seg))) periods.push([toIso(m[2]), m[3] ? toIso(m[3]) : null]);
JSON.stringify({ id: location.pathname.split("/")[4], days: Object.fromEntries(Object.keys(views).sort().map((d) => [d, [views[d], clicks[d] ?? 0]])), periods });
```

- `days`가 비었거나 `periods`가 비면 한 번 다시 연다. 그래도 비면 그 프로젝트는 빼고 `complete: false`로 보낸다.
- 리포트가 하루를 통째로 빠뜨린 날은 모든 프로젝트가 0으로 나온다. 서버가 저장할 때마다 현황판 전체를 보고, 지난 날(공고마다 마지막으로 읽은 날의 UTC 날짜 전)이면서 그 날이 있는 프로젝트가 5개 이상이고 모두 0/0이거나 이미 빠진 날로 저장된 날을 '빠진 날'로 저장한다. 한 번에 일부 프로젝트만 보내도(버튼은 8개씩) 판정이 흔들리지 않고, 예전에 0으로 저장된 날도 빠진 날로 바로잡는다(화면은 읽을 때도 같은 규칙을 쓴다). 빠진 날의 조회는 동기화마다 저장한 누적 조회(`obs`)로 채운다. 12/5부터는 누적 조회와 함께 그때 리포트가 보인 그날 조회를 저장해(`obs`의 네 번째 값) 몇 시에 읽었든 정확히 채우고, 그 값이 없는 옛 기록은 UTC 오전 4시 전에 읽은 것만 예전 비율 모델로 채운다. 직접 고치지 않는다.

### 3. 공고 내용 (직함·본문·Harper 페이지)

`https://www.linkedin.com/talent/hire/{id}/job-post`에서 지금 공고의 직함(`title`), 본문 전문(`body`), `External application URL`의 Harper 페이지 slug(`/jobs/{slug}`의 slug, `slug`)를 읽는다.

- **아침 실행**: 열린 프로젝트 모두 읽는다(게시 중 편집을 잡기 위해).
- **저녁 실행**: 현황판에 없는 프로젝트와 게시일이 바뀐 프로젝트만 읽는다. 나머지는 `title`만 Jobs 목록 값으로 보내고 `body`·`slug`는 뺀다(빼면 저장된 값을 유지한다).

서버가 이전 게시의 내용과 비교해 '다시 올림 / 표현 수정 / 다른 공고로 바뀜(Harper 페이지가 바뀜)'을 정한다. 직접 판단해 적지 않는다.

### 4. 현황판에 저장

새 탭에서 `https://matchharper.com/ops/gtm-plays?tab=6`을 열고(화면이 다 뜬 뒤), 그 탭에서 실행한다.

```js
await window.harperLinkedinJobBoard.sync({
  observedAt: "<Jobs 목록을 읽기 시작한 ISO 시각>",
  complete: true,
  slots: { used: 31, total: 31 },
  projects: [
    { id: "<프로젝트 id>", project: "<프로젝트 이름>", title: "<직함>", body: "<본문 전문>", slug: "<Harper 페이지 slug>",
      posted: "2026-11-17", expires: "2027-02-15", listViews: 1145, periods: [["2026-10-15", "2026-10-15"], ["2026-11-17", null]],
      days: { "2026-11-17": [310, 52] } },
  ],
});
```

한 번에 보내기 큰 경우 프로젝트를 8개 안팎씩 나눠 여러 번 보낸다. 모든 호출에 같은 `observedAt`과 `openIds`(1단계에서 읽은 열린 프로젝트 id 전체)를 넣고, `complete: true`는 마지막 호출에만 넣는다.

결과의 `opened`·`closed`를 확인한다. `쓰기 꺼짐` 오류면 운영 서버 탭이 아닌 것이다. 같은 실행을 다시 보내도 결과는 같다(날짜별 값은 덮어쓰고, 기록은 합친다).

### 5. TL;DR (새로 할 말이 있을 때만, 클라우드 예약 작업)

운영 DB `ops_linkedin_job_board`에서 저장된 현황판(공고마다 전체 기록, Harper 페이지별 숫자, 지금 TL;DR)을 읽기 전용으로 읽고, 지금 TL;DR과 비교한다. **새로 할 말이 없으면 쓰지 않는다**(화면이 "N에 쓴 그대로"라고 보여 준다). 다시 쓸 때는 `advice` 행 하나만 바꾼다. 쿼리와 쓰는 SQL은 예약 작업의 지시문에 있다. 다시 쓸 때:

- 근거는 공고마다 첫 게시일부터의 전체 기록과 지금 상태다(오늘은 집계 중이라 뺀다). "최근 7일" 같은 고정 창으로 판단하지 않는다.
- 항목은 조회·지원 클릭한 횟수·도착·가입·맡김 중 무엇을 올리는지(`lead`), 근거 숫자와 할 일(`body`), 해당 공고(`refs`: `[프로젝트 id, 짧은 근거]`)로 쓴다. 6개 안팎.
- 링크드인 지원 클릭한 횟수와 Harper 도착은 단위가 달라 비율로 나누지 않는다.

`advice` 행의 모양: `{ generatedAt, basis: "전체 기록(공고마다 첫 게시일부터, 오늘 제외) · 현재 상태 기준", items: [{ lead, body, refs: [["<프로젝트 id>", "게시 직후 하루 310 → 지금 13"]] }] }`.

### 6. 끝

LinkedIn·Ops 탭 중 이 작업이 연 탭은 닫는다. 실패하면 어디서 멈췄는지(목록·리포트·공고 내용·저장)와 이유를 짧게 남긴다. 아무것도 바뀌지 않아도 저장은 한다(마지막 업데이트 시각이 바뀐다).
