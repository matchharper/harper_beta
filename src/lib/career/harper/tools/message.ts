import { HARPER_TOOL_CHANNEL_NOTES as N, HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperChannel } from "@/lib/career/harper/types";
import { parseCareerForm } from "@/lib/career/forms/schema";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  ALL_CHANNELS, HarperToolInputError, UUID, bool, combine, isUrl, legacy, list, objectItems, oneOf, owner, params, printedRef, readRows,
  record, resolveDocument, str, strings, table, text, withoutUndefined, type Row,
} from "./shared";

const FORM_ITEM_TYPES = ["text", "textarea", "select", "multiselect", "checkbox", "consent", "document", "resume", "change", "markdown", "action"] as const;
/** Email receipts that were sent or are still being sent (background/delivery.ts). */
const EMAIL_ON_ITS_WAY = new Set(["sent", "queued", "sending", "retry"]);

/** A related reference's kind, found from the ID: role, opportunity, document, browser session, work, or a URL. */
export async function relatedRef(context: HarperToolContext, written: string) {
  if (isUrl(written)) return { type: "url", id: written };
  // Written the way results print references ("role:<id>", "document:<id>"), or as the ID alone.
  const value = printedRef(written)?.id ?? written.replace(/^(?:document|browser_session|work)\s*:\s*/i, "");
  const { userId } = owner(context);
  if (!UUID.test(value)) return { type: "document", id: (await resolveDocument(context, value)).documentId };
  const found = async (name: string, column: string, ownerColumn?: string) =>
    (await readRows((ownerColumn ? table(context, name).select(column).eq(ownerColumn, userId) : table(context, name).select(column))
      .eq(column, value).limit(1))).length > 0;
  if (await found("talent_opportunity_recommendation", "id", "talent_id")) return { type: "opportunity", id: value };
  if (await found("company_roles", "role_id")) return { type: "role", id: value };
  if (await found("talent_documents", "id", "talent_id")) return { type: "document", id: value };
  const [operation] = await readRows(table(context, "talent_external_operations").select("kind").eq("user_id", userId).eq("id", value).limit(1));
  if (operation?.kind === "browser_session") return { type: "browser_session", id: value };
  if (operation?.kind === "delegated_work") return { type: "work", id: value };
  throw new HarperToolInputError(`related: "${value}" is not a role, opportunity, document, browser session or work of this person.`);
}

/** An option that is a role ID keeps it as its id and shows the role (code reads the chosen role IDs, e.g. apply_postings). */
async function formOptions(context: HarperToolContext, options: string[]) {
  const roleIds = options.filter(option => UUID.test(option));
  const roles = roleIds.length
    ? await readRows(table(context, "company_roles").select("role_id,name,company_workspace:company_workspace(company_name)").in("role_id", roleIds))
    : [];
  const labels = new Map(roles.map((role: any) => [String(role.role_id),
    [text(role.name), text(role.company_workspace?.company_name)].filter(Boolean).join(" · ")]));
  return options.map(option => ({ id: option, label: labels.get(option) || option }));
}

async function formItem(context: HarperToolContext, raw: unknown, index: number) {
  const item = record(raw);
  const type = text(item.type) ?? "text";
  const label = text(item.label) ?? "";
  const value = item.value;
  let content: Row = value === undefined ? {} : { value };
  if (type === "select" || type === "multiselect") content = { ...content, options: await formOptions(context, strings(item.options)) };
  if (type === "change") content = { originalText: text(item.before) ?? "", suggestedText: typeof value === "string" ? value : "", ...(text(item.description) ? { reason: text(item.description) } : {}) };
  if (type === "document" && typeof value === "string") {
    const { documentId, revision } = await resolveDocument(context, value);
    content = { documentId, ...(revision !== undefined ? { revision } : {}) };
  }
  if (type === "action") content = {};
  if (type === "resume") content = await resumeItemContent(context, value, item.changes);
  return {
    id: text(item.id) ?? `item_${index + 1}`,
    label,
    ...(text(item.description) ? { description: text(item.description) } : {}),
    type,
    content,
    ...(type === "action" ? { positive: { id: "start", label: text(item.button) ?? label, message: typeof value === "string" && value.trim() ? value : label } } : {}),
    ...(item.required === true ? { required: true } : {}),
  };
}

/**
 * A resume item: the resume it starts from (one Harper saved) and the changes for this posting, checked against it now
 * so a wrong path comes back here rather than when the person approves (forms/resumeItem.ts).
 */
