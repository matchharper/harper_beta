import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readPreparedForPosting } from "@/lib/career/postOnboardingContext";
import { saveOfficialJobRole } from "./entryRole.server";
import { PREPARED_PUBLIC_POSTINGS, pickEntrySimilarPlaces, type EntrySimilarPlace } from "./preparedRoles";

/**
 * A card sign-up on a posting with no open Harper Role (a multi-company posting, or a paused or closed Role's) saves
 * the similar roles prepared for it to the person's Career opportunities (12/8 design, the work doc's '공고 카드 시안'
 * tab): the Harper-connected ones first, then public postings Harper can apply to, three in all. Saving shares nothing;
 * Harper's first message asks which to apply to, and each goes only once the person approves it (12/10).
 */

/**
 * The similar roles a card sign-up on this posting would save now; empty when none is prepared. It picks from the whole
 * prepared list: the ten Harper's prompt shows can be mostly postings on job boards Harper cannot apply to.
 */
export async function readOfficialJobSimilarPlaces(
  admin: TalentAdminClient,
  officialJobId: string,
  exclude?: ReadonlySet<string>
) {
  const prepared = await readPreparedForPosting({ admin, publicLimit: PREPARED_PUBLIC_POSTINGS }, officialJobId);
  return pickEntrySimilarPlaces(prepared, undefined, exclude);
}

/**
 * The roles this person turned down or hid before: saving one again would bring it back to their new opportunities
 * (adding a role clears its archive whatever its feedback), so the card picks around them. Empty for a new account.
 */
async function rolesTheyLeft(admin: TalentAdminClient, userId: string): Promise<Set<string>> {
  const { data, error } = await (admin.from("talent_opportunity_recommendation") as any)
    .select("role_id, feedback, saved_stage")
    .eq("talent_id", userId)
    .or("feedback.eq.dislike,saved_stage.eq.hidden");
  if (error) {
    console.error("[official-jobs-entry] roles they left", error.message);
    return new Set();
  }
  return new Set(((data ?? []) as Array<{ role_id: string | null }>).map((row) => String(row.role_id ?? "")).filter(Boolean));
}

/** The line kept with a saved public posting until Harper writes its own: what it is close to. */
function similarExplanation(postingTitle: string, locale: "ko" | "en") {
  const title = postingTitle.trim();
  if (locale === "en") return title ? `Close to the ${title} posting you looked at.` : "Close to the posting you looked at.";
  return title ? `보신 ${title} 공고와 비슷한 자리예요.` : "보신 공고와 비슷한 자리예요.";
}

export type EntrySimilarSaved = EntrySimilarPlace & {
  /** False for a Harper-connected Role left for Harper to save when the person picks it (a member's card). */
  saved: boolean;
};

/**
 * Saves the posting's similar roles for the person and returns them, best first, each marked saved or not. A
 * Harper-connected Role is saved as the person's own pick from the posting (ensure_requested_internal_role_v1, as the
 * posting's own Role is for a 1:1 posting), which needs the sign-up's chat message as its source; a member's card has
 * none, so there it is left unsaved and named in the chat request, and Harper saves it when they pick it
 * (apply_to_internal_role). Nothing goes to a company. A public posting is published to their opportunities, one at a
 * time, so one that cannot be saved (its company was blocked, it closed) leaves the others.
 */
export async function saveOfficialJobsEntrySimilar(args: {
  admin: TalentAdminClient;
  userId: string;
  /** Idempotency key of this save; each role adds its own id to it. */
  operation: string;
  /** The sign-up's request (conversationId, userMessageId), kept with a Harper-connected Role's recommendation. */
  source: Record<string, unknown>;
  /** "mention": a member's card, with no chat message yet: Harper-connected Roles are returned unsaved. */
  harperRoles?: "save" | "mention";
  slug: string;
  postingTitle: string;
  locale: "ko" | "en";
}): Promise<EntrySimilarSaved[]> {
  const { admin } = args;
  const { data: job, error: jobError } = await (admin.from("official_jobs") as any)
    .select("id")
    .eq("slug", args.slug)
    .maybeSingle();
  if (jobError || !job?.id) {
    if (jobError) console.error("[official-jobs-entry] posting for similar roles", jobError.message);
    return [];
  }
  const places = await readOfficialJobSimilarPlaces(admin, String(job.id), await rolesTheyLeft(admin, args.userId));
  if (!places.length) return [];
  // One after another: they write the same person's opportunity list.
  const saved: EntrySimilarSaved[] = [];
  for (const [index, place] of places.entries()) {
    if (place.harper && args.harperRoles === "mention") {
      saved.push({ ...place, saved: false });
      continue;
    }
    try {
      if (place.harper) {
        await saveOfficialJobRole({
          admin,
          userId: args.userId,
          roleId: place.roleId,
          operation: `${args.operation}:${place.roleId}`,
          source: args.source,
        });
      } else {
        const { upsertOpportunities } = await import("@/lib/career/matching/store");
        await upsertOpportunities({
          admin,
          userId: args.userId,
          operationId: `${args.operation}:${place.roleId}`,
          action: "add",
          items: [{ roleId: place.roleId, explanation: similarExplanation(args.postingTitle, args.locale), rank: index + 1 }],
          describePublished: false,
        });
      }
      saved.push({ ...place, saved: true });
    } catch (error) {
      console.error("[official-jobs-entry] saving a similar role failed", {
        roleId: place.roleId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return saved;
}
