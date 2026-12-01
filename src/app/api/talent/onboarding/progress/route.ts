import { NextRequest, NextResponse } from "next/server";
import { getRequestUser } from "@/lib/supabaseServer";
import {
  ensureTalentUserRecord,
  getTalentSupabaseAdmin,
  normalizeTalentEngagementTypes,
} from "@/lib/talentOnboarding/server";
import {
  normalizeOnboardingProgressStep,
  saveOnboardingProgress,
} from "@/lib/talentOnboarding/signupProgress";

type Body = {
  step?: unknown;
  engagementTypes?: unknown;
  profileVisibility?: unknown;
};

/**
 * Saves where the person is in the signup form and what they chose so far (Shaun 12/01), so the form opens there again
 * and Harper's mail says where they stopped. Only while the signup is unfinished, and only into the progress record:
 * their settings change when they submit the form, as before. Nothing here finishes the signup or shares the profile.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getRequestUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = (await req.json().catch(() => ({}))) as Body;
    const step = normalizeOnboardingProgressStep(body.step);
    if (!step) return NextResponse.json({ error: "step is required" }, { status: 400 });

    const admin = getTalentSupabaseAdmin();
    await ensureTalentUserRecord({ admin, user });
    const engagementTypes = Array.isArray(body.engagementTypes)
      ? normalizeTalentEngagementTypes(body.engagementTypes.map(String))
      : undefined;
    // The form offers only these two; "don't share" is a setting, not a signup choice.
    const profileVisibility =
      body.profileVisibility === "open_to_matches" || body.profileVisibility === "exceptional_only"
        ? body.profileVisibility
        : undefined;
    const stepSaved = await saveOnboardingProgress({ admin, userId: user.id, step, engagementTypes, profileVisibility });
    return NextResponse.json({ ok: true, step, stepSaved });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save onboarding progress";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