async function resumeItemContent(context: HarperToolContext, value: unknown, written: unknown) {
  if (typeof value !== "string" || !value.trim())
    throw new HarperToolInputError("A resume item's value is the resume it starts from (ID or ID@revision of a resume you saved).");
  const { documentId, revision } = await resolveDocument(context, value);
  const [row] = await readRows(table(context, "talent_documents").select("id,revision,file_name,origin_type,structured_content")
    .eq("talent_id", owner(context).userId).eq("id", documentId).limit(1));
  const { GENERATED_RESUME_ORIGIN } = await import("@/lib/resumes/schema");
  if (!row?.structured_content || row.origin_type !== GENERATED_RESUME_ORIGIN)
    throw new HarperToolInputError(`${text(row?.file_name) ?? documentId} is an uploaded file, not a resume you saved. Save its text as a resume as it is (upsert_document), then give the changes against that resume.`);
  if (revision !== undefined && Number(row.revision) !== revision)
    throw new HarperToolInputError(`${text(row.file_name)} is at revision ${row.revision}, not ${revision}; read it again.`);
  const { prepareResumeItemChanges } = await import("@/lib/career/forms/resumeItem");
  try {
    const { changes, records } = prepareResumeItemChanges(
      { documentId, revision: Number(row.revision), resume: row.structured_content as never }, Array.isArray(written) ? written : []);
    return { documentId, revision: Number(row.revision), changes, records, value: changes.map(change => change.id) };
  } catch (error) {
    throw new HarperToolInputError(error instanceof Error ? error.message : String(error));
  }
}

/** form_* fields → today's suggest_form draft. Rows that are all actions are a suggestion list; anything else is a form. */
export async function formDraft(context: HarperToolContext, input: Record<string, unknown>) {
  const items = await Promise.all((Array.isArray(input.form_items) ? input.form_items : []).map((item, index) => formItem(context, item, index)));
  const button = (id: string, value: unknown) => text(value) ? { id, label: text(value)!, message: text(value)! } : undefined;
  const related = await Promise.all(strings(input.related).map(value => relatedRef(context, value)));
  return {
    kind: items.length && items.every(item => item.type === "action") ? "suggestion" : "form",
    ...(text(input.form_title) ? { title: text(input.form_title) } : {}),
    items,
    ...(button("approve", input.form_approve) ? { positive: button("approve", input.form_approve) } : {}),
    ...(button("decline", input.form_decline) ? { negative: button("decline", input.form_decline) } : {}),
    ...(related.length ? { relatedRefs: related } : {}),
  };
}

function coachingText(result: Row) {
  const activity = record(record(result.activityMessage).coachingActivity);
  const current = Object.keys(activity).length ? activity : record(result.currentActivity);
  if (result.ok === false) return `Coaching card not changed (${result.status ?? "failed"}): ${result.error ?? result.errorDetails ?? "no detail"}.`;
  return `Coaching card ${current.status ?? result.status}: "${current.topic ?? ""}"; ${current.plannedMinutes ?? current.suggestedMinutes ?? "?"} minutes; message ${current.messageId}, revision ${current.revision}.`;
}

/** A coaching card: a new suggestion, or a change to the one already open in this conversation. */
async function coachingCard(context: HarperToolContext, topic: string, minutes: unknown) {
  const suggested = await legacy("manage_career_coaching_activity", { action: "suggest", topic, suggestedMinutes: minutes }, context);
  const current = record(suggested.currentActivity);
  if (suggested.ok !== false || suggested.status !== "conflict" || !current.messageId) return { ...suggested, modelOutput: coachingText(suggested) };
  const updated = await legacy("manage_career_coaching_activity", {
    action: "update", activityMessageId: current.messageId, expectedRevision: current.revision, topic,
    ...(minutes === undefined ? {} : current.status === "active" ? { plannedMinutes: minutes } : { suggestedMinutes: minutes }),
  }, context);
  return { ...updated, modelOutput: coachingText(updated) };
}

/**
 * A change to a form already shown (form: its ID): items with an ID it has replace those, new ones are added and the
 * rest stay, so the same card shows the next revision and what the person typed into unchanged items stays there.
 */
async function reviseForm(context: HarperToolContext, input: Record<string, unknown>) {
  // The form's number however it was written: 547291, "form:547291", "[[form:547291]]" or "547291@1".
  const formId = Number(/\d+/.exec(String(input.form))?.[0]);
  if (!Number.isSafeInteger(formId) || formId <= 0) throw new HarperToolInputError(`form: "${String(input.form)}" is not a form ID.`);
  const read = await legacy("suggest_form", { action: "read", formId }, context);
  const current = record(read.form);
  if (!Array.isArray(current.items)) throw new HarperToolInputError(`Form ${formId} was not found in this conversation.`);
  if (current.state && current.state !== "open") throw new HarperToolInputError(`Form ${formId} is ${String(current.state)}; show a new form instead.`);
  const change = await formDraft(context, input);
  const items = (current.items as Row[]).map(item => change.items.find(next => next.id === item.id) ?? item);
  for (const next of change.items) if (!items.some(item => item.id === next.id)) items.push(next);
  const form = {
    kind: current.kind, items,
    title: change.title ?? current.title,
    positive: change.positive ?? current.positive,
    negative: change.negative ?? current.negative,
    relatedRefs: input.related === undefined ? current.relatedRefs : change.relatedRefs,
  };
  const saved = await legacy("suggest_form", { action: "update", formId, expectedRevision: Number(current.revision), form: withoutUndefined(form) }, context);
  // What they typed into the old revision stays theirs in the new one, as their screen carries it (forms/drafts.ts).
  const previous = parseCareerForm(read.form);
  const next = parseCareerForm(saved.form);
  if (previous && next && context.conversationId) {
    const { carryCareerFormDraftToRevision } = await import("@/lib/career/forms/drafts");
    await carryCareerFormDraftToRevision({ ...owner(context), conversationId: context.conversationId }, previous, next)
      .catch(error => console.warn("[career] form draft not carried to the new revision", error));
  }
  return saved;
}

