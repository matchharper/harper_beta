import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ChevronDown } from "lucide-react";
import { useCareerFormReference } from "./CareerFormReferenceProvider";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { MuteButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Radio } from "@/components/ui/radio";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useOptionalCareerChatPanelContext } from "../CareerChatPanelContext";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import { CareerFormCheckboxRow, CareerFormField, isCareerFormCheckbox } from "./CareerFormCard";
import { CareerChecklistRows } from "./CareerChecklistRows";
import { careerFormDraftsKey, useApplicationComposerDraft } from "./useApplicationComposerDraft";
import { formatCareerDocumentLink } from "@/lib/career/documentLinks";
import type { CareerFormErrorCode } from "@/lib/career/forms/responseError";
import { approvalSubmitsApplication, isProfileLinkBox } from "@/lib/shareLinks/formGuard";
import { CareerShareLinkPreview } from "./CareerShareLinkPreview";
import { carryCareerFormDraft } from "@/lib/career/forms/carryDraft";
import { scheduleCareerFormDraftSave } from "./formDraftSync";
import { emptyRequiredItems, getCareerFormContent, getCareerFormInitialValues, getCareerSuggestionAnswers, isCareerActionChecklist, parseCareerForm, parseCareerFormResponse, type CareerForm, type CareerFormItem, type CareerFormValue, type CareerFormResponse } from "@/lib/career/forms/schema";
import { arrangeCareerFormItems } from "@/lib/career/forms/arrange";
import { CareerSubmitConfirmModal } from "./CareerSubmitConfirmModal";

/** draft: what they typed and haven't sent, saved on the server as they type (forms/drafts.ts), from any device. */
export type FormEntry = { form: CareerForm; responses: CareerFormResponse[]; draft?: { revision: number; values: Record<string, CareerFormValue> } };
// The server says why it did not save an answer with a code only; its own text never reaches the screen.
type Refusal = { code: CareerFormErrorCode; retryable: boolean };
// `refusal` is absent when the connection failed. `repeats` counts the same answers failing the same way in a row.
type Failure = { key: string; repeats: number; refusal?: Refusal; forms: CareerForm[]; values: Record<string, CareerFormValue>[] };
export const formKey = (conversationId: string | undefined, formId: number) => ["career-form-references", conversationId, formId] as const;

/** One form and its saved answers, as every reference of it reads them (they share the query cache). */
export async function fetchCareerFormEntry(
  fetchWithAuth: ReturnType<typeof useCareerApi>["fetchWithAuth"],
  conversationId: string,
  formId: number
): Promise<FormEntry> {
  const result = await fetchWithAuth(`/api/talent/forms?conversationId=${encodeURIComponent(conversationId)}&formId=${formId}`);
  if (!result.ok) throw new Error("Form unavailable");
  const data = await result.json();
  const form = parseCareerForm(data.form);
  if (!form || form.formId !== formId) throw new Error("Form unavailable");
  const responses = (Array.isArray(data.responses) ? data.responses : [])
    .flatMap((entry: { response?: unknown }) => {
      const response = parseCareerFormResponse(entry.response);
      return response?.formId === formId ? [response] : [];
    });
  const draft = data.draft && typeof data.draft === "object" && data.draft.revision === form.revision
    && data.draft.values && typeof data.draft.values === "object" ? { revision: form.revision, values: data.draft.values } : undefined;
  return { form, responses, ...(draft ? { draft } : {}) };
}

type Draft = { form: CareerForm; values: Record<string, CareerFormValue>; actionId?: string };
const isDraft = (value: unknown): value is Draft => Boolean(value && typeof value === "object" &&
  parseCareerForm((value as Draft).form) && (value as Draft).values && typeof (value as Draft).values === "object");

/**
 * The action "모두 승인" sends for a form: its own approval, unless the person already chose to decline it. A form
 * without an approval keeps the person's own choice.
 */
export function approvedAction(form: CareerForm, chosen?: string) {
  if (chosen && chosen === form.negative?.id) return chosen;
  return form.positive?.id ?? chosen;
}

