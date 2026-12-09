/**
 * Finishing someone's signup from what they sent outside the signup form (Shaun 12/01).
 *
 * Harper can recommend once it has what the signup form finishes with: a resume it could read, a profile it read in,
 * or a few lines they wrote about their work (recommendableMaterial.ts). Someone who left the form unfinished and gives
 * Harper one of these, by sending a LinkedIn profile or resume in an email reply or by telling Harper what they do in a
 * reply Harper saves to their profile, is finished here the way the form finishes them (finalize_career_entry): the
 * signup receipt, onboarding done, the posting they signed up from saved to their opportunities. Career then opens on
 * their opportunities instead of the signup form. Only their own act finishes it: never a run of Harper's alone, and
 * never an older account that already submitted a profile (isSignupUnfinished). Their settings stay as they were; what
 * they picked in the unfinished form is applied only by submitting it.
 *
 * The web form's own first message comes from the continuation run finalize_career_entry admits. Here the reply that
 * finished the signup is the first message, so that run is cancelled: one first message, in the channel they are using.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { careerT } from "@/lib/career/translatedCareerMessage";
import { readSignupLandingJobSlug } from "@/lib/career/postOnboardingContext";
import { saveOfficialJobsEntryRole } from "@/lib/officialJobs/entryRole.server";
import { cancelCareerOnboardingContactQueue } from "@/lib/contactQueue";
import { hasRecommendableMaterial, readRecommendableMaterialFor, type RecommendableMaterial } from "./recommendableMaterial";
import { isSignupUnfinished } from "./signupProgress";

const ONBOARDING_SUBMITTED_EVENT_TYPE = "career_onboarding_submitted";

function linkLabel(link: string, locale: string | null) {
  try {
    const host = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`).hostname.toLowerCase();
    if (host === "linkedin.com" || host.endsWith(".linkedin.com"))
      return careerT(locale, "career.onboarding.link.linkedin", "링크드인");
    if (host === "github.com" || host.endsWith(".github.com"))
      return careerT(locale, "career.onboarding.link.github", "깃헙");
    return careerT(locale, "career.onboarding.link.personal_website", "개인 웹사이트");
  } catch {
    return careerT(locale, "career.onboarding.link.other", "기타");
  }
}

/** The signup receipt, in the form's own words for what was submitted. */
export function buildSignupReceipt(material: RecommendableMaterial, locale: string | null) {
  const labels = [...new Set(material.links.map((link) => linkLabel(link, locale)))];
  const linkPart = labels.length
    ? careerT(locale, labels.length === 1 ? "career.onboarding.submitted.link_part_one" : "career.onboarding.submitted.link_part_many",
      "{labels} 링크", { values: { labels: labels.join("/") } })
    : "";
  if (material.resume && linkPart)
    return careerT(locale, "career.onboarding.submitted.resume_and_links", "이력서와 {linkPart}를 제출했습니다.", { values: { linkPart } });
  if (material.resume) return careerT(locale, "career.onboarding.submitted.resume_only", "이력서를 제출했습니다.");
  if (linkPart) return careerT(locale, "career.onboarding.submitted.links_only", "{linkPart}를 제출했습니다.", { values: { linkPart } });
  return careerT(locale, "career.onboarding.submitted.profile_information", "프로필 정보를 제출했습니다.");
}

export type SignupCompletion =
  /** material is null when a reply finished it without any (withoutMaterial). */
  | { status: "completed"; conversationId: string; receipt: string; material: RecommendableMaterial | null; entryRoleSaved: boolean }
  /** Finished already, or an older account that submitted a profile before (not an unfinished signup). */
  | { status: "already_done" }
  | { status: "missing_material" };

