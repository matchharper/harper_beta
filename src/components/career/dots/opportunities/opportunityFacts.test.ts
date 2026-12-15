import assert from "node:assert/strict";
import test from "node:test";
import { getCardDeadline } from "./opportunityFacts";

const NOW = Date.parse("2026-12-13T03:00:00.000Z");
const DAY_MS = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY_MS).toISOString();
const t = (
  _key: string,
  koSource: string,
  options?: { values?: Record<string, string | number | null | undefined> }
) => koSource.replace(/\{(\w+)\}/g, (_match, name: string) => String(options?.values?.[name] ?? ""));

test("the deadline leads the facts: closed, closing this week, or a date", () => {
  assert.deepEqual(getCardDeadline({ expiresAt: at(-1), status: "active" }, "ko", t, NOW), {
    label: "마감됨",
    tone: "critical",
  });
  assert.deepEqual(getCardDeadline({ expiresAt: null, status: "closed" }, "ko", t, NOW), {
    label: "마감됨",
    tone: "critical",
  });
  assert.deepEqual(getCardDeadline({ expiresAt: at(3), status: "active" }, "ko", t, NOW), {
    label: "3일 뒤 마감",
    tone: "attention",
  });
  assert.deepEqual(getCardDeadline({ expiresAt: at(9), status: "active" }, "ko", t, NOW), {
    label: "9일 뒤 마감",
    tone: "plain",
  });
  const later = getCardDeadline({ expiresAt: at(30), status: "active" }, "ko", t, NOW);
  assert.match(later?.label ?? "", /^1월 \d+일 마감$/);
  assert.equal(later?.tone, "plain");
  assert.equal(getCardDeadline({ expiresAt: null, status: "active" }, "ko", t, NOW), null);
});
