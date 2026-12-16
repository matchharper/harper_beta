"use client";

import Link from "next/link";
import type { RefObject } from "react";
import {
  CircleCheck,
  EllipsisVertical,
  ExternalLink,
  Loader2,
  Mail,
} from "lucide-react";
import { BareButton, MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { OneScreenLocale } from "@/lib/officialJobs/oneScreenClient";
import type { OneScreenCopy } from "@/lib/officialJobs/oneScreenCopy";
import type { OneScreenAccountSlot } from "@/lib/officialJobs/oneScreenDraft";
import {
  OneScreenFieldError,
  OneScreenFieldLabel,
  OneScreenOrDivider,
} from "@/components/jobs/oneScreen/fields";
import { GoogleMark } from "@/components/jobs/oneScreen/marks";
import {
  HINT_TEXT,
  INPUT_CLASS,
  INSET_SURFACE,
} from "@/components/jobs/oneScreen/styles";
import {
  OTP_MAX_DIGITS,
  type OneScreenEmailCode,
} from "@/components/jobs/oneScreen/useEmailCode";

export type OneScreenSignedIn = { email: string; google: boolean } | null;

type BrowserActions = {
  onGoogle: () => void;
  onSafari: () => void;
  onOpenInBrowser: () => void;
  onCopyLink: () => void;
  safariStayed: boolean;
  linkStatus: string;
};

/**
 * 계정 칸. 로그인 상태에 따라 세 가지 중 하나를 보여 준다.
 *   - 확인 중: 회색 자리표시 (AccountLoading)
 *   - 로그인함: 이메일과 체크 한 줄 (SignedInRow)
 *   - 로그인 전: 브라우저별 Google 버튼(GoogleSlot) + "또는" + 이메일 코드(EmailStep/CodeStep)
 *     + 개인정보 안내(PrivacyNotice)
 */
export default function OneScreenAccountField({
  copy,
  locale,
  idPrefix,
  slot,
  authLoading,
  signedIn,
  googlePending,
  disabled,
  browser,
  emailCode,
  emailInputRef,
  codeInputRef,
  onVerified,
  error,
}: {
  copy: OneScreenCopy;
  locale: OneScreenLocale;
  idPrefix: string;
  slot: OneScreenAccountSlot | null;
  authLoading: boolean;
  signedIn: OneScreenSignedIn;
  googlePending: boolean;
  disabled?: boolean;
  browser: BrowserActions;
  emailCode: OneScreenEmailCode;
  emailInputRef: RefObject<HTMLInputElement | null>;
  codeInputRef: RefObject<HTMLInputElement | null>;
  onVerified: () => void;
  error?: string | null;
}) {
  const labelId = `${idPrefix}-account-label`;
  const errorId = `${idPrefix}-account-error`;
  const shownError = emailCode.error || error;

  return (
    <div role="group" aria-labelledby={labelId}>
      <OneScreenFieldLabel id={labelId}>
        {copy.accountLabel}
      </OneScreenFieldLabel>
      {authLoading ? (
        <AccountLoading />
      ) : signedIn ? (
        <SignedInRow copy={copy} signedIn={signedIn} />
      ) : (
        <>
          <GoogleSlot
            copy={copy}
            slot={slot}
            googlePending={googlePending}
            disabled={disabled}
            browser={browser}
          />
          <OneScreenOrDivider label={copy.divider} className="my-3" />
          {emailCode.sentTo ? (
            <CodeStep
              copy={copy}
              inputId={`${idPrefix}-code`}
              errorId={errorId}
              invalid={Boolean(shownError)}
              disabled={disabled}
              emailCode={emailCode}
              inputRef={codeInputRef}
              onVerified={onVerified}
            />
          ) : (
            <EmailStep
              copy={copy}
              inputId={`${idPrefix}-email`}
              errorId={errorId}
              invalid={Boolean(shownError)}
              disabled={disabled}
              emailCode={emailCode}
              inputRef={emailInputRef}
            />
          )}
        </>
      )}
      <OneScreenFieldError id={errorId} message={signedIn ? null : shownError} />
      {!signedIn ? <PrivacyNotice copy={copy} locale={locale} /> : null}
    </div>
  );
}

function AccountLoading() {
  return (
    <div
      className="h-11 animate-pulse rounded-control bg-beige900/5"
      aria-hidden="true"
    />
  );
}

/** 로그인한 뒤: [G] 이메일 ✓ */
function SignedInRow({
  copy,
  signedIn,
}: {
  copy: OneScreenCopy;
  signedIn: NonNullable<OneScreenSignedIn>;
}) {
  return (
    <div
      className={cn(
        "flex h-11 items-center gap-3 rounded-control px-3 text-[14px] text-neutral-primary",
        INSET_SURFACE
      )}
    >
      {signedIn.google ? (
        <GoogleMark />
      ) : (
        <Mail className="h-4 w-4" aria-hidden="true" />
      )}
      <span className="sr-only">{copy.signedInAs}</span>
      <span className="min-w-0 flex-1 truncate">{signedIn.email}</span>
      <CircleCheck
        className="h-5 w-5 shrink-0 fill-neutral-primary text-neutral-00"
        aria-hidden="true"
      />
    </div>
  );
}

/**
 * Google로 계속하는 자리. 브라우저마다 다르다: 보통 브라우저는 Google 버튼(google),
 * iPhone LinkedIn은 Safari로 여는 버튼(safari), Android LinkedIn은 ⋮ 메뉴 안내
 * (android_menu), 다른 앱 안 브라우저는 브라우저로 열기(in_app).
 */
function GoogleSlot({
  copy,
  slot,
  googlePending,
  disabled,
  browser,
}: {
  copy: OneScreenCopy;
  slot: OneScreenAccountSlot | null;
  googlePending: boolean;
  disabled?: boolean;
  browser: BrowserActions;
}) {
  if (slot === "safari") {
    return (
      <div>
        <MuteButton
          size="lg"
          className="w-full"
          disabled={disabled}
          onClick={browser.onSafari}
        >
          <GoogleMark />
          <span>{copy.googleInSafari}</span>
        </MuteButton>
        {browser.safariStayed ? (
          <CopyLinkLine copy={copy} browser={browser} prefix={copy.safariMissingHelp} />
        ) : null}
      </div>
    );
  }
  if (slot === "android_menu") {
    return (
      <div className={cn("rounded-md px-4 py-3 text-left", INSET_SURFACE)}>
        <BrowserGuideTitle copy={copy} />
        <ol className="mt-2 space-y-1 text-[13px] leading-5 text-neutral-primary">
          <li className="flex flex-wrap items-center gap-x-1">
            <span>1.</span>
            <span>{copy.androidMenuStepBefore}</span>
            <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only">⋮</span>
            <span>{copy.androidMenuStepAfter}</span>
          </li>
          <li>2. {copy.androidOpenInBrowserStep}</li>
          {/* LinkedIn's menu reopens the post's own link, the job page. */}
          <li>3. {copy.androidContinueStep}</li>
        </ol>
        <CopyLinkLine
          copy={copy}
          browser={browser}
          prefix={copy.androidFallbackBefore}
          suffix={copy.androidFallbackAfter}
        />
      </div>
    );
  }
  if (slot === "in_app") {
    return (
      <div className={cn("rounded-md px-4 py-3 text-left", INSET_SURFACE)}>
        <BrowserGuideTitle copy={copy} />
        <MuteButton
          size="lg"
          className="mt-3 w-full"
          disabled={disabled}
          onClick={browser.onOpenInBrowser}
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          <span>{copy.openInBrowser}</span>
        </MuteButton>
        <CopyLinkLine copy={copy} browser={browser} prefix={copy.androidFallbackBefore} />
      </div>
    );
  }
  return (
    <MuteButton
      size="lg"
      className="w-full"
      disabled={disabled || googlePending}
      onClick={browser.onGoogle}
    >
      {googlePending ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <GoogleMark />
      )}
      <span>{googlePending ? copy.googlePending : copy.google}</span>
    </MuteButton>
  );
}

