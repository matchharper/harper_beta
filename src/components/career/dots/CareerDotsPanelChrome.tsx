import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimateIcon } from "@animate-ui/react/icons";
import { useRouter } from "next/router";
import { ArrowLeft01 } from "@/components/animate-ui/icons/hugeicons/arrow-left-01";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { PanelLeftOpen } from "@/components/animate-ui/icons/hugeicons/panel-left-open";
import { MessageCircle } from "@/components/animate-ui/icons/hugeicons/message-circle";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerConnections } from "@/hooks/career/useCareerConnections";
import { getDotsPlaceLabels } from "./opportunities/labels";
import { getCareerWorkspaceTabFromPath, getRoomFromPath } from "../CareerWorkspaceNav";
import { previousCareerPath } from "./careerNavTrail";
import { DotsIcon, DotsIconButton } from "./DotsIcon";
import { dotsIconButton } from "./dotsStyles";
import { dotsText } from "./DotsText";
import { cn } from "@/lib/utils";

type PanelChrome = {
  backTarget: HTMLElement | null;
  actionsTarget: HTMLElement | null;
  /** Where a page says what it is about once its own header has scrolled away (CareerPanelIdentity). */
  identityTarget?: HTMLElement | null;
  /** Where a page's categories stand (CareerPanelTabs). */
  tabsTarget?: HTMLElement | null;
};

/*
 * The panel column (CareerWorkspaceScreen's .career-right-column) is the `panel` group. useDotsPanelScroll writes
 * the scroll state without re-rendering: `data-career-dots-scrolled` on the column, which the bar and the page read
 * through `group-data-[career-dots-scrolled]/panel:`, and `--career-dots-title-progress` on the page's large name. A page opened from
 * another puts its way back (.career-dots-panel-back) into the bar; `group-has-[.career-dots-panel-back]/panel:`
 * is that state. Tailwind reads classes as written, so these stay whole strings.
 */
const RISE = "!transition-[opacity,translate] ease-dots";

const CHROME = {
  // career-dots-panel-head and career-dots-aside-head are names only: the desktop layout (career-dots.css) sizes
  // the column's children by them.
  head: cn(
    "career-dots-panel-head @container/panel-bar relative z-3 flex-none border-b border-transparent transition-[border-color] duration-(--career-dots-base) ease-dots",
    "group-data-[career-dots-scrolled]/panel:border-dots-border"
  ),
  // 53px with the head's line under it.
  bar: "flex h-13 items-center gap-2 pr-5 pl-[15px]",
  // The page's name in small type: hidden while the large name is on the page, in once it has scrolled under.
  barTitle: cn(
    dotsText("subtitle", "min-w-0 flex-1 basis-0 truncate pl-1.5"),
    "translate-y-1.5 opacity-0 duration-(--career-dots-base)",
    RISE,
    "group-data-[career-dots-scrolled]/panel:translate-y-0 group-data-[career-dots-scrolled]/panel:opacity-100",
    "group-has-[.career-dots-panel-back]/panel:hidden group-has-[.career-dots-panel-tabs:not(:empty)]/panel:hidden"
  ),
  // A page's categories take the room between the chat button and the page's tools, and scroll sideways within it.
  tabs: "career-dots-panel-tabs flex min-w-0 flex-1 basis-0 items-center gap-1 pl-1 empty:hidden",
  slot: "empty:hidden",
  identitySlot: "min-w-0 flex-1 basis-0 empty:hidden",
  // `career-dots-panel-actions` names the slot for career-dots-documents.css: a page's tools placed here drop the
  // margin they keep under a title elsewhere, and the library's tools take the room the title leaves.
  actions: "career-dots-panel-actions ml-auto flex items-center gap-1.5",
  // Over the top of the scroller, not above it: what scrolls up passes under the close button and shows through it,
  // blurred. Only the buttons take the pointer, so the page under the empty part of the row stays reachable.
  asideHead: cn(
    "career-dots-aside-head pointer-events-none absolute inset-x-0 top-0 z-3 flex h-12 items-center pr-3 pl-3.5",
    "*:pointer-events-auto"
  ),
} as const;

/** A page's own tabs in the bar give way to the way back while one of its items is open. */
export const DOTS_PANEL_TABS = "group-has-[.career-dots-panel-back]/panel:hidden";

