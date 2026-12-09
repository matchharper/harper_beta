import { EXPLORE_HOME_COUNT, type ExploreCard, type ExplorePick, type ExploreState } from "./types";

export type ExploreShownCard = ExploreCard & { personalized?: boolean };

/** The calendar day of an instant in Seoul, where the daily pick and the daily view record turn over. */
export const exploreDay = (at: Date | string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(typeof at === "string" ? new Date(at) : at);

/**
 * The 추천 order: the latest daily pick, then the 추천 cards by rank (the order before the first pick), without hidden or
 * started cards. A pick's title and request carry the person's own names when the card is 맞춤.
 */
export function exploreRecommendedCards(state: Pick<ExploreState, "cards" | "picks" | "hidden" | "started">): ExploreShownCard[] {
  const skip = new Set([...state.hidden, ...state.started]);
  const byId = new Map(state.cards.map(card => [card.id, card]));
  const featured = state.cards.filter(card => card.featuredRank != null)
    .sort((a, b) => (a.featuredRank ?? 0) - (b.featuredRank ?? 0)).map(card => ({ id: card.id }) as ExplorePick);
  const seen = new Set<string>();
  const shown: ExploreShownCard[] = [];
  for (const pick of [...(state.picks ?? []), ...featured]) {
    const card = byId.get(pick.id);
    if (!card || skip.has(card.id) || seen.has(card.id)) continue;
    seen.add(card.id);
    shown.push({
      ...card,
      ...(pick.title ? { title: pick.title } : {}),
      ...(pick.request && card.action === "message" ? { request: pick.request } : {}),
      ...(pick.title || pick.request ? { personalized: true } : {}),
    });
  }
  return shown;
}

/** The home's three. */
export function exploreHomeCards(state: Pick<ExploreState, "cards" | "picks" | "hidden" | "started">): ExploreShownCard[] {
  return exploreRecommendedCards(state).slice(0, EXPLORE_HOME_COUNT);
}
