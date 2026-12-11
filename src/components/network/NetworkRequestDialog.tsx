import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  ArrowUp,
  CalendarClock,
  ClipboardList,
  FileCheck2,
  FolderKanban,
  Loader2,
  MessagesSquare,
  Mic,
  MoreHorizontal,
  Plus,
  UserPlus,
  X,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { logNetworkEvent, networkVisitorId } from "@/lib/network/analytics";
import type { NetworkRequestDraft } from "@/lib/network/drafts";
import {
  NETWORK_REQUEST_KINDS,
  networkRequestKind,
  type NetworkRequestKind,
} from "@/lib/network/requests";
import { EASE } from "@/components/landing/temporal/primitives";
import { tw } from "@/components/landing/temporal/tw";
import { HarperFace } from "./HarperFace";

export const KIND_ICONS: Record<NetworkRequestKind, LucideIcon> = {
  advice: MessagesSquare,
  project: FolderKanban,
  parttime: CalendarClock,
  task: FileCheck2,
  speaker: Mic,
  research: ClipboardList,
  fulltime: UserPlus,
  other: MoreHorizontal,
};

const BODY_PLACEHOLDER =
  "동료에게 부탁하듯 적어 주세요.\n\n어떤 사람이 필요한지, 무슨 일을 함께하고 싶은지, 언제까지인지 적어 주시면 됩니다. 기간이나 예산이 정해지지 않았다면 비워 두셔도 됩니다.";

const BODY_HINTS = [
  { label: "기간", line: "기간: " },
  { label: "예산·사례비", line: "예산: " },
  { label: "일하는 방식", line: "일하는 방식(원격·출근): " },
  { label: "꼭 필요한 경험", line: "꼭 필요한 경험: " },
];

const ERRORS: Record<string, string> = {
  invalid_email: "메일 주소를 다시 확인해 주세요.",
  empty_body: "필요한 사람을 한 줄이라도 적어 주세요.",
};
const FALLBACK_ERROR =
  "보내지 못했어요. 잠시 뒤 다시 보내시거나 hello@matchharper.com으로 보내 주세요.";

export type NetworkDialogStart = {
  kind?: NetworkRequestKind;
  draftCode?: string;
  draft?: NetworkRequestDraft | null;
};

type Step = "kind" | "compose" | "sent";

