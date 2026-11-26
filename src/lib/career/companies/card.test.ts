import assert from "node:assert/strict";
import test from "node:test";
import { formatCompanyCard, formatNationalPension, readCompanyCards, renderCompanyCards } from "./card";
import { ACME_DETAIL, ACME_OVERVIEW, PENSION_MONTHS, companyFixture, ids, memoryAdmin } from "./card.testSupport";

// The facts reader's module builds a model client on load; nothing here calls a model.
process.env.OPENAI_API_KEY ??= "synthetic-no-network";
const now = new Date("2026-11-24T03:00:00Z");
// The overview as a card shows it: the same sentence without its per-sentence source link.
const ACME_OVERVIEW_TEXT = ACME_OVERVIEW.replace(" ([1](https://news.example/acme-b))", "");

test("a card is read from saved rows: overview, facts with dated signals, pension, history — never old funding fields", async () => {
  const { tables, rpcs } = companyFixture();
  const { admin, calls } = memoryAdmin(tables, rpcs);
  const cards = await renderCompanyCards(admin, [ids.acme, ids.blank, ids.robo, ids.acme], { userId: ids.user, locale: "ko", now });
  const acme = cards.get(ids.acme) ?? "";
  // What the company does and its funding come from the overview's first paragraph; lists leave its links out.
  assert.ok(acme.startsWith(ACME_OVERVIEW_TEXT), acme);
  assert.doesNotMatch(acme, /https:\/\/news\.example/);
  assert.doesNotMatch(acme, new RegExp(ACME_DETAIL));
  for (const fact of [
    "team 120 (12 months +30/−10; came from Toss 3; as of 2026-11-01)",
    "leaders: CEO (KAIST, ex-Toss)",
    "open roles 5 (closest: Backend Engineer)",
    "hiring signals as of 2026-11-10: 2026-11-03",
    "Building an applied AI team in Seoul. (linkedin.com)",
    "staff from the candidate's schools 2, from their past companies 1",
    "51–200 employees, founded 2015",
    "National Pension (Korea): 132 enrolled employees as of 2026-10 (92 in 2025-11; 12 months +55/−12)",
    "This person and the company: Memory [4] 2026-11-02: Wants product-facing backend work",
    "reacted like to Backend Engineer",
  ]) assert.ok(acme.includes(fact), `${fact}\n---\n${acme}`);
  assert.doesNotMatch(acme, /USD 4M|Seed/);
  assert.ok(!calls.some(call => call.name === "company_data"), "the old company_data row is never read");
  // Nothing is researched: no summary lease, no signal check, no web search.
  assert.ok(calls.every(call => call.kind === "from" || /^career_(read_company_datas_v2|company_facts_v1|company_signals_v1)$/.test(call.name)),
    JSON.stringify(calls.map(call => call.name)));
  // A company with only its own description still says what it does; one with nothing saved gets no card.
  assert.equal(cards.get(ids.robo), "Warehouse robotics startup");
  assert.equal(cards.has(ids.blank), false);
  // Each read is one batch for all companies.
  assert.equal(calls.filter(call => call.name === "career_read_company_datas_v2").length, 1);
  assert.equal(calls.filter(call => call.name === "company_workspace").length, 1);
});

test("a part that cannot be read leaves the rest of the card", async () => {
  const { tables, rpcs } = companyFixture({ facts: () => { throw new Error("facts timed out"); } });
  const { admin } = memoryAdmin(tables, rpcs);
  const [card] = (await readCompanyCards(admin, [ids.acme], { userId: ids.user, now })).values();
  assert.equal(card.overview, ACME_OVERVIEW_TEXT);
  assert.deepEqual(card.sources, ["https://news.example/acme-b"]);
  // A reader that may cite the overview gets its sources once, beside it.
  assert.match(formatCompanyCard(card), /^Acme builds payment APIs[^\n]*\nSources: https:\/\/news\.example\/acme-b\n/);
  assert.match(card.pension, /132 enrolled employees/);
  // Signals arrive with the facts read; without team facts the signal line still stands.
  assert.match(card.facts, /hiring signals as of 2026-11-10/);
  assert.doesNotMatch(card.facts, /team 120/);
  assert.match(card.personal, /Wants product-facing backend work/);
});

test("a caller that shows the whole overview leaves the card's overview line out", async () => {
  const { tables, rpcs } = companyFixture();
  const { admin } = memoryAdmin(tables, rpcs);
  const cards = await readCompanyCards(admin, [ids.acme, ids.robo], { userId: ids.user, now });
  const acme = formatCompanyCard(cards.get(ids.acme)!, { savedOverview: false });
  assert.doesNotMatch(acme, /Acme builds payment APIs/);
  assert.match(acme, /team 120/);
  // Without a saved overview the description is all that says what the company does, so it stays.
  assert.equal(formatCompanyCard(cards.get(ids.robo)!, { savedOverview: false }), "Warehouse robotics startup");
  assert.deepEqual(cards.get(ids.acme)!.topics, ["summary", "hiring signal", "국민연금 가입 현황"]);
});

test("National Pension enrollment is one line of the latest count, the first month's and the flow between", () => {
  const months = PENSION_MONTHS.map(([month, members, hires, leaves]) => ({ month, members, hires, leaves }));
  assert.equal(formatNationalPension(months), "National Pension (Korea): 132 enrolled employees as of 2026-10 (92 in 2025-11; 12 months +55/−12)");
  assert.equal(formatNationalPension([{ month: "2026-10", members: 40, hires: null, leaves: null }]),
    "National Pension (Korea): 40 enrolled employees as of 2026-10");
  assert.equal(formatNationalPension([]), "");
});
