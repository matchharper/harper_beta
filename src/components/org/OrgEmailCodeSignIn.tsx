import { LoaderCircle } from "lucide-react";
import { useRouter } from "next/router";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { useOrgLocale } from "@/i18n/org/OrgLocaleProvider";
import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/store/useAuthStore";

export const ORG_LOGIN_BUTTON_CLASS_NAME =
  "inline-flex w-full items-center justify-center gap-2.5 rounded-full border border-neutral-1000-a05 bg-bg-floating px-4 py-3 text-[14px] font-medium text-neutral-700 shadow-(--shadow-sm) transition duration-200 hover:border-neutral-200 hover:shadow-none active:shadow-inner disabled:cursor-not-allowed disabled:opacity-55";

const RESEND_COOLDOWN_SECONDS = 60;

/**
 * Sign-in with a code mailed to any address, for teams without Google
 * accounts. A confirmed code goes through /auths/callback like Google sign-in,
 * so the company account bootstrap and the return path stay the same.
 */
export function OrgEmailCodeSignIn({
  resolveNextPath,
}: {
  resolveNextPath: () => string;
}) {
  const router = useRouter();
  const { locale, c } = useOrgLocale();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const codeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (sentTo) codeInputRef.current?.focus();
  }, [sentTo]);

  const requestCode = async (address: string) => {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/org/auth/email-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: address, locale }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!response.ok || payload.ok !== true) {
        setError(
          payload.error ||
            c(
              "코드를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.",
              "We couldn't send the code. Try again shortly."
            )
        );
        return;
      }
      setSentTo(address);
      setCode("");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch {
      setError(
        c(
          "코드를 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.",
          "We couldn't send the code. Try again shortly."
        )
      );
    } finally {
      setPending(false);
    }
  };

  const submitEmail = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError(c("이메일 주소를 확인해 주세요.", "Check the email address."));
      return;
    }
    void requestCode(address);
  };

  const submitCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !sentTo) return;
    const token = code.replace(/\s/g, "");
    if (!token) {
      setError(c("메일로 받은 코드를 입력해 주세요.", "Enter the code from your email."));
      return;
    }
    setPending(true);
    setError(null);
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      email: sentTo,
      token,
      type: "email",
    });
    if (verifyError || !data.session) {
      setPending(false);
      setError(
        verifyError?.status === 429
          ? c(
              "시도가 너무 많았어요. 잠시 뒤 다시 입력해 주세요.",
              "Too many attempts. Try again shortly."
            )
          : c(
              "코드가 맞지 않거나 만료됐어요. 다시 확인하거나 새 코드를 받아 주세요.",
              "That code is wrong or expired. Check it or get a new code."
            )
      );
      return;
    }
    useAuthStore.getState().setLoginPersona(data.session, "company");
    // Keep the pending state: the page is leaving for the callback.
    void router.replace(
      `/auths/callback?next=${encodeURIComponent(resolveNextPath())}`
    );
  };

  const changeEmail = () => {
    setSentTo(null);
    setCode("");
    setError(null);
  };

  return (
    <div>
      <div className="my-4 flex items-center gap-3 text-[12px] font-normal text-neutral-soft">
        <span className="h-px flex-1 bg-neutral-1000-a10" />
        {c("또는", "or")}
        <span className="h-px flex-1 bg-neutral-1000-a10" />
      </div>

      {sentTo ? (
        <form onSubmit={(event) => void submitCode(event)}>
          <p className="mb-2 text-center text-[13px] font-normal leading-5 text-neutral-muted">
            {c(
              "{email}로 보낸 코드를 입력해 주세요.",
              "Enter the code we sent to {email}.",
              { email: sentTo }
            )}
          </p>
          <Input
            ref={codeInputRef}
            id="org-login-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            spellCheck={false}
            aria-label={c("로그인 코드", "Sign-in code")}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setError(null);
            }}
            disabled={pending}
            className="h-11 rounded-full px-4 text-center text-[15px] tracking-[0.2em]"
          />
          <button
            type="submit"
            disabled={pending}
            className={`${ORG_LOGIN_BUTTON_CLASS_NAME} mt-2`}
          >
            {pending ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
            {c("로그인", "Sign in")}
          </button>
          <div className="mt-3 flex items-center justify-between text-[12px] font-normal text-neutral-muted">
            <button
              type="button"
              onClick={changeEmail}
              disabled={pending}
              className="hover:text-neutral-primary disabled:opacity-55"
            >
              {c("다른 이메일 쓰기", "Use another email")}
            </button>
            <button
              type="button"
              onClick={() => void requestCode(sentTo)}
              disabled={pending || cooldown > 0}
              className="hover:text-neutral-primary disabled:cursor-not-allowed disabled:opacity-55"
            >
              {cooldown > 0
                ? c("{n}초 뒤 다시 받기", "Resend in {n}s", { n: cooldown })
                : c("코드 다시 받기", "Resend code")}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={submitEmail}>
          <Input
            id="org-login-email"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoComplete="email"
            spellCheck={false}
            aria-label={c("회사 이메일", "Work email")}
            placeholder={c("name@company.com", "name@company.com")}
            maxLength={320}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setError(null);
            }}
            disabled={pending}
            className="h-11 rounded-full px-4 text-[14px]"
          />
          <button
            type="submit"
            disabled={pending}
            className={`${ORG_LOGIN_BUTTON_CLASS_NAME} mt-2`}
          >
            {pending ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
            {c("이메일로 코드 받기", "Email me a code")}
          </button>
        </form>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-center text-[12px] font-normal leading-5 text-critical">
          {error}
        </p>
      ) : null}
    </div>
  );
}
