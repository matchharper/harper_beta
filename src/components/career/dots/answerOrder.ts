import type { CareerHistoryOpportunity } from "@/components/career/types";

/** One call publishes its items within seconds of each other, in no order: there Harper's rank says which is better. */
const PUBLISHED_TOGETHER_MS = 60_000;

type Listed = Pick<CareerHistoryOpportunity, "recommendedAt" | "recommendationRank">;

/** Harper connections first, then the newest, and by Harper's rank among those that came together. */
export function inAnswerOrder<Item extends Listed>(items: readonly Item[], isInternal: (item: Item) => boolean): Item[] {
  const at = (item: Item) => Date.parse(item.recommendedAt);
  const newest = [...items].sort((left, right) => Number(isInternal(right)) - Number(isInternal(left)) || at(right) - at(left));
  const batches: Item[][] = [];
  for (const item of newest) {
    const batch = batches.at(-1);
    const last = batch?.at(-1);
    if (batch && last && isInternal(last) === isInternal(item) && at(last) - at(item) <= PUBLISHED_TOGETHER_MS) batch.push(item);
    else batches.push([item]);
  }
  const rank = (item: Item) => item.recommendationRank ?? Number.MAX_SAFE_INTEGER;
  return batches.flatMap((batch) => batch.sort((left, right) => rank(left) - rank(right)));
}
