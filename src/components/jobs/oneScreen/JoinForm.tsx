"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { MuteButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OfficialJobsLocale } from "@/lib/officialJobs/copy";
import { oneScreenMainButtonLabel } from "@/lib/officialJobs/oneScreenCopy";
import { buildOfficialJobsOneScreenProgressHref } from "@/components/jobs/oneScreenLinks";
import AccountField from "@/components/jobs/oneScreen/AccountField";
import { OneScreenFieldError } from "@/components/jobs/oneScreen/fields";
import MaterialField from "@/components/jobs/oneScreen/MaterialField";
import NameField from "@/components/jobs/oneScreen/NameField";
import ProgressBox from "@/components/jobs/oneScreen/ProgressBox";
import {
  HINT_TEXT,
  SECTION_GAP,
  type OneScreenLayout,
} from "@/components/jobs/oneScreen/styles";
import type { OneScreenState } from "@/components/jobs/oneScreen/useOneScreen";

/**
 * "Talk to Harper" 상자 안, 위에서 아래 순서 (12/8 시안, 12/10 변경):
 *   처음 온 사람: 진행 박스 → 계정 → 이름(이메일 코드로 가입할 때만) → 이력서 또는 LinkedIn
 *     → (비슷한 자리가 없는 공고) 안내 → 버튼('가입하고 지원하기' / '가입하고 공고 보기')
 *   회원: 로그인한 계정 → 안내와 버튼 하나('지원하기' / '공고 보기'),
 *     1:1 공고에 이미 지원했으면 지원한 날과 '진행 상황 보기'
 *   로그인한 계정의 회원 확인 중: 로그인한 계정과 "계정 확인 중"(가입 칸은 확인이 끝난 뒤에)
 * 카드에서는 회사에 아무것도 보내지 않는다. 지원 승인은 가입 뒤 Harper 채팅에서 받는다.
 * 칸 사이 간격은 styles.ts의 SECTION_GAP이다.
 */
export default function OneScreenJoinForm({
  state,
  layout,
  locale,
}: {
  state: OneScreenState;
  layout: OneScreenLayout;
  locale: OfficialJobsLocale;
}) {
  const { copy, idPrefix, busy, errors } = state;
  const sectionGap = SECTION_GAP[layout];

  if (state.member?.member) {
    return <MemberForm state={state} locale={locale} />;
  }
  if (state.checkingAccount) {
    return <CheckingAccount state={state} locale={locale} />;
  }

  return (
    <form noValidate onSubmit={state.handleSubmit}>
      <ProgressBox
        id={`${idPrefix}-progress`}
        layout={layout}
        title={(done) => copy.progress(done, state.steps.length)}
        rows={state.steps}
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

      {state.showName ? (
        <div className={sectionGap}>
          <NameField
            copy={copy}
            id={`${idPrefix}-name`}
            disabled={busy}
            error={errors.name}
            {...state.name}
          />
        </div>
      ) : null}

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

      {state.noSimilar ? (
        <p className={cn("mt-5", HINT_TEXT)}>{copy.noSimilar}</p>
      ) : null}

      <div className="mt-6">
        <SubmitArea state={state} />
      </div>
    </form>
  );
}

/**
 * A signed-in account whose member check has not answered yet (12/10): the account and a short wait, not the sign-up
 * fields, since a member gets the member card instead (useOneScreenMember). Whatever was typed stays in the card's
 * state and is back when the fields return.
 */
function CheckingAccount({
  state,
  locale,
}: {
  state: OneScreenState;
  locale: OfficialJobsLocale;
}) {
  const { copy, idPrefix } = state;
  return (
    <div>
      <AccountField
        copy={copy}
        locale={locale}
        idPrefix={idPrefix}
        disabled
        {...state.account}
      />
      <p role="status" className={cn("mt-5 flex items-center gap-2", HINT_TEXT)}>
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        {copy.stage.account}
      </p>
    </div>
  );
}

/** A member (12/8 design B1, B3): the signed-in account and one button, or for a 1:1 posting already applied to (B4)
 * the day they applied and where it stands. */
function MemberForm({
  state,
  locale,
}: {
  state: OneScreenState;
  locale: OfficialJobsLocale;
}) {
  const { copy, idPrefix, busy, member } = state;
  if (!member) return null;
  const applied = state.joinKind === "role" ? member.applied : null;

  return (
    <form noValidate onSubmit={state.handleSubmit}>
      <AccountField
        copy={copy}
        locale={locale}
        idPrefix={idPrefix}
        disabled={busy}
        {...state.account}
      />
      {applied ? (
        <div
          role="status"
          className="mt-6 rounded-md border border-beige900/10 bg-bg-floating/80 p-4"
        >
          <p className="break-keep text-[14px] font-medium leading-6 text-neutral-primary">
            {copy.applied(formatAppliedDay(applied.at, locale))}
          </p>
          <MuteButton asChild variant="dark" size="lg" className="mt-3 w-full">
            <Link
              href={buildOfficialJobsOneScreenProgressHref(member.roleId)}
              onClick={() => state.log("member_continue", { result: "applied" })}
            >
              {copy.appliedProgress}
            </Link>
          </MuteButton>
        </div>
      ) : (
        <>
          <p className={cn("mt-5", HINT_TEXT)}>
            {copy.memberHint[state.which]}
          </p>
          <div className="mt-4">
            <SubmitArea state={state} />
          </div>
        </>
      )}
    </form>
  );
}

/** "12월 8일" / "Dec 8": the day they applied. */
function formatAppliedDay(at: string | null, locale: OfficialJobsLocale) {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "ko-KR", {
    month: locale === "en" ? "short" : "long",
    day: "numeric",
    timeZone: "Asia/Seoul",
  }).format(date);
}

/**
 * 맨 아래 버튼과 실패 문구. 공고가 더 이상 이 화면을 받지 않으면 버튼 대신 안내와
 * "Harper에서 이어가기".
 */
function SubmitArea({ state }: { state: OneScreenState }) {
  const { copy, idPrefix, busy, stage, outcome, member } = state;

  if (outcome === "unavailable") {
    return (
      <div
        role="status"
        className="rounded-md border border-beige900/10 bg-bg-floating/80 p-4"
      >
        <p className="break-keep text-[14px] font-medium leading-6 text-neutral-primary">
          {copy.unavailable}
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

  // The same words the posting page's other buttons show (oneScreenMainButtonLabel, 12/10).
  const label = oneScreenMainButtonLabel(copy, { which: state.which, member });
  // A signed-in account is checked before its button does anything (a member gets the member card).
  const waiting = busy || state.memberChecking;
  // While that check runs the button shows only the spinner: a member's words would change once it answers.
  const checking = !stage && state.memberChecking;

  return (
    <>
      <MuteButton
        type="submit"
        variant="primary"
        size="lg"
        className="w-full"
        aria-disabled={waiting || undefined}
        aria-busy={waiting || undefined}
      >
        {stage || state.memberChecking ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : null}
        <span className={checking ? "sr-only" : undefined}>
          {stage ? copy.stage[stage] : label}
        </span>
      </MuteButton>
      <OneScreenFieldError
        id={`${idPrefix}-submit-error`}
        message={outcome === "error" ? copy.retry : null}
      />
    </>
  );
}
