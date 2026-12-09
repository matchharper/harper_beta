import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import { TEST_ACCOUNT_REFUSAL, attachmentRefs, postingForRole } from "./browser";
import { needsTheirDecision, personBehindTurn } from "./authority";
import {
  ALL_CHANNELS, HarperToolInputError, UUID, bool, combine, harperToolDeps, integerRevision, legacy, list, oneOf, owner, params,
  readRows, record, resolveDocument, roleRef, splitRevision, str, strings, table, text, type Row,
} from "./shared";

/** What a contact_company `to` names: a legacy connection, an introduction, an agent message, or the person's opportunity. */
export async function contactTarget(context: HarperToolContext, ref: string) {
  const to = roleRef(ref);
  if (/^(recommendation|ops-contact):/i.test(to)) return { connectionId: to };
  if (!UUID.test(to)) throw new HarperToolInputError(`to: "${to}" is not an opportunity, role, introduction or message ID.`);
  const { userId } = owner(context);
  const [message] = await readRows(table(context, "agent_contact_messages").select("id,root_id,role_id").eq("id", to).limit(1));
  const messageRole = message?.role_id ? String(message.role_id) : undefined;
  if (message) return String(message.root_id) === to ? { introductionRootId: to, roleId: messageRole } : { replyToMessageId: to, roleId: messageRole };
  const [opportunity] = await readRows(table(context, "talent_opportunity_recommendation").select("id,role_id").eq("talent_id", userId).eq("id", to).limit(1));
  if (opportunity) return { recommendationId: to, roleId: opportunity.role_id ? String(opportunity.role_id) : undefined };
  const [forRole] = await readRows(table(context, "talent_opportunity_recommendation").select("id").eq("talent_id", userId).eq("role_id", to)
    .order("created_at", { ascending: false }).limit(1));
  if (forRole) return { recommendationId: String(forRole.id), roleId: to };
  throw new HarperToolInputError(`to: "${to}" is not an opportunity, role, introduction or message of this person.`);
}

/** materials → the role's prepared materials (today's assign_to_role set): a profile and documents at exact revisions. */
async function setMaterials(context: HarperToolContext, roleId: string, values: string[]) {
  const { userId } = owner(context);
  let profile: { profileId: string; profileRevision: number } | undefined;
  const documents: Array<{ documentId: string; revision: number }> = [];
  for (const value of values) {
    const { id, revision } = splitRevision(value.replace(/^profile:/i, ""));
    const [found] = UUID.test(id) ? await readRows(table(context, "talent_profiles").select("id,current_revision").eq("talent_id", userId).eq("id", id).limit(1)) : [];
    if (found) {
      profile = { profileId: id, profileRevision: integerRevision(revision) ?? Number(found.current_revision) };
      continue;
    }
    const document = await resolveDocument(context, value);
    const [current] = document.revision === undefined
      ? await readRows(table(context, "talent_documents").select("revision").eq("talent_id", userId).eq("id", document.documentId).limit(1)) : [];
    documents.push({ documentId: document.documentId, revision: document.revision ?? Number(current?.revision ?? 1) });
  }
  const read = await legacy("assign_to_role", { roleId, action: "read" }, context);
  const expectedRevision = Number(read.latestRevision ?? record(read.current).revision ?? 0);
  return legacy("assign_to_role", { roleId, action: "set", expectedRevision, ...(profile ?? {}), ...(documents.length ? { documents } : {}) }, context);
}

/** The turn's own message is an introduction button press. */
async function introductionButtonTurn(context: HarperToolContext) {
  const messageId = Number(context.userMessageId);
  if (!(messageId > 0)) return false;
  const { userId } = owner(context);
  const [message] = await readRows(table(context, "talent_messages").select("message_type").eq("user_id", userId).eq("id", messageId).limit(1));
  return message?.message_type === "agent_introduction_action";
}

export async function executeContactCompany(input: Record<string, unknown>, context: HarperToolContext) {
  const to = text(input.to);
  const body = text(input.body);
  if (!to) throw new HarperToolInputError("to is needed.");
  if (!body) throw new HarperToolInputError("body is needed.");
  const target = await contactTarget(context, to);
  const introduce = input.introduce === true;
  const parts: Array<{ label?: string; result: Row }> = [];
  let selectionRef: string | undefined;
  const materials = strings(input.materials);
  // An introduction button already approved its materials; those are what the introduction shares.
  const buttonApproved = materials.length > 0 && await introductionButtonTurn(context);
  if (buttonApproved) {
    parts.push({ label: "Materials", result: { ok: true, modelOutput: "Not assigned: this introduction shares the materials the person approved with its button." } });
  } else if (materials.length) {
    const roleId = "roleId" in target ? target.roleId : undefined;
    if (!roleId) throw new HarperToolInputError("materials need to be an opportunity or role of this person.");
    const assigned = await setMaterials(context, roleId, materials);
    selectionRef = text(assigned.selectionRef);
    parts.push({ label: "Materials", result: assigned });
  }
  const sent = await legacy("contact_company", {
    relayContent: body,
    ...("connectionId" in target ? { connectionId: target.connectionId, ...(introduce ? { resumeConfirmed: true } : {}) } : {}),
    ...("introductionRootId" in target ? { introductionRootId: target.introductionRootId } : {}),
    ...("replyToMessageId" in target ? { replyToMessageId: target.replyToMessageId } : {}),
    ...("recommendationId" in target ? { recommendationId: target.recommendationId, ...(introduce ? { acceptIntroduction: true } : {}) } : {}),
    ...(selectionRef ? { selectionRef } : {}),
  }, context);
  parts.push({ label: parts.length ? "Message" : undefined, result: { ...sent, modelOutput: contactFacts(sent) } });
  return combine(parts);
}

