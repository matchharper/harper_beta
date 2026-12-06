# 링크드인 공고 현황 동기화 — 읽기·저장 계약

문서 기준: 2026-12-06 (14시 이후 변경 반영). 첫 데이터(12/3 16:05 KST까지)는 운영 DB에 직접 넣었다. 화면은 `/ops/gtm-plays?tab=6`(링크드인 공고 현황), 저장은 운영 DB `ops_linkedin_job_board`, 계산은 `src/lib/gtmPlays/linkedinBoard/`에 있다.

## 누가 언제 업데이트하나 (2026-12-06부터)

| 무엇 | 누가 | 언제 |
| --- | --- | --- |
| 링크드인 숫자, 공고 직함·본문, Harper 숫자 | 화면의 **업데이트 하기**를 누른 사람의 Chrome 확장([tools/linkedin-board-updater](../../tools/linkedin-board-updater/README.md)) | 누를 때 |
| 같은 것 (읽는 범위도 같다) | **자동 업데이트**를 켠 Chrome의 확장(1.2.0부터, Claude 없이) | 아침·저녁 9시 무렵(08:47·20:47 KST). Chrome이 꺼져 있었으면 다음에 켤 때 한 번 |
| TL;DR | **업데이트 하기**를 누른 뒤, 숫자를 저장하고 나서 운영 서버가 쓴다(`linkedinBoard.writeAdvice`) | 누를 때마다. 자동 업데이트는 쓰지 않는다 |

버튼과 자동 업데이트는 모두 1단계 목록, 2단계 모든 프로젝트 리포트, 3단계 모든 공고 내용을 읽는다(12/6부터, 속도보다 정확함이 먼저라는 사용자 결정). Harper 숫자는 저장할 때마다 처음부터 다시 센다. 12/4~12/6의 클라우드 예약 작업(Chrome 원격 조작, 그 뒤 TL;DR만)은 12/6에 껐다. 자동 TL;DR은 필요 없다는 사용자 결정이다. 아래 1~4단계는 확장이 따르는 읽기 계약이다.

화면 맨 위의 '마지막 업데이트'가 마지막으로 읽은 시각이다.

- **LinkedIn에서는 읽기만 한다.** 공고를 열거나 닫거나 고치지 않는다(그 일은 [LinkedIn Jobs GTM 계약](./linkedin-jobs-marketplace-gtm-ko.md)).
- 읽는 브라우저는 확장을 설치한 Chrome이다. Recruiter와 `matchharper.com` Ops에 이미 로그인되어 있어야 한다. 로그인 화면이 나오면 멈추고 알린다.
- 용어: 공고 = LinkedIn Job, 프로젝트 = Recruiter 프로젝트(현황판 한 줄), 칸 = Recruiter job slot, Harper 페이지 = `matchharper.com/jobs/{slug}`.
- 화면의 **업데이트 하기** 버튼은 누른 사람의 Chrome에서 1단계 목록, 2단계 리포트, 3단계 모든 공고 내용을 읽어 저장한다([Chrome 확장](../../tools/linkedin-board-updater/README.md) 1.1.1부터, 더 옛 확장은 버튼이 바꾸라고 안내하고 읽지 않는다. 1.2.1은 못 읽은 본문을 한 번 더 읽고, 그래도 못 읽은 공고를 '본문 못 읽은 공고 N개'로 보인다). 목록을 다 읽었을 때만 `complete: true`로 보내 목록에 없는 프로젝트를 닫는다. 목록을 다 읽지 못했거나, 목록대로라면 열린 프로젝트의 절반(최소 4개)을 넘게 닫게 되면 닫지 않고 리포트 숫자만 저장한다. 버튼은 목록에 없는 프로젝트의 리포트도 읽어 `closedReads`로 보낸다: 리포트의 공고가 모두 닫혔으면 LinkedIn이 닫은 날(`Job data in view`의 Closed)로 닫고 그날까지의 숫자를 남긴다. 목록이 다 읽히지 않았어도 리포트가 모두 닫혔다고 하면 닫는다(한 번에 절반 넘게면 닫지 않음). 게시 중 본문만 고친 공고는 매번 모든 공고 본문을 읽어 다음 업데이트에서 찾는다. 주말처럼 아무도 업데이트하지 않아도 다음 업데이트가 빠진 날을 모두 채우므로 숫자가 틀어지지 않는다(아래).

## 업데이트가 없을 때 화면

주말처럼 아무도 업데이트하지 않아도 숫자를 지어내거나 비율을 섞지 않는다. 다음 업데이트가 빠진 날을 모두 채운다: 리포트는 지난 30일 날짜별 숫자를 다시 읽고, Harper 숫자는 매번 처음부터 다시 센다.

