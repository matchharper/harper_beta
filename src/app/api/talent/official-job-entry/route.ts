import { randomUUID } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin, toTalentDisplayName, type TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readOnboardingProgress, type OnboardingProgress } from "@/lib/talentOnboarding/signupProgress";
import { getOfficialJobPage } from "@/lib/officialJobs/server";
import {
  OFFICIAL_JOBS_ONESCREEN_ROLLOUT,
  decideOfficialJobsOneScreenScope,
  type OfficialJobsOneScreenKind,
} from "@/lib/officialJobs/oneScreen";
import { saveOfficialJobsEntrySimilar } from "@/lib/officialJobs/entrySimilar.server";

/**
 * A member on a /jobs posting's card (the 12/8 design's B1–B4, with the 12/10 change). GET says whether the signed-in
 * account finished signing up and, for a 1:1 posting, whether they already applied to its Role; for an account that has
 * not finished, what it chose before (kept when the card signs it up). POST returns what the card then sends into
 * Career chat, where Harper asks them to approve; nothing goes to a company here.
 *
 * A Harper-connected Role is not saved here: saving one as the person's pick needs the chat message that asked for it
 * as its source (ensure_requested_internal_role_v1 refuses without it), and the card's request is sent only once Career
 * is open. Harper saves it in that turn (apply_to_internal_role). For a posting with no open Role, the similar public
 * postings are saved to their opportunities here and the Harper-connected ones go into the request with them.
 */

type Page = NonNullable<Awaited<ReturnType<typeof getOfficialJobPage>>>;

/** The posting in the card's scope now; null when it no longer shows a card. */
async function readPosting(slug: string): Promise<{ page: Page; kind: OfficialJobsOneScreenKind } | null> {
  if (!slug) return null;
  const page = await getOfficialJobPage(slug, { includeClosedRole: OFFICIAL_JOBS_ONESCREEN_ROLLOUT.closedRoleCard });
  const scope = page ? decideOfficialJobsOneScreenScope({ roleId: page.job.roleId, linkedRole: page.linkedRole }) : null;
  return page && scope ? { page, kind: scope.kind } : null;
}

/** As the session's statusOnly check (api/talent/session): finished unless the signup form is still theirs to do. */
async function readSignupFinished(admin: TalentAdminClient, userId: string) {
  const [conversationRead, settingRead] = await Promise.all([
    (admin.from("talent_conversations") as any)
      .select("stage, profile_ingestion_status")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    (admin.from("talent_setting") as any).select("is_onboarding_done").eq("user_id", userId).maybeSingle(),
  ]);
  if (conversationRead.error) throw new Error(conversationRead.error.message);
  if (settingRead.error) throw new Error(settingRead.error.message);
  const conversation = conversationRead.data as { stage?: string | null; profile_ingestion_status?: string | null } | null;
  if (!conversation) return false;
  const ingestion = String(conversation.profile_ingestion_status ?? "").trim();
  if (ingestion === "processing" || ingestion === "failed") return false;
  return conversation.stage !== "profile" || Boolean(settingRead.data?.is_onboarding_done);
}

/**
 * An unfinished signup's earlier choices, which the card keeps when it signs them up, as /career/join keeps them: the
 * kinds of work and profile sharing on the signup's progress record (signupProgress.ts), and the name they gave.
 */
type EarlierChoices = Pick<OnboardingProgress, "engagementTypes" | "profileVisibility"> & { name: string | null };

/**
 * The name is the session's statusOnly `name` (talent_users.name), except while it is still the one the account was
 * created with (toTalentDisplayName in ensureTalentUserRecord: the sign-in's name, or for an email code the address's
 * local part), which is no name they gave. Neither read fails the member check.
 */
async function readEarlierChoices(admin: TalentAdminClient, user: User): Promise<EarlierChoices> {
  const [progress, name] = await Promise.all([
    readOnboardingProgress(admin, user.id).catch(() => null),
    readProfileName(admin, user.id).catch(() => null),
  ]);
  const createdWith = String(toTalentDisplayName(user) ?? "").trim();
  return {
    engagementTypes: progress?.engagementTypes ?? [],
    profileVisibility: progress?.profileVisibility ?? null,
    name: name && name !== createdWith ? name : null,
  };
}

