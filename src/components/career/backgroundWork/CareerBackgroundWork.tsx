"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronRight, Monitor } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton, MuteButton } from "@/components/ui/button";
import { GroupedList, GroupedListText } from "@/components/ui/grouped-list";
import { AppleSwitch } from "@/components/ui/switch";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerOpenForms } from "@/hooks/career/useCareerOpenForms";
import { useCareerT } from "@/i18n/useCareerT";
import {
  careerBackgroundFace,
  careerBackgroundWorkNow,
  careerBackgroundWorkOpen,
  careerVisibleBackgroundWorks,
  type CareerBackgroundWork,
} from "@/lib/career/backgroundWork/types";
import { cn } from "@/lib/utils";
import { BrowserLiveGlance } from "../BrowserPreviewFrame";
import { WorkBackButton } from "../CareerAutomationSettingsSection";
import { useBrowserSessionLiveUrl, useBrowserSessionOpener } from "../BrowserSessionDock";
import { useCareerConversationId } from "../CareerChatPanelContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import { careerPanelScroller } from "../careerPanelScroller";

/**
 * Work Harper hands off to run in the background (delegate): a tab after 채팅 / 기회 (mobile: 홈 / 채팅 / 기회) while
 * it runs, a small window under the reply that handed it over, and the tab's page with the run's log, its email switch
 * and Stop. The chat stays free meanwhile. docs/career-background-apply-and-resume-tailoring-design-ko.md 3.5.
 */

const SPRING = { type: "spring", stiffness: 420, damping: 28, mass: 0.9 } as const;
const POP = { type: "spring", stiffness: 620, damping: 13, delay: 0.08 } as const;
const LEAVE_MS = 420;

/** This conversation's background work, from the work status every Career screen already polls. */
export function useCareerBackgroundWorks() {
  // The conversation alone: the rail reads this, and the whole chat context changes with every streamed word.
  const conversationId = useCareerConversationId();
  const status = useCareerOpenForms(conversationId);
  const works = useMemo(() => status.data?.background ?? [], [status.data?.background]);
  return { works, conversationId, loaded: status.data !== undefined };
}

/**
 * The tab: there while work runs or a result is unseen, and while its page is open (the page shows the day's work, so
 * it never empties under the reader). It keeps the works it last showed while its leaving animation plays.
 */
export function useBackgroundWorkTab(works: CareerBackgroundWork[], holding = false) {
  const visible = useMemo(() => careerVisibleBackgroundWorks(works), [works]);
  const [kept, setKept] = useState<CareerBackgroundWork[]>(visible);
  // Remember the latest works while there are any (React's "adjust state while rendering" pattern). The filtered array
  // is new on every poll, so compare the works themselves, not the array, or this would loop.
  const changed = visible.length !== kept.length || visible.some((work, index) => work !== kept[index]);
  if (visible.length && changed) setKept(visible);
  const leaving = !visible.length && kept.length > 0 && !holding;
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setKept([]), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  const shown = visible.length ? visible : kept.length ? kept : holding ? works : [];
  return { present: shown.length > 0, leaving, works: shown };
}

/** The elapsed time moves on each second while something shows it. */
function useNow(intervalMs = 1_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** How long the work has run, to the second, in the action color. */
function useElapsed() {
  const t = useCareerT();
  return (startedAt: string, now: number) => {
    const total = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1_000));
    const values = {
      hours: String(Math.floor(total / 3_600)),
      minutes: String(Math.floor((total % 3_600) / 60)),
      seconds: String(total % 60),
    };
    const text = total >= 3_600
      ? t("career.background.elapsed_hours", "{hours}시간 {minutes}분 {seconds}초째", { values })
      : total >= 60
        ? t("career.background.elapsed_minutes", "{minutes}분 {seconds}초째", { values })
        : t("career.background.elapsed_seconds", "{seconds}초째", { values });
    return <span className="text-action tabular-nums">{text}</span>;
  };
}