- 숫자는 마지막으로 읽은 그대로다. '마지막 업데이트' 옆에 하루가 넘었으면 "어제", "2일 전"이 붙는다.
- 공고마다 마지막으로 읽은 시각(`readAt`)을 저장한다. 그 시각의 UTC 날짜는 아직 집계 중이라 하루 평균에서 빼고 그래프에 '집계 중'으로 보인다. 마지막 업데이트에서 못 읽은 공고는 그 줄에 'M/D HH:MM 기준'이 붙고, 맨 위에 몇 개인지(마우스를 올리면 공고와 못 읽은 이유) 보인다.
- 공고 목록(새 게시·닫힌 공고·칸 수·마감일)을 마지막 업데이트보다 전에 읽었으면 그 시각을 맨 위에 보인다(`listAt`).
- 마감까지 남은 날은 오늘 날짜로 센다. 목록을 다시 읽기 전에 마감일이 지난 공고는 '지남'으로 보인다.
- '최근 7일' 같은 기간은 마지막 업데이트 날로 끝난다. 숫자가 그 날짜까지의 것이라, 읽지 않은 날을 0으로 세지 않는다.
- 링크드인은 리포트의 집계가 끝난 마지막 사흘 정도를 며칠 동안 줄여 고친다(무효 조회를 빼는 것으로 보인다). 12/4·12/5에 읽은 31개 프로젝트를 12/6에 다시 읽어 비교하니, 읽은 날 하루 전 −12%, 이틀 전 −18%, 사흘 전 −4%였고 나흘 넘은 날 831개 값은 하나도 바뀌지 않았다. 늘어난 값은 없었다. 업데이트할 때마다 지난 30일을 다시 읽어 덮어쓰므로(더하지 않는다) 다음 업데이트가 고친 숫자로 바꾼다. 주말에 업데이트가 없으면 금요일 업데이트의 마지막 사흘이 월요일까지 조금 큰 채로 남았다가 월요일 업데이트에서 고쳐진다. 월요일 숫자가 부풀지는 않는다. 그동안 그래프에는 '링크드인이 며칠 안에 줄여 고칠 수 있음'이 붙고, TL;DR 사실에는 '확정 전'으로 적는다(`PROVISIONAL_DAYS`). 닫힌 프로젝트도 닫은 날부터 나흘 동안은 업데이트마다 리포트를 다시 읽어 마지막 날들을 확정한다.

## 순서

### 1. 열린 프로젝트 목록 (Recruiter Jobs)

[Recruiter Jobs 화면 가이드](./linkedin-recruiter-jobs-ui-guide-ko.md)대로 Jobs의 `Open` 공고를 모든 페이지에서 읽는다.

- `n of n job slots in use` → `slots: { used, total }`
- 행마다: 프로젝트 id(프로젝트를 열었을 때 URL `talent/hire/{id}`), 프로젝트 이름, 원 게시일(`posted`, YYYY-MM-DD), 누적 `Views`(`listViews`), 남은 기간으로 계산한 마감일(`expires`)

모든 Open 공고를 읽었을 때만 `complete: true`로 보낸다. 그러면 지난번에 열려 있었는데 이번 목록에 없는 프로젝트는 '닫힌 공고'로 옮겨진다(기록은 남는다). 확장은 그 프로젝트의 리포트도 읽어(`closedReads`) LinkedIn이 닫은 날로 닫는다. 리포트를 읽지 못하면 닫은 날을 이번 읽기의 날로 두고(화면에는 'M/D 또는 그 전'), 14일 안의 다음 업데이트가 그 리포트를 읽어 LinkedIn이 닫은 날로 고친다(`closeChecked`). 중간에 막히면 읽은 것만 `complete: false`로 보낸다.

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

- 버튼과 자동 업데이트 모두 열린 프로젝트를 다 읽는다(게시 중 편집을 다음 업데이트에서 잡기 위해, 12/6부터).
- 링크드인은 페이지가 뜬 뒤에 본문을 그리므로, 본문 글자가 1.5초 동안 바뀌지 않을 때 읽는다. 25초 안에 멈추지 않으면 그 읽기는 실패로 치고 일부만 쓰지 않는다(1.2.1부터).
- 못 읽은 공고는 다른 공고를 다 읽은 뒤 3초씩 쉬며 두 번 더 읽는다. 그래도 못 읽으면 `body`·`slug`를 빼고 보낸다(빼면 저장된 값을 유지한다). 숫자는 리포트에서 따로 읽으므로 그대로 업데이트된다.

