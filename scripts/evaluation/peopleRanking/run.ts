/**
 * People ranking benchmark (docs/evaluation/people-ranking/README.md): does the order Harper reads people in put the
 * right people near the top? Runs the production ranking (`rankByMeaning`) and variants on the same invented people and
 * requests, with the production embedding model.
 *
 *   OPENAI_API_KEY=... pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/peopleRanking/run.ts
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evaluation/peopleRanking/run.ts --fake    # no network, checks the runner only
 *
 * It writes nothing to any database and reads no member. The variants live here, not in production code.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalConnectionStore } from "@/lib/connections/localStore";
import { profileText, type PersonCard } from "@/lib/connections/people";
import { cosine, rankByMeaning, setPeopleEmbedder, textVectors } from "@/lib/connections/peopleSearch";

type CasePerson = { id: string; headline: string; location: string; bio: string; experience: string[]; education: string[]; openTo: string[]; matching: string };
type CaseRequest = { id: string; query: string; requestText: string; ideal: string[]; acceptable: string[]; avoid: string[]; note: string };
export type Cases = { version: string; people: CasePerson[]; requests: CaseRequest[] };
export type Order = Array<{ id: string; closeness: number }>;
type Variant = (request: CaseRequest) => Promise<Order>;

export const TOP = 5;

const card = (person: CasePerson): PersonCard => ({
  personId: person.id, ref: `p_${person.id}`, name: null, email: null, headline: person.headline, location: person.location, bio: person.bio,
  openTo: person.openTo, experience: person.experience, education: person.education, currentCompanies: [], matching: person.matching,
  visibility: "open", deleted: false,
});

/** Counts character trigrams into 256 numbers: enough to exercise the runner without a network, useless as a ranking. */
const fakeEmbedder = async (texts: string[]) => texts.map(text => {
  const vector = new Array<number>(256).fill(0);
  const lower = text.toLowerCase();
  for (let index = 0; index + 3 <= lower.length; index++) {
    let hash = 0;
    for (const char of lower.slice(index, index + 3)) hash = (hash * 31 + char.codePointAt(0)!) % 256;
    vector[hash] += 1;
  }
  return vector;
});

/** What the ranking is judged by, per request. */
export function score(order: Order, request: Pick<CaseRequest, "ideal" | "acceptable" | "avoid">) {
  const rankOf = (id: string) => order.findIndex(entry => entry.id === id) + 1;
  const top = order.slice(0, TOP).map(entry => entry.id);
  const gain = (id: string) => (request.ideal.includes(id) ? 2 : request.acceptable.includes(id) ? 1 : 0);
  const dcg = (ids: string[]) => ids.reduce((sum, id, index) => sum + (2 ** gain(id) - 1) / Math.log2(index + 2), 0);
  const best = [...request.ideal, ...request.acceptable].slice(0, TOP);
  const firstIdeal = Math.min(...request.ideal.map(rankOf).filter(rank => rank > 0), Infinity);
  return {
    idealInTop: request.ideal.filter(id => top.includes(id)).length / Math.max(1, request.ideal.length),
    reciprocalRank: Number.isFinite(firstIdeal) ? 1 / firstIdeal : 0,
    ndcg: dcg(best) ? dcg(top) / dcg(best) : 0,
    /** People who look right by profile but said they do not want this, and still came up in the top. */
    avoidInTop: request.avoid.filter(id => top.includes(id)).length,
    idealRank: Number.isFinite(firstIdeal) ? firstIdeal : null,
    avoidRanks: request.avoid.map(rankOf),
  };
}

const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
const two = (value: number) => value.toFixed(2);

