"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { OfficialJobEventMetadata } from "@/lib/officialJobs/events";
import type {
  OfficialJobsOneScreenKind,
  OfficialJobsOneScreenStep,
} from "@/lib/officialJobs/oneScreen";
import {
  requestOneScreenCode,
  verifyOneScreenCode,
  type OneScreenLocale,
} from "@/lib/officialJobs/oneScreenClient";
import type { OneScreenCopy } from "@/lib/officialJobs/oneScreenCopy";
import {
  isOneScreenEmail,
  oneScreenReturnPath,
} from "@/lib/officialJobs/oneScreenDraft";

const RESEND_AFTER_MS = 60_000;
export const OTP_MAX_DIGITS = 10;

type LogStep = (
  step: OfficialJobsOneScreenStep,
  metadata?: OfficialJobEventMetadata
) => void;

/**
 * 계정 칸의 이메일 코드 동작: 코드 보내기(Supabase OTP, 프로젝트 설정에 따라 6~10자리,
 * 운영은 8자리) → 코드 확인(로그인). 화면은 AccountField.tsx에 있다.
 */
export function useOneScreenEmailCode(args: {
  slug: string;
  kind: OfficialJobsOneScreenKind;
  locale: OneScreenLocale;
  copy: OneScreenCopy;
  log: LogStep;
  /** The email and code fields, focused when the step changes. */
  emailRef: RefObject<HTMLInputElement | null>;
  codeRef: RefObject<HTMLInputElement | null>;
}) {
  const { slug, kind, locale, copy, log, emailRef, codeRef } = args;
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);

  const resendInSeconds = sentTo
    ? Math.max(0, Math.ceil((sentAt + RESEND_AFTER_MS - now) / 1000))
    : 0;
  const waiting = resendInSeconds > 0;

  // The code field exists only once sentTo renders: focus it after that commit (a timeout ran before it).
  const codeFocusPending = useRef(false);
  useEffect(() => {
    if (!codeFocusPending.current || !sentTo) return;
    codeFocusPending.current = false;
    codeRef.current?.focus();
  }, [codeRef, sentAt, sentTo]);

  useEffect(() => {
    if (!sentTo || !waiting) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [sentTo, waiting]);

  const send = useCallback(async () => {
    const value = email.trim();
    if (sending) return false;
    if (!isOneScreenEmail(value)) {
      setError(copy.emailInvalid);
      emailRef.current?.focus();
      return false;
    }
    setSending(true);
    setError("");
    setNotice("");
    const moveToCode = () => {
      const at = Date.now();
      setSentTo(value);
      setCode("");
      setSentAt(at);
      setNow(at);
      codeFocusPending.current = true;
    };
    try {
      const result = await requestOneScreenCode({
        email: value,
        slug,
        kind,
        locale,
        nextPath: oneScreenReturnPath(window.location.href),
      });
      if (result.ok) {
        log("email_code_sent");
        moveToCode();
        return true;
      }
      log("email_code_error", { stage: "send", code: result.code });
      if (result.code === "EMAIL_RATE_LIMIT") {
        // A code went out a moment ago: let them type that one.
        moveToCode();
        setNotice(result.error);
        return true;
      }
      setError(result.error || copy.codeSendFailed);
      return false;
    } catch {
      log("email_code_error", { stage: "send", code: "NETWORK" });
      setError(copy.codeSendFailed);
      return false;
    } finally {
      setSending(false);
    }
  }, [copy, email, emailRef, kind, locale, log, sending, slug]);

  const verify = useCallback(
    async (onVerified?: () => void) => {
      if (!sentTo || verifying) return;
      const value = code.replace(/\D/g, "");
      // Supabase's code is 6 digits by default; its project setting allows up to 10.
      if (value.length < 6 || value.length > OTP_MAX_DIGITS) {
        setError(copy.codeRequired);
        codeRef.current?.focus();
        return;
      }
      setVerifying(true);
      setError("");
      try {
        const result = await verifyOneScreenCode({
          email: sentTo,
          code: value,
          locale,
        });
        if (result.ok) {
          log("email_verified");
          setNotice("");
          onVerified?.();
          return;
        }
        log("email_code_error", { stage: "verify" });
        setError(copy.codeInvalid);
      } catch {
        log("email_code_error", { stage: "verify", code: "NETWORK" });
        setError(copy.codeInvalid);
      } finally {
        setVerifying(false);
      }
    },
    [code, codeRef, copy, locale, log, sentTo, verifying]
  );

  const switchEmail = useCallback(() => {
    setSentTo(null);
    setCode("");
    setError("");
    setNotice("");
    window.setTimeout(() => emailRef.current?.focus(), 0);
  }, [emailRef]);

  return {
    email,
    setEmail: (value: string) => {
      setEmail(value);
      setError("");
    },
    sentTo,
    code,
    setCode: (value: string) => {
      setCode(value.replace(/\D/g, "").slice(0, OTP_MAX_DIGITS));
      setError("");
    },
    sending,
    verifying,
    error,
    setError,
    notice,
    resendInSeconds,
    send,
    verify,
    switchEmail,
  };
}

export type OneScreenEmailCode = ReturnType<typeof useOneScreenEmailCode>;
