import type { ExternalToolContext } from "../externalOperations/store";
import { parseCareerForm } from "../forms/schema";
import { responsesIn } from "@/lib/shareLinks/approvedLink.server";
import {
  approvedAnswersForRole, unusedApprovalForRole, type ApplicationAnswerRow, type ApplicationFormRow,
} from "./approvedAnswers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A role's confirmation form with a few revisions, and the questions asked after it. */
const FORM_ROWS_PER_ROLE = 20;
/** The conversation's newest form answers; an application's approval is among its recent ones. */
const ANSWER_ROWS = 40;

type Reader = Pick<ExternalToolContext, "admin" | "userId" | "conversationId">;

const applicationRoles = (roleRefs: string[]) => [...new Set(roleRefs.filter(id => UUID.test(id)))].slice(0, 3);

/** These roles' form rows (newest first, each revision its own row) and the conversation's newest form answers. */
async function readRoleFormsAndAnswers(context: Reader, roles: string[]) {
  // Not all of these tables are in the generated types, like the other readers here.
  const messages = () => (context.admin.from as any)("talent_messages").select("id,payload,created_at")
    .eq("user_id", context.userId).eq("conversation_id", context.conversationId);
  const [formReads, answerRead] = await Promise.all([
    Promise.all(roles.map(roleId => messages().eq("message_type", "career_form")
      .contains("payload", { relatedRefs: [{ type: "role", id: roleId }] }).order("id", { ascending: false }).limit(FORM_ROWS_PER_ROLE))),
    messages().eq("message_type", "career_form_response").order("id", { ascending: false }).limit(ANSWER_ROWS),
  ]);
  for (const read of [...formReads, answerRead]) if (read.error) throw new Error(read.error.message);
  type Row = { id: number; payload: unknown; created_at?: string };
  const answers: ApplicationAnswerRow[] = ((answerRead.data ?? []) as Row[])
    .flatMap(row => responsesIn(row.payload).map(response => ({ messageId: Number(row.id), response, at: row.created_at })));
  const formsByRole = formReads.map(read => ((read.data ?? []) as Row[]).flatMap((row): ApplicationFormRow[] => {
    const form = parseCareerForm(row.payload);
    return form ? [{ messageId: Number(row.id), form }] : [];
  }));
  return { answers, formsByRole };
}

/**
 * The approved answers of these roles' applications for a submit run (approvedAnswers.ts), read from this conversation.
 * A failed read leaves them out: the run then has the task alone, as before.
 */
export async function approvedApplicationAnswers(
  context: Reader,
  args: { roleRefs: string[]; authorization: { payload: unknown }[] },
): Promise<string> {
  const roles = applicationRoles(args.roleRefs);
  if (!roles.length) return "";
  try {
    const { answers, formsByRole } = await readRoleFormsAndAnswers(context, roles);
    const approving = args.authorization.flatMap(message => responsesIn(message.payload));
    const shown = new Set<number>();
    return roles.flatMap((roleId, index) => {
      const found = approvedAnswersForRole(roleId, formsByRole[index], approving, answers);
      // Postings approved on one form share its answers: they are given once.
      if (!found || shown.has(found.formId)) return [];
      shown.add(found.formId);
      return [found.text];
    }).join("\n\n");
  } catch (error) {
    console.warn("[CareerBrowser] Approved answers not read for a submit run", { error: error instanceof Error ? error.message : String(error) });
    return "";
  }
}

/**
 * For a browser the person hands back: the approvals of its roles' applications that no submit run has used yet, one
 * line each (approvedAnswers.ts unusedApprovalForRole). They may have approved while still signing in. A fact, not a
 * new authorization; a failed read leaves it out and the event reads as before.
 */
export async function unusedApprovalLines(context: Reader, roleRefs: string[]): Promise<string[]> {
  const roles = applicationRoles(roleRefs);
  if (!roles.length) return [];
  try {
    const [{ answers, formsByRole }, runs] = await Promise.all([
      readRoleFormsAndAnswers(context, roles),
      Promise.all(roles.map(roleId => (context.admin.from as any)("talent_external_operations").select("created_at")
        .eq("user_id", context.userId).eq("kind", "browser_run").contains("request", { role_refs: [roleId], mode: "execute" })
        .order("created_at", { ascending: false }).limit(20))),
    ]);
    for (const read of runs) if (read.error) throw new Error(read.error.message);
    const told = new Set<number>();
    return roles.flatMap((roleId, index) => {
      const submitRunsAt = ((runs[index].data ?? []) as { created_at: string }[]).map(row => row.created_at);
      const found = unusedApprovalForRole(roleId, formsByRole[index], answers, submitRunsAt);
      // Postings approved on one form share one approval: it is told once.
      if (!found || told.has(found.formId)) return [];
      told.add(found.formId);
      return [`Before this, the person approved submitting role ${roleId} with their answer to form ${found.formId} revision ${found.revision}${found.title ? ` (${found.title})` : ""}, message ${found.messageId}; no submit run has used that approval yet.`];
    });
  } catch (error) {
    console.warn("[CareerBrowser] Unused approvals not read for a returned browser", { error: error instanceof Error ? error.message : String(error) });
    return [];
  }
}