function useStatusLine() {
  const t = useCareerT();
  return (work: CareerBackgroundWork) =>
    work.status === "done" ? t("career.background.done", "끝났어요")
      : work.status === "stopped" ? t("career.background.stopped", "중단했어요")
        : work.needsYou ? t("career.background.needs_you", "브라우저에서 기다리고 있어요")
          : careerBackgroundWorkNow(work) || t("career.background.working", "작업 중");
}

/** Harper names the work for the person; work it gave no name keeps a plain one. */
function useWorkTitle() {
  const t = useCareerT();
  return (work: CareerBackgroundWork) => work.title || t("career.background.untitled", "뒤에서 하는 일");
}

type TabLabelProps = {
  works: CareerBackgroundWork[];
  variant: "desktop" | "mobile";
  selected?: boolean;
  leaving?: boolean;
};

/**
 * The tab's label: Harper's face, and on desktop the tab's name. It pops in when the tab joins the group and shrinks
 * away when it leaves. A blue dot marks work that needs the person (a sign-in).
 */
export function CareerBackgroundWorkTabLabel({ works, variant, selected, leaving }: TabLabelProps) {
  const t = useCareerT();
  const reduce = useReducedMotion();
  const face = careerBackgroundFace(works);
  const needsYou = works.some((work) => work.needsYou && careerBackgroundWorkOpen(work));
  const name = t("career.background.tab", "백그라운드");
  const open = works.find(careerBackgroundWorkOpen);
  return (
    <motion.span
      className="relative inline-flex items-center gap-1.5"
      initial={reduce ? false : { opacity: 0, scale: 0.3, filter: "blur(3px)" }}
      animate={leaving ? { opacity: 0, scale: 0.3, filter: "blur(3px)" } : { opacity: 1, scale: 1, filter: "blur(0px)" }}
      transition={SPRING}
    >
      <motion.span
        className="relative grid place-items-center"
        initial={reduce ? false : { scale: 0, rotate: -30 }}
        animate={{ scale: 1, rotate: 0 }}
        transition={POP}
      >
        <HarperFace color={selected ? "#fff" : undefined} size={variant === "desktop" ? 20 : 21} state={face} />
        {/* Inside the face's corner: the tab clips its label (truncate), so a dot outside it would be cut off. */}
        {needsYou ? (
          <span aria-hidden="true" className="absolute right-0 top-0 size-[7px] rounded-full bg-action ring-[1.5px] ring-white" />
        ) : null}
      </motion.span>
      {variant === "desktop" ? <span aria-hidden="true">{name}</span> : null}
      <span className="sr-only">
        {[name, open ? careerBackgroundWorkNow(open) : t("career.background.done", "끝났어요")].filter(Boolean).join(": ")}
      </span>
    </motion.span>
  );
}

/** The count beside the tab name, like 기회 3: shown only when more than one piece of work runs. */
export function backgroundWorkTabCount(works: CareerBackgroundWork[]) {
  const open = works.filter(careerBackgroundWorkOpen).length;
  return open > 1 ? open : undefined;
}