/** The receipt as facts. The older connection paths return reply guidance with their status; only the status is kept. */
function contactFacts(sent: Row) {
  if (sent.status === "recorded")
    return `The person's answer is recorded with Harper's recruiting team${sent.idempotent ? " (already recorded earlier)" : ""}. No message went to the company.`;
  if (!sent.messageId && sent.status && "idempotent" in sent)
    return `Relay to the company: ${sent.status}${sent.idempotent ? "; the same source message had already been accepted with its original content" : ""}.`;
  return typeof sent.modelOutput === "string" ? sent.modelOutput : JSON.stringify(sent);
}

const NOTIFY: Record<string, string> = { all: "all", external_only: "externalOnly", none: "none" };

export async function sendAsUserInput(input: Record<string, unknown>, context: HarperToolContext) {
  const kind = text(input.kind);
  const key = text(input.key);
  if (kind === "email") {
    const body = text(input.body);
    // A mail read names a message by its Gmail ID; the sender reads it as "account/message" of the connected account.
    let replyTo = text(input.reply_to);
    if (replyTo && !replyTo.includes("/")) {
      const { fetchActiveTalentGmailIntegration } = await import("@/lib/integrations/gmail");
      const { admin, userId } = owner(context);
      const account = (await fetchActiveTalentGmailIntegration({ admin, talentId: userId }).catch(() => null))?.composio_connected_account_id;
      if (account) replyTo = `${account}/${replyTo}`;
    }
    if (!body) throw new HarperToolInputError("body is needed.");
    if (!replyTo && !text(input.subject)) throw new HarperToolInputError("subject is needed for a new email.");
    return {
      name: "write_email",
      input: {
        to: strings(input.to), cc: strings(input.cc), bcc: strings(input.bcc),
        subject: text(input.subject) ?? "", body,
        ...(replyTo ? { reply_to_message_ref: { kind: "email_message", id: replyTo } } : {}),
        ...(key ? { effect_key: key } : {}),
        ...(input.attachments === undefined ? {} : { documents: await attachmentRefs(context, strings(input.attachments)) }),
        ...(text(input.summary_link) ? { profile_link: await postingForRole(context, text(input.summary_link)) } : {}),
      },
    };
  }
  if (kind === "calendar") {
    if (!key) throw new HarperToolInputError("key is needed: the purpose and target of this calendar change.");
    const notify = NOTIFY[text(input.notify) ?? ""];
    if (!notify) throw new HarperToolInputError("notify is needed: all, external_only or none.");
    const target = text(input.target);
    const { id, revision } = target ? splitRevision(target) : { id: undefined, revision: undefined };
    if (target && !revision) throw new HarperToolInputError('target needs the event\'s current etag: "eventId@etag".');
    return {
      name: "write_calendar",
      input: {
        action: input.cancel === true ? "cancel" : target ? "update" : "create",
        ...(id ? { event_id: id, etag: revision } : {}),
        ...(input.event !== undefined ? { event: record(input.event) } : {}),
        send_updates: notify,
        effect_key: key,
      },
    };
  }
  throw new HarperToolInputError('kind is needed: "email" or "calendar".');
}

export const OUTWARD_TOOLS: HarperToolDefinition[] = [
  {
    name: "contact_company",
    description: D.contact_company,
    parameters: params({
      to: str(),
      body: str(),
      introduce: bool(),
      materials: list("Profile and document IDs (ID@revision) to share for this role."),
    }, ["to", "body"]),
    channels: ALL_CHANNELS,
    legacy: ["contact_company", "assign_to_role"],
    execute: executeContactCompany,
  },
  {
    name: "send_as_user",
    description: D.send_as_user,
    parameters: params({
      kind: oneOf(["email", "calendar"]),
      key: str(),
      to: list(), cc: list(), bcc: list(),
      subject: str(), body: str(),
      reply_to: str(),
      attachments: list(),
      summary_link: str("Role ID."),
      event: { type: "object" },
      target: str(),
      cancel: bool(),
      notify: oneOf(["all", "external_only", "none"]),
    }, ["kind"]),
    channels: ALL_CHANNELS,
    legacy: ["write_email", "write_calendar"],
    async execute(input, context) {
      const call = await sendAsUserInput(input, context);
      // Test accounts never send mail or write calendars outside Harper.
      if (await harperToolDeps.isTestAccount(owner(context).userId))
        return { ok: false, status: "not_sent", modelOutput: TEST_ACCOUNT_REFUSAL };
      // A reply with no message of theirs behind the turn continues their correspondence, never starts it (authority.ts).
      const replyTo = call.name === "write_email" ? (call.input as Row).reply_to_message_ref : undefined;
      if (replyTo && !(await personBehindTurn(context)) && !(await harperToolDeps.replyContinuesTheirThread(context, replyTo)))
        return { ok: false, status: "needs_their_decision", modelOutput: needsTheirDecision("Replying to this email for them, in a thread their account hasn't written in,") };
      const result = legacy(call.name, call.input, context);
      if (call.name !== "write_email") return result;
      const sent = await result;
      const email = call.input as Row;
      const [person] = await readRows(table(context, "talent_users").select("email").eq("user_id", owner(context).userId).limit(1));
      const { watchSentThread } = await import("../mailWait");
      const watched = await watchSentThread({
        execute: (name, input) => legacy(name, input, context), sent, personEmail: text(person?.email),
        recipients: [...strings(email.to), ...strings(email.cc)], subject: text(email.subject),
      });
      return watched ? { ...sent, modelOutput: [text(sent.modelOutput), watched].filter(Boolean).join("\n") } : sent;
    },
  },
];
