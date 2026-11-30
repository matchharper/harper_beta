import assert from "node:assert/strict";
import test from "node:test";
import { parseLastRound } from "./standing";
import { splitSummaryFunding } from "./summaryFunding";

test("funding lines leave the summary and become company_data values", () => {
  const { summary, funding } = splitSummaryFunding([
    "Horizon3.ai builds NodeZero [1].",
    "",
    "Last funding round: 2026년 8월 · Series E · US$250M [2]",
    "Last funding stage: Series E",
    "**Total funding raised:** US$437M",
    "- Main investors: NEA, SignalFire, Craft Ventures",
  ].join("\n"));
  assert.equal(summary, "Horizon3.ai builds NodeZero [1].");
  assert.deepEqual(funding, {
    last_funding_round_description: "2026년 8월 · Series E · US$250M",
    last_funding_stage: "Series E",
    total_funding_raised: "US$437M",
    main_investors: "NEA, SignalFire, Craft Ventures",
  });
  assert.deepEqual(parseLastRound(funding.last_funding_round_description, null),
    { amount: "US$250M", date: "2026-08", stage: "Series E" });
});

test("undisclosed parts are left out instead of shown as amounts", () => {
  const { funding } = splitSummaryFunding([
    "Overview.",
    "Last funding round: 2024년 12월 · Corporate · Undisclosed amount",
    "Total funding raised: 비공개",
    "Last funding stage: 정보 없음",
  ].join("\n"));
  assert.deepEqual(funding, { last_funding_round_description: "2024년 12월 · Corporate" });
});

test("a summary without funding lines is unchanged", () => {
  const text = "Overview [1].\n\nFounded in 2020 by A and B.";
  assert.deepEqual(splitSummaryFunding(text), { summary: text, funding: {} });
});