/** The panel bar on desktop: pages put their back button and their tools into it. Null everywhere else. */
export const CareerDotsPanelChromeContext = createContext<PanelChrome | null>(
  null
);

/**
 * The bar on top of the panel: the button that shows or hides the chat beside it, the way back on a page
 * opened from another, the page's name in small type, and the page's own tools at the right end. The page's name
 * is also written large at the top of the page (CareerDotsPageTitle); while that large name is on screen the small
 * one is hidden, and once it scrolls up under the bar the small name and a hairline under the bar come in
 * (data-career-dots-scrolled on the panel, set by useDotsPanelScroll).
 */
export function CareerDotsPanelHeader({
  title,
  chatOpen,
  onToggleChat,
  onBackTarget,
  onIdentityTarget,
  onTabsTarget,
  onActionsTarget,
}: {
  title: string;
  chatOpen: boolean;
  /** Absent in a room, where the person's own chat is not shown. */
  onToggleChat?: () => void;
  onBackTarget: (element: HTMLElement | null) => void;
  onIdentityTarget: (element: HTMLElement | null) => void;
  onTabsTarget: (element: HTMLElement | null) => void;
  onActionsTarget: (element: HTMLElement | null) => void;
}) {
  const t = useCareerT();
  const toggleLabel = chatOpen
    ? t("career.dots.panel.hide_chat", "채팅 접기")
    : t("career.dots.panel.show_chat", "채팅 펼치기");
  return (
    <header className={CHROME.head}>
      <div className={CHROME.bar}>
        {onToggleChat ? <Tooltips text={toggleLabel} side="bottom">
          <AnimateIcon animateOnHover asChild>
            <BareButton
              type="button"
              className={dotsIconButton()}
              aria-label={toggleLabel}
              aria-pressed={chatOpen}
              onClick={onToggleChat}
            >
              {/* Closed, it shows what it opens (the chat); open, the panel edge with an arrow pointing the way it folds. */}
              {chatOpen ? (
                <DotsIcon icon={PanelLeftOpen} variant="control" />
              ) : (
                <DotsIcon icon={MessageCircle} variant="control" />
              )}
            </BareButton>
          </AnimateIcon>
        </Tooltips> : null}
        <div ref={onBackTarget} className={CHROME.slot} />
        {title ? (
          <p className={CHROME.barTitle} aria-hidden>
            {title}
          </p>
        ) : null}
        <div ref={onIdentityTarget} className={CHROME.identitySlot} />
        <div ref={onTabsTarget} className={CHROME.tabs} />
        <div ref={onActionsTarget} className={CHROME.actions} />
      </div>
    </header>
  );
}

/**
 * A top-level page's name, large, as the first thing on the page; it scrolls away under the panel bar. Rising
 * toward the bar it shrinks a little and fades as the small name takes its place. A page opened from another has
 * no large name: the bar says where back leads instead.
 */
export function CareerDotsPageTitle({ title }: { title: string }) {
  if (!title) return null;
  return (
    <h1
      data-dots-page-title=""
      className={cn(
        dotsText("page-title", "mt-1 mb-5 wrap-anywhere"),
        "origin-bottom-left opacity-[calc(1-0.85*var(--career-dots-title-progress,0))] scale-[calc(1-0.08*var(--career-dots-title-progress,0))]",
        "group-has-[.career-dots-panel-back]/panel:hidden"
      )}
    >
      {title}
    </h1>
  );
}

/**
 * Follows how far the panel is scrolled: `--career-dots-title-progress` runs from 0 to 1 while the page's
 * large name rises to the bar, and `data-career-dots-scrolled` is on once it has gone under it (on a page with no
 * large name, once anything has). The progress is written on the large name, the one thing that reads it (a custom
 * property set on the column would restyle the whole panel every frame of a scroll); the attribute on the column, and
 * each only when it changes.
 */
