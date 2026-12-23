/**
 * Fills a person's opportunities page when they ask for it (src/lib/connections/categories.ts): 더보기 on the page, a
 * category they just made, or one Harper made with them in the conversation. One background run does it: it starts from
 * options already scored, searches only when those are not enough, and what it publishes shows on the page. It sends no
 * mail or message, since the person is looking at the page or talking with Harper as it runs.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { CATEGORY_NUMBERS, beginFill, categoryAt, categoriesOf, endFill, itemsSince, type Category } from "@/lib/connections/categories";
import { FOUND_NUMBERS } from "@/lib/connections/found";
import { rankOpenForPerson } from "@/lib/connections/people";
import { connectionStore } from "@/lib/connections/store";
import { openViews } from "@/lib/connections/views";
import type { ConnectionRunPayload, ConnectionStore } from "@/lib/connections/types";
import type { CareerBackgroundRun } from "@/lib/career/background/types";
import { startConnectionRun } from "./connectionWakes";

export type FillReason = "asked_for_more" | "made_on_the_page" | "made_in_conversation";
type StartFill = (admin: TalentAdminClient, args: { id: string; personId: string; payload: ConnectionRunPayload }) => Promise<boolean>;

/** Tests and evaluation runs take the fill instead of starting a run. On globalThis like the wakes' override. */
const OVERRIDE = Symbol.for("harper.connections.fillStart");
const held = globalThis as unknown as Record<symbol, StartFill | null | undefined>;
export function setFillStart(start: StartFill | null) { held[OVERRIDE] = start; }

const start: StartFill = (admin, { id, personId, payload }) =>
  startConnectionRun(admin, { id, personId, payload, dedupeKey: `career-category-fill:${id}`, contactScope: "delegated_work" });

/** What the run is told: which place, whose word it was, and where what it adds is seen. */
export function describeFill(category: Pick<Category, "name" | "title" | "text"> | null, why: FillReason): ConnectionRunPayload {
  const path = category ? `categories/${category.name}.md` : "";
  const summary = !category ? "They pressed the button for more on their opportunities page."
    : why === "asked_for_more" ? `They pressed the button for more in the category "${category.title}" of their opportunities page.`
      : why === "made_on_the_page" ? `They made the category "${category.title}" on their opportunities page just now. This run fills it for the first time.`
        : `You made the category "${category.title}" with them in the conversation just now. This run fills it for the first time.`;
  return {
    kind: "category_fill", side: "category", requestId: "", category: { name: category?.name ?? null }, summary,
    facts: [
      category ? `${path} says:\n# ${category.title}\n${category.text || "(they wrote only the name)"}` : "They were looking at the list of everything, not at one category.",
      why === "made_on_the_page" ? "They wrote it themselves, today. What your files say about this kind of thing is older than that." : "",
      `The page shows what you publish as you publish it${category ? ` with category ${path}` : ""}: up to ${CATEGORY_NUMBERS.addedPerFill} things. When nothing is added, the page itself tells them that there is nothing more to show for now.`,
      "This run is for the page alone: it sends no email or chat message, and your final text stays private as its conclusion.",
    ].filter(Boolean),
    refs: path ? [path] : [],
    ...(why === "made_on_the_page" ? { theirWord: true } : {}),
  };
}

/** Starts a fill of a category, or of the page as a whole. False when one is already running there or none could start. */
export async function startCategoryFill(admin: TalentAdminClient, args: { personId: string; name: string | null; why: FillReason }): Promise<boolean> {
  const { personId } = args;
  const store = await connectionStore(admin);
  const category = args.name === null ? null : await categoryAt(store, personId, args.name);
  const id = crypto.randomUUID();
  const place = { personId, name: category?.name ?? null, runId: id };
  if (!(await beginFill(store, place))) return false;
  const started = await (held[OVERRIDE] ?? start)(admin, { id, personId, payload: describeFill(category, args.why) }).catch(async error => {
    await endFill(store, { ...place, added: null });
    throw error;
  });
  if (!started) await endFill(store, { ...place, added: null });
  return started;
}

