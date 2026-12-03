"use client";

import { useState, type ReactNode } from "react";
import { GitCompareArrows } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { BareButton } from "@/components/ui/button";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerT } from "@/i18n/useCareerT";
import type { ResumeChangeRecord } from "@/lib/resumes/changes";
import { keptShare, resumeWordDiff } from "@/lib/resumes/textDiff";
import { cn } from "@/lib/utils";

/**
 * The changes Harper made to a resume, one by one as they were applied, each with the reason Harper gave for it. Harper
 * goes ahead with the resume either way; this is there for the person who wants to look
 * (docs/career-background-apply-and-resume-tailoring-design-ko.md 4).
 */
export type ResumeChangesData = {
  document: { id: string; fileName: string };
  /** The resume a copy started from. */
  base: { id: string; fileName: string } | null;
  changes: ResumeChangeRecord[];
  targetRole: { title: string; company?: string } | null;
};

const REMOVED = "rounded-[3px] bg-critical-faded text-critical line-through decoration-critical/70";
const ADDED = "rounded-[3px] bg-positive-faded text-positive-strong";

function useResumeChanges(documentId: string | null) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: ["career-resume-changes", documentId],
    enabled: Boolean(documentId),
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`/api/talent/documents/${encodeURIComponent(documentId!)}/changes`, { signal });
      // Not a resume Harper wrote: nothing recorded.
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Resume changes unavailable");
      return (await response.json()) as ResumeChangesData;
    },
  });
}