async function readProfileName(admin: TalentAdminClient, userId: string) {
  const { data, error } = await admin.from("talent_users").select("name").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.name?.trim() || null;
}

/** When they applied to this Role: an introduction went, or they accepted it (internal "like"). */
async function readApplied(admin: TalentAdminClient, userId: string, roleId: string) {
  const { data, error } = await (admin.from("talent_opportunity_recommendation") as any)
    .select("feedback, feedback_at, updated_at, agent_introduction_root_id")
    .eq("talent_id", userId)
    .eq("role_id", roleId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { feedback?: string | null; feedback_at?: string | null; updated_at?: string | null; agent_introduction_root_id?: string | null } | null;
  if (!row || (!row.agent_introduction_root_id && row.feedback !== "like")) return null;
  return { at: row.feedback_at ?? row.updated_at ?? null };
}

/** The Role's own name and its company's real name: a member is told the company a posting under an alias is for. */
async function readRoleLabel(admin: TalentAdminClient, roleId: string, fallback: string) {
  const { data } = await (admin.from("company_roles") as any)
    .select("name, company:company_workspace(company_name)")
    .eq("role_id", roleId)
    .maybeSingle();
  const company = String((data?.company as { company_name?: string | null } | null)?.company_name ?? "").trim();
  const title = String(data?.name ?? "").trim();
  return [company, title].filter(Boolean).join(" · ") || fallback;
}

export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const admin = getTalentSupabaseAdmin();
    const slug = req.nextUrl.searchParams.get("slug")?.trim() ?? "";
    // The earlier choices are read beside the member check; only an unfinished signup gets them.
    const [member, posting, earlier] = await Promise.all([
      readSignupFinished(admin, user.id),
      readPosting(slug),
      readEarlierChoices(admin, user),
    ]);
    const roleId = posting?.kind === "role" ? posting.page.job.roleId : null;
    const applied = member && roleId ? await readApplied(admin, user.id, roleId) : null;
    return NextResponse.json({ ok: true, member, applied, roleId, earlier: member ? null : earlier });
  } catch (error) {
    console.error("[official-job-entry] status", error);
    return NextResponse.json({ error: "Failed to read the posting's status" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const body = (await req.json().catch(() => ({}))) as { slug?: unknown; locale?: unknown };
    const slug = typeof body.slug === "string" ? body.slug.trim() : "";
    const locale = body.locale === "en" ? "en" : "ko";
    const admin = getTalentSupabaseAdmin();
    const [member, posting] = await Promise.all([readSignupFinished(admin, user.id), readPosting(slug)]);
    if (!member) return NextResponse.json({ code: "not_member", error: "Finish signing up first" }, { status: 409 });
    if (!posting) {
      return NextResponse.json({ code: "one_screen_unavailable", error: "This posting no longer takes this request" }, { status: 409 });
    }
    const { page, kind } = posting;
    if (kind === "role" && page.job.roleId) {
      const roleId = page.job.roleId;
      const applied = await readApplied(admin, user.id, roleId);
      if (applied) return NextResponse.json({ ok: true, kind, roleId, applied, mentions: [] });
      const label = await readRoleLabel(admin, roleId, [page.job.companyName, page.job.roleTitle].filter(Boolean).join(" · "));
      return NextResponse.json({ ok: true, kind, roleId, applied: null, mentions: [{ label, roleId }] });
    }
    const places = await saveOfficialJobsEntrySimilar({
      admin,
      userId: user.id,
      operation: `official_jobs_member:${randomUUID()}`,
      source: { officialJobSlug: page.job.slug, via: "official_jobs_member" },
      harperRoles: "mention",
      slug: page.job.slug,
      postingTitle: page.job.roleTitle,
      locale,
    });
    return NextResponse.json({
      ok: true,
      kind,
      roleId: null,
      applied: null,
      mentions: places.map((place) => ({ label: `${place.companyName} · ${place.roleTitle}`, roleId: place.roleId })),
    });
  } catch (error) {
    console.error("[official-job-entry] save", error);
    return NextResponse.json({ error: "Failed to save the posting" }, { status: 500 });
  }
}
