"use client";

import { useRef, type RefObject } from "react";
import { Check, FileText } from "lucide-react";
import { CardButton, MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { OneScreenCopy } from "@/lib/officialJobs/oneScreenCopy";
import {
  OneScreenFieldError,
  OneScreenFieldLabel,
} from "@/components/jobs/oneScreen/fields";
import { LinkedInMark } from "@/components/jobs/oneScreen/marks";
import {
  INPUT_CLASS,
  INSET_SURFACE,
  type OneScreenLayout,
} from "@/components/jobs/oneScreen/styles";

/** The same files /career/onboarding takes. */
export const ONE_SCREEN_RESUME_ACCEPT = ".pdf,.docx,.txt,.md";

export function isOneScreenResumeType(file: File) {
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  return ONE_SCREEN_RESUME_ACCEPT.split(",").includes(`.${extension}`);
}

export type OneScreenMaterialState = {
  linkedinOn: boolean;
  linkedinUrl: string;
  resumeFile: File | null;
};

/** 이력서·LinkedIn 타일의 크기. */
const TILE_GRID: Record<OneScreenLayout, string> = {
  card: "grid grid-cols-2 gap-2",
  page: "grid grid-cols-2 max-w-[232px] gap-3",
};
const TILE_HEIGHT: Record<OneScreenLayout, string> = {
  card: "h-[84px]",
  page: "h-[104px]",
};

/**
 * 이력서 또는 LinkedIn: 두 타일(이력서 / LinkedIn), 올린 파일 줄, LinkedIn 주소 입력란.
 * 하나만 있어도 되고 둘 다 넣어도 된다. 비슷한 공고 상자도 같은 칸을 쓴다.
 */
export default function OneScreenMaterialField({
  copy,
  idPrefix,
  label,
  layout,
  state,
  onLinkedinOnChange,
  onLinkedinUrlChange,
  onLinkedinBlur,
  onResumeFile,
  onResumeReject,
  error,
  resumeAgain,
  disabled,
  linkedinInputRef,
}: {
  copy: OneScreenCopy;
  idPrefix: string;
  label: string;
  layout: OneScreenLayout;
  state: OneScreenMaterialState;
  onLinkedinOnChange: (on: boolean) => void;
  onLinkedinUrlChange: (value: string) => void;
  onLinkedinBlur: () => void;
  onResumeFile: (file: File | null) => void;
  onResumeReject: (reason: "type") => void;
  error?: string | null;
  /** The draft had a CV that did not survive the redirect. */
  resumeAgain: boolean;
  disabled?: boolean;
  linkedinInputRef?: RefObject<HTMLInputElement | null>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const labelId = `${idPrefix}-material-label`;
  const errorId = `${idPrefix}-material-error`;
  const linkedinInputId = `${idPrefix}-linkedin`;
  const resumeSelected = Boolean(state.resumeFile);

  const tileClassName = cn(
    "relative flex flex-col items-center justify-center gap-2 px-2 py-3 text-center text-[13px] font-normal disabled:opacity-60",
    TILE_HEIGHT[layout]
  );

  return (
    <div role="group" aria-labelledby={labelId}>
      <OneScreenFieldLabel id={labelId}>{label}</OneScreenFieldLabel>

      {/* 두 타일: [이력서] [LinkedIn] */}
      <div className={TILE_GRID[layout]}>
        <CardButton
          selected={resumeSelected}
          aria-pressed={resumeSelected}
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
          className={tileClassName}
        >
          <TileCheck on={resumeSelected} />
          <FileText className="h-5 w-5" aria-hidden="true" />
          <span>{copy.cvTile}</span>
        </CardButton>
        <CardButton
          selected={state.linkedinOn}
          aria-pressed={state.linkedinOn}
          aria-controls={linkedinInputId}
          disabled={disabled}
          onClick={() => onLinkedinOnChange(!state.linkedinOn)}
          className={tileClassName}
        >
          <TileCheck on={state.linkedinOn} />
          <LinkedInMark />
          <span>{copy.linkedinTile}</span>
        </CardButton>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept={ONE_SCREEN_RESUME_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          event.target.value = "";
          if (!file) return;
          if (!isOneScreenResumeType(file)) {
            onResumeReject("type");
            return;
          }
          onResumeFile(file);
        }}
      />

      {/* 올린 이력서 줄, 또는 Google 다녀온 뒤 "이력서를 다시 올려 주세요" */}
      {state.resumeFile ? (
        <div
          className={cn(
            "mt-2 flex items-center gap-2 rounded-sm px-3 py-2 text-[13px] text-neutral-primary",
            INSET_SURFACE
          )}
        >
          <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{state.resumeFile.name}</span>
          <MuteButton
            variant="transparent"
            size="sm"
            disabled={disabled}
            onClick={() => onResumeFile(null)}
          >
            {copy.removeFile}
          </MuteButton>
        </div>
      ) : resumeAgain ? (
        <p className="mt-2 text-[12px] leading-5 text-neutral-primary/70">
          {copy.resumeAgain}
        </p>
      ) : null}

      {/* LinkedIn 타일을 켜면 보이는 주소 입력란 */}
      {state.linkedinOn ? (
        <div className="mt-3">
          <OneScreenFieldLabel
            htmlFor={linkedinInputId}
            className={layout === "card" ? "sr-only" : undefined}
          >
            {copy.linkedinLabel}
          </OneScreenFieldLabel>
          <Input
            ref={linkedinInputRef}
            id={linkedinInputId}
            type="url"
            inputMode="url"
            autoComplete="url"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={copy.linkedinPlaceholder}
            value={state.linkedinUrl}
            disabled={disabled}
            onChange={(event) => onLinkedinUrlChange(event.target.value)}
            onBlur={onLinkedinBlur}
            aria-invalid={error ? true : undefined}
            aria-describedby={errorId}
            className={INPUT_CLASS}
          />
        </div>
      ) : null}
      <OneScreenFieldError id={errorId} message={error} />
    </div>
  );
}

/** 타일 오른쪽 위 체크박스. */
function TileCheck({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-[4px] border",
        on
          ? "border-neutral-primary bg-neutral-primary text-neutral-00"
          : "border-beige900/15 bg-bg-floating"
      )}
    >
      {on ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
    </span>
  );
}
