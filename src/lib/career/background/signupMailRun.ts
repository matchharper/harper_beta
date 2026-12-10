/**
 * The default runs of someone who made an account and left the signup form unfinished (signupContact on the run's
 * schedule source, career_signup_contact_runs). Someone who left without giving Harper anything to recommend from gets
 * the fixed signup email of that run, and no model runs (signupMails.server.ts); someone who started on a /jobs
 * posting's card gets its /jobs version, which names the posting and links back to its card. Harper writes the email
 * instead for someone who came through a Harper email (from that email) and for someone whose profile already holds
 * material (recommendations from it).
 *
 * The run completes before the email goes out (complete_career_fixed_mail_run), with the email's state on it; a retry
 * of a completed run whose email is still 'sending' sends it again under the same provider key. Until that function
 * exists in the database, the run goes on as Harper's own run, as before.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { gtmMailIdFromPath } from "@/lib/gtmPlays/agent/signupMove";
import { isSignupUnfinished } from "@/lib/talentOnboarding/signupProgress";
import type { CareerBackgroundRun } from "./types";

type SignupContact = { run?: number; of?: number };
type FixedMailState = { kind: "signup"; n: 1 | 2; status: "sending" | "sent" | "unavailable"; reason?: string };

/** Which of the two signup emails this run is: its only source is the reservation's signup contact. */
export function signupMailNumber(run: Pick<CareerBackgroundRun, "trigger_payload">): 1 | 2 | null {
  const sources = (run.trigger_payload?.sourceEvents ?? []) as Array<{ scheduleKey?: string; signupContact?: SignupContact }>;
  if (sources.length !== 1 || sources[0].scheduleKey !== "career_check_in") return null;
  const n = Number(sources[0].signupContact?.run);
  return n === 1 || n === 2 ? n : null;
}

/** They came through a Harper email (Ashley): the signup link carried the email, or the email's signup was recorded. */
export async function cameThroughHarperMail(admin: TalentAdminClient, userId: string) {
  const db = admin as any;
  const [events, signup, claimed] = await Promise.all([
    db.from("talent_activity_events").select("id").eq("talent_id", userId).like("source", "gtm_agent_mail:%").limit(1),
    db.from("logs").select("meta_data").eq("user_id", userId).eq("type", "career_signup_completed")
      .order("created_at", { ascending: true }).limit(1).maybeSingle(),
    db.from("gtm_mails").select("id").eq("claimed_talent_id", userId).limit(1),
  ]);
  for (const result of [events, signup, claimed]) if (result.error) throw new Error(result.error.message);
  return Boolean(events.data?.length || claimed.data?.length || gtmMailIdFromPath(signup.data?.meta_data?.landingPath));
}

async function hasMaterial(admin: TalentAdminClient, userId: string) {
  const { hasRecommendableMaterial, readRecommendableMaterialFor } = await import("@/lib/talentOnboarding/recommendableMaterial");
  const material = await readRecommendableMaterialFor(admin, userId);
  return Boolean(material && hasRecommendableMaterial(material));
}

const missingFunction = (error: { code?: string; message?: string }) =>
  error.code === "PGRST202" || error.code === "42883" || /complete_career_fixed_mail_run/.test(error.message ?? "");

async function markRun(admin: TalentAdminClient, runId: string, mail: Partial<FixedMailState>) {
  const { data, error } = await (admin.rpc as any)("complete_career_fixed_mail_run", { p_run_id: runId, p_mail: mail });
  return { status: data as string | null, error: error as { code?: string; message?: string } | null };
}

async function sendAndRecord(admin: TalentAdminClient, run: CareerBackgroundRun, n: 1 | 2) {
  const mails = await import("@/lib/career/signupMails.server");
  const recipient = await mails.readFixedMailRecipient(admin, run.talent_id, { respectUnsubscribe: true });
  if ("unavailable" in recipient) {
    await markRun(admin, run.id, { status: "unavailable", reason: recipient.unavailable });
    return;
  }
  // Started on a /jobs posting's card: the email names that posting and links back to its card (Shaun 12/10).
  const posting = await mails.readSignupPosting(admin, run.talent_id);
  const key = `career-signup-mail/${run.id}`;
  const result = await mails.sendFixedCareerMail({
    admin, userId: run.talent_id, conversationId: run.conversation_id!, recipient,
    mail: mails.signupMail(recipient.locale, n, recipient.name, mails.signedUpWhen(recipient.signedUpAt), posting),
    mailType: "career_agent", key, auditId: mails.fixedMailAuditId(key), runId: run.id,
  });
  const marked = await markRun(admin, run.id, result.status === "sent" ? { status: "sent" } : { status: "unavailable", reason: result.reason });
  if (marked.error) throw new Error(marked.error.message);
}

/**
 * Handles the run when it is a fixed signup email: true when this run is done here (sent, or nothing to send), false
 * when Harper's own run should go on.
 */
export async function runSignupMail(admin: TalentAdminClient, run: CareerBackgroundRun): Promise<boolean> {
  const n = signupMailNumber(run);
  if (!n || !run.conversation_id) return false;
  if (!(await isSignupUnfinished(admin, run.talent_id))) return false;
  if (await cameThroughHarperMail(admin, run.talent_id)) return false;
  // The emails ask for what Harper recommends from; someone who left only the rest of the form gets recommendations
  // from what they gave, written by Harper.
  if (await hasMaterial(admin, run.talent_id)) return false;
  const taken = await markRun(admin, run.id, { kind: "signup", n, status: "sending" });
  if (taken.error) {
    if (missingFunction(taken.error)) {
      console.warn("[career] fixed signup email unavailable until its migration is applied", { runId: run.id });
      return false;
    }
    throw new Error(taken.error.message);
  }
  // Another worker already moved the run on (or it isn't a Career run): the usual path below decides.
  if (taken.status !== "completed") return false;
  await sendAndRecord(admin, run, n);
  return true;
}

/** A completed run whose fixed email was not confirmed sent: send it again (the provider key keeps it to one). */
export async function resumeSignupMail(admin: TalentAdminClient, run: CareerBackgroundRun) {
  const state = (run.coverage as { fixedMail?: FixedMailState } | null)?.fixedMail;
  if (state?.kind !== "signup" || state.status !== "sending" || !run.conversation_id) return;
  await sendAndRecord(admin, run, state.n);
}