const filling = (run: Pick<CareerBackgroundRun, "trigger_payload">): { name: string | null } | null => {
  const connection = run.trigger_payload?.connection as Partial<ConnectionRunPayload> | undefined;
  return connection?.side === "category" && connection.category ? connection.category : null;
};

/** The open requests likeliest to suit them, as their own asking sides wrote them. */
async function openToWeigh(admin: TalentAdminClient, store: ConnectionStore, personId: string, category: Category | undefined): Promise<string> {
  const held = new Set(category?.items.map(item => item.ref));
  const open = (await openViews(admin, store, personId)).filter(request => !held.has(`open/${request.name}.md`));
  const shown = await rankOpenForPerson(admin, store, { personId, open, limit: CATEGORY_NUMBERS.openShown });
  if (!shown.length) return "";
  return [
    "## Requests from other people that are open to anyone",
    "Each is what its asking side wrote for whoever reads it. None is on their page until you put it there (`upsert_opportunities` with its file as target and why it is for them); raising a hand is theirs to do.",
    ...shown.map(request => `- open/${request.name}.md\n${request.body.trim().split("\n").map(line => `  ${line}`.trimEnd()).join("\n")}`),
    open.length > shown.length ? `${open.length - shown.length} more are in open/.` : "",
  ].filter(Boolean).join("\n");
}

/** What a fill starts from; nothing for any other run. */
export async function categoryWorkBundle(admin: TalentAdminClient, run: CareerBackgroundRun): Promise<string[]> {
  const place = filling(run);
  if (!place) return [];
  const personId = run.talent_id;
  const store = await connectionStore(admin);
  const [{ readFillCandidates }, { readCareerReengagementOpportunities }, { findClosedPostings }] = await Promise.all([
    import("@/lib/career/background/categoryCandidates"), import("@/lib/career/reengagementOpportunities"), import("@/lib/career/matching/postingLiveness"),
  ]);
  const { data: setting } = await (admin as any).from("talent_setting").select("blocked_companies").eq("user_id", personId).maybeSingle();
  const category = place.name ? (await categoriesOf(store, personId)).find(item => item.name === place.name) : undefined;
  const { foundToWeigh } = await import("@/lib/career/workspace/adapters/found");
  return Promise.all([
    readFillCandidates({ admin, userId: personId, name: place.name, blockedCompanies: Array.isArray(setting?.blocked_companies) ? setting.blocked_companies : [] },
      { candidates: readCareerReengagementOpportunities, closedPostings: findClosedPostings })
      .catch(() => "Options scored earlier could not be read for this run; the search tools can read current facts."),
    openToWeigh(admin, store, personId, category).catch(() => ""),
    // Work beside a job is rare among indexed postings (recommendation doc 2.23): what the collector found goes beside them.
    foundToWeigh({ admin, userId: personId }, { about: category ? `${category.title}\n${category.text}` : undefined, limit: FOUND_NUMBERS.weighedPerFill }).catch(() => ""),
  ]);
}

/** The run ended: the page stops saying that Harper is looking, and says so when nothing was added. */
export async function finishCategoryFill(admin: TalentAdminClient, run: CareerBackgroundRun): Promise<void> {
  const place = filling(run);
  if (!place) return;
  const store = await connectionStore(admin);
  let added = 0;
  if (place.name) {
    const category = (await categoriesOf(store, run.talent_id)).find(item => item.name === place.name);
    if (!category) return;
    added = itemsSince(category, run.created_at);
  } else {
    const { count, error } = await (admin as any).from("talent_opportunity_recommendation").select("id", { count: "exact", head: true })
      .eq("talent_id", run.talent_id).gte("recommended_at", run.created_at);
    if (error) throw new Error(error.message);
    added = count ?? 0;
  }
  await endFill(store, { personId: run.talent_id, name: place.name, runId: run.id, added });
}