export function useDotsPanelScroll(
  scroller: HTMLElement | null,
  enabled: boolean
) {
  useEffect(() => {
    if (!scroller || !enabled) return;
    const column = scroller.closest<HTMLElement>(".career-right-column");
    if (!column) return;
    let frame = 0;
    let title: HTMLElement | null = null;
    let lastProgress = "";
    let lastScrolled: boolean | null = null;
    const update = () => {
      frame = 0;
      const next = scroller.querySelector<HTMLElement>(":scope > [data-dots-page-title]");
      if (next !== title) {
        title?.style.removeProperty("--career-dots-title-progress");
        title = next;
        lastProgress = "";
      }
      const shown = title && title.offsetParent !== null;
      // The large name is gone once its baseline passes the top of the page.
      const distance = shown && title ? title.offsetTop + title.offsetHeight - 12 : 1;
      const progress = Math.min(Math.max(scroller.scrollTop / Math.max(distance, 1), 0), 1);
      const value = progress.toFixed(3);
      if (title && value !== lastProgress) title.style.setProperty("--career-dots-title-progress", value);
      lastProgress = value;
      const scrolled = progress >= 1;
      if (scrolled !== lastScrolled) column.toggleAttribute("data-career-dots-scrolled", scrolled);
      lastScrolled = scrolled;
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    // A new page in the same scroller can start lower or have no large name.
    const observer = new MutationObserver(schedule);
    observer.observe(scroller, { childList: true });
    return () => {
      scroller.removeEventListener("scroll", schedule);
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
      title?.style.removeProperty("--career-dots-title-progress");
      column.removeAttribute("data-career-dots-scrolled");
    };
  }, [scroller, enabled]);
}

/**
 * The bar of the narrow column (Harper's panel beside the chat): the way back on the left while an item is
 * open, and one close button on the right. It has no title, no chat toggle and no page tools; the column is not
 * resized.
 */
export function CareerDotsAsideHeader({
  closeLabel,
  onClose,
  onBackTarget,
}: {
  closeLabel: string;
  onClose: () => void;
  onBackTarget: (element: HTMLElement | null) => void;
}) {
  return (
    <header className={CHROME.asideHead}>
      <div ref={onBackTarget} className={CHROME.slot} />
      {/* mt-4: 8px below the bar's middle. A margin, not translate: the shared :active rule moves buttons with translate. */}
      <DotsIconButton
        variant="raised"
        still
        icon={Cancel01}
        label={closeLabel}
        onClick={onClose}
        className="mt-4 ml-auto"
      />
    </header>
  );
}

/** Names the top-level page a /career path shows; pages opened from another page have no name of their own. */
function usePlaceLabel() {
  const t = useCareerT();
  const divided = Boolean(useCareerConnections().data);
  return (path: string) => {
    const query = new URLSearchParams(path.split("?")[1]?.split("#")[0] ?? "");
    const nested = [
      "id",
      "company",
      "posting",
      "documentId",
      "callNoteId",
      "workItem",
    ].some((key) => query.has(key));
    if (nested) return null;
    // One request's own page, a person's or a room's, and one file of a room.
    if (/^\/career\/(requests|rooms\/[^/?#]+\/(requests|files))\/[^/?#]+/.test(path)) return null;
    const tab = getCareerWorkspaceTabFromPath(path);
    if (tab === "home" || tab === "tasks" || tab === "chat")
      return t("career.sky.chat", "채팅");
    if (tab === "history") {
      const historyTab = query.get("historyTab");
      if (historyTab === "saved") return t("career.dots.nav.progress", "진행 상황");
      if (historyTab === "archived") return t("career.dots.nav.archive", "넘긴 기회");
      return query.has("reviewed")
        ? t("career.dots.nav.all_tab", "전체 보기")
        : getDotsPlaceLabels(t, divided).recommended;
    }
    if (tab === "documents") return t("career.sky.documents", "자료");
    if (tab === "profile")
      return t("career.workspace.my_information", "내 정보");
    if (tab === "brief") return t("career.dots.nav.criteria", "내 선호");
    if (tab === "watchlist") return t("career.dots.nav.criteria", "내 선호");
    if (tab === "explore") return t("career.explore.title", "둘러보기");
    if (tab === "requests") return t("career.connections.requests.title", "요청");
    if (tab === "rooms") {
      const part = getRoomFromPath(path)?.part;
      if (part === "requests") return t("career.connections.requests.title", "요청");
      if (part === "files") return t("career.sky.documents", "자료");
      if (part === "settings") return t("career.connections.room.settings", "방 설정");
      return part === "chat" ? t("career.connections.room.talk", "대화") : t("career.connections.rooms.nav", "방");
    }
    if (tab === "feed") return t("career.feed.title", "피드");
    if (tab === "work") return "Harper";
    if (tab === "background")
      return t("career.background.title", "백그라운드 작업");
    return null;
  };
}

/**
 * The one way back out of a page opened from another. In the panel it sits in the panel bar, goes back one
 * step in history, and names the page that step leads to; a page opened directly (no step before it) falls back
 * to `onBack` under `label`. Elsewhere it renders `children`, the page's own back control.
 */
export function CareerPageBack({
  label,
  onBack,
  toParent = false,
  children,
}: {
  /** Where `onBack` leads: the page this one belongs under. */
  label: string;
  onBack: () => void;
  /**
   * Always lead to the page under `label`, wherever this one was opened from (an opportunity opened from a chat
   * link goes back to its list, not to the chat). History is used only when its step back is that page.
   */
  toParent?: boolean;
  children?: ReactNode;
}) {
  const t = useCareerT();
  const router = useRouter();
  const chrome = useContext(CareerDotsPanelChromeContext);
  const placeLabel = usePlaceLabel();
  if (!chrome) return <>{children}</>;
  if (!chrome.backTarget) return null;
  const step = previousCareerPath();
  const stepLabel = step ? placeLabel(step) : null;
  const previous = toParent && stepLabel !== label ? null : step;
  const text = previous
    ? (stepLabel ?? t("career.dots.panel.back", "뒤로"))
    : label;
  return createPortal(
    <BareButton
      type="button"
      // career-dots-panel-back is a name only: the bar, its tabs and the page's large name read it.
      className={cn(
        "career-dots-panel-back inline-flex h-9 items-center gap-0.5 rounded-full pr-3.5 pl-2",
        dotsText("item"),
        "!transition-colors !duration-(--career-dots-fast) !ease-dots hover:bg-dots-fill motion-reduce:!transition-none"
      )}
      onClick={previous ? () => router.back() : onBack}
    >
      <DotsIcon icon={ArrowLeft01} variant="control" />
      <span>{text}</span>
    </BareButton>,
    chrome.backTarget
  );
}

/** Tools a page owns (sort, search, add), shown on the right of the panel bar; in place elsewhere. */
export function CareerPanelActions({ children }: { children: ReactNode }) {
  const chrome = useContext(CareerDotsPanelChromeContext);
  if (!chrome) return <>{children}</>;
  if (!chrome.actionsTarget) return null;
  return createPortal(children, chrome.actionsTarget);
}

/** The categories a page is divided into, in the panel bar; in place elsewhere. */
export function CareerPanelTabs({ children }: { children: ReactNode }) {
  const chrome = useContext(CareerDotsPanelChromeContext);
  if (!chrome) return <>{children}</>;
  if (!chrome.tabsTarget) return null;
  return createPortal(children, chrome.tabsTarget);
}

/**
 * What the open page is about, in the panel bar: a logo, a name and who it belongs to. The page shows it once
 * its own header has scrolled under the bar, and it fades in there. It repeats the header, so it is not read aloud.
 */
export function CareerPanelIdentity({
  shown,
  logo,
  title,
  by,
}: {
  shown: boolean;
  logo: ReactNode;
  title: string;
  by?: string | null;
}) {
  const target = useContext(CareerDotsPanelChromeContext)?.identityTarget;
  if (!target) return null;
  return createPortal(
    <div
      data-panel-identity=""
      className={cn(
        "flex min-w-0 items-center gap-2 pl-1.5 text-dots-body whitespace-nowrap",
        "translate-y-1.5 opacity-0 duration-(--career-dots-slow) data-shown:translate-y-0 data-shown:opacity-100 motion-reduce:translate-y-0",
        RISE
      )}
      data-shown={shown ? "" : undefined}
      aria-hidden
    >
      {logo}
      <span className="truncate font-dots-medium text-dots-ink">{title}</span>
      {by ? <span className="max-w-[40%] flex-none truncate text-dots-secondary">{by}</span> : null}
    </div>,
    target
  );
}

/** True inside the desktop panel, where the panel bar already shows the page title and the way back. */
export const useCareerDotsPanelChrome = () =>
  useContext(CareerDotsPanelChromeContext) !== null;
