import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import {
  OFFICIAL_JOBS_ONESCREEN_ENTRY_DOMAIN,
  OFFICIAL_JOBS_ONESCREEN_ROLLOUT,
  decideOfficialJobsOneScreenScope,
  isOfficialJobsOneScreenSimilarKind,
  parseOfficialJobsOneScreenKind,
  type OfficialJobsOneScreenKind,
} from "@/lib/officialJobs/oneScreen";
import { getOfficialJobPage } from "@/lib/officialJobs/server";
import type { EntrySimilarPlace } from "@/lib/officialJobs/preparedRoles";

/** Sent by the one screen with POST /api/talent/onboarding/start. An older page may also send consent and a note. */
export type OfficialJobsOneScreenEntryInput = {
  slug?: unknown;
  kind?: unknown;
};

export type OfficialJobsOneScreenEntry = {
  kind: OfficialJobsOneScreenKind;
  slug: string;
  companyName: string;
  roleTitle: string;
  roleId: string | null;
};

type Rejection = { ok: false; status: number; code: string; error: string };

/**
 * Whether this posting takes the one screen's sign-up now: it is in the one screen's scope. The kind is the posting's
 * own now, not the one the page was shown with: a Role paused after the page loaded signs up as a paused posting
 * (similar roles) instead of failing.
 */
export async function checkOfficialJobsOneScreenPosting(args: {
  slug: unknown;
  kind: unknown;
}): Promise<{ ok: true; posting: OfficialJobsOneScreenEntry } | Rejection> {
  const slug = typeof args.slug === "string" ? args.slug.trim() : "";
  if (!slug || !parseOfficialJobsOneScreenKind(args.kind)) {
    return { ok: false, status: 400, code: "one_screen_invalid", error: "Invalid one-screen entry" };
  }
  const page = await getOfficialJobPage(slug, { includeClosedRole: OFFICIAL_JOBS_ONESCREEN_ROLLOUT.closedRoleCard });
  const scope = page
    ? decideOfficialJobsOneScreenScope({ roleId: page.job.roleId, linkedRole: page.linkedRole })
    : null;
  if (!page || !scope) {
    return {
      ok: false,
      status: 409,
      code: "one_screen_unavailable",
      error: "This posting no longer takes this request",
    };
  }
  return {
    ok: true,
    posting: {
      kind: scope.kind,
      slug: page.job.slug,
      companyName: page.job.companyName,
      roleTitle: page.job.roleTitle,
      roleId: page.job.roleId,
    },
  };
}

/**
 * The scope check. The card takes no consent and no note since 12/10: nothing goes to a company from it (an older
 * page may still send them; they are ignored).
 */
export async function prepareOfficialJobsOneScreenEntry(args: {
  input: OfficialJobsOneScreenEntryInput;
}): Promise<{ ok: true; entry: OfficialJobsOneScreenEntry } | Rejection> {
  const checked = await checkOfficialJobsOneScreenPosting({
    slug: args.input.slug,
    kind: args.input.kind,
  });
  if (!checked.ok) return checked;
  return { ok: true, entry: checked.posting };
}

/**
 * The person's own entry message in Career, as the screen sends it for them: why they came. It agrees to nothing; an
 * application waits for their approval in Career chat (12/10). On a 1:1 posting they pressed "가입하고 지원하기"; on one
 * with no open Role, "가입하고 공고 보기".
 */
export function buildOfficialJobsOneScreenReceipt(args: {
  entry: OfficialJobsOneScreenEntry;
  /** False when only a LinkedIn address was given. */
  hasResume: boolean;
  locale: "ko" | "en";
}) {
  const { entry } = args;
  const apply = !isOfficialJobsOneScreenSimilarKind(entry.kind);
  if (args.locale === "ko") {
    const posting = [entry.companyName, entry.roleTitle].filter(Boolean).join(" ");
    return apply ? `안녕하세요. ${posting} 공고 보고 지원하려고 왔어요.` : `안녕하세요. ${posting} 공고 보고 왔어요.`;
  }
  const posting = entry.roleTitle && entry.companyName
    ? `the ${entry.roleTitle} posting at ${entry.companyName}`
    : `the ${entry.roleTitle || entry.companyName} posting`;
  return apply ? `Hi. I came from ${posting} and would like to apply.` : `Hi. I came from ${posting}.`;
}

