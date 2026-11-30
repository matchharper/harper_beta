import { useState, type FormEvent } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MuteButton } from "@/components/ui/button";
import { cx, opsTheme } from "@/components/ops/theme";
import {
  OPS_METRIC_ANNOTATION_KINDS,
  OPS_METRIC_ANNOTATION_SOURCES,
  TALENT_HEALTH_CHARTS,
  type OpsMetricAnnotation,
  type OpsMetricAnnotationInput,
  type OpsMetricAnnotationKind,
  type TalentHealthChartScope,
} from "@/lib/ops/talentHealth";

export type AnnotationDraft =
  | { mode: "create"; occurredOn: string; scope: TalentHealthChartScope }
  | { annotation: OpsMetricAnnotation; mode: "edit" };

type Filter = "all" | "manual" | "auto" | "review";

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "전체" },
  { key: "manual", label: "직접" },
  { key: "auto", label: "자동" },
  { key: "review", label: "확인 필요" },
];

function matches(annotation: OpsMetricAnnotation, filter: Filter) {
  if (filter === "manual") return annotation.source === "manual";
  if (filter === "auto") return annotation.source !== "manual";
  if (filter === "review") return annotation.status === "needs_review";
  return true;
}

function shortDate(value: string) {
  return value.slice(5).replace("-", "/");
}

/**
 * The memo list: notes waiting for review first, then newest first. Notes outside the period on screen are gray.
 */