export function NetworkRequestDialog({
  open,
  start,
  onOpenChange,
}: {
  open: boolean;
  start: NetworkDialogStart;
  onOpenChange: (open: boolean) => void;
}) {
  const reducedMotion = useReducedMotion();
  const [step, setStep] = useState<Step>("kind");
  const [kind, setKind] = useState<NetworkRequestKind | null>(null);
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const ids = { email: useId(), subject: useId(), body: useId() };

  // 창을 열 때마다 시작점을 다시 맞춘다. 쓰던 내용은 같은 시작점으로 다시 열면 그대로 둔다.
  const startKey = `${start.kind ?? ""}:${start.draftCode ?? ""}`;
  const lastStartKey = useRef<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const wasSent = step === "sent";
    if (!wasSent && lastStartKey.current === startKey) return;
    lastStartKey.current = startKey;
    setError(null);
    const nextKind = start.draft?.kind ?? start.kind ?? (wasSent ? null : kind);
    const kindSubject = networkRequestKind(nextKind)?.subject ?? "";
    const typedSubject =
      !wasSent && subject && subject !== networkRequestKind(kind)?.subject;
    setKind(nextKind);
    setSubject(start.draft?.subject ?? (typedSubject ? subject : kindSubject));
    setBody(start.draft?.body ?? (wasSent ? "" : body));
    // Harper가 메일을 보낸 주소로 들어왔으면 그 주소로 채운다. 이미 적은 주소는 두고 바꿀 수도 있다.
    setEmail((typed) => typed || (start.draft?.email ?? ""));
    setStep(nextKind ? "compose" : "kind");
    // 창을 새로 열거나 시작점이 바뀔 때만 맞춘다. 쓰던 글자마다 다시 돌지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startKey]);

  // 요청 창에 처음 글자를 적은 순간을 페이지마다 한 번 남긴다.
  const composeLogged = useRef(false);
  const noteCompose = () => {
    if (composeLogged.current) return;
    composeLogged.current = true;
    logNetworkEvent("network_compose_start");
  };

  const chooseKind = (next: NetworkRequestKind) => {
    logNetworkEvent(`network_kind:${next}`);
    const previous = networkRequestKind(kind);
    setKind(next);
    // 고른 종류의 기본 제목만 바꾼다. 직접 쓴 제목은 그대로 둔다.
    if (!subject || subject === previous?.subject)
      setSubject(networkRequestKind(next)?.subject ?? "");
    setStep("compose");
  };

  const addHint = (line: string) => {
    noteCompose();
    setBody((current) =>
      current.trim() ? `${current.replace(/\s+$/, "")}\n${line}` : line
    );
    requestAnimationFrame(() => {
      const el = bodyRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  const canSend = Boolean(
    kind && email.includes("@") && body.trim() && !sending
  );

  const send = async () => {
    if (!canSend || !kind) return;
    setSending(true);
    setError(null);
    logNetworkEvent("network_submit");
    try {
      const response = await fetch("/api/network/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          email,
          subject,
          body,
          draft: start.draft ? start.draftCode : null,
          pagePath: window.location.pathname + window.location.search,
          visitorId: networkVisitorId(),
        }),
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !result?.ok) {
        logNetworkEvent(
          `network_send_error:${result?.error ?? `http_${response.status}`}`
        );
        setError(ERRORS[result?.error ?? ""] ?? FALLBACK_ERROR);
        if (
          result?.error === "company_email_required" ||
          result?.error === "invalid_email"
        )
          emailRef.current?.focus();
        return;
      }
      logNetworkEvent("network_sent");
      setStep("sent");
    } catch {
      logNetworkEvent("network_send_error:network");
      setError(FALLBACK_ERROR);
    } finally {
      setSending(false);
    }
  };

  const stepMotion = reducedMotion
    ? {}
    : {
        initial: { opacity: 0, y: 8 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -6 },
        transition: { duration: 0.32, ease: EASE },
      };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(
            "fixed inset-0 z-[80] bg-[rgb(20_24_32/0.34)] backdrop-blur-[6px]",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
          )}
        />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={cn(
            "fixed z-[81] flex flex-col overflow-hidden bg-white text-pub-ink",
            "font-(family-name:--career-font-family) break-keep leading-[1.6] antialiased",
            "inset-x-0 bottom-0 max-h-[calc(100dvh-12px)] rounded-t-[24px]",
            "md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:w-[min(640px,calc(100vw-48px))] md:max-h-[min(760px,calc(100dvh-48px))]",
            "md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[24px]",
            "shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_32px_80px_-24px_rgb(20_30_45/0.45),0_8px_20px_-12px_rgb(20_30_45/0.2)]",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-4 md:data-[state=open]:zoom-in-[0.98] md:data-[state=open]:slide-in-from-bottom-0",
            "data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
          )}
        >
          {/* 받는 쪽이 사람이 아니라 Harper라는 것을 맨 위 얼굴과 이름으로 먼저 보여 준다. */}
          <div className="relative flex flex-none flex-col items-center px-6 pb-5 pt-7 text-center">
            {step === "compose" ? (
              <button
                type="button"
                onClick={() => setStep("kind")}
                aria-label="요청 종류 다시 고르기"
                className={cn(
                  "absolute left-3 top-3 flex size-10 items-center justify-center rounded-full text-pub-ink-2 transition-colors hover:bg-pub-ink/[0.05] hover:text-pub-ink",
                  tw.focusRing
                )}
              >
                <ArrowLeft className="size-[18px]" strokeWidth={1.8} />
              </button>
            ) : null}
            <DialogPrimitive.Close
              aria-label="닫기"
              className={cn(
                "absolute right-3 top-3 flex size-10 items-center justify-center rounded-full text-pub-ink-2 transition-colors hover:bg-pub-ink/[0.05] hover:text-pub-ink",
                tw.focusRing
              )}
            >
              <X className="size-[18px]" strokeWidth={1.8} />
            </DialogPrimitive.Close>
            <HarperFace size={60} live />
            <DialogPrimitive.Title className="mt-3 text-[17px] font-semibold tracking-[-0.02em]">
              Harper
            </DialogPrimitive.Title>
            <p className="mt-0.5 text-[13px] text-pub-ink-2">
              사람을 이어 주는 AI 비서
            </p>
          </div>

          <div className="relative min-h-0 flex-1 overflow-y-auto">
            <AnimatePresence mode="wait" initial={false}>
              {step === "kind" ? (
                <motion.div
                  key="kind"
                  className="px-5 pb-6 md:px-7"
                  {...stepMotion}
                >
                  <h2 className="text-center text-[20px] font-semibold leading-[1.35] tracking-[-0.025em] md:text-[22px]">
                    어떤 사람이 필요하세요?
                  </h2>
                  <ul className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {NETWORK_REQUEST_KINDS.map((item) => {
                      const Icon = KIND_ICONS[item.id];
                      const selected = item.id === kind;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => chooseKind(item.id)}
                            aria-pressed={selected}
                            className={cn(
                              "group flex w-full items-center gap-3 rounded-[14px] px-3.5 py-3 text-left",
                              "bg-pub-page/70 shadow-[0_0_0_0.5px_rgb(0_0_0/0.07)] transition-[background-color,box-shadow,transform] duration-180",
                              "hover:bg-white hover:shadow-[0_0_0_0.5px_rgb(0_0_0/0.1),0_10px_24px_-14px_rgb(20_30_45/0.4)] active:scale-[0.99]",
                              selected &&
                                "bg-white shadow-[0_0_0_1.5px_var(--color-pub-ink)]",
                              tw.focusRing
                            )}
                          >
                            <span className="flex size-10 flex-none items-center justify-center rounded-[11px] bg-white text-pub-ink shadow-[0_0_0_0.5px_rgb(0_0_0/0.08)] group-hover:bg-pub-page">
                              <Icon className="size-[18px]" strokeWidth={1.7} />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-[15px] font-semibold tracking-[-0.015em]">
                                {item.label}
                              </span>
                              <span className="block truncate text-[13px] text-pub-ink-2">
                                {item.description}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </motion.div>
              ) : null}

              {step === "compose" ? (
                <motion.form
                  key="compose"
                  className="flex flex-col px-4 pb-4 md:px-6 md:pb-6"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void send();
                  }}
                  {...stepMotion}
                >
                  {start.draft ? (
                    <p className="mb-3 rounded-[12px] bg-[#eef4fb] px-3.5 py-2.5 text-[13px] leading-[1.55] text-[#2f4a66]">
                      {start.draft.company}에서 올리신 {start.draft.postLabel}을
                      보고 Harper가 미리 써 두었어요. 고칠 곳이 있으면 고쳐서
                      보내 주세요.
                    </p>
                  ) : null}
                  <div className="overflow-hidden rounded-[16px] bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.12),0_12px_32px_-20px_rgb(20_30_45/0.35)]">
                    <div className="flex h-12 items-center gap-3 border-b border-pub-line px-4 text-[14px]">
                      <label
                        htmlFor={ids.email}
                        className="w-[68px] flex-none text-pub-ink-2"
                      >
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
                          noteCompose();
                          if (error) setError(null);
                        }}
                        placeholder="name@company.com"
                        className="min-w-0 flex-1 bg-transparent text-[15px] text-pub-ink outline-none placeholder:text-pub-ink-4"
                      />
                    </div>
                    <div className="flex h-12 items-center gap-3 border-b border-pub-line px-4 text-[14px]">
                      <span className="w-[68px] flex-none text-pub-ink-2">
                        받는 사람
                      </span>
                      <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-pub-page pl-1 pr-2.5 text-[13.5px]">
                        <HarperFace size={20} />
                        Harper
                        <span className="text-pub-ink-3">AI 비서</span>
                      </span>
                    </div>
                    <div className="flex h-12 items-center gap-3 border-b border-pub-line px-4 text-[14px]">
                      <label
                        htmlFor={ids.subject}
                        className="w-[68px] flex-none text-pub-ink-2"
                      >
                        제목
                      </label>
                      <input
                        id={ids.subject}
                        value={subject}
                        onChange={(event) => {
                          setSubject(event.target.value);
                          noteCompose();
                        }}
                        placeholder="예) 일본 B2B 영업을 해 본 분과 한 시간 통화"
                        className="min-w-0 flex-1 bg-transparent text-[15px] text-pub-ink outline-none placeholder:text-pub-ink-4"
                      />
                    </div>
                    <label htmlFor={ids.body} className="sr-only">
                      본문
                    </label>
                    <textarea
                      ref={bodyRef}
                      id={ids.body}
                      value={body}
                      onChange={(event) => {
                        setBody(event.target.value);
                        noteCompose();
                        if (error) setError(null);
                      }}
                      placeholder={BODY_PLACEHOLDER}
                      className="block h-[180px] w-full resize-none bg-transparent px-4 py-3.5 text-[15px] leading-[1.7] text-pub-ink outline-none placeholder:text-pub-ink-4 sm:h-[240px]"
                    />
                    <div className="flex flex-wrap gap-1.5 px-3 pb-3">
                      {BODY_HINTS.map((hint) => (
                        <button
                          key={hint.label}
                          type="button"
                          onClick={() => addHint(hint.line)}
                          className={cn(
                            "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12.5px] text-pub-ink-2 shadow-[0_0_0_0.5px_rgb(0_0_0/0.12)] transition-colors hover:bg-pub-page hover:text-pub-ink",
                            tw.focusRing
                          )}
                        >
                          <Plus className="size-3" strokeWidth={2} />
                          {hint.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-end">
                    <button
                      type="submit"
                      disabled={!canSend}
                      className={cn(
                        tw.cta,
                        "h-10 flex-none px-4 text-[15px] disabled:cursor-default disabled:border-transparent disabled:bg-pub-ink/15 disabled:text-white"
                      )}
                    >
                      {sending ? (
                        <Loader2
                          className="size-4 animate-spin"
                          strokeWidth={2}
                        />
                      ) : (
                        <ArrowUp className="size-4" strokeWidth={2} />
                      )}
                      <span className="hidden sm:inline">
                        Harper에게 보내기
                      </span>
                      <span className="sm:hidden">보내기</span>
                    </button>
                  </div>
                  {error ? (
                    <p
                      role="alert"
                      className="mt-3 text-[13px] leading-[1.55] text-[#c2410c]"
                    >
                      {error}
                    </p>
                  ) : null}
                </motion.form>
              ) : null}

              {step === "sent" ? (
                <motion.div
                  key="sent"
                  className="flex flex-col items-center px-6 pb-9 pt-2 text-center md:px-10"
                  {...stepMotion}
                >
                  <h2 className="text-[22px] font-semibold leading-[1.35] tracking-[-0.025em]">
                    Harper가 받았어요
                  </h2>
                  <p className="mt-2 max-w-[420px] text-[15px] leading-[1.65] text-pub-ink-2">
                    맞을 만한 분들께 먼저 여쭤보고, 하겠다는 분이 있으면{" "}
                    <span className="font-medium text-pub-ink [word-break:break-all]">
                      {email.trim()}
                    </span>
                    로 소개해 드릴게요. 더 여쭤볼 것이 있으면 그 주소로 먼저
                    연락드려요.
                  </p>
                  <DialogPrimitive.Close className={cn(tw.cta, "mt-7")}>
                    확인
                  </DialogPrimitive.Close>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