/** Why a posting has no single Role to apply to, as Harper's entry record says it. */
const SIMILAR_REASON: Record<Exclude<OfficialJobsOneScreenKind, "role">, string> = {
  bundle: "which has no single Harper role behind it",
  paused: "whose Harper role is paused and takes no application now",
  closed: "whose Harper role has closed",
};

/**
 * After the entry is admitted and before Harper's first turn runs (the route has already saved what the card saves):
 * records for Harper what the card was, what is in their opportunities, and that nothing went to a company. Since
 * 12/10 the card sends nothing; each application waits for the person's approval in Career chat, which Harper's first
 * message asks for, and Harper then applies through the chat's own paths.
 */
export async function completeOfficialJobsOneScreenEntry(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  entry: OfficialJobsOneScreenEntry;
  /** A 1:1 posting: its Role was saved to their opportunities. */
  roleSaved?: boolean;
  /** A posting with no open Role: the similar roles saved, best first. */
  similar?: readonly EntrySimilarPlace[];
}): Promise<void> {
  await recordOneScreenEntry({ ...args, summary: buildOfficialJobsOneScreenEntryRecord(args) });
}

/** The entry record's summary (exported for its test). */
export function buildOfficialJobsOneScreenEntryRecord(args: {
  entry: OfficialJobsOneScreenEntry;
  roleSaved?: boolean;
  similar?: readonly EntrySimilarPlace[];
}) {
  const { entry } = args;
  const target = [entry.companyName, entry.roleTitle].filter(Boolean).join(" / ");
  if (entry.kind === "role") {
    return args.roleSaved
      ? `Entry from the job page's sign-up card: ${target}. The candidate pressed "sign up and apply" there, and Harper saved this role to their Career opportunities. Nothing has been sent to the company: the application goes only once they approve it in Career chat.`
      : `Entry from the job page's sign-up card: ${target}. The candidate pressed "sign up and apply" there, but the role could not be saved to their opportunities. Nothing has been sent to the company.`;
  }
  const saved = args.similar ?? [];
  const list = saved
    .map((place) => `${place.roleTitle} at ${place.companyName} (${place.harper ? "Harper-connected role" : "public posting"}, role ${place.roleId})`)
    .join("; ");
  return [
    `Entry from the job page's sign-up card on the posting ${target}, ${SIMILAR_REASON[entry.kind]}: the candidate pressed "sign up and see the postings" there.`,
    saved.length
      ? `Harper saved these similar roles to their Career opportunities: ${list}.`
      : "No similar roles were ready to save, so their opportunities hold none from this posting yet.",
    "Nothing has been sent to any company: an application goes only once they approve it in Career chat.",
  ].join(" ");
}

/**
 * finalize_career_entry wrote the entry record ("interest, not consent") in the
 * entry's transaction; it now gets what the card was and that nothing was sent. One row per
 * entry, so reports that count entry records count it once.
 */
async function recordOneScreenEntry(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  entry: OfficialJobsOneScreenEntry;
  summary: string;
}) {
  const record = {
    changed_domains: ["official_job_intent", "onboarding", OFFICIAL_JOBS_ONESCREEN_ENTRY_DOMAIN],
    summary: args.summary,
  };
  const source = `official_jobs_onboarding:${args.entry.slug}`;
  const { data: updated, error: updateError } = await args.admin
    .from("talent_activity_events")
    .update(record)
    .eq("talent_id", args.userId)
    .eq("conversation_id", args.conversationId)
    .eq("event_type", "official_jobs_signup_intent")
    .eq("source", source)
    .select("id");
  if (!updateError && (updated?.length ?? 0) > 0) return;
  if (updateError) {
    console.error("[official-jobs-onescreen] entry record update failed", updateError.message);
  }
  const { error } = await args.admin.from("talent_activity_events").insert({
    talent_id: args.userId,
    conversation_id: args.conversationId,
    event_type: "official_jobs_signup_intent",
    impact_level: "high",
    source,
    ...record,
  });
  if (error) {
    console.error("[official-jobs-onescreen] entry record failed", error.message);
  }
}
