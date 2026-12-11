import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import { parseOfficialJobSignupLandingSlug } from "@/lib/career/postOnboardingContext";

const normalizeText = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

const hasResumeLink = (value: unknown) =>
  Array.isArray(value) &&
  value.some((entry) => normalizeText(entry).length > 0);

/**
 * Their first signup came from /jobs (the landing source official_jobs, or a /jobs posting page; the Harper email
 * page /jobs/invite is not /jobs), and the posting it came from when its page was the landing. Read from their first
 * signup log, so it holds when they come back without the posting in the address.
 */
async function readJobsSignup(
  admin: ReturnType<typeof getTalentSupabaseAdmin>,
  userId: string
): Promise<{ fromJobs: boolean; slug: string | null }> {
  const { data, error } = await admin
    .from("logs")
    .select("meta_data")
    .eq("type", "career_signup_completed")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.warn("[onboarding/status] first signup not read", error.message);
    return { fromJobs: false, slug: null };
  }
  const meta = (data?.meta_data ?? null) as Record<string, unknown> | null;
  const source = normalizeText(meta?.landingSource);
  const path = normalizeText(meta?.landingPath);
  const slug = parseOfficialJobSignupLandingSlug(path) || null;
  return {
    fromJobs: source === "official_jobs" || Boolean(slug) || (path.startsWith("/jobs/") && !path.startsWith("/jobs/invite")),
    slug,
  };
}

export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = getTalentSupabaseAdmin();
    const [profileResult, conversationResult, settingResult, documentResult] =
      await Promise.all([
        admin
          .from("talent_users")
          .select(
            "resume_file_name, resume_storage_path, resume_text, resume_links"
          )
          .eq("user_id", user.id)
          .maybeSingle(),
        admin
          .from("talent_conversations")
          .select("stage")
          .eq("user_id", user.id)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin
          .from("talent_setting")
          .select("is_onboarding_done")
          .eq("user_id", user.id)
          .maybeSingle(),
        admin
          .from("talent_documents")
          .select("id", { count: "exact", head: true })
          .eq("talent_id", user.id)
          .eq("is_deleted", false),
      ]);

    const { data: profile, error } = profileResult;

    if (error) {
      return NextResponse.json(
        { error: error.message ?? "Failed to load onboarding status" },
        { status: 500 }
      );
    }
    if (conversationResult.error) {
      return NextResponse.json(
        {
          error:
            conversationResult.error.message ??
            "Failed to load onboarding conversation status",
        },
        { status: 500 }
      );
    }
    if (settingResult.error) {
      return NextResponse.json(
        {
          error:
            settingResult.error.message ??
            "Failed to load onboarding setting status",
        },
        { status: 500 }
      );
    }
    if (documentResult.error) {
      return NextResponse.json(
        {
          error:
            documentResult.error.message ??
            "Failed to load onboarding documents",
        },
        { status: 500 }
      );
    }

    const hasFirstSubmission = Boolean(
      (documentResult.count ?? 0) > 0 ||
      normalizeText(profile?.resume_file_name) ||
      normalizeText(profile?.resume_storage_path) ||
      normalizeText(profile?.resume_text) ||
      hasResumeLink(profile?.resume_links)
    );
    const conversationStage = normalizeText(conversationResult.data?.stage);
    const isOnboardingDone = Boolean(settingResult.data?.is_onboarding_done);
    // Someone who left signup finishes it first, even after Harper emailed them.
    const needsOnboarding = !isOnboardingDone &&
      (!conversationStage || conversationStage === "profile");
    // Someone who signed up from /jobs finishes on the /jobs side, not /career/join (Shaun 12/10), also when they
    // come back without the posting in the address. Read only for someone who still has signup to finish.
    const jobsSignup = needsOnboarding
      ? await readJobsSignup(admin, user.id)
      : { fromJobs: false, slug: null };

    return NextResponse.json({
      ok: true,
      conversationStage: conversationStage || null,
      hasFirstSubmission,
      isOnboardingDone,
      needsOnboarding,
      signedUpFromJobs: jobsSignup.fromJobs,
      signupJobSlug: jobsSignup.slug,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to load onboarding status";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
