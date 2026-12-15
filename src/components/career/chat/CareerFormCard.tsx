import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ResumeChangeRow, ResumeChangesButton } from "../resume/ResumeChanges";
import { ResumeReviewField } from "../resume/ResumeReview";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import { readResumeAnswer, toggleResumeChange, writeResumeAnswer, type ResumeItemRecord } from "@/lib/career/forms/resumeItem";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ChatAssistantContent } from "@/components/chat/ChatTimeline";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useOptionalCareerChatPanelContext } from "@/components/career/CareerChatPanelContext";
import type { CareerMessagePayload } from "@/components/career/types";
import {
  findCareerFormAction,
  getCareerFormContent,
  getCareerFormInitialValues,
  type CareerForm,
  type CareerFormAction,
  type CareerFormItem,
  type CareerFormResponse,
  type CareerFormValue,
} from "@/lib/career/forms/schema";
import { formatCareerFormValue } from "@/lib/career/forms/format";
import { PreparationDocumentPicker } from "./PreparationDocumentPicker";
import { useApplicationComposerDraft } from "./useApplicationComposerDraft";
import { careerFormValueSchema } from "@/lib/career/forms/schema";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";

export type CareerFormSubmission = Pick<
  CareerFormResponse,
  "actionId" | "itemId" | "values" | "message" | "skipped" | "answers"
>;
const EMPTY_RESPONSES: CareerFormResponse[] = [];

export function careerFormOptions(
  item: CareerFormItem
): { id: string; label: string; description?: string }[] {
  const options = getCareerFormContent(item).options;
  return Array.isArray(options)
    ? options.flatMap((option) => {
        if (typeof option === "string" && option !== "")
          return [{ id: option, label: option }];
        if (
          option &&
          typeof option === "object" &&
          typeof option.id === "string" &&
          option.id !== "" &&
          typeof option.label === "string"
        )
          return [
            {
              id: option.id,
              label: option.label,
              ...(typeof option.description === "string"
                ? { description: option.description }
                : {}),
            },
          ];
        return [];
      })
    : [];
}

/** A yes/no item (one box): laid out by CareerFormCheckboxRow rather than under its label. */
export function isCareerFormCheckbox(item: CareerFormItem) {
  return item.type === "checkbox" || item.type === "consent";
}

/**
 * A yes/no item reads as one control: the box sits on the label's first line, left of the label, and the item's
 * explanation hangs under the label, beside the box. Placed alone under the explanation, the box read as belonging to
 * the next question. The label and the box share the id, so pressing the label toggles the box.
 */
