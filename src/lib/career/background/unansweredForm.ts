import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { CareerAgentReplyJob } from "../agentReplyQueue";
import { parseCareerForm, type CareerForm } from "../forms/schema";
import type { CareerBackgroundRun } from "./types";
import { CAREER_REPLY_UNSEEN_MIN_WORK_SECONDS, CAREER_REPLY_UNSEEN_TRIGGER, CAREER_REPLY_UNSEEN_WINDOW_SECONDS } from "./unseenReply";

export const CAREER_FORM_UNANSWERED_TRIGGER = "career_form_unanswered";
/** How long the forms have waited since the candidate's chat last displayed them, and since they left Harper, before the
 * email is considered. */
export const CAREER_FORM_UNANSWERED_GRACE_SECONDS = 30 * 60;
/** Only forms from the last day; an older open form is left to the opportunity page and re-engagement. */
const CAREER_FORM_UNANSWERED_WINDOW_SECONDS = 24 * 60 * 60;

/** shown: the candidate's visible chat displayed it; false for a form that came after they had left (20261210150000). */
type UnansweredForm = { formId: number; revision: number; createdAt?: string; shown: boolean; form: CareerForm };

/** An email notice about one unseen reply or about forms left unanswered: not a discovery run, so it takes no pending
 * discovery events and runs on the scheduled model. */
export function isCareerEmailNoticeRun(run: { trigger: string }) {
  return run.trigger === CAREER_REPLY_UNSEEN_TRIGGER || run.trigger === CAREER_FORM_UNANSWERED_TRIGGER;
}

/** The exact form revisions the scan listed, as they were shown; run start and send re-check that they are unchanged. */
export function readUnansweredForms(run: { trigger_payload?: unknown }): UnansweredForm[] {
  const value = (run.trigger_payload as { unansweredForms?: unknown } | null)?.unansweredForms;
  return (Array.isArray(value) ? value : []).flatMap((item: Record<string, unknown> | null) => {
    const formId = Number(item?.formId), revision = Number(item?.revision);
    const form = parseCareerForm(item?.form);
    if (!form || form.formId !== formId || form.revision !== revision) return [];
    // A run admitted before forms carried `shown` listed only forms the chat displayed.
    return [{ formId, revision, form, shown: item?.shown !== false, ...(typeof item?.createdAt === "string" ? { createdAt: item.createdAt } : {}) }];
  });
}

/**
 * How the waiting forms reached the candidate, for the run that may email them: seen in the chat (last viewed at
 * `seenAt`) and left, or saved after they had closed Harper (at `leftAt`) and never seen. `at` formats a time.
 */
export function unansweredFormsSituation(forms: UnansweredForm[], seenAt: unknown, leftAt: unknown, at: (value: string) => string) {
  const one = forms.length === 1;
  const viewed = typeof seenAt === "string" ? ` (last viewed ${at(seenAt)})` : "";
  const closed = typeof leftAt === "string" ? ` (closed ${at(leftAt)})` : "";
  const unseen = forms.filter(item => !item.shown).length;
  if (!unseen) return `The candidate saw ${one ? "this application form" : "these application forms"} in their Career chat${viewed}, has since closed Harper without answering${closed}, and has not written again.`;
  if (unseen === forms.length)
    return `${one ? "This application form" : "These application forms"} reached their Career chat after the candidate had closed Harper${closed}, so they have not seen ${one ? "it" : "them"}, and they have not written again.`;
  return `The candidate saw some of these application forms in their Career chat${viewed}; the others reached it after they had closed Harper${closed}, and they have not answered or written again.`;
}

/** Wakes the Career agent once for a conversation whose application forms wait unanswered after the candidate closed
 * every Harper page: forms they saw and left, and forms that came after they had left. A form revision is listed once, and a conversation gets at most one a day. A visit
 * the unseen-reply email takes is left to it, by that email's own rule (unseenReply.ts). */
export async function admitUnansweredCareerForms(
  admin: TalentAdminClient,
  publish: (job: CareerAgentReplyJob) => Promise<unknown> = async job => (await import("../agentReplyQueue")).enqueueCareerAgentReply(job),
) {
  const { data, error } = await (admin.rpc as any)("admit_career_unanswered_forms_v1", {
    p_grace_seconds: CAREER_FORM_UNANSWERED_GRACE_SECONDS,
    p_window_seconds: CAREER_FORM_UNANSWERED_WINDOW_SECONDS,
    p_reply_min_work_seconds: CAREER_REPLY_UNSEEN_MIN_WORK_SECONDS,
    p_reply_window_seconds: CAREER_REPLY_UNSEEN_WINDOW_SECONDS,
    p_limit: 20,
  });
  if (error) throw error;
  const runs = (data ?? []) as CareerBackgroundRun[];
  // The run is durable; background recovery republishes a failed handoff.
  const results = await Promise.allSettled(runs.map(run => publish({
    userId: run.talent_id, conversationId: run.conversation_id!, backgroundRunId: run.id,
    replyId: run.trigger_payload.agentInvocation.replyId,
  })));
  return { admitted: runs.length, deferred: results.filter(result => result.status === "rejected").length };
}
