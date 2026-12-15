import { TOOL_DESCRIPTIONS } from "@/lib/llm/toolDescriptions";
import { RESUME_ITEM_TYPE, keptResumeChanges, readResumeAnswer, resumeItemChangeIds, resumePersonChanges } from "./resumeItem";
import { z } from "zod";
import type { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import {
  toTalentMessageResponse,
  type TalentMessageRow,
  type TalentMessageResponse,
} from "@/lib/talentOnboarding/models";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";
import {
  careerFormToolDraftSchema,
  careerFormResponseInputSchema,
  findCareerFormAction,
  getCareerFormContent,
  isCareerActionChecklist,
  parseCareerForm,
  parseCareerFormResponse,
  parseCareerFormResponses,
  type CareerForm,
  type CareerFormItem,
  type CareerFormResponse,
  type CareerFormValue,
  type CareerSuggestionAnswer,
} from "./schema";
import {
  buildCareerFormResponseMessage,
  buildCareerSuggestionResponseMessage,
  formatCareerFormForModel,
  formatCareerFormResponseForModel,
} from "./format";
import { CareerFormError, selectedFileError } from "./responseError";

type Admin = ReturnType<typeof getTalentSupabaseAdmin>;
type Scope = { admin: Admin; userId: string; conversationId: string };
const formInputSchema = z.object({
  action: z.enum(["create", "update", "read", "list", "resolve", "answers"]),
  formId: z.number().int().positive().optional(),
  revision: z.number().int().positive().optional(),
  expectedRevision: z.number().int().positive().optional(),
  form: careerFormToolDraftSchema.optional(),
  beforeFormId: z.number().int().positive().optional(),
  query: z.string().optional(),
});

const actionProperties = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    message: { type: "string" },
  },
  required: ["id", "label", "message"],
  additionalProperties: false,
};
export const suggestFormTool = {
  type: "function" as const,
  function: {
    name: "suggest_form",
    description: TOOL_DESCRIPTIONS.suggest_form,
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["create", "update", "read", "list", "resolve", "answers"],
        },
        formId: { type: "integer" },
        revision: { type: "integer" },
        expectedRevision: { type: "integer" },
        beforeFormId: {
          type: "integer",
          description: "Pagination cursor returned by list",
        },
        query: {
          type: "string",
          description:
            "answers only: words for the questions to look up, in any language and with synonyms (for example: visa sponsorship 비자 후원). Omit to read the newest answers.",
        },
        form: {
          type: "object",
          description: "Structured form draft with the properties below.",
          properties: {
            kind: { type: "string", enum: ["form", "suggestion"],
              description: "form collects fields together; suggestion lists tasks the user can start individually." },
            title: { type: "string" },
            items: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  label: { type: "string" },
                  description: {
                    type: "string",
                    description:
                      "Visible question/change context, including why the user is being asked. ",
                  },
                  type: {
                    type: "string",
                    description:
                      "action (one task in a suggestion), text, textarea, select, multiselect, checkbox, consent (user opt-in; starts unchecked), change, document, markdown; other types display their content",
                  },
                  content: {
                    description:
                      "String or object. Action: {}. Inputs: value, options [{id,label}]. Checkbox: boolean value; a text value displays the terms and starts unchecked. Change: originalText, suggestedText, reason, documentId, entryId. Document: owned documentId, optional revision. Markdown: value.",
                    anyOf: [
                      { type: "string" },
                      { type: "object", additionalProperties: true },
                    ],
                  },
                  positive: { ...actionProperties, description: "For a suggestion row: the button label and the user request for that task alone." },
                  required: {
                    type: "boolean",
                    description: "The application itself requires this answer, as observed on the form. The user sees it marked required and is told when they approve with it empty.",
                  },
                },
                required: ["id", "label", "type", "content"],
                additionalProperties: false,
              },
            },
            positive: actionProperties,
            negative: actionProperties,
            relatedRefs: {
              description:
                "Link a review to the exact role or opportunity with {type:'role'|'opportunity',id}; the user can return to that review on its detail page. Other references include browser_session, document, URL or work. An answer wakes every active work reference. Preserve work links when reusing a shared question.",
              type: "array",
              items: {
                type: "object",
                properties: {
                  type: { type: "string" },
                  id: { type: "string" },
                },
                required: ["type", "id"],
                additionalProperties: false,
              },
            },
          },
          required: ["kind", "items"],
          additionalProperties: false,
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
};

