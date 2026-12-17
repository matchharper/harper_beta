import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import {
  ensureTalentUserRecord,
  fetchAllTalentContexts,
  fetchTalentContextsUpdatedAt,
  fetchTalentSetting,
  fetchTalentUserProfile,
  getCareerOnboardingChecklistProgress,
  getTalentSupabaseAdmin,
  normalizeTalentBlockedCompanies,
  normalizeTalentEngagementTypes,
  projectBriefsToLegacyInsights,
  upsertTalentSetting,
  toTalentContextResponse,
} from "@/lib/talentOnboarding/server";
import {
  buildPreferenceActivitySummary,
  compactActivityChanges,
  getPreferenceActivityImpact,
  insertTalentActivityEvent,
  type TalentActivityChange,
} from "@/lib/talentOnboarding/activityEvents";

const getLatestUpdatedAt = (...values: Array<string | null | undefined>) => {
  const timestamps = values
    .map((value) => {
      if (typeof value !== "string") return null;
      const time = Date.parse(value);
      if (Number.isNaN(time)) return null;
      return { time, value };
    })
    .filter(
      (entry): entry is { time: number; value: string } => entry !== null
    );

  if (timestamps.length === 0) return null;

  timestamps.sort((left, right) => right.time - left.time);
  return timestamps[0]?.value ?? null;
};

type Body = {
  engagementTypes?: string[];
  insightContent?: Record<string, unknown> | null;
};

const toResponsePreferences = (
  setting?: {
    engagement_types?: string[] | null;
    is_onboarding_done?: boolean | null;
  } | null
) => ({
  engagementTypes: normalizeTalentEngagementTypes(
    setting?.engagement_types ?? []
  ),
  isOnboardingDone: Boolean(setting?.is_onboarding_done),
});

export async function GET(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = getTalentSupabaseAdmin();
    await ensureTalentUserRecord({ admin, user });

    const [setting, brief, talentContextsUpdatedAt, profile] =
      await Promise.all([
        fetchTalentSetting({ admin, userId: user.id }),
        fetchAllTalentContexts({
          admin,
          collection: "brief",
          userId: user.id,
        }),
        fetchTalentContextsUpdatedAt({ admin, userId: user.id }),
        fetchTalentUserProfile({ admin, userId: user.id }),
      ]);
    const talentInsights = projectBriefsToLegacyInsights(brief);
    const onboardingChecklistProgress = !Boolean(setting?.is_onboarding_done)
      ? await getCareerOnboardingChecklistProgress({
          admin,
          context: profile,
          currentInsightContent: talentInsights,
          userId: user.id,
        })
      : null;

    return NextResponse.json({
      ok: true,
      onboardingChecklistProgress,
      preferences: toResponsePreferences(setting),
      talentInsights,
      talentBrief: brief.map(toTalentContextResponse),
      talentContextsUpdatedAt,
      preferencesUpdatedAt: setting?.updated_at ?? null,
      insightUpdatedAt: talentContextsUpdatedAt,
      updatedAt: getLatestUpdatedAt(
        setting?.updated_at ?? null,
        talentContextsUpdatedAt
      ),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to load preferences";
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
    if (body.insightContent !== undefined) {
      return NextResponse.json(
        { error: "Use /api/talent/contexts for Search Brief and Memory edits" },
        { status: 400 }
      );
    }
    const admin = getTalentSupabaseAdmin();
    await ensureTalentUserRecord({ admin, user });

    const [existingSetting, brief, talentContextsUpdatedAt, profile] =
      await Promise.all([
        fetchTalentSetting({ admin, userId: user.id }),
        fetchAllTalentContexts({
          admin,
          collection: "brief",
          userId: user.id,
        }),
        fetchTalentContextsUpdatedAt({ admin, userId: user.id }),
        fetchTalentUserProfile({ admin, userId: user.id }),
      ]);

    const hasPreferenceUpdate = body.engagementTypes !== undefined;

    const savedSetting = hasPreferenceUpdate
      ? await upsertTalentSetting({
          admin,
          userId: user.id,
          blockedCompanies: normalizeTalentBlockedCompanies(
            existingSetting?.blocked_companies ?? []
          ),
          engagementTypes: normalizeTalentEngagementTypes(
            body.engagementTypes ?? existingSetting?.engagement_types ?? []
          ),
        })
      : existingSetting;

    const preferenceChanges: TalentActivityChange[] = hasPreferenceUpdate
      ? compactActivityChanges([
          {
            field: "engagementTypes",
            from: toResponsePreferences(existingSetting).engagementTypes,
            to: toResponsePreferences(savedSetting).engagementTypes,
          },
        ])
      : [];
    const preferenceSummary = buildPreferenceActivitySummary(preferenceChanges);
    if (preferenceSummary) {
      await insertTalentActivityEvent({
        admin,
        changedDomains: [
          "preferences",
          ...preferenceChanges.map((change) => change.field),
        ],
        eventType: "preferences_changed",
        impactLevel: getPreferenceActivityImpact(preferenceChanges),
        source: "profile_tab",
        summary: preferenceSummary,
        userId: user.id,
      });
    }

    const responseInsights = projectBriefsToLegacyInsights(brief);
    const onboardingChecklistProgress = !Boolean(
      savedSetting?.is_onboarding_done
    )
      ? await getCareerOnboardingChecklistProgress({
          admin,
          context: profile,
          currentInsightContent: responseInsights,
          userId: user.id,
        })
      : null;

    return NextResponse.json({
      ok: true,
      onboardingChecklistProgress,
      opportunityDiscoveryQueued: false,
      opportunityRunId: null,
      preferences: toResponsePreferences(savedSetting),
      talentInsights: responseInsights,
      talentBrief: brief.map(toTalentContextResponse),
      talentContextsUpdatedAt,
      preferencesUpdatedAt: savedSetting?.updated_at ?? null,
      insightUpdatedAt: talentContextsUpdatedAt,
      updatedAt: getLatestUpdatedAt(
        savedSetting?.updated_at ?? null,
        talentContextsUpdatedAt
      ),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to save preferences";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