async function controlWork(fetchWithAuth: ReturnType<typeof useCareerApi>["fetchWithAuth"], body: Record<string, unknown>) {
  const response = await fetchWithAuth("/api/talent/work/background", { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error("Background work control failed");
  return response.json();
}

/** The email switch and Stop, shared by the tab's page. */
function WorkControls({ work, conversationId }: { work: CareerBackgroundWork; conversationId: string }) {
  const t = useCareerT();
  const { fetchWithAuth } = useCareerApi();
  const client = useQueryClient();
  const [email, setEmail] = useState(work.completionEmail);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState<"stop" | "email" | null>(null);
  const [error, setError] = useState(false);
  // The saved choice wins once the next status read brings it (adjusting state while rendering, not in an effect).
  const [savedEmail, setSavedEmail] = useState(work.completionEmail);
  if (savedEmail !== work.completionEmail) {
    setSavedEmail(work.completionEmail);
    setEmail(work.completionEmail);
  }
  const opener = useBrowserSessionOpener(work.browserSessionId ?? null);
  const refresh = () => client.invalidateQueries({ queryKey: ["career-open-forms", conversationId] });
  const changeEmail = async (enabled: boolean) => {
    setEmail(enabled);
    setPending("email");
    setError(false);
    try {
      await controlWork(fetchWithAuth, { action: "email", conversationId, workId: work.id, enabled });
      await refresh();
    } catch {
      setEmail(!enabled);
      setError(true);
    } finally {
      setPending(null);
    }
  };
  const stop = async () => {
    setPending("stop");
    setError(false);
    try {
      await controlWork(fetchWithAuth, { action: "stop", conversationId, workId: work.id });
      setConfirming(false);
      await refresh();
    } catch {
      setError(true);
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-[13px] leading-5 text-neutral-primary">
          <AppleSwitch checked={email} disabled={pending !== null} onCheckedChange={(value) => void changeEmail(value)} />
          {t("career.background.email", "끝나면 메일로 알려 주기")}
        </label>
        <div className="flex items-center gap-1.5">
          {opener ? (
            <MuteButton size="sm" className="px-2.5" onClick={opener}>
              <Monitor aria-hidden className="size-3.5" />
              {t("career.background.browser", "브라우저 보기")}
            </MuteButton>
          ) : null}
          {confirming ? null : (
            <MuteButton size="sm" variant="transparent" className="px-2" disabled={pending !== null} onClick={() => setConfirming(true)}>
              {t("career.background.stop", "중단하기")}
            </MuteButton>
          )}
        </div>
      </div>
      {confirming ? (
        <div role="alertdialog" aria-live="polite" className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] bg-neutral-1000-a05 px-3 py-2">
          <span className="text-[13px] leading-5 text-neutral-primary">
            {t("career.background.stop_confirm", "중단할까요? 이미 제출한 것은 그대로 남아요.")}
          </span>
          <span className="flex items-center gap-1">
            <MuteButton size="sm" variant="transparent" className="px-2" disabled={pending === "stop"} onClick={() => setConfirming(false)}>
              {t("career.background.keep_going", "계속하기")}
            </MuteButton>
            <MuteButton size="sm" variant="dark" className="px-2.5" disabled={pending === "stop"} onClick={() => void stop()}>
              {pending === "stop" ? t("career.background.stopping", "중단하는 중") : t("career.background.stop", "중단하기")}
            </MuteButton>
          </span>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-[12px] leading-[18px] text-critical">
          {t("career.background.failed", "바꾸지 못했어요. 다시 시도해 주세요.")}
        </p>
      ) : null}
    </div>
  );
}

type LogEntry =
  | { kind: "person"; id: string; at: string; text: ReactNode }
  | { kind: "step"; id: string; at: string; text: string };

/** The person's messages and Harper's steps in the order they happened, like the chat. */
function useLogEntries(work: CareerBackgroundWork): LogEntry[] {
  const t = useCareerT();
  return useMemo(() => {
    const entries: LogEntry[] = [
      ...work.messages.map((message): LogEntry => ({
        kind: "person", id: `m${message.id}`, at: message.createdAt,
        text: message.kind === "form_response" ? t("career.background.form_response", "확인 폼에 답했어요") : message.text,
      })),
      ...work.events.filter((event) => event.text.trim()).map((event, index, steps): LogEntry => ({
        kind: "step", id: event.id, at: event.createdAt ?? steps.slice(0, index).findLast((step) => step.createdAt)?.createdAt ?? work.startedAt,
        text: event.text,
      })),
    ];
    // Messages and steps carry their own times; a step without one stays where it was among the steps.
    return entries.map((entry, index) => ({ entry, index }))
      .sort((a, b) => Date.parse(a.entry.at) - Date.parse(b.entry.at) || a.index - b.index)
      .map(({ entry }) => entry);
  }, [t, work.events, work.messages, work.startedAt]);
}

function timeOf(at: string, locale = "ko-KR") {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(date);
}

function WorkingDots({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-[13px] leading-5 text-neutral-muted" role="status">
      <span aria-hidden="true" className="inline-flex gap-[3px]">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-1.5 animate-pulse rounded-full bg-neutral-1000-a20" style={{ animationDelay: `${dot * 180}ms` }} />
        ))}
      </span>
      {label}
    </span>
  );
}