async function assertConversation(scope: Scope) {
  const { data, error } = await scope.admin
    .from("talent_conversations")
    .select("id")
    .eq("id", scope.conversationId)
    .eq("user_id", scope.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Conversation not found");
}

async function assertDocumentOwnership(scope: Scope, documentIds: string[]) {
  if (!documentIds.length) return [];
  const ids = [...new Set(documentIds)];
  const { data, error } = await scope.admin
    .from("talent_documents")
    .select("id,revision,file_name")
    .eq("talent_id", scope.userId)
    .eq("is_deleted", false)
    .in("id", ids);
  if (error) throw new Error(error.message);
  if ((data?.length ?? 0) !== ids.length) throw new CareerFormError("file_unavailable", "Document not found");
  return data!;
}

export async function readCareerForm(
  scope: Scope & { formId: number; revision?: number }
) {
  let query = scope.admin
    .from("talent_messages")
    .select("*")
    .eq("user_id", scope.userId)
    .eq("conversation_id", scope.conversationId)
    .eq("message_type", "career_form")
    .contains("payload", { formId: scope.formId });
  if (scope.revision !== undefined)
    query = query.contains("payload", { revision: scope.revision });
  const { data, error } = await query
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const form = parseCareerForm(data?.payload);
  if (!data || !form || form.hidden) throw new CareerFormError("form_changed", "Form not found");
  const state = await (scope.admin.rpc as any)("read_career_form_status", {
    p_user_id: scope.userId, p_conversation_id: scope.conversationId,
    p_form_id: form.formId, p_revision: form.revision,
  });
  if (state.error) throw new Error(state.error.message);
  return { form: { ...form, state: state.data } as CareerForm, row: data as TalentMessageRow };
}

export async function readCareerFormResponses(
  scope: Scope & { formId: number }
) {
  const { data, error } = await scope.admin
    .from("talent_messages")
    .select("id,payload")
    .eq("user_id", scope.userId)
    .eq("conversation_id", scope.conversationId)
    .eq("message_type", "career_form_response")
    .contains("payload", { formId: scope.formId })
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) => {
    const response = parseCareerFormResponse(row.payload);
    return response ? [{ messageId: row.id, response }] : [];
  });
}

export async function listCareerForms(
  scope: Scope & { beforeFormId?: number }
) {
  await assertConversation(scope);
  let query = scope.admin
    .from("talent_messages")
    .select("id,payload")
    .eq("user_id", scope.userId)
    .eq("conversation_id", scope.conversationId)
    .eq("message_type", "career_form")
    .contains("payload", { revision: 1 })
    .or("payload->>hidden.is.null,payload->>hidden.eq.false");
  if (scope.beforeFormId) query = query.lt("id", scope.beforeFormId);
  const { data, error } = await query
    .order("id", { ascending: false })
    .limit(21);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const forms = await Promise.all(
    rows
      .slice(0, 20)
      .map((row) =>
        readCareerForm({ ...scope, formId: row.id }).then(
          (result) => result.form
        )
      )
  );
  return { forms, nextBeforeFormId: rows.length > 20 ? rows[19].id : null };
}

// The newest submitted answer per question. Consent boxes, documents and
// display-only items are left out: they belong to the application they were given for.
const ANSWER_RESPONSES = 30;
const ANSWER_ITEMS = 40;
const ANSWER_PREVIEW = 300;
const NOT_REUSABLE = new Set(["checkbox", "consent", "document", "resume", "markdown", "change"]);

