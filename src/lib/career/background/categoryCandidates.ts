/**
 * The scored options a run starts from when a person's opportunities page is divided into categories
 * (src/lib/connections/categories.ts).
 *
 * Harper's default run stays one run however many categories there are: the number of candidates it starts from is
 * the usual one, shared among the places whose turn it is. Which places those are is counted, not asked of a model.
 * A person without categories starts as everyone does, and these functions answer null.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import {
  CATEGORY_NUMBERS, categoriesOf, categoryPage, categoryStandings, placesToFill, shareOut, takePlaces, type Category,
} from "@/lib/connections/categories";
import { connectionStore, connectionsOn } from "@/lib/connections/store";
import { INITIAL_CANDIDATES, RECENT_POSTINGS_SHOWN, readCareerReengagementOpportunities, type ReengagementCandidateFacts } from "../reengagementOpportunities";
import { SCORED_AT_RUN_START } from "../matching/predictedFit";
import type { findClosedPostings } from "../matching/postingLiveness";
import type { searchRecentPostings } from "./recentPostings";

export type CandidateReaders = {
  candidates: typeof readCareerReengagementOpportunities;
  closedPostings?: typeof findClosedPostings;
  recentPostings?: typeof searchRecentPostings;
};
type Person = { admin: TalentAdminClient; userId: string; blockedCompanies: string[] };

export const DIVIDED_HEADING = "## Candidates for this run, by the place on their opportunities page they are for";
const quoted = (category: Category) => `# ${category.title}${category.text ? `\n${category.text}` : ""}`.split("\n").map(line => `> ${line}`.trimEnd()).join("\n");
const searchesOf = (categories: readonly Category[]) => categories.flatMap(category => category.matchingId ?? []);

/** One default run's candidates, place by place. Null: the page is not divided. */
export async function readDividedCandidates(args: Person & { runId: string; now: Date }, readers: CandidateReaders): Promise<{ text: string; facts: ReengagementCandidateFacts | null } | null> {
  const { admin, userId } = args;
  if (!(await connectionsOn(admin, userId))) return null;
  const store = await connectionStore(admin);
  const categories = await categoriesOf(store, userId);
  if (!categories.length) return null;
  const [page, standings] = await Promise.all([categoryPage(store, userId), categoryStandings(admin, store, userId, categories)]);
  const places = placesToFill({ categories, page, ...standings, runId: args.runId, now: args.now });
  const shares = shareOut(INITIAL_CANDIDATES + RECENT_POSTINGS_SHOWN, places.length);
  const scored = shareOut(SCORED_AT_RUN_START, places.length);
  const found: ReengagementCandidateFacts[] = [];
  const sections = await Promise.all(places.map(async (category, index) => {
    const heading = category
      ? `### categories/${category.name}.md\n${quoted(category)}${category.updatedAt > category.madeAt && category.filledAt && category.updatedAt > category.filledAt ? "\nIts text changed since it was last filled." : ""}`
      : "### What belongs to none of the categories";
    if (category && !category.matchingId)
      return `${heading}\nNothing has been searched for it yet, so there are no candidates here.`;
    // Of a place's share, as many come from the search of recent postings as of the whole: a third.
    const recentLimit = Math.floor(shares[index] / 3);
    const list = await readers.candidates({
      admin, userId, blockedCompanies: args.blockedCompanies, compact: true,
      heading: "Candidates not yet recommended (times: Asia/Seoul):",
      ...(category ? { matchingId: category.matchingId! } : { excludeMatchingIds: searchesOf(categories) }),
      limit: shares[index] - recentLimit, recentLimit,
      onFacts: facts => { found.push(facts); },
      ...(readers.closedPostings ? { findClosed: roles => readers.closedPostings!(admin, roles) } : {}),
      ...(readers.recentPostings ? { recent: matchingId => readers.recentPostings!({ admin, userId, matchingId, backgroundRunId: args.runId,
        part: { name: category?.name ?? "uncategorised", scoreLimit: scored[index] } }) } : {}),
    }).catch(() => "Its saved search results could not be read for this run; whether there are candidates is unknown.");
    return `${heading}\n${list}`;
  }));
  await takePlaces(store, { personId: userId, names: places.map(category => category?.name ?? null), runId: args.runId });
  const waiting = categories.filter(category => !places.includes(category));
  return {
    text: [
      DIVIDED_HEADING,
      [
        `Their page is divided into categories (skill: categories). This run fills ${places.length === 1 ? "one place" : `${places.length} places`}, the one filled longest ago first; it is still one run with one email, and what it publishes is about five in all, wherever the best ones are. No place has to get any.`,
        "What you publish for a category names it in `category`.",
        waiting.length ? `Not this time: ${waiting.map(category => `"${category.title}"`).join(", ")} (its turn is later, or it holds things they have not looked at).` : "",
      ].filter(Boolean).join(" "),
      ...sections,
    ].join("\n\n"),
    facts: found.length ? {
      source: "matching", shown: sum(found, "shown"), remaining: sum(found, "remaining"),
      topFit: found.reduce<number | null>((top, facts) => facts.topFit === null ? top : Math.max(top ?? 0, facts.topFit), null),
      ...(found.some(facts => facts.recentShown !== undefined) ? { recentShown: sum(found, "recentShown") } : {}),
    } : null,
  };
}
const sum = (facts: readonly ReengagementCandidateFacts[], key: "shown" | "remaining" | "recentShown") => facts.reduce((total, item) => total + (item[key] ?? 0), 0);

/** What a fill the person asked for starts from: options already scored and not yet shown. `name` null: the page as a whole. */
export async function readFillCandidates(args: Person & { name: string | null }, readers: CandidateReaders): Promise<string> {
  const { admin, userId } = args;
  const categories = await categoriesOf(await connectionStore(admin), userId);
  const category = args.name ? categories.find(item => item.name === args.name) : undefined;
  const others = searchesOf(categories);
  return readers.candidates({
    admin, userId, blockedCompanies: args.blockedCompanies, compact: true,
    heading: category?.matchingId || !category
      ? "## Candidates not yet recommended (times: Asia/Seoul)"
      // Its own search has not started. What was found for them so far was judged as a move to a new job.
      : "## Candidates from their other search (times: Asia/Seoul)\nNothing has been searched for this category yet. These were found for them before it existed and scored as a move to a new full-time job.",
    ...(category?.matchingId ? { matchingId: category.matchingId } : others.length ? { excludeMatchingIds: others } : {}),
    limit: CATEGORY_NUMBERS.fillCandidates,
    ...(readers.closedPostings ? { findClosed: roles => readers.closedPostings!(admin, roles) } : {}),
  });
}