function BrowserGuideTitle({ copy }: { copy: OneScreenCopy }) {
  return (
    <div className="flex items-center gap-2">
      <GoogleMark />
      <p className="text-[14px] font-medium leading-5 text-neutral-primary">
        {copy.googleInBrowserTitle}
      </p>
    </div>
  );
}

/** "Safari가 안 열리면 링크 복사" 줄과 복사 결과. */
function CopyLinkLine({
  copy,
  browser,
  prefix,
  suffix,
}: {
  copy: OneScreenCopy;
  browser: BrowserActions;
  prefix: string;
  suffix?: string;
}) {
  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-5 text-neutral-primary/60">
        <span>{prefix}</span>
        <BareButton
          type="button"
          onClick={browser.onCopyLink}
          className="text-[12px] font-medium text-neutral-primary underline underline-offset-4"
        >
          {copy.copyLink}
        </BareButton>
        {suffix ? <span>{suffix}</span> : null}
      </div>
      <p
        role="status"
        aria-live="polite"
        className="text-[11px] leading-5 text-neutral-primary/60"
      >
        {browser.linkStatus}
      </p>
    </>
  );
}

/** 이메일 입력 + "코드 받기" 버튼. */
function EmailStep({
  copy,
  inputId,
  errorId,
  invalid,
  disabled,
  emailCode,
  inputRef,
}: {
  copy: OneScreenCopy;
  inputId: string;
  errorId: string;
  invalid: boolean;
  disabled?: boolean;
  emailCode: OneScreenEmailCode;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div>
      <label htmlFor={inputId} className="sr-only">
        {copy.emailLabel}
      </label>
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          id={inputId}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={copy.emailPlaceholder}
          value={emailCode.email}
          disabled={disabled || emailCode.sending}
          onChange={(event) => emailCode.setEmail(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            void emailCode.send();
          }}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={errorId}
          className={`${INPUT_CLASS} min-w-0 flex-1`}
        />
        <MuteButton
          size="lg"
          className="shrink-0"
          disabled={disabled || emailCode.sending}
          onClick={() => void emailCode.send()}
        >
          {emailCode.sending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : null}
          <span>{emailCode.sending ? copy.sendingCode : copy.sendCode}</span>
        </MuteButton>
      </div>
    </div>
  );
}

