import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import {
  DEFAULT_TALENT_PROFILE_VISIBILITY,
  ensureTalentUserRecord,
  fetchTalentSetting,
  getTalentSupabaseAdmin,
  normalizeTalentBlockedCompanies,
  normalizeTalentEngagementTypes,
  sanitizeTalentProfileVisibility,
  upsertTalentSetting,
} from "@/lib/talentOnboarding/server";
import { normalizeCareerPromptLocale } from "@/lib/career/promptLocale";
import {
  buildProfileVisibilityActivity,
  insertTalentActivityEvent,
} from "@/lib/talentOnboarding/activityEvents";
import { resolvePostingAliasCompanies } from "@/lib/officialJobs/companyNameAliases";

type Body = {
  engagementTypes?: string[];
  profileVisibility?: string;
  /**
   * Who set it: "profile_settings" (the person, in settings; the default), "onboarding" (a choice the person made on
   * the sign-up form before, applied at sign-up), "signup_default" (sign-up's own default; the person chose nothing).
   */
  profileVisibilitySource?: string;
  blockedCompanies?: string[];
  preferredLocale?: string | null;
};

const toResponseSettings = (row: {
  engagement_types?: string[] | null;
  profile_visibility?: string | null;
  blocked_companies?: string[] | null;
  preferred_locale?: string | null;
  setting_locale?: string | null;
}) => ({
  engagementTypes: normalizeTalentEngagementTypes(row.engagement_types ?? []),
  profileVisibility: sanitizeTalentProfileVisibility(row.profile_visibility),
  blockedCompanies: normalizeTalentBlockedCompanies(row.blocked_companies),
  preferredLocale: normalizeCareerPromptLocale(
    row.setting_locale ?? row.preferred_locale
  ),
  effectivePreferredLocale: normalizeCareerPromptLocale(row.preferred_locale),
});

/** How the saved list tells names apart (normalizeTalentBlockedCompanies), and how the sharing checks compare them. */
const blockedCompanyKey = (name: string) => name.trim().toLowerCase();

/**
 * A blocked name may be the alias a posting carries outside Harper (LinkedIn, /jobs) rather than the company's name.
 * The checks that decide whether a profile goes to a company compare blocked names with the company's real and
 * published names only, so for each name new in this save the real names of the companies behind postings with
 * exactly that name are saved too, after the names as typed. Names saved before are not looked up again, so a real
 * name the person removed stays removed. The lookup never stops the save: if it fails, the names are saved as typed.
 */
async function withPostingAliasCompanies(args: {
  admin: ReturnType<typeof getTalentSupabaseAdmin>;
  userId: string;
  previous: string[] | null | undefined;
  next: string[];
}) {
  const previousKeys = new Set(
    normalizeTalentBlockedCompanies(args.previous).map(blockedCompanyKey)
  );
  const added = args.next.filter(
    (name) => !previousKeys.has(blockedCompanyKey(name))
  );
  if (added.length === 0) return args.next;
  try {
    const companies = await resolvePostingAliasCompanies(args.admin, added);
    return companies.length === 0
      ? args.next
      : normalizeTalentBlockedCompanies([...args.next, ...companies]);
  } catch (error) {
    console.error(
      "[TalentSettings] Posting alias lookup failed; saved the blocked companies as typed",
      {
        error: error instanceof Error ? error.message : String(error),
        userId: args.userId,
      }
    );
    return args.next;
  }
}

export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = getTalentSupabaseAdmin();
    await ensureTalentUserRecord({ admin, user });

    const row = await fetchTalentSetting({ admin, userId: user.id });
    if (!row) {
      const saved = await upsertTalentSetting({
        admin,
        userId: user.id,
        profileVisibility: DEFAULT_TALENT_PROFILE_VISIBILITY,
        blockedCompanies: [],
        preferredLocale: normalizeCareerPromptLocale(
          req.cookies.get("NEXT_LOCALE")?.value
        ),
      });
      return NextResponse.json({
        ok: true,
        settings: toResponseSettings(saved),
        updatedAt: saved.updated_at ?? null,
      });
    }

    return NextResponse.json({
      ok: true,
      settings: toResponseSettings(row),
      updatedAt: row.updated_at ?? null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load settings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as Body;

    const admin = getTalentSupabaseAdmin();
    await ensureTalentUserRecord({ admin, user });

    const existing = await fetchTalentSetting({ admin, userId: user.id });
    const previousProfileVisibility = sanitizeTalentProfileVisibility(
      existing?.profile_visibility ?? DEFAULT_TALENT_PROFILE_VISIBILITY
    );

    const profileVisibility = sanitizeTalentProfileVisibility(
      body.profileVisibility ??
        existing?.profile_visibility ??
        DEFAULT_TALENT_PROFILE_VISIBILITY
    );
    const blockedCompanies = await withPostingAliasCompanies({
      admin,
      userId: user.id,
      previous: existing?.blocked_companies,
      next: normalizeTalentBlockedCompanies(
        body.blockedCompanies ?? existing?.blocked_companies ?? []
      ),
    });
    const engagementTypes = normalizeTalentEngagementTypes(
      body.engagementTypes ?? existing?.engagement_types ?? []
    );
    const saved = await upsertTalentSetting({
      admin,
      userId: user.id,
      profileVisibility,
      blockedCompanies,
      engagementTypes,
      ...(body.preferredLocale === undefined
        ? {}
        : { settingLocale: normalizeCareerPromptLocale(body.preferredLocale) }),
    });
    const savedProfileVisibility = sanitizeTalentProfileVisibility(
      saved.profile_visibility
    );
    if (
      body.profileVisibility !== undefined &&
      previousProfileVisibility !== savedProfileVisibility
    ) {
      // A default sign-up set reads as such, not as the person's change (12/10).
      const activity = buildProfileVisibilityActivity({
        requestedSource: body.profileVisibilitySource,
        from: previousProfileVisibility,
        to: savedProfileVisibility,
      });
      await insertTalentActivityEvent({
        admin,
        changedDomains: ["preferences", "profile_visibility"],
        eventType: "profile_visibility_changed",
        impactLevel: "medium",
        source: activity.source,
        summary: activity.summary,
        userId: user.id,
      });
    }

    return NextResponse.json({
      ok: true,
      settings: toResponseSettings(saved),
      updatedAt: saved.updated_at ?? null,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save settings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