export function AnnotationList({
  annotations,
  error,
  isInPeriod,
  onConfirm,
  onDelete,
  onEdit,
}: {
  annotations: OpsMetricAnnotation[];
  error: string | null;
  isInPeriod: (annotation: OpsMetricAnnotation) => boolean;
  onConfirm: (annotation: OpsMetricAnnotation) => void;
  onDelete: (annotation: OpsMetricAnnotation) => void;
  onEdit: (annotation: OpsMetricAnnotation) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const rows = annotations
    .filter((annotation) => matches(annotation, filter))
    .sort(
      (a, b) =>
        Number(b.status === "needs_review") - Number(a.status === "needs_review") ||
        b.occurredOn.localeCompare(a.occurredOn) ||
        b.createdAt.localeCompare(a.createdAt)
    );
  return (
    <div className="max-h-[340px] overflow-auto border-b border-neutral-1000-a05 py-3">
      {error ? <div className={cx(opsTheme.errorNotice, "mb-3")}>{error}</div> : null}
      <div className="mb-2 flex gap-1.5">
        {FILTERS.map((item) => (
          <button
            className={cx(
              "rounded-full border px-2.5 py-0.5 text-xs",
              filter === item.key
                ? "border-surface-inverse bg-surface-inverse text-neutral-00"
                : "border-neutral-1000-a10 text-neutral-muted hover:text-neutral-primary"
            )}
            key={item.key}
            onClick={() => setFilter(item.key)}
            type="button"
          >
            {item.label} {annotations.filter((annotation) => matches(annotation, item.key)).length}
          </button>
        ))}
      </div>
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="text-left text-neutral-soft">
            <th className="px-2 py-1.5 font-normal">날짜</th>
            <th className="px-2 py-1.5 font-normal">종류</th>
            <th className="px-2 py-1.5 font-normal">내용</th>
            <th className="px-2 py-1.5 font-normal">보이는 곳</th>
            <th className="px-2 py-1.5 font-normal">출처</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((annotation) => {
            const review = annotation.status === "needs_review";
            return (
              <tr
                className={cx(
                  "border-t border-neutral-1000-a05 align-top",
                  !isInPeriod(annotation) && "text-neutral-placeholder"
                )}
                key={annotation.id}
              >
                <td className="whitespace-nowrap px-2 py-2 tabular-nums">{shortDate(annotation.occurredOn)}</td>
                <td className="whitespace-nowrap px-2 py-2">
                  {OPS_METRIC_ANNOTATION_KINDS[annotation.kind] ?? annotation.kind}
                </td>
                <td className="px-2 py-2">
                  {review ? (
                    <span className="mr-1.5 rounded-full bg-[#FDF0DC] px-1.5 py-px text-[10px] text-[#B45309]">
                      확인 필요
                    </span>
                  ) : null}
                  {annotation.title}
                  {annotation.note ? <div className="text-neutral-soft">{annotation.note}</div> : null}
                  {annotation.link ? (
                    <a
                      className="block break-all text-neutral-soft underline"
                      href={annotation.link}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {annotation.link}
                    </a>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-2 py-2">{TALENT_HEALTH_CHARTS[annotation.scope] ?? annotation.scope}</td>
                <td className="whitespace-nowrap px-2 py-2">
                  {annotation.source === "manual"
                    ? annotation.createdByEmail?.split("@")[0] ?? "직접"
                    : `자동, ${OPS_METRIC_ANNOTATION_SOURCES[annotation.source] ?? annotation.source}`}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right">
                  {review ? (
                    <button
                      className="ml-2.5 text-[#1D9E75] hover:underline"
                      onClick={() => onConfirm(annotation)}
                      type="button"
                    >
                      확정
                    </button>
                  ) : null}
                  <button
                    className="ml-2.5 text-neutral-soft hover:text-neutral-primary"
                    onClick={() => onEdit(annotation)}
                    type="button"
                  >
                    {review ? "왜 적기" : "수정"}
                  </button>
                  <button
                    className="ml-2.5 text-neutral-soft hover:text-neutral-primary"
                    onClick={() => onDelete(annotation)}
                    type="button"
                  >
                    삭제
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length ? <div className="px-2 py-3 text-xs text-neutral-soft">메모가 없습니다.</div> : null}
    </div>
  );
}

const fieldClass =
  "w-full rounded-md border border-neutral-1000-a10 bg-bg-default px-2.5 py-1.5 text-sm text-neutral-primary outline-none focus:border-neutral-1000-a20";

function initialForm(draft: AnnotationDraft): OpsMetricAnnotationInput {
  if (draft.mode === "edit") {
    return {
      kind: draft.annotation.kind,
      link: draft.annotation.link ?? "",
      note: draft.annotation.note ?? "",
      occurredOn: draft.annotation.occurredOn,
      scope: draft.annotation.scope,
      title: draft.annotation.title,
    };
  }
  return { kind: "improvement", link: "", note: "", occurredOn: draft.occurredOn, scope: draft.scope, title: "" };
}

export function AnnotationDialog({
  draft,
  onClose,
  onSubmit,
  saving,
}: {
  draft: AnnotationDraft | null;
  onClose: () => void;
  onSubmit: (input: OpsMetricAnnotationInput, annotation?: OpsMetricAnnotation) => Promise<unknown>;
  saving: boolean;
}) {
  return (
    <Dialog onOpenChange={(open) => (!open ? onClose() : undefined)} open={Boolean(draft)}>
      <DialogContent className="max-w-[440px]">
        {draft ? (
          <AnnotationForm
            draft={draft}
            key={draft.mode === "edit" ? draft.annotation.id : `${draft.occurredOn}:${draft.scope}`}
            onClose={onClose}
            onSubmit={onSubmit}
            saving={saving}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AnnotationForm({
  draft,
  onClose,
  onSubmit,
  saving,
}: {
  draft: AnnotationDraft;
  onClose: () => void;
  onSubmit: (input: OpsMetricAnnotationInput, annotation?: OpsMetricAnnotation) => Promise<unknown>;
  saving: boolean;
}) {
  const [form, setForm] = useState<OpsMetricAnnotationInput>(() => initialForm(draft));
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await onSubmit(form, draft.mode === "edit" ? draft.annotation : undefined);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "메모를 저장하지 못했습니다.");
    }
  };

  const title =
    draft.mode === "edit"
      ? draft.annotation.status === "needs_review"
        ? "자동 메모: 왜 움직였나"
        : "메모 수정"
      : "메모 추가";

  return (
    <form onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          배포, 런칭, 실험을 남기거나 지표가 왜 움직였는지 적어 두는 곳
        </DialogDescription>
      </DialogHeader>
      <div className="mt-4 grid gap-3 text-xs text-neutral-muted">
        <div className="grid grid-cols-2 gap-2.5">
          <label className="grid gap-1">
            날짜
            <input
              className={fieldClass}
              onChange={(event) => setForm({ ...form, occurredOn: event.target.value })}
              required
              type="date"
              value={form.occurredOn}
            />
          </label>
          <label className="grid gap-1">
            종류
            <select
              className={fieldClass}
              onChange={(event) =>
                setForm({ ...form, kind: event.target.value as OpsMetricAnnotationKind })
              }
              value={form.kind}
            >
              {Object.entries(OPS_METRIC_ANNOTATION_KINDS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="grid gap-1">
          한 줄
          <input
            className={fieldClass}
            maxLength={60}
            onChange={(event) => setForm({ ...form, title: event.target.value })}
            placeholder="예: 가입 3일 추천 메일 다시 켬"
            required
            value={form.title}
          />
        </label>
        <label className="grid gap-1">
          보이는 곳
          <select
            className={fieldClass}
            onChange={(event) =>
              setForm({ ...form, scope: event.target.value as TalentHealthChartScope })
            }
            value={form.scope}
          >
            {Object.entries(TALENT_HEALTH_CHARTS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          메모 (선택)
          <textarea
            className={cx(fieldClass, "h-16 resize-y")}
            onChange={(event) => setForm({ ...form, note: event.target.value })}
            placeholder="결과 숫자, 원인, 다음에 볼 것"
            value={form.note ?? ""}
          />
        </label>
        <label className="grid gap-1">
          링크 (선택)
          <input
            className={fieldClass}
            onChange={(event) => setForm({ ...form, link: event.target.value })}
            placeholder="PR, Notion, Slack"
            value={form.link ?? ""}
          />
        </label>
        {error ? <div className="text-critical">{error}</div> : null}
      </div>
      <DialogFooter className="mt-5">
        <MuteButton onClick={onClose} size="sm" type="button" variant="transparent">
          취소
        </MuteButton>
        <button className={cx(opsTheme.buttonPrimary, "h-8 text-xs")} disabled={saving} type="submit">
          저장
        </button>
      </DialogFooter>
    </form>
  );
}