async function onboardingConversation(admin: TalentAdminClient, userId: string, preferred?: string | null) {
  const db = admin as any;
  if (preferred) {
    const { data, error } = await db.from("talent_conversations").select("id").eq("id", preferred).eq("user_id", userId).maybeSingle();
    if (error) throw new Error(error.message);
    if (data?.id) return String(data.id);
  }
  // The form's own conversation first (stage profile), else the most recent one.
  const { data: rows, error } = await db.from("talent_conversations").select("id,stage")
    .eq("user_id", userId).order("updated_at", { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  const chosen = (rows ?? []).find((row: { stage?: string }) => row.stage === "profile") ?? rows?.[0];
  if (chosen?.id) return String(chosen.id);
  const { data: inserted, error: insertError } = await db.from("talent_conversations")
    .insert({ user_id: userId, stage: "profile" }).select("id").single();
  if (insertError) throw new Error(insertError.message);
  return String(inserted.id);
}

/**
 * Finishes an unfinished signup once their profile holds what Harper recommends from; call it on their own act (a
 * reply carrying their material, or Harper saving what they wrote). Safe to call again: a finished signup returns
 * already_done, and finalize_career_entry keeps one receipt.
 */
export async function completeSignupFromMaterial(args: {
  admin: TalentAdminClient;
  userId: string;
  /** The reply that finishes it and is their first message. */
  channel: "email" | "chat";
  conversationId?: string | null;
  /**
   * Finish it even when their profile holds nothing Harper recommends from, as the form's "later" choice does: any
   * reply to Harper's email finishes an unfinished signup (Shaun 12/09).
   */
  withoutMaterial?: boolean;
}): Promise<SignupCompletion> {
  const db = args.admin as any;
  if (!(await isSignupUnfinished(args.admin, args.userId))) return { status: "already_done" };
  const [{ data: setting, error: settingError }, material] = await Promise.all([
    db.from("talent_setting").select("preferred_locale").eq("user_id", args.userId).maybeSingle(),
    readRecommendableMaterialFor(args.admin, args.userId),
  ]);
  if (settingError) throw new Error(settingError.message);
  const usable = material && hasRecommendableMaterial(material) ? material : null;
  if (!usable && !args.withoutMaterial) return { status: "missing_material" };

  const conversationId = await onboardingConversation(args.admin, args.userId, args.conversationId);
  const locale = setting?.preferred_locale ?? null;
  const receipt = usable
    ? buildSignupReceipt(usable, locale)
    : careerT(locale, "career.onboarding.submitted.without_materials", "자료 없이 Harper와 시작할게요.");
  const landing = await readSignupLandingJobSlug(args.admin, args.userId);
  const { data: finalized, error: finalizeError } = await db.rpc("finalize_career_entry", {
    p_user_id: args.userId,
    p_conversation_id: conversationId,
    p_receipt: receipt,
    p_official_job_slug: landing?.slug ?? null,
    p_is_mobile: false,
  });
  if (finalizeError) throw new Error(finalizeError.message ?? "Failed to finish the signup");
  // Another reply finished it a moment earlier: that one is their first message.
  if (finalized?.inserted === false) return { status: "already_done" };
  const run = finalized?.run as { id?: string; status?: string } | undefined;
  // This reply is their first message; the web form's continuation would write a second one in a chat they are not in.
  if (run?.id && run.status === "handed_off") {
    const cancel = () => db.rpc("cancel_career_background_run", {
      p_run_id: run.id,
      p_reason: `first_contact_by_${args.channel}: the ${args.channel} reply that finished the signup is the first message`,
    });
    const { error } = await cancel().then((first: { error?: { message?: string } | null }) => first.error ? cancel() : first);
    if (error) console.error("[signup-completion] continuation not cancelled", { userId: args.userId, error: error.message });
  }
  let entryRoleSaved = false;
  const messageId = Number(finalized?.userMessage?.id);
  if (Number.isFinite(messageId)) {
    const saved = await saveOfficialJobsEntryRole({ admin: args.admin, userId: args.userId, conversationId, userMessageId: messageId });
    entryRoleSaved = saved.status === "saved";
  }
  await cancelCareerOnboardingContactQueue({ admin: args.admin, userId: args.userId }).catch((error) =>
    console.error("[signup-completion] contact queue not cancelled", { userId: args.userId, error: String(error) }));
  const { error: logError } = await db.from("logs").insert({
    type: ONBOARDING_SUBMITTED_EVENT_TYPE,
    user_id: args.userId,
    meta_data: { completedBy: args.channel },
  });
  if (logError) console.error("[signup-completion] log insert failed", { userId: args.userId, error: logError.message });
  return { status: "completed", conversationId, receipt, material: usable, entryRoleSaved };
}

/** The facts Harper's reply starts from when this contact finished the signup. */
export function signupCompletedFacts(completion: Extract<SignupCompletion, { status: "completed" }>, careerUrl: string) {
  const what = [
    completion.material?.resume ? "a resume Harper read" : "",
    completion.material?.description ? "a description of their work" : "",
  ].filter(Boolean).join(" and ");
  return [
    completion.material
      ? `Their signup is finished now: their profile holds ${what}, which is all Harper needs to recommend, so Harper finished the signup with it, as the signup form would. Signup receipt: "${completion.receipt}"`
      : `Their signup is finished now, by this reply, as the signup form's "add materials later" choice finishes it. Their profile holds nothing Harper recommends from yet (no resume, LinkedIn profile or description of their work), so no search has run. Signup receipt: "${completion.receipt}"`,
    `Career now opens on their opportunities (${careerUrl}), and Harper-connected opportunities are open to them.`,
    completion.entryRoleSaved ? "The Harper-connected posting they signed up from was saved to their opportunities; nothing was shared with or sent to the company." : "",
  ].filter(Boolean);
}