/**
 * Theme B's form in a sheet or beside the chat. `fill`: every level that carries data-career-form-fill grows to the
 * height, so the answering bar can sit on the bottom edge (mt-auto). The bar is white like the panel, its buttons
 * full size and each as wide as its words ask, so a long one stays on one line on a phone. Beside the chat (md:) the
 * bar reaches the panel's edges and its bottom, over what scrolls under it.
 */
const DOTS_FORM = {
  fill: "data-[career-form-fill]:flex data-[career-form-fill]:flex-[1_0_auto] data-[career-form-fill]:flex-col",
  bar: cn(
    "mt-auto bg-white",
    "md:-mx-6 md:bottom-[calc(var(--career-dots-scroll-bottom,0px)*-1)] md:mb-[calc(var(--career-dots-scroll-bottom,0px)*-1)] md:px-6 md:pb-4",
    "[&>button]:h-11 [&>button]:flex-auto [&>button]:rounded-full [&>button]:px-3.5 [&>button]:text-dots-body"
  ),
} as const;

/**
 * A reference reads existing forms. It never creates, reopens or submits one.
 * `sheet`: shown in a mobile bottom sheet that carries the title, so the cards drop their glass and the buttons that
 * answer stay at the sheet's bottom while the person scrolls and types.
 */