export function CareerFormCheckboxRow({
  item,
  id,
  value,
  disabled,
  readOnly = false,
  onChange,
  badge,
  children,
}: {
  item: CareerFormItem;
  id: string;
  value: CareerFormValue | undefined;
  disabled: boolean;
  readOnly?: boolean;
  onChange: (value: CareerFormValue) => void;
  /** Shown after the label, such as the 필수 mark. */
  badge?: ReactNode;
  /** The item's explanation, shown under the label. */
  children?: ReactNode;
}) {
  const content = getCareerFormContent(item);
  const consentText =
    typeof content.value === "string" && content.value ? content.value : "";
  const describedBy = children || consentText ? `${id}-details` : undefined;
  return (
    <div className="flex items-start gap-3">
      <CareerFormField
        item={item}
        id={id}
        value={value}
        disabled={disabled}
        readOnly={readOnly}
        onChange={onChange}
        describedBy={describedBy}
      />
      <div className="min-w-0 flex-1 space-y-1">
        <label
          htmlFor={id}
          className={cn(
            "block text-sm font-medium text-neutral-primary",
            !disabled && "cursor-pointer"
          )}
        >
          {item.label}
          {badge}
        </label>
        {describedBy ? (
          <div id={describedBy} className="space-y-2">
            {children}
            {consentText ? (
              <ChatAssistantContent
                variant="career"
                content={consentText}
                renderEmailLinksAsText
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function CareerFormField({
  item,
  id,
  value,
  disabled,
  readOnly = false,
  onChange,
  describedBy,
}: {
  item: CareerFormItem;
  id: string;
  value: CareerFormValue | undefined;
  disabled: boolean;
  readOnly?: boolean;
  onChange: (value: CareerFormValue) => void;
  /** The id of the text that explains this field (aria-describedby). */
  describedBy?: string;
}) {
  const t = useCareerT();
  const dots = useCareerDotsSkin();
  const content = getCareerFormContent(item);
  if (item.type === "text")
    return (
      <Input
        id={id}
        disabled={disabled}
        readOnly={readOnly}
        className={
          readOnly
            ? "disabled:text-neutral-primary disabled:opacity-100"
            : undefined
        }
        value={
          typeof value === "string" || typeof value === "number" ? value : ""
        }
        onChange={(event) => onChange(event.target.value)}
      />
    );
  if (item.type === "textarea" || item.type === "change")
    return (
      <>
        {item.type === "change" && typeof content.originalText === "string" ? (
          <del className="block whitespace-pre-wrap text-sm text-neutral-muted">
            {content.originalText}
          </del>
        ) : null}
        <Textarea
          id={id}
          disabled={disabled}
          readOnly={readOnly}
          className={
            readOnly
              ? "disabled:text-neutral-primary disabled:opacity-100"
              : undefined
          }
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      </>
    );
  // Only the box: CareerFormCheckboxRow places it beside its label and shows the item's own text.
  if (isCareerFormCheckbox(item))
    return (
      <Checkbox
        id={id}
        size="medium"
        disabled={disabled}
        className={cn("mt-px", readOnly && "disabled:opacity-100")}
        checked={value === true}
        onChange={(event) => onChange(event.target.checked)}
        {...(describedBy ? { "aria-describedby": describedBy } : {})}
      />
    );
  if (item.type === "select")
    return (
      <div className="space-y-1">
        <Select
          disabled={disabled}
          value={typeof value === "string" ? value : ""}
          onValueChange={onChange}
        >
          <SelectTrigger
            id={id}
            className={
              readOnly
                ? "disabled:text-neutral-primary disabled:opacity-100"
                : undefined
            }
          >
            <SelectValue>
              {careerFormOptions(item).find((option) => option.id === value)
                ?.label ?? ""}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {careerFormOptions(item).map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* {!readOnly && typeof value === "string" && value !== "" && (
        <MuteButton type="button" disabled={disabled} onClick={() => onChange("")}>
          {t("career.forms.clearSelection", "선택 지우기")}
        </MuteButton>
      )} */}
      </div>
    );
  if (item.type === "multiselect")
    return (
      // One option per line, its box before its own name: wrapped side by side, a box sat between two names. A name
      // that wraps keeps its box on its first line (top-aligned, centred on that line), not in the middle.
      <div id={id} className="space-y-2">
        {careerFormOptions(item).map((option) => (
          <Checkbox
            key={option.id}
            disabled={disabled}
            className={cn("flex w-full items-start [&>input]:mt-[3px]", readOnly && "disabled:opacity-100")}
            label={option.label}
            checked={Array.isArray(value) && value.includes(option.id)}
            onChange={(event) => {
              const selected = Array.isArray(value) ? value : [];
              onChange(
                event.target.checked
                  ? [...selected, option.id]
                  : selected.filter((entry) => entry !== option.id)
              );
            }}
          />
        ))}
      </div>
    );
  if (item.type === "resume") {
    // Theme B shows the whole resume with the changes marked on it (ResumeReview); theme A lists them here.
    if (dots) return <ResumeReviewField id={id} item={item} value={value} disabled={Boolean(disabled || readOnly)} onChange={onChange} />;
    // The resume that goes out: the one it starts from and Harper's changes for this posting, each kept or dropped here.
    const records = (Array.isArray(content.records) ? content.records : []) as ResumeItemRecord[];
    const answer = readResumeAnswer(item, value);
    const { kept } = answer;
    // A change resting on an earlier one (a bullet edited after it moved) is kept or dropped with it.
    const toggle = (changeId: string, keep: boolean) => onChange(writeResumeAnswer({ ...answer, kept: toggleResumeChange(records, kept, changeId, keep) }));
    const keepBox = (record: ResumeItemRecord) => (
      <Checkbox
        size="medium"
        disabled={disabled || readOnly}
        className={cn(readOnly && "disabled:opacity-100")}
        checked={kept.includes(record.id)}
        onChange={(event) => toggle(record.id, event.target.checked)}
        aria-label={t("career.forms.resume.keep", "이 변경 넣기")}
      />
    );
    return (
      <div id={id} className="flex flex-col gap-1">
        <p className="text-[13px] leading-5 text-neutral-muted">
          {typeof content.fileName === "string" ? `${content.fileName} · ` : ""}
          {t("career.forms.resume.summary", "바뀐 곳 {count} · 넣을 곳 {kept}", {
            values: { count: String(records.length), kept: String(kept.length) },
          })}
        </p>
        <ol className="flex flex-col">
          {records.map((record) => (
            <ResumeChangeRow
              key={record.id}
              change={record}
              dropped={!kept.includes(record.id)}
              control={keepBox(record)}
            />
          ))}
        </ol>
      </div>
    );
  }
  if (item.type === "document")
    return (
      <div className="flex flex-col gap-1.5">
      <PreparationDocumentPicker
        id={id}
        readOnly={readOnly}
        disabled={disabled}
        selectedId={typeof value === "string" ? value : undefined}
        snapshotId={
          value === content.documentId &&
          typeof content.snapshot_id === "string"
            ? content.snapshot_id
            : undefined
        }
        snapshotName={
          value === content.documentId && typeof content.fileName === "string"
            ? content.fileName
            : undefined
        }
        onPick={onChange}
      />
      {/* A resume Harper wrote for this role: what changed against the one it came from, for whoever wants to look. */}
      <ResumeChangesButton documentId={typeof value === "string" ? value : typeof content.documentId === "string" ? content.documentId : null} />
      </div>
    );
  return (
    <div id={id}>
      <ChatAssistantContent
        variant="career"
        content={
          typeof item.content === "string"
            ? item.content
            : typeof content.value === "string"
              ? content.value
              : formatCareerFormValue(item.content)
        }
        renderEmailLinksAsText
      />
    </div>
  );
}

export function CareerFormView({
  form,
  disabled = false,
  responses = EMPTY_RESPONSES,
  onRespond,
}: {
  form: CareerForm;
  disabled?: boolean;
  responses?: CareerFormResponse[];
  onRespond: (submission: CareerFormSubmission) => void | Promise<void>;
}) {
  const context = useOptionalCareerChatPanelContext();
  const instanceId = useId();
  const [draft, setDraft] = useApplicationComposerDraft<CareerFormValue>(
    `harper-form:${context?.user?.id}:${context?.conversationId}:${form.formId}:${form.revision}`,
    (value): value is CareerFormValue =>
      careerFormValueSchema.safeParse(value).success
  );
  const values = { ...getCareerFormInitialValues(form) };
  for (const response of responses)
    if (response.revision === form.revision)
      Object.assign(values, response.values);
  Object.assign(values, draft);
  const setValue = (id: string, value: CareerFormValue) => {
    setDraft((current) => ({ ...current, [id]: value }));
  };
  const actions = (
    positive?: CareerFormAction,
    negative?: CareerFormAction,
    itemId?: string
  ) => (
    <div className="flex flex-row gap-2 w-full">
      {[negative, positive].map((action) =>
        action ? (
          <MuteButton
            key={action.id}
            type="button"
            variant={action === positive ? "dark" : "default"}
            className={
              action === positive
                ? "w-full rounded-pill bg-black text-white"
                : "w-full rounded-pill"
            }
            disabled={disabled}
            onClick={() =>
              void onRespond({
                actionId: action.id,
                ...(itemId ? { itemId } : {}),
                values: itemId
                  ? Object.hasOwn(values, itemId)
                    ? { [itemId]: values[itemId] }
                    : {}
                  : values,
              })
            }
          >
            {action.label}
          </MuteButton>
        ) : null
      )}
    </div>
  );
  if (form.hidden) return null;
  return (
    <section
      data-career-form-id={form.formId}
      data-career-form-revision={form.revision}
      className="career-glass career-work-surface w-full max-w-[640px] space-y-5 p-[18px]"
    >
      {form.title ? (
        <h3 className="text-base font-normal text-neutral-primary">
          {form.title}
        </h3>
      ) : null}
      {form.items.map((item) => {
        const content = getCareerFormContent(item);
        const id = `career-form-${form.formId}-${form.revision}-${instanceId}-${item.id}`;
        const response = responses
          .filter(
            (entry) =>
              entry.revision === form.revision && entry.itemId === item.id
          )
          .at(-1);
        const selected =
          response && findCareerFormAction(form, response.actionId, item.id);
        const readOnly =
          !form.positive && !form.negative && !item.positive && !item.negative;
        const details =
          item.description ||
          typeof content.description === "string" ||
          typeof content.reason === "string" ? (
            <div className="space-y-2 whitespace-pre-wrap text-sm text-neutral-muted">
              {item.description ??
                (typeof content.description === "string"
                  ? content.description
                  : null)}
              {typeof content.reason === "string" ? (
                <p>{content.reason}</p>
              ) : null}
            </div>
          ) : null;
        return (
          <div key={item.id} className="space-y-2">
            {isCareerFormCheckbox(item) ? (
              <CareerFormCheckboxRow
                item={item}
                id={id}
                value={values[item.id]}
                disabled={disabled}
                readOnly={readOnly}
                onChange={(value) => setValue(item.id, value)}
              >
                {details}
              </CareerFormCheckboxRow>
            ) : (
              <>
                <label
                  htmlFor={id}
                  className="block text-sm font-medium text-neutral-primary"
                >
                  {item.label}
                </label>
                {details}
                <CareerFormField
                  item={item}
                  readOnly={readOnly}
                  id={id}
                  disabled={disabled}
                  value={values[item.id]}
                  onChange={(value) => setValue(item.id, value)}
                />
              </>
            )}
            {item.positive || item.negative
              ? actions(item.positive, item.negative, item.id)
              : null}
            {selected ? (
              <p className="text-xs text-neutral-muted">{selected.label}</p>
            ) : null}
          </div>
        );
      })}
      {form.positive || form.negative
        ? actions(form.positive, form.negative)
        : null}
    </section>
  );
}

export function useCareerFormController(form: CareerForm) {
  const context = useOptionalCareerChatPanelContext();
  const { fetchWithAuth } = useCareerApi();
  const queryClient = useQueryClient();
  const t = useCareerT();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [responses, setResponses] = useState<CareerFormResponse[]>([]);
  const pendingRequest = useRef<{
    signature: string;
    requestId: string;
  } | null>(null);
  const responseLock = useRef(false);
  const conversationId = context?.conversationId;
  const openForms = useCareerOpenForms(conversationId);
  const [identity, setIdentity] = useApplicationComposerDraft<string>(
    `harper-form-response:${context?.user?.id}:${conversationId}:${form.formId}:${form.revision}`
  );
  useEffect(() => {
    if (!conversationId || form.hidden) return;
    const controller = new AbortController();
    void fetchWithAuth(
      `/api/talent/forms?conversationId=${encodeURIComponent(conversationId)}&formId=${form.formId}&revision=${form.revision}`,
      { signal: controller.signal }
    )
      .then(async (response) => {
        if (!response.ok) return;
        const result = await response.json();
        setResponses((current) => [
          ...new Map(
            [
              ...(result.responses?.map(
                (entry: { response: CareerFormResponse }) => entry.response
              ) ?? []),
              ...current,
            ].map((entry: CareerFormResponse) => [entry.requestId, entry])
          ).values(),
        ]);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [conversationId, fetchWithAuth, form.formId, form.revision, form.hidden]);

  const respond = async (
    submission: CareerFormSubmission,
    requestId?: string
  ) => {
    if (!context || !conversationId || responseLock.current) return false;
    responseLock.current = true;
    setPending(true);
    setError("");
    const signature = JSON.stringify(submission);
    if (requestId || pendingRequest.current?.signature !== signature)
      pendingRequest.current = {
        signature,
        requestId:
          requestId ??
          (identity.signature === signature ? identity.requestId : undefined) ??
          crypto.randomUUID(),
      };
    setIdentity(pendingRequest.current!);
    let responseSaved = false;
    try {
      const response = await fetchWithAuth("/api/talent/forms", {
        method: "POST",
        body: JSON.stringify({
          ...submission,
          formId: form.formId,
          revision: form.revision,
          conversationId,
          requestId: pendingRequest.current.requestId,
        }),
      });
      const payload = (await response.json()) as {
        message?: CareerMessagePayload;
        error?: string;
      };
      if (!payload.message) throw new Error(payload.error);
      responseSaved = true;
      const message = payload.message;
      if (message.formResponse)
        setResponses((current) => [
          ...current.filter(
            (entry) => entry.requestId !== message.formResponse!.requestId
          ),
          message.formResponse!,
        ]);
      void queryClient.invalidateQueries({
        queryKey: ["career-message-history", conversationId],
      });
      if (!response.ok) throw new Error(payload.error);
      void queryClient.invalidateQueries({
        queryKey: ["career-open-forms", conversationId],
      });
      return true;
    } catch {
      setError(
        responseSaved
          ? t(
              "career.forms.continueError",
              "응답은 저장됐지만 대화를 이어가지 못했어요. 다시 눌러 주세요."
            )
          : t(
              "career.forms.saveError",
              "응답을 저장하지 못했어요. 다시 시도해 주세요."
            )
      );
      return false;
    } finally {
      responseLock.current = false;
      setPending(false);
    }
  };
  return {
    responses,
    disabled:
      !context ||
      !context.user ||
      !conversationId ||
      pending ||
      Boolean(
        openForms.data &&
        !openForms.data.forms.some(
          (item) =>
            item.formId === form.formId && item.revision === form.revision
        )
      ),
    pending,
    respond,
    error,
  };
}

export function CareerFormCard({ form }: { form: CareerForm }) {
  const { responses, disabled, respond, error } = useCareerFormController(form);
  return (
    <>
      <CareerFormView
        key={`${form.formId}:${form.revision}`}
        form={form}
        responses={responses}
        disabled={disabled}
        onRespond={async (submission) => {
          await respond(submission);
        }}
      />
      {error ? (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      ) : null}
    </>
  );
}