/** One piece of background work on the tab's page: what was asked, each step, and how to hear back or stop it. */
function WorkThread({ work, conversationId, now }: { work: CareerBackgroundWork; conversationId: string | null; now: number }) {
  const t = useCareerT();
  const elapsed = useElapsed();
  const statusLine = useStatusLine();
  const title = useWorkTitle()(work);
  const entries = useLogEntries(work);
  const navigation = useCareerWorkspaceNavigation();
  const reduce = useReducedMotion();
  const open = careerBackgroundWorkOpen(work);
  const needsYou = open && work.needsYou;
  return (
    <section aria-label={title} className="flex flex-col gap-4">
      <header className="flex items-center gap-3.5">
        <span className="relative grid size-14 shrink-0 place-items-center rounded-full bg-white/75">
          <HarperFace size={40} state={work.face} />
          {needsYou ? (
            <span aria-hidden="true" className="absolute right-1 top-1 size-2.5 rounded-full bg-action ring-2 ring-white" />
          ) : null}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[17px] font-medium leading-6 text-neutral-primary">{title}</span>
          <span className={cn("truncate text-[13px] leading-5", needsYou ? "text-action" : "text-neutral-muted")}>
            {work.status === "done"
              ? work.result?.messageId
                ? t("career.background.done_line", "끝났어요 · 결과는 채팅으로 보내 드렸어요")
                : work.result
                  ? t("career.background.done", "끝났어요")
                  : t("career.background.done_pending", "끝났어요 · 결과를 정리해 채팅으로 보내 드리고 있어요")
              : work.status === "stopped"
                ? t("career.background.stopped_line", "중단했어요 · 이미 한 일은 그대로 남아요")
                : <>{elapsed(work.startedAt, now)} · {statusLine(work)}</>}
          </span>
        </span>
      </header>

      <ol className="flex flex-col gap-2.5" aria-label={t("career.background.log", "진행 기록")}>
        <AnimatePresence initial={false}>
          {entries.map((entry) => (
            <motion.li
              key={entry.id}
              layout={reduce ? false : "position"}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22 }}
              className={entry.kind === "person" ? "flex justify-end" : "flex"}
            >
              {entry.kind === "person" ? (
                <span className="max-w-[85%] whitespace-pre-wrap wrap-break-word rounded-[18px] bg-white/85 px-3.5 py-2 text-[14px] leading-[22px] text-neutral-primary shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
                  {entry.text}
                </span>
              ) : (
                <span className="relative flex w-full items-start gap-3 pl-4">
                  <span aria-hidden="true" className="absolute left-[3px] top-[9px] size-1.5 rounded-full bg-neutral-1000-a20" />
                  <span className="min-w-0 flex-1 text-[14px] leading-[22px] text-neutral-primary">{entry.text}</span>
                  <span className="shrink-0 pt-0.5 text-[12px] leading-[18px] text-neutral-muted tabular-nums">{timeOf(entry.at)}</span>
                </span>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
        {open ? (
          <li className="pl-4">
            <WorkingDots label={needsYou ? t("career.background.needs_you", "브라우저에서 기다리고 있어요") : t("career.background.working", "작업 중")} />
          </li>
        ) : null}
      </ol>

      {work.status === "done" && work.result?.messageId ? (
        <MuteButton size="md" variant="dark" className="self-start" onClick={() => navigation?.navigate("chat")}>
          {t("career.background.result", "결과 보기")}
        </MuteButton>
      ) : open && conversationId ? (
        <div className="sticky bottom-0 -mx-1 rounded-[18px] bg-white/70 px-3 py-2.5 backdrop-blur-md">
          <WorkControls work={work} conversationId={conversationId} />
        </div>
      ) : null}
    </section>
  );
}

/** Finished and stopped work as one list of titles, like 수행한 작업들; a row opens that work's log. */
function FinishedWorkList({ works, label, onOpen }: {
  works: CareerBackgroundWork[];
  label: string;
  onOpen: (work: CareerBackgroundWork) => void;
}) {
  const t = useCareerT();
  const workTitle = useWorkTitle();
  return (
    <section aria-label={label}>
      <h3 className="mb-2 px-1 text-[13px] font-medium leading-5 text-neutral-600">
        {label} <span className="tabular-nums text-neutral-muted">{works.length}</span>
      </h3>
      <GroupedList asChild>
        <ol>
          {works.map((work) => (
            <li key={work.id}>
              <BareButton type="button" onClick={() => onOpen(work)} className="flex min-h-[52px] w-full items-center gap-3 py-3 text-left">
                <GroupedListText
                  title={workTitle(work)}
                  description={work.status === "stopped" ? t("career.background.stopped", "중단했어요") : undefined}
                />
                {work.finishedAt ? (
                  <span className="shrink-0 text-[12px] leading-[18px] text-neutral-muted tabular-nums">{timeOf(work.finishedAt)}</span>
                ) : null}
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-neutral-soft" />
              </BareButton>
            </li>
          ))}
        </ol>
      </GroupedList>
    </section>
  );
}

/**
 * What the background tab opens: running work as a live log, finished work folded into one list whose rows open their
 * log. No composer; the chat goes on beside it.
 */
export function CareerBackgroundWorkPage({ works, conversationId, className }: {
  works: CareerBackgroundWork[];
  conversationId: string | null;
  className?: string;
}) {
  const t = useCareerT();
  const now = useNow();
  const [openedId, setOpenedId] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  if (!works.length) {
    return (
      <p className={cn("text-[14px] leading-[22px] text-neutral-muted", className)}>
        {t("career.background.empty", "오늘 뒤에서 한 일이 없어요.")}
      </p>
    );
  }
  // The newest work first: it is the one they most likely came to see.
  const ordered = [...works].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const running = ordered.filter(careerBackgroundWorkOpen);
  const finished = ordered.filter((work) => !careerBackgroundWorkOpen(work));
  const finishedLabel = t("career.background.finished", "끝난 작업");
  const opened = openedId ? ordered.find((work) => work.id === openedId) : undefined;
  const scrollTop = () => careerPanelScroller(root.current)?.scrollTo({ top: 0 });
  if (opened) {
    return (
      <div ref={root} className={cn("flex w-full max-w-[640px] flex-col gap-5 pb-6", className)}>
        <WorkBackButton label={finishedLabel} onClick={() => setOpenedId(null)} />
        <WorkThread work={opened} conversationId={conversationId} now={now} />
      </div>
    );
  }
  return (
    <div ref={root} className={cn("flex w-full max-w-[640px] flex-col gap-10 pb-6", className)}>
      {running.map((work) => (
        <WorkThread key={work.id} work={work} conversationId={conversationId} now={now} />
      ))}
      {finished.length ? (
        <FinishedWorkList
          works={finished}
          label={finishedLabel}
          onOpen={(work) => {
            setOpenedId(work.id);
            scrollTop();
          }}
        />
      ) : null}
    </div>
  );
}

const WINDOW_LINES = 3;

/**
 * Under the reply that handed work off: a small card onto it. Its latest steps scroll by in a box while it runs; a
 * tap opens the background tab, which shows the day's work whatever its state.
 */
export function CareerBackgroundWorkCard({ replyId }: { replyId: string }) {
  const { works } = useCareerBackgroundWorks();
  const mine = works.filter((work) => work.originReplyId === replyId);
  if (!mine.length) return null;
  return (
    <div className="mt-3 flex w-full max-w-[520px] flex-col gap-2">
      {mine.map((work) => <BackgroundWorkWindow key={work.id} work={work} />)}
    </div>
  );
}

function BackgroundWorkWindow({ work }: { work: CareerBackgroundWork }) {
  const t = useCareerT();
  const now = useNow();
  const elapsed = useElapsed();
  const statusLine = useStatusLine();
  const navigation = useCareerWorkspaceNavigation();
  const reduce = useReducedMotion();
  const title = useWorkTitle()(work);
  const open = careerBackgroundWorkOpen(work);
  const needsYou = open && work.needsYou;
  const lines = work.events.filter((event) => event.text.trim()).slice(-WINDOW_LINES);
  // The browser this work handed to the person opens right here; the rest of the card opens the work.
  const openBrowser = useBrowserSessionOpener(needsYou ? work.browserSessionId ?? null : null);
  // While the work has a browser open, its screen shows in the box above the steps.
  const liveUrl = useBrowserSessionLiveUrl(open ? work.browserSessionId ?? null : null);
  return (
    <div className="career-glass flex w-full flex-col gap-2 rounded-[20px] p-3">
    <button
      type="button"
      onClick={() => navigation?.navigate("background")}
      className="group flex w-full flex-col gap-2.5 text-left transition-transform active:scale-[0.99]"
      aria-label={`${title}: ${statusLine(work)}`}
    >
      <span className="flex w-full items-center gap-2.5">
        <span className="relative grid size-9 shrink-0 place-items-center rounded-full bg-white/80">
          <HarperFace size={24} state={work.face} />
          {needsYou ? (
            <span aria-hidden="true" className="absolute right-0.5 top-0.5 size-[7px] rounded-full bg-action ring-[1.5px] ring-white" />
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14px] font-medium leading-5 text-neutral-primary">{title}</span>
          <span className={cn("truncate text-[12px] leading-[18px]", needsYou ? "text-action" : "text-neutral-muted")}>
            {!open
              ? statusLine(work)
              : needsYou
                ? t("career.background.needs_you", "브라우저에서 기다리고 있어요")
                : <>{t("career.background.card_hint", "뒤에서 하고 있어요 · 대화는 계속하셔도 돼요")} · {elapsed(work.startedAt, now)}</>}
          </span>
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-neutral-muted transition-transform group-hover:translate-x-0.5" />
      </span>
      {/* A small box onto the work: its browser's screen while one is open, and its latest steps scrolling by. */}
      <span className="flex w-full flex-col overflow-hidden rounded-[14px] border border-stroke-subtle bg-white/80">
        <AnimatePresence initial={false}>
          {liveUrl ? (
            <motion.span
              key="browser"
              initial={reduce ? false : { height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
              transition={{ duration: 0.25 }}
              className="block overflow-hidden"
            >
              <BrowserLiveGlance
                liveUrl={liveUrl}
                title={t("career.application.browser.title", "Harper의 브라우저")}
                className="aspect-video w-full border-b border-stroke-subtle bg-bg-floating"
              />
            </motion.span>
          ) : null}
        </AnimatePresence>
        <span className="relative flex h-[76px] w-full flex-col justify-end gap-1 overflow-hidden px-3 py-2">
          <AnimatePresence initial={false}>
            {lines.length ? lines.map((line, index) => {
              const latest = index === lines.length - 1;
              return (
                <motion.span
                  key={line.id}
                  layout={reduce ? false : "position"}
                  initial={reduce ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: latest ? 1 : 0.55, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.25 }}
                  className={cn("flex items-center gap-2 truncate text-[12.5px] leading-[18px]", latest ? "text-neutral-primary" : "text-neutral-muted")}
                >
                  <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", latest && open ? "animate-pulse bg-action" : "bg-neutral-1000-a20")} />
                  <span className="truncate">{line.text}</span>
                </motion.span>
              );
            }) : (
              <motion.span key="starting" className="text-[12.5px] leading-[18px] text-neutral-muted">
                {t("career.background.starting", "시작하는 중")}
              </motion.span>
            )}
          </AnimatePresence>
          {/* Older lines fade toward the top of the box. */}
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-5 bg-gradient-to-b from-white/90 to-transparent" />
        </span>
      </span>
    </button>
    {openBrowser ? (
      <MuteButton size="sm" variant="dark" className="self-start px-2.5" onClick={openBrowser}>
        <Monitor aria-hidden className="size-3.5" />
        {t("career.background.open_browser", "브라우저 열기")}
      </MuteButton>
    ) : null}
    </div>
  );
}