export async function executeMessage(input: Record<string, unknown>, context: HarperToolContext) {
  const to = text(input.to) ?? "user";
  const body = text(input.body);
  const background = Boolean(context.backgroundInvocation);
  if (to === "harper_team") {
    if (!body) throw new HarperToolInputError("body is needed.");
    if (background) return { ok: false, status: "not_sent", modelOutput: "Nothing was passed on: a background run has no request from the person to the team." };
    return legacy("contact_harper_team", { message: body }, context);
  }
  if (to !== "user") throw new HarperToolInputError('to is "user" or "harper_team".');
  const parts: Array<{ label?: string; result: Row }> = [];
  if (input.form !== undefined) {
    if (context.harperChannel === "voice") throw new HarperToolInputError("Forms can't be shown in a call.");
    parts.push({ label: "Form", result: await reviseForm(context, input) });
  } else if (Array.isArray(input.form_items) && input.form_items.length) {
    if (context.harperChannel === "voice") throw new HarperToolInputError("Forms can't be shown in a call.");
    const saved = await legacy("suggest_form", { action: "create", form: await formDraft(context, input) }, context);
    parts.push({ label: "Form", result: saved });
  }
  const topic = text(input.coaching_topic);
  if (topic) {
    if (context.harperChannel !== "web_chat") throw new HarperToolInputError("Coaching cards appear only in Career web chat.");
    parts.push({ label: "Coaching", result: await coachingCard(context, topic, input.coaching_minutes) });
  }
  if (body && background) {
    // A run without the person present reaches them by email only. A sent email is also written into their
    // Career chat (finish_career_agent_email), so there is no separate chat message from a run.
    const covers = strings(input.covers);
    const subject = text(input.subject);
    if (!subject) throw new HarperToolInputError("subject is needed: a message from a run reaches them as an email.");
    const sent = await legacy("deliver_career_email", { action: "deliver", subject, body, sourceIds: covers.length ? covers : undefined }, context);
    parts.push({ label: "Email", result: sent });
    // The run's conclusion records that it reached them (chatTurn.ts); a refused or cancelled email did not.
    if (EMAIL_ON_ITS_WAY.has(String(sent.status)) && context.backgroundInvocation) context.backgroundInvocation.messageSent = true;
  } else if (body) {
    // An email reply turn is not a run without the person: its reply text is the email (chatTurn.ts). Read as
    // "already delivered", the old note ("in this live conversation your reply reaches the person") left 5 email
    // replies with no text, so nothing was sent (2026-12-05..09).
    const reply = context.harperChannel === "email" ? "the email reply in their thread" : "your reply";
    const note = `body was not sent. This turn answers the person's message, so only the text you write as ${reply} reaches them.`;
    if (!parts.length) return { ok: false, status: "not_sent", modelOutput: note };
    parts.push({ result: { modelOutput: note } });
  }
  if (!parts.length) throw new HarperToolInputError("body, form_items, form or coaching_topic is needed.");
  return combine(parts);
}

const formItemSchema = objectItems({
  id: str(),
  label: str(),
  description: str(),
  type: oneOf(FORM_ITEM_TYPES),
  value: {},
  before: str(),
  options: list(),
  changes: list(undefined, { type: "object" }),
  required: bool(),
  button: str(),
}, ["label", "type"]);

const coreProperties = {
  to: oneOf(["user", "harper_team"]),
  subject: str(),
  body: str(),
};
const formProperties = {
  form: str(),
  form_title: str(),
  form_items: list(undefined, formItemSchema),
  form_approve: str(),
  form_decline: str(),
  related: list(),
};
const restProperties = {
  coaching_topic: str(),
  coaching_minutes: oneOf([5, 10, 20]),
  covers: list(),
};

function view(channel: HarperChannel) {
  const voice = channel === "voice";
  return {
    // A run without the person present reaches them by email, like an email reply: its forms show no card.
    description: voice ? D.message : `${D.message}\n${channel === "web_chat" ? N.message_chat : N.message_email}`,
    parameters: params({ ...coreProperties, ...(voice ? {} : formProperties), ...restProperties }),
  };
}

export const MESSAGE_TOOLS: HarperToolDefinition[] = [
  {
    name: "message",
    ...view("web_chat"),
    channels: ALL_CHANNELS,
    legacy: ["contact_user", "deliver_career_email", "suggest_form", "contact_harper_team", "manage_career_coaching_activity"],
    view,
    execute: executeMessage,
  },
];