export function CareerInlineForms({ formIds, grouped = false, origin, onOriginChange, sheet = false }: {
  formIds: number[];
  grouped?: boolean;
  origin?: { conversationId: string; revision: number };
  onOriginChange?: () => void;
  sheet?: boolean;
}) {
  const context = useOptionalCareerChatPanelContext();
  const { fetchWithAuth } = useCareerApi();
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  const client = useQueryClient();
  const id = useId();
  const [open, setOpen] = useState(!grouped || sheet);
  const reveal = useCallback(() => setOpen(true), []);
  const { ref: formReferenceRef, owns: ownsForm, reveal: revealForm } = useCareerFormReference(formIds, reveal);
  const ownedIds = formIds.filter(ownsForm);
  const [pending, setPending] = useState(false);
  const [pressed, setPressed] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const lastFailure = useRef<{ key: string; repeats: number } | undefined>(undefined);
  const [notified, setNotified] = useState<string>();
  const [notifying, setNotifying] = useState(false);
  const notifyLock = useRef(false);
  // Approving with required answers empty: the first press names them, the next press with the same answers sends.
  const [emptyRequiredNotice, setEmptyRequiredNotice] = useState<{ signature: string; labels: string[] } | null>(null);
  // Forms whose folded answers (filled from their record) the person opened; folded until they do.
  const [unfoldedForms, setUnfoldedForms] = useState<ReadonlySet<number>>(() => new Set());
  // Approving a form that submits applications waits for one more press in the dialog that names where it goes.
  const [confirming, setConfirming] = useState<{ action?: string; approveAll: boolean; roles: string[] } | null>(null);
  const lock = useRef(false);
  const request = useRef<{ signature: string; id: string } | undefined>(undefined);
  const carousel = useRef<HTMLDivElement>(null);
  const conversationId = origin?.conversationId ?? context?.conversationId ?? undefined;
  const [drafts, setDrafts] = useApplicationComposerDraft<Draft>(
    careerFormDraftsKey(context?.user?.id, conversationId), isDraft);
  const queries = useQueries({ queries: formIds.map(formId => ({
    queryKey: formKey(conversationId, formId),
    enabled: Boolean(conversationId),
    queryFn: () => fetchCareerFormEntry(fetchWithAuth, conversationId!, formId),
    refetchOnWindowFocus: true,
    refetchInterval: open ? 5000 : false,
  })) });
  const allEntries = queries.flatMap(query => query.data ? [query.data] : []);
  // A new revision can move this review to a different opportunity.
  const originChanged = Boolean(origin && allEntries.some(entry => entry.form.revision !== origin.revision));
  const entries = allEntries.filter(entry => ownsForm(entry.form.formId) && !originChanged);
  const latest = entries.map(entry => entry.form);
  // A saved answer is authoritative, even when another reference still has a draft.
  const shown = latest.map(form => form.state === "open" && !isCareerActionChecklist(form) ? drafts[form.formId]?.form ?? form : form);
  const editable = latest.filter(form => form.state === "open" && !form.hidden && !isCareerActionChecklist(form));
  const changed = editable.some(form => drafts[form.formId] && drafts[form.formId].form.revision !== form.revision);
  // Harper revised a form they were typing into: the new revision takes over with what they typed (forms/carryDraft.ts).
  const revised = editable.filter(form => drafts[form.formId] && drafts[form.formId].form.revision < form.revision)
    .map(form => `${form.formId}@${form.revision}`).join(",");
  useEffect(() => {
    if (!revised) return;
    setDrafts(current => Object.fromEntries(Object.entries(current).map(([formId, draft]) => {
      const next = editable.find(form => String(form.formId) === formId);
      return next && draft.form.revision < next.revision
        ? [formId, { form: next, values: carryCareerFormDraft(draft.form, draft.values, next) }] : [formId, draft];
    })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per revision that moved
  }, [revised]);
  const unavailable = !conversationId || queries.some((query, index) => ownsForm(formIds[index]) && (query.isError || !query.data));
  // A failure stays until a form it covers is answered, for example from another window.
  const failed = failure?.forms.some(form => !latest.some(entry => entry.formId === form.formId && entry.state === "answered")) ? failure : null;
  const errorText: Record<CareerFormErrorCode, string> = {
    form_changed: t("career.forms.error.form_changed", "그사이 질문이 바뀌었거나 닫혔어요. 최신 질문을 확인한 뒤 다시 보내 주세요."),
    file_unavailable: t("career.forms.error.file_unavailable", "고른 파일을 지원서에 붙일 수 없어요. 다른 파일을 고르거나 Harper에게 알려 주세요."),
    file_render_unavailable: t("career.forms.error.file_render_unavailable", "지금은 Harper가 만든 문서를 PDF로 만들 수 없어요. 다시 눌러도 같아요. 직접 올린 파일을 고르거나 Harper에게 알려 주세요."),
    file_render_failed: t("career.forms.error.file_render_failed", "Harper가 만든 문서를 PDF로 만들지 못했어요. 잠시 뒤 다시 눌러 주세요. 계속 안 되면 직접 올린 파일을 고르거나 Harper에게 알려 주세요."),
    invalid_answer: t("career.forms.error.invalid_answer", "보낸 답 중에 받을 수 없는 값이 있어요. 답을 확인한 뒤 다시 보내 주세요."),
    unexpected: t("career.forms.error.unexpected", "답을 저장하지 못했어요. 작성 내용은 그대로예요. 잠시 뒤 다시 눌러 주세요."),
  };
  // Sent as the person's own chat message, so Harper wakes the usual way and can show the review with another file.
  const notifyText: Partial<Record<CareerFormErrorCode, string>> = {
    file_unavailable: t("career.forms.error.notify_message.file_unavailable", "답을 보내려는데 고른 파일을 지원서에 붙일 수 없대. 다른 파일로 다시 보여줘."),
    file_render_unavailable: t("career.forms.error.notify_message.file_render_unavailable", "답을 보내려는데 고른 문서를 지금은 PDF로 만들 수 없대. 내가 올린 원본 파일로 다시 보여줘."),
    file_render_failed: t("career.forms.error.notify_message.file_render_failed", "답을 보내려는데 고른 문서를 PDF로 만드는 게 계속 실패해. 내가 올린 원본 파일로 다시 보여줘."),
    unexpected: t("career.forms.error.notify_message.unexpected", "답을 보내려는데 계속 저장이 안 돼. 확인해줘."),
  };
  // A file that cannot be attached is offered at once; a failure that may pass, once the same press failed twice.
  // The message goes to the open chat, so a review from another conversation does not offer it.
  const notice = failed?.refusal && (!failed.refusal.retryable || failed.repeats > 1) && context?.conversationId === conversationId
    ? notifyText[failed.refusal.code] : undefined;
  const readRefusal = (body: unknown): Refusal => {
    const { code, retryable } = (body ?? {}) as { code?: unknown; retryable?: unknown };
    return typeof code === "string" && Object.hasOwn(errorText, code)
      ? { code: code as CareerFormErrorCode, retryable: retryable === true } : { code: "unexpected", retryable: true };
  };
  const notify = async (shown: Failure, text: string) => {
    if (!context || notifyLock.current) return;
    // Each form with the file chosen in it, as a document link Harper can open.
    const lines = shown.forms.flatMap((form, index) => [form.title, ...form.items.flatMap(item => {
      const documentId = shown.values[index][item.id];
      if (item.type !== "document" || typeof documentId !== "string" || !documentId) return [];
      const content = getCareerFormContent(item);
      return [formatCareerDocumentLink({ id: documentId, title: documentId === content.documentId && typeof content.fileName === "string"
        ? content.fileName : t("career.forms.response.file", "첨부 파일") })];
    })]);
    notifyLock.current = true; setNotifying(true);
    try {
      await context.onSendChatMessage({ text: [text, ...lines].filter(Boolean).join("\n"), onSuccess: () => setNotified(shown.key) });
    } finally {
      notifyLock.current = false; setNotifying(false);
    }
  };
  // Several reviews in one reply (for example applications prepared together) can be approved with one press.
  const approvable = editable.filter(form => form.positive);
  const approving = approvable.filter(form => approvedAction(form, drafts[form.formId]?.actionId) === form.positive?.id).length;
  // What they typed on another device or before a reload; this device's own draft comes first.
  const savedDraft = (form: CareerForm) => {
    const draft = allEntries.find(entry => entry.form.formId === form.formId)?.draft;
    return draft?.revision === form.revision ? { ...getCareerFormInitialValues(form), ...draft.values } : undefined;
  };
  const update = (form: CareerForm, values: Record<string, CareerFormValue>, actionId?: string) => {
    setDrafts(current => ({ ...current, [form.formId]: { form, values, ...(actionId ? { actionId } : {}) } }));
    if (!conversationId || isCareerActionChecklist(form)) return;
    scheduleCareerFormDraftSave(`${conversationId}:${form.formId}`, () => fetchWithAuth("/api/talent/forms/draft", {
      method: "POST", body: JSON.stringify({ conversationId, formId: form.formId, revision: form.revision, values }),
    }));
  };
  const submitChecklistRow = async (form: CareerForm, itemId: string, actionId: string, requestId: string) => {
    if (!conversationId) throw new Error("Conversation unavailable");
    const queryKey = formKey(conversationId, form.formId);
    try {
      const result = await fetchWithAuth("/api/talent/forms", { method: "POST", body: JSON.stringify({
        conversationId, formId: form.formId, revision: form.revision, requestId,
        answers: [{ itemId, actionId, values: {} }], values: {},
      }) });
      if (!result.ok) throw new Error("Response not confirmed");
      const { message } = await result.json();
      const saved = parseCareerFormResponse(message?.formResponse);
      if (!saved || !getCareerSuggestionAnswers(form, [saved])[itemId]) throw new Error("Missing item receipt");
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData<FormEntry>(queryKey, current => {
        if (!current || current.form.revision !== form.revision) return current;
        const responses = [...current.responses.filter(entry => entry.requestId !== saved.requestId), saved];
        return { ...current, responses };
      });
    } catch (error) {
      const refreshed = await queries[formIds.indexOf(form.formId)].refetch();
      if (!getCareerSuggestionAnswers(form, refreshed.data?.responses ?? [])[itemId]) throw error;
    } finally {
      for (const key of ["career-message-history", "career-open-forms", "career-action-items"])
        void client.invalidateQueries({ queryKey: [key, conversationId] });
    }
  };
  const submit = async (singleAction?: string, approveAll = false) => {
    if (!conversationId || lock.current || changed || unavailable || !editable.length) return;
    const submittedDrafts = { ...drafts };
    const responses = editable.map(form => {
      const actionId = approveAll ? approvedAction(form, drafts[form.formId]?.actionId) : singleAction ?? drafts[form.formId]?.actionId;
      return { formId: form.formId, revision: form.revision,
        values: drafts[form.formId]?.values ?? savedDraft(form) ?? getCareerFormInitialValues(form), ...(actionId ? { actionId } : {}) };
    });
    const signature = JSON.stringify(responses);
    const emptyRequired = responses.flatMap(response => {
      const form = editable.find(entry => entry.formId === response.formId);
      return form && response.actionId && response.actionId === form.positive?.id
        ? emptyRequiredItems(form, response.values).map(item => item.label) : [];
    });
    if (emptyRequired.length && emptyRequiredNotice?.signature !== signature) {
      setEmptyRequiredNotice({ signature, labels: emptyRequired });
      return;
    }
    setEmptyRequiredNotice(null);
    if (request.current?.signature !== signature) request.current = { signature, id: crypto.randomUUID() };
    const requestId = request.current.id;
    const clearSubmittedDrafts = () => setDrafts(current => Object.fromEntries(Object.entries(current).filter(([key, value]) =>
      !responses.some(response => response.formId === Number(key)) || JSON.stringify(value) !== JSON.stringify(submittedDrafts[key]))));
    const reconcile = () => Promise.all(queries.map(query => query.refetch()));
    const fail = (refusal?: Refusal) => {
      const key = JSON.stringify([signature, refusal?.code ?? null]);
      const repeats = lastFailure.current?.key === key ? lastFailure.current.repeats + 1 : 1;
      lastFailure.current = { key, repeats };
      setFailure({ key, repeats, refusal, forms: editable, values: responses.map(response => response.values) });
    };
    let refusal: Refusal | undefined;
    lock.current = true; setPending(true); setFailure(null);
    try {
      const result = await fetchWithAuth("/api/talent/forms", { method: "POST",
        body: JSON.stringify({ conversationId, requestId, responses }) });
      if (!result.ok) {
        refusal = readRefusal(await result.json().catch(() => null));
        // Below 500 the server refused before saving, so there is no receipt to read. A changed form is reloaded.
        if (result.status < 500) {
          if (refusal.code === "form_changed") await reconcile();
          fail(refusal);
          return;
        }
        throw new Error("Response not confirmed");
      }
      const data = await result.json();
      const saved = (Array.isArray(data.message?.formResponses) ? data.message.formResponses : [])
        .flatMap((value: unknown) => { const response = parseCareerFormResponse(value); return response ? [response] : []; });
      for (const response of saved as CareerFormResponse[]) {
        await client.cancelQueries({ queryKey: formKey(conversationId, response.formId) });
        client.setQueryData<FormEntry>(formKey(conversationId, response.formId), current => !current || current.form.revision !== response.revision ? current : {
          form: { ...current.form, state: "answered" },
          responses: [...current.responses.filter(item => item.requestId !== response.requestId), response],
        });
      }
      clearSubmittedDrafts();
      lastFailure.current = undefined;
      await reconcile();
    } catch {
      // The server may have committed before the connection failed. Read the receipt
      // before offering a retry; an unchanged retry keeps its idempotency identity.
      const refreshed = await reconcile();
      const committed = responses.every(response => refreshed.some(query => query.data?.responses.some(saved =>
        saved.formId === response.formId && saved.revision === response.revision && saved.requestId === `${requestId}:${response.formId}`)));
      if (committed) { clearSubmittedDrafts(); lastFailure.current = undefined; }
      else fail(refusal);
    } finally {
      for (const key of ["career-message-history", "career-open-forms", "career-action-items"])
        void client.invalidateQueries({ queryKey: [key, conversationId] });
      lock.current = false; setPending(false);
    }
  };
  // The postings an approval would submit to, when it does: what the form says it submits, else its chosen postings.
  const submissionRoles = (action?: string, approveAll = false) => {
    const forms = editable.filter(form => form.positive && approvalSubmitsApplication(form)
      && (approveAll ? approvedAction(form, drafts[form.formId]?.actionId) : action ?? drafts[form.formId]?.actionId) === form.positive.id);
    if (!forms.length) return null;
    return forms.flatMap(form => {
      if (form.submits?.roles.length) return form.submits.roles.map(role => role.label);
      const item = form.items.find(entry => entry.id === "apply_postings");
      const chosen = (drafts[form.formId]?.values ?? getCareerFormInitialValues(form))["apply_postings"];
      const options = item && typeof item.content === "object" && Array.isArray(item.content.options) ? item.content.options as { id?: unknown; label?: unknown }[] : [];
      return Array.isArray(chosen) ? chosen.map(id => String(options.find(option => option.id === id)?.label ?? id)) : [];
    });
  };
  const approve = (action?: string, approveAll = false) => {
    const roles = submissionRoles(action, approveAll);
    if (roles) setConfirming({ action, approveAll, roles: [...new Set(roles)] });
    else void submit(action, approveAll);
  };
  const closedText = t("career.forms.closed", "종료된 질문이에요.");
  // In a sheet the answering buttons stay at its bottom edge, over what scrolls under them.
  const stickyBar = cn("sticky bottom-0 z-10 -mx-4 flex gap-2 bg-modal px-4 py-3", dots && DOTS_FORM.bar);
  if (originChanged) return <MuteButton onClick={onOriginChange}>
    {t("career.forms.load_latest", "최신 질문 확인")}
  </MuteButton>;
  // In a sheet or panel every level down to the form fills the height, so the answering buttons can sit at the bottom.
  const fill = sheet ? "" : undefined;
  const fillLook = dots ? DOTS_FORM.fill : undefined;
  return <section ref={formReferenceRef} className={cn("w-full min-w-0 space-y-3", fillLook)} data-career-form-group={formIds.join(",")} data-career-form-fill={fill}>
    {allEntries.filter(entry => !ownsForm(entry.form.formId)).map(({ form }) =>
      <MuteButton key={form.formId} onClick={() => revealForm(form.formId)}>
        {form.title ?? t("career.forms.open_group", "질문 {count}개 보기").replace("{count}", "1")}<ArrowDown className="size-4" />
      </MuteButton>)}
    {grouped && !sheet && ownedIds.length > 0 && <MuteButton aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      {t("career.forms.open_group", "질문 {count}개 보기").replace("{count}", String(ownedIds.length))}
    </MuteButton>}
    {open && ownedIds.length > 0 && <div id={id} data-career-form-fill={fill} className={cn("space-y-3", sheet && "[&>[role=alert]]:px-4 [&>[role=status]]:px-4", fillLook)}>
      {conversationId && queries.some(query => query.isPending) && <p role="status">{t("career.forms.loading", "질문을 불러오는 중이에요.")}</p>}
      {(!conversationId || queries.some(query => query.isError)) && <div role="alert">{t("career.forms.unavailable", "질문을 불러오지 못했어요.")}
        <MuteButton onClick={() => queries.forEach(query => void query.refetch())}>{t("career.forms.retry", "다시 불러오기")}</MuteButton></div>}
      {grouped && latest.length > 1 && <nav aria-label={t("career.forms.navigation", "폼 이동")} className="flex gap-2 overflow-x-auto">
        {shown.map((form, index) => <MuteButton key={form.formId} className="shrink-0 max-w-64 truncate" onClick={() => {
          const element = carousel.current?.children[index] as HTMLElement | undefined;
          if (element) carousel.current?.scrollTo({ left: element.offsetLeft - (carousel.current?.offsetLeft ?? 0), behavior: "smooth" });
        }}>{form.title ?? String(index + 1)}</MuteButton>)}
      </nav>}
      <div ref={carousel} data-career-form-fill={grouped ? undefined : fill} className={grouped ? "flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2" : cn("space-y-4", fillLook)}>
        {shown.map((form, index) => {
          const current = latest[index];
          const draft = current.state === "open" ? drafts[form.formId] : undefined;
          const recorded = entries[index].responses.filter(response => response.revision === form.revision);
          const values: Record<string, CareerFormValue> = draft?.values ?? (current.state === "open" ? savedDraft(form) : undefined)
            ?? Object.assign(getCareerFormInitialValues(form), ...recorded.map(response => response.values));
          const selectedAction = draft?.actionId ?? recorded.at(-1)?.actionId;
          const stale = current.revision !== form.revision;
          const disabled = pending || current.state !== "open" || stale;
          const actions = [form.negative, form.positive].filter(Boolean);
          const checklist = isCareerActionChecklist(form);
          return <div key={form.formId} data-career-form-id={form.formId} data-career-form-revision={form.revision}
            data-career-form-fill={grouped || checklist ? undefined : fill}
            className={cn(sheet && !checklist ? "shrink-0 snap-start w-full space-y-4 px-4 pt-1"
              : `career-glass shrink-0 snap-start scroll-mt-20 w-full max-w-[640px] ${checklist ? "self-start space-y-1 px-4 pt-4 pb-1 sm:px-5" : "space-y-4 p-4"}`, fillLook)}>
            {form.title && !(sheet && !grouped) && <h3 className={checklist ? "text-base font-semibold leading-6" : "text-base font-medium"}>{form.title}</h3>}
            {stale && <div role="status">{t("career.forms.changed", "질문이 변경됐어요. 최신 내용을 확인해 주세요.")}
              <MuteButton onClick={() => update(current, carryCareerFormDraft(form, values, current))}>{t("career.forms.load_latest", "최신 질문 확인")}</MuteButton></div>}
            {/* 답변한 폼은 저장된 값과 대화 기록이 결과를 보여 주므로 상태 문구를 넣지 않는다. 종료된 폼만 알린다. */}
            {!stale && current.state !== "open" && current.state !== "answered" && <p role="status">{closedText}</p>}
            {checklist ? <CareerChecklistRows key={form.revision} form={form} responses={recorded}
              unavailable={!conversationId || !!form.hidden || queries[formIds.indexOf(form.formId)].isError}
              apply={(itemId, actionId, requestId) => submitChecklistRow(form, itemId, actionId, requestId)} />
              : (() => {
              // An open form with many answers filled from their record shows first what only they can answer, then what
              // to read, and folds the short filled answers. Grouped by the revision's own starting values, so an item
              // stays put while they type; display only, the same values are sent.
              const arrangement = current.state === "open" ? arrangeCareerFormItems(form, getCareerFormInitialValues(form)) : undefined;
              const arranged = arrangement?.fold ? arrangement : undefined;
              const emptyNow = new Set(emptyRequiredItems(form, values).map(item => item.id));
              const foldId = `${id}-${form.formId}-filled`;
              const unfolded = unfoldedForms.has(form.formId);
              const renderItem = (item: CareerFormItem) => {
                const fieldId = `${id}-${form.formId}-${item.id}`;
                // Arranged, only an answer still missing carries the mark; a filled one needs nothing from them.
                const required = item.required && (!arranged || emptyNow.has(item.id))
                  && <span className="ml-1.5 text-xs font-normal text-critical">{t("career.forms.required", "필수")}</span>;
                // Theme B reads a resume's note where the resume opens (ResumeReview), not over its card.
                const description = item.description && !(dots && item.type === "resume") && <p className="text-sm text-neutral-muted whitespace-pre-wrap">{item.description}</p>;
                const field = { item, id: fieldId, value: values[item.id], disabled, readOnly: current.state !== "open",
                  onChange: (value: CareerFormValue) => update(form, { ...values, [item.id]: value }, draft?.actionId) };
                return isCareerFormCheckbox(item)
                  ? <CareerFormCheckboxRow key={item.id} {...field} badge={required}>
                    {description}
                    {/* What the company would open: the box is easier to decide with the page in view. */}
                    {isProfileLinkBox(item) ? <CareerShareLinkPreview /> : null}
                  </CareerFormCheckboxRow>
                  : <div key={item.id} className="space-y-2">
                    <label htmlFor={fieldId} className="block text-sm font-medium">{item.label}{required}</label>
                    {description}
                    <CareerFormField {...field} />
                  </div>;
              };
              if (!arranged) return form.items.map(renderItem);
              return <>
                {arranged.ask.length > 0 && <p className="text-sm text-neutral-muted">
                  {t("career.forms.arranged.ask_count", "직접 답할 질문이 {count}개 있어요.").replace("{count}", String(arranged.ask.length))}
                </p>}
                {arranged.ask.map(renderItem)}
                {arranged.read.map(renderItem)}
                <MuteButton className="self-start" aria-expanded={unfolded} aria-controls={foldId}
                  onClick={() => setUnfoldedForms(current => {
                    const next = new Set(current);
                    if (unfolded) next.delete(form.formId); else next.add(form.formId);
                    return next;
                  })}>
                  {unfolded ? t("career.forms.arranged.filled_hide", "접기")
                    : t("career.forms.arranged.filled_show", "기록에서 채운 답 {count}개 보기").replace("{count}", String(arranged.filled.length))}
                  <ChevronDown aria-hidden className={cn("size-4 transition-transform", unfolded && "rotate-180")} />
                </MuteButton>
                {/* Folded, an answer they emptied stays in view: it is now one only they can give. */}
                <div id={foldId} className="space-y-4">
                  {arranged.filled.filter(item => unfolded || emptyNow.has(item.id)).map(renderItem)}
                </div>
              </>;
            })()}
            {current.state !== "open" && selectedAction && <p className="text-sm">{actions.find(action => action?.id === selectedAction)?.label}</p>}
            {/* Approving an application form is the decision to submit: said here whatever Harper named the button. */}
            {current.state === "open" && form.positive && approvalSubmitsApplication(form) && <p className="text-xs text-neutral-muted">
              {t("career.forms.application_submits", "승인하면 Harper가 이 내용 그대로 지원서를 제출해요.")}
            </p>}
            {current.state === "open" && actions.length > 0 && <div className={sheet && !grouped ? stickyBar : "flex flex-wrap gap-4"}>
              {actions.map(action => grouped
                ? <Radio key={action!.id} name={`${id}-${form.formId}-action`} value={action!.id} label={action!.label}
                    disabled={disabled} checked={selectedAction === action!.id} onChange={() => update(form, values, action!.id)} />
                : <MuteButton key={action!.id} variant={action === form.positive ? "dark" : "default"} className={cn(action === form.positive && "bg-black text-white", sheet && "flex-1")} disabled={disabled || unavailable} pending={pending && pressed === `action:${action!.id}`} onClick={() => { setPressed(`action:${action!.id}`); approve(action!.id); }}>{action!.label}</MuteButton>)}
            </div>}
          </div>;
        })}
      </div>
      {emptyRequiredNotice && <p role="alert" className={cn("text-sm text-critical", sheet && "px-4")}>
        {t("career.forms.required_empty", "필수 칸이 비어 있어요: {labels}. 비어 있으면 지원서 제출이 막힐 수 있어요. 이대로 보내려면 한 번 더 눌러 주세요.")
          .replace("{labels}", emptyRequiredNotice.labels.join(", "))}
      </p>}
      {failed && <div className={cn("space-y-2", sheet && "px-4")}>
        <p role="alert" className="text-sm text-critical">{failed.refusal ? errorText[failed.refusal.code]
          : t("career.forms.batch_failed", "답변 전송을 확인하지 못했어요. 최신 질문을 확인한 뒤 다시 보내 주세요. 작성 내용은 유지돼요.")}</p>
        {notice && notified !== failed.key && <MuteButton pending={notifying} onClick={() => void notify(failed, notice)}>
          {t("career.forms.error.notify", "Harper에게 알리기")}
        </MuteButton>}
      </div>}
      {editable.length > 0 && (grouped || !shown[0]?.positive && !shown[0]?.negative) && <div className={sheet ? cn(stickyBar, "mx-0") : "flex flex-wrap gap-2"}>
        <MuteButton variant="dark" className={sheet ? "flex-1" : undefined} disabled={pending || changed || unavailable} pending={pending && pressed === "send"} onClick={() => { setPressed("send"); approve(); }}>
          {t("career.forms.send_answers", "답변 보내기")}
        </MuteButton>
        {grouped && approvable.length > 1 &&
          <MuteButton variant="dark" className={sheet ? "flex-1" : undefined} disabled={pending || changed || unavailable || !approving} pending={pending && pressed === "approveAll"} onClick={() => { setPressed("approveAll"); approve(undefined, true); }}>
            {t("career.forms.approve_all", "모두 승인 ({count})").replace("{count}", String(approving))}
          </MuteButton>}
      </div>}
    </div>}
    {confirming && <CareerSubmitConfirmModal
      roles={confirming.roles}
      onCancel={() => setConfirming(null)}
      onConfirm={() => {
        const chosen = confirming;
        setConfirming(null);
        void submit(chosen.action, chosen.approveAll);
      }}
    />}
  </section>;
}