서버가 이전 게시의 내용과 비교해 '다시 올림 / 표현 수정 / 다른 공고로 바뀜(Harper 페이지가 바뀜)'을 정한다. 직접 판단해 적지 않는다. 공백·보이지 않는 글자만 다른 본문은 같은 글로 본다. 새로 읽은 본문이 저장된 본문의 앞부분일 뿐이면 한 번은 보류한다(`cutRead`): 덜 그려진 화면을 읽었을 수도, 실제로 뒷부분을 지웠을 수도 있다. 다음 읽기에서 전체 글이 다시 나오면 보류를 지우고, 같은 짧은 글이 다시 나오면 처음 본 날로 '본문 뒷부분 지움'을 기록한다. 보류 중에는 저장된 전체 글을 그대로 둔다. 끝에 문장을 덧붙이거나 중간을 고친 것은 바로 수정이다. 게시 중 편집은 LinkedIn이 고친 시각을 알려 주지 않으므로, 본문을 마지막으로 읽은 날(`postReadAt`)과 수정을 본 날 사이로 적는다(예: '게시 중 편집 (12/5–12/7 사이)'). 주말처럼 업데이트가 없던 날이 있어도 수정한 날을 지어내지 않는다.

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

### 5. TL;DR (업데이트 하기를 누를 때마다)

버튼을 누른 업데이트가 숫자를 모두 저장한 뒤, 페이지가 `linkedinBoard.writeAdvice`를 부른다. 운영 서버가 저장된 현황판을 읽어 사실을 만들고([adviceFacts.ts](../../src/lib/gtmPlays/linkedinBoard/adviceFacts.ts)), 모델(Claude Sonnet, 안 되면 gpt-6-luna)이 그 사실로 할 일만 쓴다([advice-prompt.md](../../src/lib/gtmPlays/linkedinBoard/advice-prompt.md)). 자동 업데이트는 TL;DR을 쓰지 않는다. TL;DR이 실패해도 숫자는 이미 저장되어 있고, 예전 TL;DR이 남으며, 버튼 옆 'TL;DR만 다시 쓰기'로 다시 쓴다. 실패하면 모델마다 실패 이유를 `advice_failure` 행에 남기고 버튼 옆에 보인다. 12/6 첫 시도는 `Unexpected end of JSON input`으로 실패했다: 답 길이 한도 8,000토큰이 한국어 TL;DR과 대체 모델의 추론에 모자라 JSON이 잘린 것으로 보고 32,000토큰으로 올렸다.

- 사실의 숫자는 코드가 계산한다. 합계는 화면의 '처음부터' 보기와 같은 숫자다(buildBoard·detailOf를 그대로 쓴다). 하루 평균(지금 게시 첫 3일, 최근 3일, 최근 7일 일별)은 집계가 끝난 날만으로 낸다. 그래서 업데이트가 없던 주말 뒤 월요일에 눌러도, 아직 집계 중인 날이 평균을 낮추거나 빠진 날이 합쳐져 부풀지 않는다.
- '다시 올린 효과'는 열린 공고를 바로 이어 다시 올린 경우만, 다시 올리기 전 3일과 다시 올린 날부터 3일(6일 모두 집계가 끝나고 값이 있을 때)을 비교한다. 닫혀 있다가 다시 올린 것과 다른 공고로 바뀐 것은 빼고, 아직 3일이 안 찬 공고는 언제부터 볼 수 있는지 따로 적는다.
- 모델에는 지어내지 말고 사실의 숫자만 쓰라고 한다. 지원 클릭한 횟수와 Harper 도착은 단위가 달라 나누지 않고, 공고 여러 개가 쓰는 페이지의 Harper 숫자는 합친 것이라고 사실에 적는다. 닫힌 공고는 참고로만 준다.
- 저장할 때 `refs`의 id는 현황판에 있는 프로젝트만 남기고, 같은 제목의 항목은 하나만 둔다. 항목이 하나도 없으면 저장하지 않는다.

`advice` 행의 모양: `{ generatedAt, asOf: "<쓸 때 현황판의 마지막 업데이트>", basis, items: [{ lead, body, refs: [["<프로젝트 id>", "게시 직후 하루 310 → 지금 13"]] }] }`. 화면은 'M/D HH:MM에 씀'을 보이고, `asOf` 뒤에 업데이트가 있으면 '그 뒤 업데이트된 숫자는 반영 전'이라고 덧붙인다.

### 6. 끝

LinkedIn·Ops 탭 중 이 작업이 연 탭은 닫는다. 실패하면 어디서 멈췄는지(목록·리포트·공고 내용·저장)와 이유를 짧게 남긴다. 아무것도 바뀌지 않아도 저장은 한다(마지막 업데이트 시각이 바뀐다).
