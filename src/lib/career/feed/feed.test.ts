import assert from "node:assert/strict";
import test from "node:test";
import { collectorsDue, mergeDrafts } from "./refresh";
import { sortCareerFeed } from "./server";
import { lumaSlugs, parseDevEvent } from "./sources/devEvent";
import type { CareerFeedEntry, FeedDraft } from "./types";

const NOW = new Date("2026-12-14T03:00:00.000Z");

const DEV_EVENT = [
  "## `26년 12월`",
  "- __[AWSKRUG Product Engineering 소모임 (12/14)](https://www.meetup.com/awskrug/events/317669021/)__",
  "  - 분류: `오프라인(서울 강남구)`, `무료`, `모임`, `기술일반`",
  "  - 주최: AWSKRUG",
  "  - 일시: 12. 14(월) 19:00 ~ 12. 14(월) 20:30",
  "- __[2026 국가시범도시 AI 아이디어·기술 공모전](https://smartcity-ai.kr/)__",
  "  - 분류: `온라인`, `무료`, `대회`, `AI`",
  "  - 주최: 국토교통부 · 스마트도시협회",
  "  - 접수: 11. 16(월) ~ 12. 14(월) 18:00",
  "- __[지난 대회](https://example.com/past)__",
  "  - 분류: `온라인`, `무료`, `대회`, `AI`",
  "  - 주최: Example",
  "  - 접수: 11. 24(화) ~ 12. 13(일)",
  "- __[Seoul AI Night](https://lu.ma/seoul-ai-night?utm_source=dev-event)__",
  "  - 분류: `오프라인(서울 성동구)`, `무료`, `모임`, `AI`",
  "  - 주최: Example",
  "  - 일시: 12. 20(일) 18:00 ~ 12. 20(일) 21:00",
].join("\n");

const draft = (over: Partial<FeedDraft>): FeedDraft => ({
  kind: "meet", source: "luma", sourceKey: "a", url: null, title: "t", body: null, imageUrl: null,
  companyWorkspaceId: null, countries: [], location: null, startsAt: null, endsAt: null, deadline: null,
  publishedAt: null, expiresAt: "2027-01-01T00:00:00.000Z", facts: {}, localized: {}, ...over,
} as FeedDraft);

const entry = (over: Partial<CareerFeedEntry>): CareerFeedEntry => ({
  id: "a", itemId: "i", kind: "meet", title: "t", body: null, url: null, imageUrl: null, source: "luma", host: null,
  location: null, online: false, startsAt: null, endsAt: null, deadline: null, publishedAt: null, company: null,
  reason: null, status: "new", pickedAt: "2026-12-14T00:00:00.000Z", ...over,
});

test("reads Dev-Event: the list's own type decides meet or apply, times are Korean time, past ones are left out", () => {
  const drafts = parseDevEvent(DEV_EVENT, NOW);
  assert.deepEqual(drafts.map(item => [item.kind, item.title]), [
    ["meet", "AWSKRUG Product Engineering 소모임 (12/14)"],
    ["apply", "2026 국가시범도시 AI 아이디어·기술 공모전"],
    ["meet", "Seoul AI Night"],
  ]);
  assert.equal(drafts[0].startsAt, "2026-12-14T10:00:00.000Z");
  assert.equal(drafts[0].location, "서울 강남구");
  assert.deepEqual(drafts[0].countries, ["KR"]);
  assert.equal(drafts[1].deadline, "2026-12-14T09:00:00.000Z");
  assert.deepEqual(lumaSlugs(drafts), ["seoul-ai-night"]);
});

test("keeps one draft per source key and per link, the earlier collector's first", () => {
  const merged = mergeDrafts([
    [draft({ source: "luma", sourceKey: "evt-1", url: "https://luma.com/seoul-ai-night" })],
    [
      draft({ source: "dev_event", sourceKey: "x", url: "https://lu.ma/seoul-ai-night?utm_source=dev-event" }),
      draft({ source: "dev_event", sourceKey: "y", url: "https://example.com/y" }),
      draft({ source: "dev_event", sourceKey: "y", url: "https://example.com/y2" }),
    ],
  ]);
  assert.deepEqual(merged.map(item => `${item.source}:${item.sourceKey}`), ["luma:evt-1", "dev_event:y"]);
});

test("counts market numbers only on Monday in Korea", () => {
  const monday = collectorsDue(new Date("2026-12-13T20:00:00.000Z"));
  const sunday = collectorsDue(new Date("2026-12-12T20:00:00.000Z"));
  assert.deepEqual(monday, ["dev_event", "luma", "devpost", "market"]);
  assert.deepEqual(sunday, ["dev_event", "luma", "devpost"]);
});

test("orders the feed: unseen first, then the newer pick, then what comes up soonest", () => {
  const sorted = sortCareerFeed([
    entry({ id: "seen", status: "seen" }),
    entry({ id: "later", deadline: "2026-12-30T00:00:00.000Z" }),
    entry({ id: "old", pickedAt: "2026-12-10T00:00:00.000Z", startsAt: "2026-12-15T00:00:00.000Z" }),
    entry({ id: "soon", startsAt: "2026-12-16T00:00:00.000Z" }),
  ]);
  assert.deepEqual(sorted.map(item => item.id), ["soon", "later", "old", "seen"]);
});