function answerLabel(item: CareerFormItem, value: CareerFormValue | undefined) {
  if (value === undefined || value === null || NOT_REUSABLE.has(item.type)) return null;
  const options = getCareerFormContent(item).options;
  const labels = new Map<string, string>();
  for (const option of Array.isArray(options) ? options : []) {
    if (typeof option === "string") labels.set(option, option);
    else if (option && typeof option === "object" && typeof (option as { id?: unknown }).id === "string") {
      const { id, label } = option as { id: string; label?: unknown };
      labels.set(id, typeof label === "string" ? label : id);
    }
  }
  const parts = (Array.isArray(value) ? value : [value]).map((entry) =>
    typeof entry === "string" ? (labels.get(entry) ?? entry).trim() : String(entry));
  const text = parts.filter(Boolean).join(", ");
  return text || null;
}

const questionKey = (label: string) => label.toLowerCase()
  .replace(/[(（]?\b(?:required|optional)\b[)）]?|[(（]?(?:필수|선택)[)）]?/g, " ")
  .replace(/[\s*:?·•()（）]+/g, " ").trim();
// Latin words match from a word start ("visa" is not in "supervisor"); Korean words
// carry particles and compounds, so they match anywhere.
const mentions = (text: string, term: string) => /\p{Script=Hangul}/u.test(term)
  ? text.includes(term)
  : new RegExp(`(?:^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(text);

export async function readCareerFormAnswers(scope: Scope & { query?: string }) {
  await assertConversation(scope);
  const { data, error } = await scope.admin
    .from("talent_messages")
    .select("id,created_at,payload")
    .eq("user_id", scope.userId)
    .eq("conversation_id", scope.conversationId)
    .eq("message_type", "career_form_response")
    // A batch answer also saves one row per form; reading only those keeps each answer once.
    .not("payload->formSnapshot", "is", null)
    .order("id", { ascending: false })
    .limit(ANSWER_RESPONSES);
  if (error) throw new Error(error.message);
  const terms = [...new Set((scope.query ?? "").toLowerCase().split(/[\s,;\/·]+/u).filter((term) => term.length > 1))];
  const seen = new Set<string>();
  const answers: { formId: number; formTitle?: string; answeredAt: string; label: string; answer: string }[] = [];
  let more = false;
  for (const row of data ?? []) for (const response of parseCareerFormResponses(row.payload)) {
    const form = response.formSnapshot;
    // A declined review was not confirmed by the user, so its prefilled values are not facts.
    if (response.skipped || (response.actionId && response.actionId === form.negative?.id)) continue;
    const values = response.answers
      ? Object.fromEntries(response.answers.flatMap((answer) => answer.skipped ? [] : Object.entries(answer.values)))
      : response.values;
    for (const item of form.items) {
      const answer = answerLabel(item, values[item.id]);
      if (!answer) continue;
      const key = questionKey(item.label);
      if (seen.has(key)) continue;
      seen.add(key);
      const text = `${item.label} ${item.description ?? ""} ${answer}`.toLowerCase();
      if (terms.length && !terms.some((term) => mentions(text, term))) continue;
      if (answers.length >= ANSWER_ITEMS) { more = true; continue; }
      answers.push({ formId: form.formId, formTitle: form.title, answeredAt: String(row.created_at), label: item.label, answer: answer.replace(/\s+/g, " ") });
    }
  }
  return { answers, more, responsesRead: data?.length ?? 0 };
}

async function writeForm(
  scope: Scope,
  input: Record<string, unknown>
): Promise<TalentMessageRow> {
  const { data, error } = await (scope.admin.rpc as any)("write_career_form", {
    p_user_id: scope.userId,
    p_conversation_id: scope.conversationId,
    ...input,
  });
  if (error) throw new Error(error.message);
  const row = (data as { message?: TalentMessageRow })?.message ?? data;
  if (!row || typeof row.id !== "number")
    throw new Error("Form write returned no message");
  return row as TalentMessageRow;
}

export async function executeSuggestForm(
  args: Scope & {
    input: unknown;
    requestId?: string;
    workId?: string;
    onMessage?: (message: TalentMessageResponse) => void | Promise<void>;
  }
) {
  const input = formInputSchema.parse(args.input);
  if (input.action === "resolve") {
    if (!input.formId || !input.revision) throw new Error("Exact form revision required");
    await writeForm(args, { p_action: "resolve", p_form_id: input.formId, p_revision: input.revision,
      p_payload: { reason: "Handled in the conversation", sourceRequestId: args.requestId }, p_request_id: args.requestId });
    return { ok: true, modelOutput: `Form ${input.formId} revision ${input.revision} no longer needs user input. This does not submit an application.` };
  }

  if (input.action === "answers") {
    const result = await readCareerFormAnswers({ ...args, query: input.query });
    const scopeText = input.query?.trim() ? ` matching "${input.query.trim()}"` : "";
    return {
      ok: true,
      ...result,
      modelOutput: result.answers.length
        ? [
            `The user's earlier submitted form answers${scopeText}, newest answer per question first. They are facts the user gave for those forms; they grant no consent or approval.`,
            ...result.answers.map((entry) =>
              `- ${entry.label}: ${entry.answer.length > ANSWER_PREVIEW ? `${entry.answer.slice(0, ANSWER_PREVIEW)}… (full text: read form ${entry.formId})` : entry.answer} (form ${entry.formId}${entry.formTitle ? ` "${entry.formTitle}"` : ""}, ${formatLlmDateTime(entry.answeredAt)})`),
            ...(result.more ? ["More earlier answers exist; pass query words to narrow them."] : []),
          ].join("\n")
        : `No earlier submitted form answers${scopeText} in the newest ${result.responsesRead} responses.`,
    };
  }

  if (input.action === "list") {
    const result = await listCareerForms({
      ...args,
      beforeFormId: input.beforeFormId,
    });
    return {
      ok: true,
      ...result,
      modelOutput: [
        ...result.forms.map(
          (form) =>
            `Form ${form.formId}, revision ${form.revision} (${form.kind}): ${form.title ?? form.items.map((item) => item.label).join(", ")}`
        ),
        `Next beforeFormId: ${result.nextBeforeFormId ?? "none"}`,
      ].join("\n"),
    };
  }
  if (input.action === "read") {
    if (!input.formId) throw new Error("formId is required");
    const { form } = await readCareerForm({
      ...args,
      formId: input.formId,
      revision: input.revision,
    });
    const responses = await readCareerFormResponses({
      ...args,
      formId: form.formId,
    });
    return {
      ok: true,
      formId: form.formId,
      revision: form.revision,
      form,
      responses,
      modelOutput: [
        formatCareerFormForModel(form),
        ...responses.map(
          ({ messageId, response }) =>
            `Response message ${messageId}:\n${formatCareerFormResponseForModel(response)}`
        ),
      ].join("\n\n"),
    };
  }
  if (!input.form) throw new Error("form is required");
  // The previous runtime's delegated work waits for its form's answer, so the form belongs to the work and closes with
  // it (career_form_revision_state). A Harper delegated run reports and ends; its form is answered in the conversation
  // that handed the work over, so it is not tied to the work, or it would close the moment the run finished.
  if (args.workId && !isHarperRuntime()) input.form.relatedRefs = [...(input.form.relatedRefs ?? []).filter(ref => ref.type !== "work" || ref.id !== args.workId), { type: "work", id: args.workId }];
  await assertConversation(args);
  const documents = await assertDocumentOwnership(
    args,
    input.form.items.flatMap((item) => {
      const content = getCareerFormContent(item);
      return typeof content.documentId === "string" ? [content.documentId] : [];
    })
  );
  // Display the owned document revision without rendering an attachment. The
  // selected revision is checked and pinned when the user submits a selection.
  for (const item of input.form.items) {
    const content = getCareerFormContent(item);
    if (typeof content.documentId !== "string") continue;
    if (typeof content.snapshot_id === "string") {
      const { readPinnedAttachmentReference } = await import("../externalOperations/attachments");
      const file = await readPinnedAttachmentReference(args, content.snapshot_id);
      if (file.documentId !== content.documentId || (typeof content.revision === "number" && file.revision !== content.revision))
        throw new Error("Attachment snapshot does not match the selected document revision");
      item.content = { ...content, revision: file.revision, fileName: file.name };
      continue;
    }
    const document = documents.find(row => row.id === content.documentId)!;
    if (typeof content.revision === "number" && content.revision !== document.revision)
      throw new Error("Document revision changed");
    item.content = { ...content, revision: document.revision, fileName: document.file_name };
  }
  if (input.action === "update" && (!input.formId || !input.expectedRevision))
    throw new Error("formId and expectedRevision are required for update");
  // #1 후보자 링크: an application mail's form always offers the link box (shareLinks/formGuard.ts), asked once when a
  // start form for the same roles already offered it.
  const { looksLikeWebApplicationReview, withProfileLinkBox } = await import("@/lib/shareLinks/formGuard");
  const reviewRoles = looksLikeWebApplicationReview(input.form)
    ? (input.form.relatedRefs ?? []).filter(ref => ref.type === "role").map(ref => String(ref.id)) : [];
  const startFormOffersLink = reviewRoles.length > 0
    && await (await import("@/lib/shareLinks/approvedLink.server")).startFormOffersProfileLink(args, reviewRoles);
  const guarded = withProfileLinkBox(input.form, { startFormOffersLink });
  input.form = guarded.form;
  // #13·#25 같은 질문 반복: a new application form starts with the user's earlier answers to the same questions
  // (forms/prefill.ts). An update is saved as the writer sent it, so an answer it cleared stays cleared.
  const prefill = input.action === "create"
    ? await (await import("./prefill")).prefillFromEarlierAnswers(input.form, { answers: () => readCareerFormAnswers(args), questionKey })
    : { form: input.form, note: "" };
  input.form = prefill.form;
  const row = await writeForm(args, {
    p_action: input.action,
    p_form_id: input.formId ?? null,
    p_expected_revision: input.expectedRevision ?? null,
    p_payload: { ...input.form, presentationDeferred: true },
    p_content: "",
    p_request_id: args.requestId ?? null,
  });
  const form = parseCareerForm(row.payload);
  if (!form) throw new Error("Form write returned invalid payload");
  return {
    ok: true,
    formId: form.formId,
    revision: form.revision,
    form,
    modelOutput: [
      form.relatedRefs?.some(ref => ref.type === "role" || ref.type === "opportunity")
        ? "Saved for review on the linked opportunity."
        : form.relatedRefs?.some(ref => ref.type === "work")
          ? "Saved. This review is available on opportunities linked to its work."
          : "Saved.",
      guarded.added ? (isHarperRuntime()
        ? "Added the 'Harper 후보 요약 링크 넣기' checkbox (checked by default): this form reviews an application (a document to a company address, or a web application). A web submission follows this box when the browser run carries the role (relate the form to it); for an email, while the person keeps it checked, send_as_user summary_link names the role, on every retried send too."
        : "Added the 'Harper 후보 요약 링크 넣기' checkbox (checked by default): this form reviews an application (a document to a company address, or a web application). For a web application code follows this box at use_browser(submit) (link it to the role with relatedRefs); for a mail, if the user keeps it checked, pass profile_link (company name and posting title) to write_email, and again on every retried send.") : "",
      prefill.note,
      formatCareerFormForModel(form),
    ].filter(Boolean).join("\n"),
  };
}