/** "바뀐 점 보기" beside a resume Harper changed. It opens the list; it never stops or asks anything. */
export function ResumeChangesButton({ documentId, className }: { documentId: string | null | undefined; className?: string }) {
  const t = useCareerT();
  const [open, setOpen] = useState(false);
  const { data } = useResumeChanges(documentId ?? null);
  if (!data?.changes.length) return null;
  return (
    <>
      <BareButton
        type="button"
        onClick={() => setOpen(true)}
        className={cn("inline-flex items-center gap-1.5 text-[13px] leading-5 text-neutral-muted underline-offset-2 hover:text-neutral-primary hover:underline", className)}
      >
        <GitCompareArrows aria-hidden className="size-3.5" />
        {t("career.resume.changes.open", "바뀐 점 보기 · {count}곳", { values: { count: String(data.changes.length) } })}
      </BareButton>
      {open ? (
        <TalentCareerModal
          open
          onClose={() => setOpen(false)}
          mobileBottomSheet
          title={t("career.resume.changes.title", "바뀐 점")}
          panelClassName="sm:max-w-[680px] h-[calc(100dvh-env(safe-area-inset-top)-24px)] sm:h-auto sm:max-h-[86vh]"
          bodyClassName="flex-1"
        >
          <ResumeChangesView data={data} />
        </TalentCareerModal>
      ) : null}
    </>
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** A skill group's items read as one line, the way the resume shows them. */
const asShown = (value: unknown, field?: string) =>
  field === "items" && Array.isArray(value) && value.every(item => typeof item === "string") ? value.join(", ") : value;
const texts = (value: unknown) => (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string" && Boolean(item.trim()));

/** A stored value as the resume shows it: a text, a list of texts, an entry, a skill group or a link. */
function valueLines(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(valueLines);
  if (!isRecord(value)) return [];
  if (Array.isArray(value.items)) return [`${texts(value.title).join("")}: ${texts(value.items).join(", ")}`];
  if (typeof value.url === "string" && typeof value.label === "string") return [`${value.label} · ${value.url}`];
  return [
    texts([value.organization, value.title]).join(" · "),
    ...texts([value.period, value.location, value.description]),
    ...texts(value.bullets).map(bullet => `• ${bullet}`),
    ...texts(value.url),
    ...(Array.isArray(value.entries) ? value.entries.flatMap(entry => isRecord(entry) ? texts([entry.organization, entry.title]).join(" · ") : []) : []),
  ].filter(Boolean);
}

function Lines({ value, className }: { value: unknown; className: string }) {
  return (
    <>
      {valueLines(value).map((line, index) => (
        <p key={index} className={cn("w-fit max-w-full wrap-break-word px-0.5 text-[14px] leading-6", className)}>{line}</p>
      ))}
    </>
  );
}

/** One text replaced by another: the changed words marked in one line, or the two lines when less than half of it stayed. */
function Replaced({ before, after }: { before: string; after: string }) {
  if (keptShare(before, after) < 0.5) {
    return (
      <>
        <Lines value={before} className={REMOVED} />
        <Lines value={after} className={ADDED} />
      </>
    );
  }
  const tokens = resumeWordDiff(before, after);
  return (
    <p className="wrap-break-word text-[14px] leading-6 text-neutral-primary">
      {tokens.map((token, index) =>
        token.kind === "same" || !token.text.trim() ? (
          <span key={index}>{token.text}</span>
        ) : (
          <span key={index}>
            <span className={cn("box-decoration-clone", token.kind === "removed" ? REMOVED : ADDED)}>{token.text}</span>
            {/* A word replaced in place: keep the old and the new apart. */}
            {token.kind === "removed" && tokens[index + 1]?.kind === "added" ? " " : null}
          </span>
        )
      )}
    </p>
  );
}

const SECTION_LABELS: Record<string, [string, string]> = {
  basics: ["career.resume.changes.section.basics", "기본 정보"],
  experience: ["career.resume.changes.section.experience", "경력"],
  education: ["career.resume.changes.section.education", "학력"],
  projects: ["career.resume.changes.section.projects", "프로젝트"],
  extracurricular: ["career.resume.changes.section.extracurricular", "대외활동"],
  skills: ["career.resume.changes.section.skills", "기술"],
  language: ["career.resume.changes.section.language", "언어"],
};
const FIELD_LABELS: Record<string, [string, string]> = {
  title: ["career.resume.changes.field.title", "제목"],
  organization: ["career.resume.changes.field.organization", "소속"],
  period: ["career.resume.changes.field.period", "기간"],
  location: ["career.resume.changes.field.location", "지역"],
  description: ["career.resume.changes.field.description", "설명"],
  url: ["career.resume.changes.field.url", "링크"],
  links: ["career.resume.changes.field.url", "링크"],
  name: ["career.resume.changes.field.name", "이름"],
  email: ["career.resume.changes.field.email", "이메일"],
  phone: ["career.resume.changes.field.phone", "전화"],
};

/**
 * One change: where, the old text struck through in red and the new in green, and why. On a form, `control` is its
 * keep-or-drop box; a dropped change is dimmed (it won't go out).
 */
export function ResumeChangeRow({ change, control, dropped = false }: { change: ResumeChangeRecord; control?: ReactNode; dropped?: boolean }) {
  const t = useCareerT();
  const label = (labels: Record<string, [string, string]>, key: string | undefined) => {
    const known = key ? labels[key] : undefined;
    return known ? t(known[0], known[1]) : "";
  };
  // An additional section is named by its own title, the first of the entries.
  const where = [label(SECTION_LABELS, change.section), ...change.entries, label(FIELD_LABELS, change.field)].filter(Boolean).join(" · ");
  return (
    <li className="flex gap-2.5 border-b border-stroke-subtle py-3 last:border-b-0">
      {control ? <div className="shrink-0 pt-px">{control}</div> : null}
      <div className={cn("flex min-w-0 flex-1 flex-col gap-1.5", dropped && "opacity-45")}>
      {where ? <p className="text-[12.5px] font-medium leading-5 text-neutral-muted">{where}</p> : null}
      <div className="flex flex-col gap-1">
        {change.op === "move" ? (
          <p className="wrap-break-word text-[14px] leading-6 text-neutral-primary">
            {change.above !== undefined
              ? t("career.resume.changes.moved_above", "‘{item}’ → ‘{above}’ 위로", {
                  values: { item: valueLines(change.after)[0] ?? "", above: valueLines(change.above)[0] ?? "" },
                })
              : t("career.resume.changes.moved_end", "‘{item}’ → 맨 아래로", { values: { item: valueLines(change.after)[0] ?? "" } })}
          </p>
        ) : change.op === "set" && typeof asShown(change.before, change.field) === "string" && typeof asShown(change.after, change.field) === "string" ? (
          <Replaced before={asShown(change.before, change.field) as string} after={asShown(change.after, change.field) as string} />
        ) : (
          <>
            {change.op !== "add" ? <Lines value={change.before} className={REMOVED} /> : null}
            {change.op !== "remove" ? <Lines value={change.after} className={ADDED} /> : null}
          </>
        )}
      </div>
      {change.why ? <p className="text-[13.5px] leading-[21px] text-neutral-muted">{change.why}</p> : null}
      </div>
    </li>
  );
}

export function ResumeChangesView({ data }: { data: ResumeChangesData }) {
  const t = useCareerT();
  return (
    <div className="flex flex-col gap-2 px-4 pb-6">
      <p className="text-[13px] leading-5 text-neutral-muted">
        {data.base
          ? t("career.resume.changes.files", "{before} → {after}", { values: { before: data.base.fileName, after: data.document.fileName } })
          : data.document.fileName}
        {" · "}
        {t("career.resume.changes.summary", "바뀐 곳 {count}", { values: { count: String(data.changes.length) } })}
      </p>
      <ol className="flex flex-col">
        {data.changes.map((change, index) => <ResumeChangeRow key={index} change={change} />)}
      </ol>
    </div>
  );
}
