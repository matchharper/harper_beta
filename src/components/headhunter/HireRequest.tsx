import { ArrowUp, Loader2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Image from "next/image";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { EASE } from "@/components/landing/temporal/primitives";
import { tw } from "@/components/landing/temporal/tw";
import CareerLandingFooter from "@/components/landing/CareerLandingFooter";
import { HarperFace } from "@/components/network/HarperFace";

const BODY_PLACEHOLDER =
  "동료에게 부탁하듯 적어 주세요.\n\n어떤 일을 맡을 사람인지, 꼭 있어야 하는 경험, 연봉 범위나 일하는 방식처럼 정해진 것을 적어 주시면 됩니다. 아직 정하지 않은 것은 Harper가 메일로 여쭤볼게요.";

const ERRORS: Record<string, string> = {
  invalid_email: "메일 주소를 다시 확인해 주세요.",
  company_email_required: "회사 메일 주소로 보내 주세요. 그 주소로 회사를 확인해요.",
  empty_request: "어떤 사람이 필요한지 한 줄이라도 적어 주세요.",
  too_long: "요청이 너무 길어요. 줄여서 보내 주시거나 hello@matchharper.com으로 보내 주세요.",
  too_many_requests: "요청이 너무 많이 들어왔어요. 잠시 뒤 다시 보내 주세요.",
};
const FALLBACK_ERROR = "보내지 못했어요. 잠시 뒤 다시 보내시거나 hello@matchharper.com으로 보내 주세요.";

function visitorId() {
  try {
    const key = "harper_hire_visitor";
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const next = crypto.randomUUID();
    window.localStorage.setItem(key, next);
    return next;
  } catch {
    return null;
  }
}

function AppBar() {
  return (
    <header className={tw.navBar}>
      <div className="mx-auto flex h-[60px] max-w-[1240px] items-center gap-6 px-4 md:px-8">
        <Link href="/" className={cn("flex items-center", tw.focusRing)}>
          <Image src="/svgs/logov2.svg" alt="Harper" width={66} height={30} priority />
        </Link>
      </div>
    </header>
  );
}

/**
 * AI 헤드헌터에 채용 요청을 쓰는 공개 페이지(/hire). 요청은 메일 한 통처럼 쓰고, 보내면 적은 주소로 확인 링크가 간다.
 * 링크를 누르면 건이 열리고 Harper가 그 주소로 답장한다(src/lib/headhunter/intake.server.ts).
 */
export function HireRequest() {
  const reducedMotion = useReducedMotion();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [request, setRequest] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const ids = { email: useId(), name: useId(), company: useId(), request: useId() };
  const canSend = Boolean(email.includes("@") && request.trim() && !sending);

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      const response = await fetch("/api/headhunter/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name, company, request, visitorId: visitorId() }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !result?.ok) {
        setError(ERRORS[result?.error ?? ""] ?? FALLBACK_ERROR);
        if (result?.error === "company_email_required" || result?.error === "invalid_email") emailRef.current?.focus();
        return;
      }
      setSentTo(email.trim().toLowerCase());
    } catch {
      setError(FALLBACK_ERROR);
    } finally {
      setSending(false);
    }
  };

  const enter = (delay: number) =>
    reducedMotion
      ? {}
      : {
          initial: { opacity: 0, y: 16, filter: "blur(8px)" },
          animate: { opacity: 1, y: 0, filter: "blur(0px)" },
          transition: { duration: 0.9, delay, ease: EASE },
        };
  const row = "flex h-12 items-center gap-3 border-b border-pub-line px-4 text-[14px]";
  const rowLabel = "w-[68px] flex-none text-pub-ink-2";
  const rowInput = "min-w-0 flex-1 bg-transparent text-[15px] text-pub-ink outline-none placeholder:text-pub-ink-4";

  return (
    <div className={cn("career-landing-preview", tw.page)}>
      <AppBar />
      <main>
        <section className={cn(tw.sky, "relative overflow-hidden pb-20 pt-[120px] md:pb-28 md:pt-[128px]")}>
          <Image src="/images/hero-sky.jpg" alt="" fill priority sizes="100vw" className="pointer-events-none object-cover" />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-[-240px] h-[720px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(255_255_255/0.95),rgb(255_255_255/0))]"
          />
          <div className={cn(tw.shell, "relative flex flex-col items-center text-center")}>
            <motion.h1 className={tw.heroTitle} {...enter(0)}>
              함께 일할 사람을
              <br />
              찾아 드릴게요.
            </motion.h1>
            <motion.p className={cn(tw.heroLede, "mt-5 max-w-[720px] text-balance md:mt-6")} {...enter(0.08)}>
              저는 AI 헤드헌터 Harper입니다. 회사와 요청을 먼저 이해하고, 맞는 분을 찾아 직접 묻고, 관심 있다는 분만
              소개해요.
            </motion.p>
          </div>
          <motion.div className="relative mx-auto mt-10 w-[calc(100%-24px)] max-w-[640px] md:mt-12" {...enter(0.16)}>
            <AnimatePresence mode="wait" initial={false}>
              {sentTo ? (
                <motion.div
                  key="sent"
                  initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.32, ease: EASE }}
                  className="flex flex-col items-center rounded-[24px] bg-white px-6 py-10 text-center shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_32px_80px_-24px_rgb(20_30_45/0.35)]"
                >
                  <HarperFace size={60} live />
                  <h2 className="mt-4 text-[20px] font-semibold tracking-[-0.025em]">메일함을 확인해 주세요</h2>
                  <p className="mt-2 max-w-[420px] text-[15px] leading-[1.65] text-pub-ink-2">
                    {sentTo}로 확인 링크를 보냈어요. 링크를 누르시면 Harper가 요청을 읽고 이 주소로 답장드릴게요.
                  </p>
                </motion.div>
              ) : (
                <motion.form
                  key="compose"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void send();
                  }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -6 }}
                  className="text-left"
                >
                  <div className="overflow-hidden rounded-[20px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.12),0_24px_60px_-28px_rgb(20_30_45/0.4)]">
                    <div className={row}>
                      <label htmlFor={ids.email} className={rowLabel}>
                        보내는 사람
                      </label>
                      <input
                        ref={emailRef}
                        id={ids.email}
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={email}
                        onChange={(event) => {
                          setEmail(event.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="name@company.com"
                        className={rowInput}
                      />
                    </div>
                    <div className={row}>
                      <label htmlFor={ids.name} className={rowLabel}>
                        이름
                      </label>
                      <input id={ids.name} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} className={rowInput} />
                      <label htmlFor={ids.company} className="flex-none text-pub-ink-2">
                        회사
                      </label>
                      <input
                        id={ids.company}
                        autoComplete="organization"
                        value={company}
                        onChange={(event) => setCompany(event.target.value)}
                        className={rowInput}
                      />
                    </div>
                    <div className={row}>
                      <span className={rowLabel}>받는 사람</span>
                      <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-pub-page pl-1 pr-2.5 text-[13.5px]">
                        <HarperFace size={20} />
                        Harper
                        <span className="text-pub-ink-3">AI 헤드헌터</span>
                      </span>
                    </div>
                    <label htmlFor={ids.request} className="sr-only">
                      요청
                    </label>
                    <textarea
                      id={ids.request}
                      value={request}
                      onChange={(event) => {
                        setRequest(event.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={BODY_PLACEHOLDER}
                      className="block h-[220px] w-full resize-none bg-transparent px-4 py-3.5 text-[15px] leading-[1.7] text-pub-ink outline-none placeholder:text-pub-ink-4 sm:h-[260px]"
                    />
                  </div>
                  <div className="mt-3 flex items-center justify-end gap-3">
                    {error ? (
                      <p role="alert" className="min-w-0 flex-1 text-[13.5px] leading-[1.5] text-[#b42318]">
                        {error}
                      </p>
                    ) : null}
                    <button
                      type="submit"
                      disabled={!canSend}
                      className={cn(
                        tw.cta,
                        "h-10 flex-none px-4 text-[15px] disabled:cursor-default disabled:border-transparent disabled:bg-pub-ink/15 disabled:text-white"
                      )}
                    >
                      {sending ? <Loader2 className="size-4 animate-spin" strokeWidth={2} /> : <ArrowUp className="size-4" strokeWidth={2} />}
                      보내기
                    </button>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>
          </motion.div>
        </section>
      </main>
      <CareerLandingFooter audience="company" careerStartHref="/career?lang=ko" locale="ko" showLocaleSwitcher={false} />
    </div>
  );
}