function validateResponse(
  form: CareerForm,
  input: {
    itemId?: string;
    actionId?: string;
    message?: string;
    skipped?: boolean;
    values: CareerFormResponse["values"];
  }
) {
  if (input.itemId && !form.items.some((item) => item.id === input.itemId))
    throw new CareerFormError("invalid_answer", "Form item not found");
  if (input.actionId) {
    if (!findCareerFormAction(form, input.actionId, input.itemId))
      throw new CareerFormError("invalid_answer", "Form action not found");
  }
  if (form.kind === "form" && input.itemId) throw new CareerFormError("invalid_answer", "Submit the whole form together");
  for (const id of Object.keys(input.values)) {
    if (
      !form.items.some((item) => item.id === id) ||
      (input.itemId && id !== input.itemId)
    )
      throw new CareerFormError("invalid_answer", "Form item not found");
    const item = form.items.find(item => item.id === id)!;
    const value = input.values[id];
    if ((item.type === "checkbox" || item.type === "consent") && typeof value !== "boolean") throw new CareerFormError("invalid_answer", "Checkbox value must be boolean");
    if (item.type === RESUME_ITEM_TYPE) {
      const ids = new Set(resumeItemChangeIds(item));
      if (!value || typeof value !== "object") throw new CareerFormError("invalid_answer", "A resume answer lists the kept changes");
      const answer = readResumeAnswer(item, value);
      if (answer.kept.some(id => !ids.has(id)) || Object.keys(answer.edits).some(place => !place.startsWith("/") && !ids.has(place.split("/")[0])))
        throw new CareerFormError("invalid_answer", "Unknown resume change");
    } else if (value && typeof value === "object" && !Array.isArray(value)) throw new CareerFormError("invalid_answer", "Only a resume takes edits by place");
    if (["select", "multiselect"].includes(item.type)) {
      const options = getCareerFormContent(item).options;
      const ids = new Set((Array.isArray(options) ? options : []).map(option => typeof option === "string" ? option : option?.id));
      if (item.type === "select" && (typeof value !== "string" || (value !== "" && !ids.has(value)))) throw new CareerFormError("invalid_answer", "Unknown selected option");
      if (item.type === "multiselect" && (!Array.isArray(value) || value.some(selected => !ids.has(selected)))) throw new CareerFormError("invalid_answer", "Unknown selected option");
    }
  }
}

