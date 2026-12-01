/**
 * Where someone is in the signup form (Shaun 12/01). The form keeps the step they reached and the choices they made in
 * talent_setting.onboarding_progress (migration 20261201130000) as they move on, so it opens there again and Harper's
 * contact with someone who left it says where they stopped. Those choices stay in the progress record: their settings
 * change only when they submit the form, as before.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { hasRecommendableMaterial, readRecommendableMaterialFor, type RecommendableMaterial } from "./recommendableMaterial";

/** The form's steps as the person reaches them; profile_manual is the screen asking for a few lines about their work. */
export const ONBOARDING_PROGRESS_STEPS = ["basic", "engagement", "visibility", "profile", "profile_manual"] as const;
export type OnboardingProgressStep = (typeof ONBOARDING_PROGRESS_STEPS)[number];

export function normalizeOnboardingProgressStep(value: unknown): OnboardingProgressStep | null {
  const step = String(value ?? "").trim();
  return (ONBOARDING_PROGRESS_STEPS as readonly string[]).includes(step) ? (step as OnboardingProgressStep) : null;
}

export type OnboardingProgress = {
  step: OnboardingProgressStep | null;
  engagementTypes: string[];
  profileVisibility: "open_to_matches" | "exceptional_only" | null;
};

export function parseOnboardingProgress(value: unknown): OnboardingProgress {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const visibility = raw.profileVisibility;
  return {
    step: normalizeOnboardingProgressStep(raw.step),
    engagementTypes: Array.isArray(raw.engagementTypes) ? raw.engagementTypes.map(String).filter(Boolean) : [],
    profileVisibility: visibility === "open_to_matches" || visibility === "exceptional_only" ? visibility : null,
  };
}

/**
 * Saves the step and the form's current choices, only while the signup is unfinished (an update guarded by
 * is_onboarding_done). The form sends its whole state each time, so nothing is merged. False before the migration,
 * when the column is missing: the form then simply starts over.
 */
export async function saveOnboardingProgress(args: {
  admin: TalentAdminClient;
  userId: string;
  step: OnboardingProgressStep;
  engagementTypes?: string[];
  profileVisibility?: "open_to_matches" | "exceptional_only";
}) {
  const progress = {
    step: args.step,
    engagementTypes: args.engagementTypes ?? [],
    profileVisibility: args.profileVisibility ?? null,
  };
  const { error } = await (args.admin as any).from("talent_setting")
    .update({ onboarding_progress: progress })
    .eq("user_id", args.userId).eq("is_onboarding_done", false);
  if (!error) return true;
  console.warn("[signup-progress] progress not saved", { userId: args.userId, error: error.message });
  return false;
}

export async function readOnboardingProgress(admin: TalentAdminClient, userId: string): Promise<OnboardingProgress | null> {
  // select * so the read works before the column exists.
  const { data, error } = await (admin as any).from("talent_setting").select("*").eq("user_id", userId).maybeSingle();
  if (error || !data || data.is_onboarding_done) return null;
  return parseOnboardingProgress(data.onboarding_progress);
}

/**
 * An unfinished signup, by the rule the Career redirect uses: not marked done, no signup receipt, and their latest
 * conversation still at the signup form (or none yet). About 1,600 older accounts are not marked done but submitted a
 * profile long ago and use Career (checked 2026-12-01); they are not unfinished signups.
 */
export async function isSignupUnfinished(admin: TalentAdminClient, userId: string) {
  const db = admin as any;
  const [{ data: setting, error: settingError }, { data: receipt, error: receiptError }, { data: latest, error: latestError }] =
    await Promise.all([
      db.from("talent_setting").select("is_onboarding_done").eq("user_id", userId).maybeSingle(),
      db.from("talent_messages").select("id").eq("user_id", userId).eq("role", "user").eq("message_type", "profile_submit")
        .limit(1).maybeSingle(),
      db.from("talent_conversations").select("stage").eq("user_id", userId).order("updated_at", { ascending: false })
        .limit(1).maybeSingle(),
    ]);
  if (settingError) throw new Error(settingError.message);
  if (receiptError) throw new Error(receiptError.message);
  if (latestError) throw new Error(latestError.message);
  return setting?.is_onboarding_done !== true && !receipt && (!latest?.stage || latest.stage === "profile");
}

const STOPPED_AT: Record<OnboardingProgressStep, string> = {
  basic: "They made an account and stopped at the first step of the signup form (name and email).",
  engagement: "They entered their name and stopped at the step choosing the kinds of work they are open to.",
  visibility: "They chose the kinds of work they are open to and stopped at the step choosing when Harper may share their profile with companies.",
  profile: "They went through the choices and stopped at the last step, adding a LinkedIn profile or a resume.",
  profile_manual: "At the last step they went on without a LinkedIn profile or a resume, and stopped at the screen asking them to describe their work in a line or two.",
};

const VISIBILITY: Record<string, string> = {
  open_to_matches: "Harper may share their profile first when an opportunity fits well",
  exceptional_only: "they check each opportunity before their profile is shared",
};

/** Model-facing facts about an unfinished signup. Choices are named only once the person passed that step. */
export function formatUnfinishedSignupFacts(args: {
  progress: OnboardingProgress | null;
  material: RecommendableMaterial;
  formUrl: string;
}) {
  const step = args.progress?.step ?? null;
  const passed = (target: OnboardingProgressStep) =>
    step !== null && ONBOARDING_PROGRESS_STEPS.indexOf(step) > ONBOARDING_PROGRESS_STEPS.indexOf(target);
  const material = [
    args.material.resume ? "a resume Harper read" : "",
    args.material.description ? "a description of their work (a headline, an introduction or experience)" : "",
  ].filter(Boolean);
  const unread = args.material.links.length ? ` Links on their profile that Harper has not read: ${args.material.links.join(", ")}.` : "";
  return [
    step ? STOPPED_AT[step] : "Where they stopped in the signup form is not recorded.",
    passed("engagement") && args.progress?.engagementTypes.length
      ? `Kinds of work they chose: ${args.progress.engagementTypes.join(", ")}.` : "",
    passed("visibility") && args.progress?.profileVisibility
      ? `Profile sharing they chose, applied when they submit the form: ${VISIBILITY[args.progress.profileVisibility]}.` : "",
    hasRecommendableMaterial(args.material)
      ? `Their profile already holds ${material.join(" and ")}: enough for Harper to recommend from now. Their signup finishes when they complete the form.`
      : `What lets Harper recommend: a LinkedIn profile link or a resume, sent as a reply to Harper's email or added on the signup form. Without either, a few lines about what they do are enough too, and Harper matches from them as well as it can. Once Harper has one of these from them, their signup is finished and recommendations follow.${unread}`,
    step
      ? `The signup form opens where they stopped, with what they already chose: ${args.formUrl}`
      : `The signup form: ${args.formUrl}`,
  ].filter(Boolean);
}

export async function readUnfinishedSignupFacts(args: { admin: TalentAdminClient; userId: string; formUrl: string }) {
  const [progress, material] = await Promise.all([
    readOnboardingProgress(args.admin, args.userId),
    readRecommendableMaterialFor(args.admin, args.userId),
  ]);
  return formatUnfinishedSignupFacts({
    progress,
    material: material ?? { resume: false, links: [], description: false },
    formUrl: args.formUrl,
  });
}
