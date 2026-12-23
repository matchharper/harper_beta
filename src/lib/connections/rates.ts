/**
 * How asks have gone on Harper so far. One request cannot tell Harper how often people answer, and how many to ask
 * for one seat depends on it, so the ledger says it: from asks old enough to have been answered or left.
 */
import { pairKey } from "./state";
import type { ConnectionStore } from "./types";

const DAY_MS = 86_400_000;
/** An ask this old has had its chance: most answers to a first message come within five days. */
const SETTLED_DAYS = 7;
/** Fewer settled asks than this say nothing about the next one. */
export const RATES_FROM = 20;

export type AskRates = {
  /** Asks older than SETTLED_DAYS. */
  settled: number;
  yes: number;
  notNow: number;
  silent: number;
  /** Days within which half of the answers came, when there were any. */
  halfWithinDays: number | null;
};

export async function askRates(store: ConnectionStore, now: Date = new Date()): Promise<AskRates | null> {
  const facts = await store.facts({ kinds: ["asked", "answered"] });
  // The first answer counts: a yes taken back later was still a yes to the ask.
  const answers = new Map<string, { at: number; yes: boolean }>();
  for (const fact of facts) {
    if (fact.kind !== "answered" || !fact.requestId || !fact.personId) continue;
    const key = pairKey(fact.requestId, fact.personId);
    if (!answers.has(key)) answers.set(key, { at: Date.parse(fact.at), yes: fact.info.answer === "yes" });
  }
  const rates: AskRates = { settled: 0, yes: 0, notNow: 0, silent: 0, halfWithinDays: null };
  const took: number[] = [];
  for (const fact of facts) {
    if (fact.kind !== "asked" || !fact.requestId || !fact.personId) continue;
    const askedAt = Date.parse(fact.at);
    if (now.getTime() - askedAt < SETTLED_DAYS * DAY_MS) continue;
    rates.settled += 1;
    const answer = answers.get(pairKey(fact.requestId, fact.personId));
    if (!answer) rates.silent += 1;
    else {
      if (answer.yes) rates.yes += 1;
      else rates.notNow += 1;
      took.push((answer.at - askedAt) / DAY_MS);
    }
  }
  if (rates.settled < RATES_FROM) return null;
  took.sort((a, b) => a - b);
  if (took.length) rates.halfWithinDays = Math.max(1, Math.ceil(took[Math.floor((took.length - 1) / 2)]));
  return rates;
}

/** The same, as one line for the run that decides how many to ask. */
export function ratesLine(rates: AskRates | null): string {
  if (!rates) return "Too few asks on Harper are old enough to say how often people answer one.";
  const share = (count: number) => `${Math.round((count / rates.settled) * 100)}%`;
  const half = rates.halfWithinDays;
  return `Of the ${rates.settled} asks on Harper more than a week old, ${share(rates.yes)} got a yes, ${share(rates.notNow)} a not now and ${share(rates.silent)} no answer${half ? `; half of the answers came within ${half} ${half === 1 ? "day" : "days"}` : ""}.`;
}
