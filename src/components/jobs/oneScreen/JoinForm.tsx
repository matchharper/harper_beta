"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { MuteButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { OfficialJobsLocale } from "@/lib/officialJobs/copy";
import AccountField from "@/components/jobs/oneScreen/AccountField";
import {
  OneScreenFieldError,
  OneScreenFieldLabel,
} from "@/components/jobs/oneScreen/fields";
import MaterialField from "@/components/jobs/oneScreen/MaterialField";
import NameField from "@/components/jobs/oneScreen/NameField";
import ProgressBox from "@/components/jobs/oneScreen/ProgressBox";
import {
  CONSENT_TEXT,
  HINT_TEXT,
  SECTION_GAP,
  type OneScreenLayout,
} from "@/components/jobs/oneScreen/styles";
import type { OneScreenState } from "@/components/jobs/oneScreen/useOneScreen";

/**
 * "Talk to Harper" 상자 안, 위에서 아래 순서:
 *   진행 박스 → 계정 → 이름 → 이력서 또는 LinkedIn
 *   → (Harper 연결 공고) 메모·동의 / (그 밖) 묶음 안내
 *   → 제출 버튼, 또는 이미 회원·마감 안내
 * 칸 사이 간격은 styles.ts의 SECTION_GAP이다.
 */
export default function OneScreenJoinForm({
  state,
  layout,
  locale,
  companyName,
}: {
  state: OneScreenState;
  layout: OneScreenLayout;
  locale: OfficialJobsLocale;
  companyName: string;
}) {
  const { copy, idPrefix, joinKind, busy, errors } = state;
  if (!joinKind) return null;
  const sectionGap = SECTION_GAP[layout];

  return (
    <form noValidate onSubmit={state.handleSubmit}>
      <ProgressBox
        id={`${idPrefix}-progress`}
        layout={layout}
        title={copy.progress}
        rows={copy.progressRows.map((label, index) => ({
          label,
          done: state.stepsDone[index],
        }))}
      />

      <div className={sectionGap}>
        <AccountField
          copy={copy}
          locale={locale}
          idPrefix={idPrefix}
          disabled={busy}
          {...state.account}
        />
      </div>

      <div className={sectionGap}>
        <NameField
          copy={copy}
          id={`${idPrefix}-name`}
          disabled={busy}
          error={errors.name}
          {...state.name}
        />
      </div>

      <div className={sectionGap}>
        <MaterialField
          copy={copy}
          idPrefix={idPrefix}
          label={copy.materialLabel}
          layout={layout}
          disabled={busy}
          error={errors.material}
          {...state.material}
        />
      </div>

      {joinKind === "role" ? (
        <RoleExtras state={state} sectionGap={sectionGap} companyName={companyName} />
      ) : (
        <p className={cn("mt-5", HINT_TEXT)}>{copy.bundleAskFirst}</p>
      )}

      <div className={joinKind === "role" ? "mt-3" : "mt-6"}>
        <SubmitArea state={state} />
      </div>
    </form>
  );
}

/** Harper 연결 공고에만: 회사에 남길 말(메모)과 소개 동의 체크. */
function RoleExtras({
  state,
  sectionGap,
  companyName,
}: {
  state: OneScreenState;
  sectionGap: string;
  companyName: string;
}) {
  const { copy, idPrefix, busy, errors } = state;
  const noteId = `${idPrefix}-note`;
  const consentId = `${idPrefix}-consent`;
  return (
    <>
      <div className={sectionGap}>
        <OneScreenFieldLabel htmlFor={noteId}>{copy.noteLabel}</OneScreenFieldLabel>
        <Textarea
          id={noteId}
          rows={3}
          placeholder={copy.notePlaceholder}
          value={state.note.value}
          disabled={busy}
          onChange={(event) => state.note.onChange(event.target.value)}
          className="text-base lg:text-sm"
        />
      </div>
      <div className="mt-5">
        <label className="flex cursor-pointer items-start gap-2.5">
          <Checkbox
            ref={state.consent.inputRef}
            id={consentId}
            size="medium"
            checked={state.consent.checked}
            disabled={busy}
            required
            onChange={(event) => state.consent.onChange(event.target.checked)}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={`${consentId}-error`}
            className="mt-0.5"
          />
          <span className={CONSENT_TEXT}>
            {copy.consent(companyName, Boolean(state.material.state.resumeFile))}
          </span>
        </label>
        <OneScreenFieldError id={`${consentId}-error`} message={errors.consent} />
      </div>
    </>
  );
}

/**
 * 맨 아래: 제출 버튼("가입하고 소개 보내기")과 실패 문구.
 * 이미 회원이거나 자리가 닫혔으면 버튼 대신 안내 박스와 "Harper에서 계속하기".
 */
function SubmitArea({ state }: { state: OneScreenState }) {
  const { copy, idPrefix, joinKind, busy, stage, outcome } = state;
  if (!joinKind) return null;

  if (outcome === "member" || outcome === "unavailable") {
    return (
      <div
        role="status"
        className="rounded-md border border-beige900/10 bg-bg-floating/80 p-4"
      >
        <p className="break-keep text-[14px] font-medium leading-6 text-neutral-primary">
          {outcome === "member" ? copy.member : copy.unavailable}
        </p>
        <p className="mt-1 break-keep text-[13px] leading-5 text-neutral-primary/60">
          {copy.notSent}
        </p>
        <MuteButton asChild variant="dark" size="lg" className="mt-3 w-full">
          <Link
            href={state.careerHref}
            onClick={() => state.log("member_continue", { result: outcome })}
          >
            {copy.continueOnHarper}
          </Link>
        </MuteButton>
      </div>
    );
  }

  return (
    <>
      <MuteButton
        type="submit"
        variant="primary"
        size="lg"
        className="w-full"
        aria-disabled={busy || undefined}
        aria-busy={busy || undefined}
      >
        {stage ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        <span>{stage ? copy.stage[stage] : copy.submit[joinKind]}</span>
      </MuteButton>
      <OneScreenFieldError
        id={`${idPrefix}-submit-error`}
        message={outcome === "error" ? copy.retry : null}
      />
    </>
  );
}