export async function respondToCareerForm(args: Scope & { input: unknown }) {
  const input = careerFormResponseInputSchema.parse(args.input);
  const previous = await args.admin.from("talent_messages").select("*")
    .eq("user_id", args.userId).eq("conversation_id", args.conversationId).eq("message_type", "career_form_response")
    .eq("payload->>requestId", input.requestId).maybeSingle();
  if (previous.error) throw new Error(previous.error.message);
  if (previous.data) return toTalentMessageResponse(previous.data as TalentMessageRow);

  const response = await prepareCareerFormResponse(args);
  const row = await writeForm(args, {
    p_action: "respond", p_form_id: response.formId, p_revision: response.revision,
    p_payload: response, p_request_id: input.requestId,
    p_content: response.answers
      ? buildCareerSuggestionResponseMessage(response.formSnapshot, response.answers)
      : buildCareerFormResponseMessage(response.formSnapshot, response.actionId, response.values, response.itemId, response),
  });
  return toTalentMessageResponse(row);
}

export async function prepareCareerFormResponse(args: Scope & { input: unknown; batch?: boolean }) {
  const input = careerFormResponseInputSchema.parse(args.input);
  const { form } = await readCareerForm({
    ...args,
    formId: input.formId,
    revision: input.revision,
  });
  if (form.state !== "open") throw new CareerFormError("form_changed", "Form changed or closed; review the current form");
  if (isCareerActionChecklist(form)) {
    const answer = input.answers?.[0];
    const item = form.items.find(row => row.id === answer?.itemId);
    if (args.batch || input.answers?.length !== 1 || !answer || !item?.positive ||
      answer.actionId !== item.positive.id || answer.skipped || answer.message !== undefined ||
      Object.keys(answer.values).length)
      throw new CareerFormError("invalid_answer", "Choose the action on one checklist item");
  }
  let answers: CareerSuggestionAnswer[] | undefined;
  if (form.kind === "suggestion" && !args.batch) {
    if (!input.answers?.length)
      throw new CareerFormError("invalid_answer",
        "At least one suggestion answer is required"
      );
    if (
      input.itemId ||
      input.actionId ||
      input.message !== undefined ||
      input.skipped !== undefined ||
      Object.keys(input.values).length
    )
      throw new CareerFormError("invalid_answer", "A suggestion batch cannot include a separate response");
    const ids = new Set(input.answers.map((answer) => answer.itemId));
    // Partial answers wake only the linked work; duplicate or foreign IDs are invalid.
    if (
      ids.size !== input.answers.length ||
      input.answers.some(answer => !form.items.some(item => item.id === answer.itemId))
    )
      throw new CareerFormError("invalid_answer",
        "Each submitted answer must identify a distinct current form item"
      );
    for (const answer of input.answers) {
      if (!answer.actionId && answer.message === undefined && !answer.skipped && !Object.keys(answer.values).length) throw new CareerFormError("invalid_answer", "Answer content required");
      validateResponse(form, answer);
    }
    answers = input.answers;
  } else {
    if (input.answers)
      throw new CareerFormError("invalid_answer",
        "Review forms use a saved action, not a suggestion batch"
      );
    validateResponse({ ...form, kind: "form" }, input);
  }
  const submitted = answers ?? [input];
  const documents = await assertDocumentOwnership(
    args,
    submitted.flatMap((answer) =>
      form.items.flatMap((item) =>
        item.type === "document" &&
        typeof answer.values[item.id] === "string" &&
        answer.values[item.id]
          ? [String(answer.values[item.id])]
          : []
      )
    )
  );
  const response: CareerFormResponse = {
    formId: form.formId,
    revision: form.revision,
    requestId: input.requestId,
    formSnapshot: form,
    ...(answers
      ? { answers, values: {} }
      : {
          ...(input.itemId ? { itemId: input.itemId } : {}),
          ...(input.actionId ? { actionId: input.actionId } : {}),
          ...(input.message !== undefined ? { message: input.message } : {}),
          ...(input.skipped !== undefined ? { skipped: input.skipped } : {}),
          values: input.values,
        }),
  };
  // The submitted selection is pinned independently of later document edits.
  const selectedFiles: NonNullable<CareerFormResponse["selectedFiles"]> = [];
  for (const answer of submitted) for (const item of form.items) {
    const documentId = answer.values[item.id];
    if (item.type !== "document" || typeof documentId !== "string" || !documentId) continue;
    const content = getCareerFormContent(item);
    const { prepareAttachments } = await import("../externalOperations/attachments");
    const [file] = await prepareAttachments({ ...args, requestId: input.requestId }, [{ document_id: documentId,
      ...(documentId === content.documentId && typeof content.revision === "number" ? { revision: content.revision } : {}),
      ...(documentId === content.documentId && typeof content.snapshot_id === "string" ? { snapshot_id: content.snapshot_id } : {}),
    }]).catch((cause: unknown) => {
      throw selectedFileError(cause, { documentId, revision: documents.find(row => row.id === documentId)!.revision });
    });
    if (!file.snapshotId) throw new Error("Selected file could not be pinned");
    selectedFiles.push({ itemId: item.id, documentId, revision: file.revision ?? null, snapshotId: file.snapshotId, fileName: file.name });
  }
  // A resume item goes out as its resume with the changes they kept, made now from those exact changes (resumeItem.ts).
  for (const answer of submitted) for (const item of form.items) {
    if (item.type !== RESUME_ITEM_TYPE || (answers && !(item.id in answer.values))) continue;
    const content = getCareerFormContent(item);
    if (typeof content.documentId !== "string") continue;
    const { data: base, error: baseError } = await args.admin.from("talent_documents").select("id,file_name,structured_content")
      .eq("talent_id", args.userId).eq("id", content.documentId).eq("is_deleted", false).maybeSingle();
    if (baseError) throw new Error(baseError.message);
    if (!base) throw new CareerFormError("file_unavailable", `${item.label}: the resume it starts from is no longer there`);
    let kept: ReturnType<typeof keptResumeChanges>;
    let typed: ReturnType<typeof resumePersonChanges>;
    try {
      const content = (base.structured_content as { content?: unknown } | null)?.content;
      kept = keptResumeChanges(item, answer.values[item.id], content);
      typed = resumePersonChanges(item, answer.values[item.id], content);
    } catch (cause) {
      throw new CareerFormError("invalid_answer", `${item.label}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    let documentId = content.documentId;
    let revision = typeof content.revision === "number" ? content.revision : undefined;
    if (kept.length || typed.length) {
      const { generateResume } = await import("@/lib/resumes/service");
      // Named for the posting it goes to, so their documents tell this version from the one it came from.
      const target = await applicationTargetRole(args, form);
      const person = (base.structured_content as { content?: { basics?: { name?: unknown } } } | null)?.content?.basics?.name;
      const made = await generateResume({
        admin: args.admin, userId: args.userId, userMessageId: input.requestId, requestId: `${input.requestId}:${item.id}`,
        personChanges: typed,
        input: {
          action: "copy", document_id: content.documentId, expected_revision: revision, changes: kept,
          document_name: target && typeof person === "string" && person.trim()
            ? `${person.trim()} — ${[target.company, target.title].filter(Boolean).join(" ")}` : base.file_name,
          ...(target ? { target_role: target } : {}),
        },
      });
      documentId = made.documentId;
      revision = made.revision ?? undefined;
    }
    const { prepareAttachments } = await import("../externalOperations/attachments");
    const [file] = await prepareAttachments({ ...args, requestId: `${input.requestId}:${item.id}` }, [{ document_id: documentId,
      ...(typeof revision === "number" ? { revision } : {}) }]);
    if (!file.snapshotId) throw new Error("Selected file could not be pinned");
    selectedFiles.push({ itemId: item.id, documentId, revision: file.revision ?? null, snapshotId: file.snapshotId, fileName: file.name });
  }
  if (selectedFiles.length) response.selectedFiles = selectedFiles;
  return response;
}

/** The one posting a form applies to (its related role), as a resume's target; none when it covers several or none. */
async function applicationTargetRole(scope: Pick<Scope, "admin">, form: CareerForm) {
  const roleIds = [...new Set((form.relatedRefs ?? []).filter(ref => ref.type === "role").map(ref => ref.id))];
  if (roleIds.length !== 1) return null;
  const { data } = await (scope.admin.from as any)("company_roles").select("name,company_workspace:company_workspace(company_name)")
    .eq("role_id", roleIds[0]).maybeSingle();
  const title = typeof data?.name === "string" ? data.name.trim() : "";
  if (!title) return null;
  const company = typeof data?.company_workspace?.company_name === "string" ? data.company_workspace.company_name.trim() : "";
  return { title, ...(company ? { company } : {}) };
}

/**
 * The application forms waiting on the person in this conversation (the postings one would submit, or the earlier flow's
 * start form), each with the message of its open revision.
 */
export async function readOpenApplicationForms(scope: Pick<Scope, "admin" | "userId" | "conversationId">) {
  const { data, error } = await (scope.admin.rpc as any)("read_open_career_forms", { p_user_id: scope.userId, p_conversation_id: scope.conversationId });
  if (error) throw new Error(error.message);
  const { approvalSubmitsApplication, looksLikeApplicationStart } = await import("@/lib/shareLinks/formGuard");
  return ((data ?? []) as Array<{ id?: number; created_at?: string | null; payload?: Record<string, unknown> }>).flatMap(row => {
    const form = parseCareerForm({ ...(row.payload ?? {}), formId: row.payload?.formId ?? row.id });
    return form && !form.hidden && (approvalSubmitsApplication(form) || looksLikeApplicationStart(form))
      ? [{ formId: form.formId, title: form.title ?? "", messageId: Number(row.id), createdAt: String(row.created_at ?? "") }]
      : [];
  });
}

export async function hideCareerForm(scope: Scope & { formId: number }) {
  return writeForm(scope, { p_action: "hide", p_form_id: scope.formId });
}