export async function evaluate(cases: Cases, options: { fake?: boolean } = {}) {
  if (options.fake) setPeopleEmbedder(fakeEmbedder);
  const store = new LocalConnectionStore(mkdtempSync(join(tmpdir(), "people-ranking-")));
  const cards = cases.people.map(card);

  // Each person as two texts: what they have done, and what they said they welcome.
  const can = await textVectors(store, cards.map(person => ({ key: `can:${person.personId}`, text: profileText(person) })));
  const welcomed = cards.filter(person => person.matching.trim());
  const welcome = await textVectors(store, welcomed.map(person => ({ key: `welcome:${person.personId}`, text: person.matching })));
  const asked = async (request: CaseRequest) => {
    const key = `request:${request.id}`;
    return (await textVectors(store, [{ key, text: `${request.query}\n${request.requestText}` }])).get(key)!;
  };

  const variants: Record<string, Variant> = {
    // Production: one vector for the whole card (profile, settings, MATCHING.md), 85% meaning and 15% shared rare words.
    current: async request => (await rankByMeaning(store, cards, { query: request.query, requestText: request.requestText }))
      .ranked.map(({ card: person, closeness }) => ({ id: person.personId, closeness })),
    // What they have done alone: how much does MATCHING.md add or cost?
    profile_only: async request => {
      const target = await asked(request);
      return cards.map(person => ({ id: person.personId, closeness: cosine(target, can.get(`can:${person.personId}`)!) })).sort((a, b) => b.closeness - a.closeness);
    },
    // Both sides have to be near: able to do it, and glad to be asked. Without MATCHING.md only the first is known.
    two_sided: async request => {
      const target = await asked(request);
      return cards.map(person => {
        const able = Math.max(0, cosine(target, can.get(`can:${person.personId}`)!));
        const glad = welcome.has(`welcome:${person.personId}`) ? Math.max(0, cosine(target, welcome.get(`welcome:${person.personId}`)!)) : able;
        return { id: person.personId, closeness: Math.sqrt(able * glad) };
      }).sort((a, b) => b.closeness - a.closeness);
    },
  };

  const results: Record<string, { perRequest: Array<{ id: string } & ReturnType<typeof score>>; summary: Record<string, number> }> = {};
  for (const [name, rank] of Object.entries(variants)) {
    const perRequest = [];
    for (const request of cases.requests) perRequest.push({ id: request.id, ...score(await rank(request), request) });
    results[name] = { perRequest, summary: {
      idealInTop: mean(perRequest.map(row => row.idealInTop)), reciprocalRank: mean(perRequest.map(row => row.reciprocalRank)),
      ndcg: mean(perRequest.map(row => row.ndcg)), avoidInTop: perRequest.reduce((sum, row) => sum + row.avoidInTop, 0),
    } };
  }
  if (options.fake) setPeopleEmbedder(null);
  return results;
}

export function report(cases: Cases, results: Awaited<ReturnType<typeof evaluate>>, how: string): string {
  const avoidable = cases.requests.reduce((sum, request) => sum + request.avoid.length, 0);
  const lines = [
    `# People ranking · ${cases.version} · ${how}`,
    `${cases.people.length} people, ${cases.requests.length} requests. Top ${TOP} is what Harper reads first.`,
    "",
    `| ranking | ideal person in top ${TOP} | mean reciprocal rank | nDCG@${TOP} | "said no" people in top ${TOP} (of ${avoidable}) |`,
    "| --- | --- | --- | --- | --- |",
    ...Object.entries(results).map(([name, { summary }]) => `| ${name} | ${two(summary.idealInTop)} | ${two(summary.reciprocalRank)} | ${two(summary.ndcg)} | ${summary.avoidInTop} |`),
    "",
    "| request | " + Object.keys(results).map(name => `${name}: rank of ideal / of "said no"`).join(" | ") + " |",
    "| --- |" + Object.keys(results).map(() => " --- |").join(""),
    ...cases.requests.map((request, index) => `| ${request.id} | ${Object.values(results).map(({ perRequest }) => `${perRequest[index].idealRank ?? "-"} / ${perRequest[index].avoidRanks.join(", ") || "-"}`).join(" | ")} |`),
  ];
  return lines.join("\n");
}

async function main() {
  const fake = process.argv.includes("--fake");
  if (!fake && !process.env.OPENAI_API_KEY?.startsWith("sk-")) {
    console.error("OPENAI_API_KEY is needed (or --fake to check the runner without a network).");
    process.exit(2);
  }
  const cases = JSON.parse(readFileSync(new URL("../../../docs/evaluation/people-ranking/cases-v1.json", import.meta.url), "utf8")) as Cases;
  const text = report(cases, await evaluate(cases, { fake }), fake ? "fake embedder (runner check only, not a result)" : "text-embedding-3-small, 512 dimensions");
  console.log(text);
  const out = process.argv.indexOf("--out");
  if (out > 0 && process.argv[out + 1]) writeFileSync(process.argv[out + 1], `${text}\n`);
}

if (process.argv[1]?.endsWith("peopleRanking/run.ts")) void main();