/** 코드를 보낸 뒤: 코드 입력 + "확인", 다시 보내기·다른 이메일. */
function CodeStep({
  copy,
  inputId,
  errorId,
  invalid,
  disabled,
  emailCode,
  inputRef,
  onVerified,
}: {
  copy: OneScreenCopy;
  inputId: string;
  errorId: string;
  invalid: boolean;
  disabled?: boolean;
  emailCode: OneScreenEmailCode;
  inputRef: RefObject<HTMLInputElement | null>;
  onVerified: () => void;
}) {
  return (
    <div>
      <p className="mb-2 text-[13px] leading-5 text-neutral-primary/70">
        {copy.codeSentTo(emailCode.sentTo ?? "")}
      </p>
      <label htmlFor={inputId} className="sr-only">
        {copy.codeLabel}
      </label>
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          id={inputId}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={OTP_MAX_DIGITS}
          placeholder={copy.codeLabel}
          value={emailCode.code}
          disabled={disabled || emailCode.verifying}
          onChange={(event) => emailCode.setCode(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            void emailCode.verify(onVerified);
          }}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={errorId}
          // Spaced digits only once typed: the placeholder ("인증 코드") keeps its normal spacing.
          className={cn(INPUT_CLASS, "min-w-0 flex-1", emailCode.code && "tracking-[0.2em]")}
        />
        <MuteButton
          size="lg"
          className="shrink-0"
          disabled={disabled || emailCode.verifying}
          onClick={() => void emailCode.verify(onVerified)}
        >
          {emailCode.verifying ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : null}
          <span>{emailCode.verifying ? copy.verifying : copy.verify}</span>
        </MuteButton>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-[12px] leading-5">
        <BareButton
          type="button"
          disabled={disabled || emailCode.resendInSeconds > 0}
          pending={emailCode.sending}
          onClick={() => void emailCode.send()}
          className="font-medium text-neutral-primary underline underline-offset-4 disabled:cursor-default disabled:text-neutral-primary/45 disabled:no-underline"
        >
          {emailCode.resendInSeconds > 0
            ? copy.resendIn(emailCode.resendInSeconds)
            : copy.resend}
        </BareButton>
        <BareButton
          type="button"
          disabled={disabled || emailCode.verifying}
          onClick={emailCode.switchEmail}
          className="font-medium text-neutral-primary/70 underline underline-offset-4"
        >
          {copy.otherEmail}
        </BareButton>
      </div>
      {emailCode.notice ? (
        <p role="status" className="mt-1 text-[12px] leading-5 text-neutral-primary/70">
          {emailCode.notice}
        </p>
      ) : null}
    </div>
  );
}

/** 로그인 전 맨 아래: "계속하면 개인정보처리방침에 동의하게 됩니다." */
function PrivacyNotice({
  copy,
  locale,
}: {
  copy: OneScreenCopy;
  locale: OneScreenLocale;
}) {
  return (
    <p className={cn("mt-3", HINT_TEXT)}>
      {copy.privacyNoticePrefix}
      <Link
        href={`/privacy?lang=${locale}`}
        target="_blank"
        rel="noreferrer"
        className="text-neutral-primary underline underline-offset-2"
      >
        {copy.privacyPolicyLabel}
      </Link>
      {copy.privacyNoticeSuffix}
    </p>
  );
}
