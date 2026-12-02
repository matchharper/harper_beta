import assert from "node:assert/strict";
import test from "node:test";
import { chooseCompanyHeadcount } from "@/lib/career/companyProfileTypes";
import { formatCompanyCard, readCompanyCards, renderCompanyCards } from "./card";
import { formatHeadcount, formatPay } from "./standing";
import { ACME_DETAIL, ACME_OVERVIEW, PENSION_MONTHS, companyFixture, ids, memoryAdmin } from "./card.testSupport";

// The facts reader's module builds a model client on load; nothing here calls a model.
process.env.OPENAI_API_KEY ??= "synthetic-no-network";
const now = new Date("2026-11-24T03:00:00Z");
// The overview as a card shows it: the same sentence without its per-sentence source link.
const ACME_OVERVIEW_TEXT = ACME_OVERVIEW.replace(" ([1](https://news.example/acme-b))", "");

test("a card is read from saved rows: overview, facts, dated signals, standing, history", async () => {
  const { tables, rpcs } = companyFixture();
  const { admin, calls } = memoryAdmin(tables, rpcs);
  const cards = await renderCompanyCards(admin, [ids.acme, ids.blank, ids.robo, ids.acme], { userId: ids.user, locale: "ko", now });
  const acme = cards.get(ids.acme) ?? "";
  // What the company does and its funding come from the overview's first paragraph; lists leave its links out.
  assert.ok(acme.startsWith(ACME_OVERVIEW_TEXT), acme);
  assert.doesNotMatch(acme, /https:\/\/news\.example/);
  assert.doesNotMatch(acme, new RegExp(ACME_DETAIL));
  for (const fact of [
    // The headcount is the standing line's; the partial profile copy only adds where people came from.
    "recent joiners on record came from Toss 3",
    "founders, CEO or CTO on record: CEO (KAIST, previously Toss)",
    "open roles 5 (closest: Backend Engineer)",
    "hiring signals as of 2026-11-10: 2026-11-03",
    "Building an applied AI team in Seoul. (linkedin.com)",
    "founded 2015 (11 years ago), Seoul",
    // Standing: one headcount (the monthly records cover the company, so not LinkedIn's 140), the average pay
    // from the month's bill, and researched funding.
    "headcount 132 as of 2026-10 (92 in 2025-11; 51 joined, 11 left since) · average monthly pay KRW 3.27M (2026-10, each person counted up to KRW 6.59M) · Funding (researched 2026-10): latest stage Series B; USD 24M raised in total; investors Altos Ventures, Kakao Ventures",
    "This person and the company: Memory [4] 2026-11-02: Wants product-facing backend work",
    "reacted like to Backend Engineer",
  ]) assert.ok(acme.includes(fact), `${fact}\n---\n${acme}`);
  // Hiring signals are a line of their own; counts of people from this person's schools and companies are not read.
  assert.match(acme, /\nhiring signals as of 2026-11-10/);
  assert.doesNotMatch(acme, /candidate's schools|past companies/);
  assert.equal(calls.find(call => call.name === "career_company_facts_v1")?.args.p_talent, null);
  // One headcount, named as a fact rather than by the records behind it.
  assert.doesNotMatch(acme, /National Pension|enrolled|LinkedIn lists|140|51–200|employees/);
  // A low-confidence funding row is not a fact.
  assert.doesNotMatch(cards.get(ids.robo) ?? "", /USD 4M|Seed/);
  // Nothing is researched: no summary lease, no signal check, no web search.
  assert.ok(calls.every(call => call.kind === "from"
    || /^(career_(read_company_datas_v2|company_facts_v1|company_signals_v1)|set_timeout_and_execute_raw_sql)$/.test(call.name)),
    JSON.stringify(calls.map(call => call.name)));
  // A company with only its own description still says what it does; one with nothing saved gets no card.
  assert.equal(cards.get(ids.robo), "Warehouse robotics startup");
  assert.equal(cards.has(ids.blank), false);
  // Each read is one batch for all companies.
  assert.equal(calls.filter(call => call.name === "career_read_company_datas_v2").length, 1);
  assert.equal(calls.filter(call => call.name === "company_workspace").length, 1);
});

test("standing is read with the other parts, without waiting for the slower facts", async () => {
  const log: string[] = [];
  const { tables, rpcs } = companyFixture();
  const { admin } = memoryAdmin(tables, rpcs);
  const rpc = (admin as any).rpc.bind(admin), from = (admin as any).from.bind(admin);
  (admin as any).rpc = (name: string, args: unknown) => {
    if (name !== "career_company_facts_v1") return rpc(name, args);
    return new Promise(done => setTimeout(done, 40)).then(() => { log.push("facts answered"); return rpc(name, args); });
  };
  (admin as any).from = (table: string) => { log.push(`read ${table}`); return from(table); };
  await readCompanyCards(admin, [ids.acme], { userId: ids.user, now });
  assert.ok(log.indexOf("read company_data") !== -1 && log.indexOf("read company_data") < log.indexOf("facts answered"), log.join(", "));
});

test("a part that cannot be read leaves the rest of the card", async () => {
  const { tables, rpcs } = companyFixture({ facts: () => { throw new Error("facts timed out"); } });
  const { admin } = memoryAdmin(tables, rpcs);
  const [card] = (await readCompanyCards(admin, [ids.acme], { userId: ids.user, now })).values();
  assert.equal(card.overview, ACME_OVERVIEW_TEXT);
  assert.deepEqual(card.sources, ["https://news.example/acme-b"]);
  // A reader that may cite the overview gets its sources once, beside it.
  assert.match(formatCompanyCard(card), /^Acme builds payment APIs[^\n]*\nSources: https:\/\/news\.example\/acme-b\n/);
  assert.match(card.standing, /^headcount 132 as of 2026-10/);
  // Signals are read apart from the facts, so they stand without them.
  assert.match(card.signals ?? "", /^hiring signals as of 2026-11-10/);
  assert.equal(card.facts, "");
  assert.match(card.personal, /Wants product-facing backend work/);
});

test("a caller that shows the whole overview leaves the card's overview line out", async () => {
  const { tables, rpcs } = companyFixture();
  const { admin } = memoryAdmin(tables, rpcs);
  const cards = await readCompanyCards(admin, [ids.acme, ids.robo], { userId: ids.user, now });
  const acme = formatCompanyCard(cards.get(ids.acme)!, { savedOverview: false });
  assert.doesNotMatch(acme, /Acme builds payment APIs/);
  assert.match(acme, /recent joiners on record came from/);
  // Without a saved overview the description is all that says what the company does, so it stays.
  assert.equal(formatCompanyCard(cards.get(ids.robo)!, { savedOverview: false }), "Warehouse robotics startup");
  assert.deepEqual(cards.get(ids.acme)!.topics, ["summary", "hiring signal", "국민연금 가입 현황"]);
});

test("one headcount: monthly records that cover the company, else its LinkedIn count, else its size range", () => {
  const months = PENSION_MONTHS.map(([month, members, hires, leaves]) => ({ month, members, hires, leaves }));
  assert.equal(formatHeadcount(chooseCompanyHeadcount({ months, linkedin: 140, range: { start: 51, end: 200 } }) ?? undefined),
    "headcount 132 as of 2026-10 (92 in 2025-11; 51 joined, 11 left since)");
  // A Korean office far smaller than the company is not its headcount; the company's own count is.
  assert.equal(formatHeadcount(chooseCompanyHeadcount({ months, linkedin: 11_191 }) ?? undefined), "headcount 11,191");
  // Too few months to read a change from: the LinkedIn count stands, then the size range.
  const short = [{ month: "2026-10", members: 40, hires: null, leaves: null }];
  assert.equal(formatHeadcount(chooseCompanyHeadcount({ months: short, linkedin: 52 }) ?? undefined), "headcount 52");
  assert.equal(formatHeadcount(chooseCompanyHeadcount({ months: [], range: { start: 51, end: 200 } }) ?? undefined), "headcount 51–200");
  assert.equal(chooseCompanyHeadcount({ months: [] }), null);
  assert.equal(formatPay({ month: "2026-10", average: 7_000_000, ceiling: 6_590_000, koreanOffice: true }),
    "average monthly pay of its Korean office KRW 6.59M (2026-10, each person counted up to KRW 6.59M)");
});
