import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useRouter } from "next/router";
import { useEventCallback } from "@/hooks/useEventCallback";
import { motion, type MotionStyle } from "motion/react";
import { FaceLoading } from "@/components/ui/face-loading";
import { CareerPanelPageHost } from "./CareerPanelPage";
import { CareerBackButton, CareerMobileBackButton } from "./CareerBackButton";
import CareerChatPanel from "./CareerChatPanel";
import {
  CareerFormPanelProvider,
  CareerFormPanelView,
  type CareerOpenedForm,
  CareerFormSheet,
  useCareerFormPanel,
} from "./chat/CareerFormPanel";
import {
  CareerBackgroundWorkPage,
  useCareerBackgroundWorks,
} from "./backgroundWork/CareerBackgroundWork";
import CareerMobileReplyNotice from "./mobile/CareerMobileReplyNotice";
import { useCareerChatActivityContext } from "./CareerChatPanelContext";
import CareerResourcePanel from "./resources/CareerResourcePanel";
import CareerHistoryPanel from "./CareerHistoryPanel";
import CareerTasksPanel from "./CareerTasksPanel";
import { CareerExplorePage } from "./explore/CareerExplorePage";
// 2026-12-14: the feed is switched off (collection stopped, no way in). Uncomment to bring it back.
// import { CareerFeedPage } from "./feed/CareerFeedPage";
import CareerProfileWorkspace from "./profile/CareerProfileWorkspace";
import CareerCompanyWatchlistPanel from "./watchlist/CareerCompanyWatchlistPanel";
import { CareerWorkSection } from "./CareerWorkSection";
import CareerWorkspaceNav, {
  type CareerWorkspaceTab,
} from "./CareerWorkspaceNav";
import {
  useCareerHistoryContext,
  useCareerProfileContext,
  useCareerSidebarContext,
} from "./CareerSidebarContext";
import {
  CareerDotsSkinContext,
  useResolveCareerDotsSkin,
  useCareerDotsRootSkin,
} from "./dots/CareerDotsSkin";
import CareerDotsRail, { type CareerDotsPlace } from "./dots/CareerDotsRail";
import { CareerDotsMobileNav } from "./dots/CareerDotsMobileNav";
import { PushNavigationFrame } from "@/components/ui/push-navigation";
import {
  CareerDotsAsideHeader,
  CareerDotsPageTitle,
  CareerDotsPanelChromeContext,
  CareerDotsPanelHeader,
  useDotsPanelScroll,
  CareerPanelActions,
  DOTS_PANEL_TABS,
} from "./dots/CareerDotsPanelChrome";
import { CareerDotsPanelResizer } from "./dots/CareerDotsPanelResizer";
import { DotsSegment } from "./dots/CareerDotsControls";
import { CareerDotsChatHeader } from "./dots/CareerDotsChatHeader";
import { CareerDotsHarperPanel } from "./dots/CareerDotsHarperPanel";
import { CareerPanelResizer } from "./CareerPanelResizer";
import {
  CAREER_DOTS_PANEL_DEFAULT_RATIO,
  useCareerWorkspaceUiStore,
} from "@/store/useCareerWorkspaceUiStore";
import { useCareerContentSuggestions } from "@/hooks/career/useCareerContentSuggestions";
import {
  CareerWorkspaceNavigationContext,
  type CareerWorkspaceNavigationOptions,
} from "./CareerWorkspaceNavigationContext";
import { DocumentEditorPanelProvider } from "@/components/ui/document-editor";
import { useCareerT } from "@/i18n/useCareerT";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { CareerMePanel } from "./CareerSettingsModal";
import { CareerDotsSettingsPage } from "./dots/CareerDotsSettingsPage";
import {
  useCareerMobilePager,
  type CareerMobilePage,
} from "./mobile/useCareerMobilePager";
import { cn } from "@/lib/utils";
import type { CareerComposerPendingAction } from "@/lib/career/pendingActions";
import { careerPanelScroller } from "./careerPanelScroller";
type ScreenProps = {
  activeTab?: CareerWorkspaceTab;
  historyContent?: React.ReactNode;
  children?: React.ReactNode;
  fillParent?: boolean;
  forcedViewport?: "desktop" | "mobile";
  initialMobileChatOpen?: boolean;
  onChangeTab?: (
    tab: CareerWorkspaceTab,
    options?: CareerWorkspaceNavigationOptions
  ) => void | Promise<boolean>;
};

export const CareerLoadingState = () => {
  const t = useCareerT();
  return (
    <main
      className="flex min-h-svh items-center justify-center bg-dots-page"
      aria-busy="true"
    >
      <FaceLoading
        label={t(
          "career.common.career_workspace_screen.1nwthrd",
          "커리어 페이지 로딩 중"
        )}
      />
    </main>
  );
};
export const CareerWorkspace = () => <CareerWorkspaceRoot />;

/** The background tab's page: the day's work, running, finished or stopped, newest first. */
function CareerBackgroundWorkScreen() {
  const { works, conversationId } = useCareerBackgroundWorks();
  return <CareerBackgroundWorkPage works={works} conversationId={conversationId} />;
}

type FormOpenHandler = RefObject<((form: CareerOpenedForm) => void) | null>;

/** How long theme B's columns take to open or close; career-dots.css moves them at --career-dots-layout. */
const CAREER_DOTS_LAYOUT_MS = 220;

// The right column's pages, kept from re-rendering with the workspace around them (the chat opening beside them, a
// rail pick, the panel's ratio): they read what they show from contexts, and their props here do not change.
const ExplorePage = React.memo(CareerExplorePage);
const HarperPanel = React.memo(CareerDotsHarperPanel);
const SettingsPage = React.memo(CareerDotsSettingsPage);
const ResourcePanel = React.memo(CareerResourcePanel);
const FormPanelView = React.memo(CareerFormPanelView);
const BackgroundWorkScreen = React.memo(CareerBackgroundWorkScreen);

const isConversationTab = (tab: CareerWorkspaceTab) =>
  tab === "home" || tab === "tasks" || tab === "chat";

function CareerWorkspaceRoot(props: ScreenProps) {
  const formOpenRef: FormOpenHandler = useRef(null);
  return (
    <CareerFormPanelProvider onOpen={formOpenRef}>
      <CareerWorkspaceLayout {...props} formOpenRef={formOpenRef} />
    </CareerFormPanelProvider>
  );
}

function CareerWorkspaceLayout({
  activeTab: controlledTab,
  historyContent,
  fillParent,
  forcedViewport,
  initialMobileChatOpen = false,
  onChangeTab,
  formOpenRef,
}: ScreenProps & { formOpenRef: FormOpenHandler }) {
  const t = useCareerT();
  const router = useRouter();
  const detectedMobile = useIsMobile();
  const mobile = forcedViewport ? forcedViewport === "mobile" : detectedMobile;
  const { inputMode } = useCareerChatActivityContext();
  const { isOnboardingDone } = useCareerSidebarContext();
  const { historyOpportunityCounts } = useCareerHistoryContext();
  const { user } = useCareerProfileContext();
  // Theme B (dev controls): Dots-based structure and tokens. Desktop swaps the top tabs for a left rail.
  const dots = useResolveCareerDotsSkin(user);
  useCareerDotsRootSkin(dots);
  const dotsPanelRatio = useCareerWorkspaceUiStore((state) => state.dotsPanelRatio);
  const setDotsPanelRatio = useCareerWorkspaceUiStore((state) => state.setDotsPanelRatio);
  const panelWidths = useCareerWorkspaceUiStore((state) => state.panelWidths);
  const setPanelWidth = useCareerWorkspaceUiStore((state) => state.setPanelWidth);
  const dotsRail = dots && !mobile;
  // Theme B on a phone: one page at a time chosen from a drawer, with the composer under every page.
  const dotsMobile = dots && mobile;
  const formPanel = useCareerFormPanel();
  const contentSuggestions = useCareerContentSuggestions();
  const [localTab, setLocalTab] = useState<CareerWorkspaceTab>(
    initialMobileChatOpen ? "chat" : "home"
  );
  const [pendingAction, setPendingAction] =
    useState<CareerComposerPendingAction | null>(null);
  const routeTab = controlledTab ?? localTab;
  // Entry links that open the chat on mobile show the chat from the first frame; the route follows in an effect.
  const wantsChatOnEntry =
    initialMobileChatOpen ||
    router.query.start === "chat" ||
    router.query.start === "call";
  const [entryChatOpened, setEntryChatOpened] = useState(false);
  if (!entryChatOpened && routeTab === "chat") setEntryChatOpened(true);
  const activeTab: CareerWorkspaceTab =
    mobile &&
    wantsChatOnEntry &&
    !entryChatOpened &&
    (routeTab === "home" || routeTab === "tasks")
      ? "chat"
      : routeTab;
  const isHome = activeTab === "home" || activeTab === "tasks";
  const isConversation = isHome || activeTab === "chat";
  const isDetail = !isConversation && activeTab !== "history";
  const scrollRef = useRef<HTMLDivElement>(null);
  const [mobileHistoryBackTarget, setMobileHistoryBackTarget] =
    useState<HTMLDivElement | null>(null);
  // Theme B on desktop shows the chat alone, a page alone, or the two side by side. A page picked from the rail
  // opens alone; one opened from the chat (a card, a link, Harper's own panel) opens beside it; moving between
  // pages keeps what was showing. `fromRail` marks a rail pick until its page is in view. An entry link that asks for
  // the chat (`start=chat`: a posting's card after signing up) opens its page beside it.
  const [beside, setBeside] = useState({
    tab: activeTab,
    // Harper's own panel belongs to the chat, so a direct visit shows both.
    chat: activeTab === "work" || router.query.start === "chat",
    fromRail: false,
  });
  if (beside.tab !== activeTab) {
    setBeside({
      tab: activeTab,
      chat: beside.fromRail ? false : isConversationTab(beside.tab) || beside.chat,
      fromRail: false,
    });
  }
  const [panelBackTarget, setPanelBackTarget] = useState<HTMLElement | null>(null);
  const [panelActionsTarget, setPanelActionsTarget] = useState<HTMLElement | null>(null);
  const [panelIdentityTarget, setPanelIdentityTarget] = useState<HTMLElement | null>(null);
  // These keep one identity: they reach every card through the navigation context, so a new one each time the
  // chat opens or the route changes would re-render all of them in the frame the chat starts to move.
  const navigate = useEventCallback(
    (tab: CareerWorkspaceTab, options?: CareerWorkspaceNavigationOptions) => {
      if (onChangeTab) return onChangeTab(tab, options);
      setLocalTab(tab);
    }
  );
  const focusComposer = useCallback(() => {
    requestAnimationFrame(() =>
      document.getElementById("career-chat-composer")?.focus()
    );
  }, []);
  // Theme B: the chat opening beside a page showing alone starts at the default width; a width dragged to lasts
  // while the chat stays open.
  const chatBeside = beside.chat;
  const showChatBeside = useEventCallback((show: boolean) => {
    if (show && !chatBeside) setDotsPanelRatio(null);
    setBeside((current) => (current.chat === show ? current : { ...current, chat: show }));
  });
  // 질문하기 and the like. On a theme B phone the composer is already under the page, so it is focused in place.
  const openChat = useEventCallback(() => {
    if (mobile && !dots) navigate("chat");
    // Theme B: a page showing alone makes room for the chat.
    showChatBeside(true);
    focusComposer();
  });
  const openChatAction = useCallback(
    (action: CareerComposerPendingAction) => {
      setPendingAction(action);
      openChat();
    },
    [openChat]
  );
  const clearPendingAction = useCallback(() => setPendingAction(null), []);
  const navContext = useMemo(
    () => ({ openChat, openChatAction, navigate }),
    [openChat, openChatAction, navigate]
  );
  // A form opened beside the chat (desktop): the right column shows it in place of Harper's suggestions. Leaving the
  // conversation closes it, so a message written later never claims a form that is no longer in view.
  const formOpenBeside = !mobile && Boolean(formPanel?.opened) && (isHome || activeTab === "chat");
  const panelShown = !isConversation || formOpenBeside;
  // "aside": a narrow column beside the chat that cannot be resized. The conversation's own (지금 할 일) and
  // Harper's panel, opened from Harper's face, live there.
  type DotsLayout = "chat" | "panel" | "split" | "aside";
  const dotsLayout: DotsLayout | undefined = !dotsRail
    ? undefined
    : inputMode === "call"
      ? "chat"
      : (isConversation && !formOpenBeside) || activeTab === "work"
        ? "aside"
        : !panelShown
          ? "chat"
          : isConversation || beside.chat
            ? "split"
            : "panel";
  // While a column opens or closes, each column's content is laid out once at the width it will end at and only
  // the column's edge moves over it, so text does not re-wrap frame by frame (career-dots.css reads these values).
  const workspaceRef = useRef<HTMLDivElement>(null);
  const shownLayout = useRef(dotsLayout);
  const panelShare = dotsPanelRatio ?? CAREER_DOTS_PANEL_DEFAULT_RATIO;
  useLayoutEffect(() => {
    const from = shownLayout.current;
    shownLayout.current = dotsLayout;
    const root = workspaceRef.current;
    const body = root?.querySelector<HTMLElement>(".career-workspace-body");
    if (!root || !body || !from || !dotsLayout || from === dotsLayout) return;
    const total = body.clientWidth - parseFloat(getComputedStyle(body).paddingLeft);
    const aside = parseFloat(getComputedStyle(root).getPropertyValue("--career-dots-aside-width")) || 400;
    const widthIn = (layout: DotsLayout, column: "chat" | "panel") =>
      layout === "split"
        ? total * (column === "panel" ? panelShare : 1 - panelShare)
        : layout === "aside"
          ? column === "panel"
            ? aside
            : total - aside
          : total;
    // A column that is leaving keeps the width it had; one that stays or arrives takes the width it will have.
    const chat = widthIn(dotsLayout === "panel" ? from : dotsLayout, "chat");
    const panel = widthIn(dotsLayout === "chat" ? from : dotsLayout, "panel");
    root.style.setProperty("--career-dots-chat-fixed", `${chat}px`);
    root.style.setProperty("--career-dots-panel-fixed", `${panel}px`);
    root.dataset.careerLayoutMoving = "";
    const settle = () => {
      delete root.dataset.careerLayoutMoving;
      root.style.removeProperty("--career-dots-chat-fixed");
      root.style.removeProperty("--career-dots-panel-fixed");
    };
    const timer = window.setTimeout(settle, CAREER_DOTS_LAYOUT_MS + 40);
    return () => {
      window.clearTimeout(timer);
      settle();
    };
  }, [dotsLayout, panelShare]);
  const historyTabQuery = router.query.historyTab;
  const dotsPlace: CareerDotsPlace | null = isConversation || activeTab === "work"
    ? "chat"
    : activeTab === "history"
      ? // 보관 (넘긴 추천 among it) is opened from 진행 상황.
        historyTabQuery === "saved" || historyTabQuery === "archived"
        ? "progress"
        : "recommended"
      : activeTab === "explore"
        ? "explore"
        : activeTab === "feed"
          ? "feed"
        : activeTab === "documents"
          ? "documents"
          : activeTab === "profile" || activeTab === "brief" || activeTab === "watchlist"
            ? "me"
            : activeTab === "background"
              ? "background"
              : activeTab === "me" && !mobile
                ? "settings"
                : null;
  const selectDotsPlace = useEventCallback((place: CareerDotsPlace) => {
    if (place === "chat") return void navigate("home");
    const target: [CareerWorkspaceTab, CareerWorkspaceNavigationOptions?] =
      place === "recommended"
        ? ["history", { historyTarget: { historyTab: "new" } }]
        : place === "progress"
          ? ["history", { historyTarget: { historyTab: "saved" } }]
          : place === "me"
            ? ["profile"]
            : place === "settings"
              ? ["me"]
              : [place];
    setBeside((current) => ({ ...current, chat: false, fromRail: target[0] !== activeTab }));
    void navigate(...target);
  });
  const closeFormPanel = formPanel?.close;
  useEffect(() => {
    if (!isConversation) closeFormPanel?.();
  }, [isConversation, closeFormPanel]);
  const scrollToTop = useCallback(
    () => careerPanelScroller(scrollRef.current)?.scrollTo({ top: 0 }),
    []
  );
  // Every page shares the right column's scroll, so another page (추천 and 진행 상황 are both the history tab) starts
  // at its top instead of where the last one was scrolled to. A page that opens at an item scrolls there after this.
  const pageKey = `${activeTab}:${typeof historyTabQuery === "string" ? historyTabQuery : ""}`;
  useEffect(() => {
    scrollToTop();
  }, [pageKey, scrollToTop]);
  // A form opened from the chat beside another page (the background tab, the profile) brings the conversation
  // forward, where the form opens beside the chat; on mobile it opens in a sheet over any page. Beside the chat it
  // starts at its top, not where the suggestions it replaces were scrolled to (they share the right column's scroll).
  useEffect(() => {
    formOpenRef.current = () => {
      if (mobile) return;
      if (!isConversation) navigate("chat");
      scrollToTop();
    };
  }, [formOpenRef, mobile, isConversation, navigate, scrollToTop]);
  useEffect(() => {
    scrollToTop();
  }, [activeTab, scrollToTop]);
  // Preserve entry links used by onboarding, email and explicit call/chat starts.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!mobile || autoOpened.current || !wantsChatOnEntry) return;
    autoOpened.current = true;
    navigate("chat");
  }, [mobile, wantsChatOnEntry, navigate]);

  // One identity each, so 지금 할 일 (memo) does not re-render whenever the workspace does.
  const openOpportunity = useEventCallback(
    (...[roleId, historyTab, savedStage]: Parameters<NonNullable<React.ComponentProps<typeof CareerTasksPanel>["onOpenOpportunity"]>>) =>
      navigate("history", { historyTarget: { roleId, historyTab, savedStage } })
  );
  const openProfile = useEventCallback(() => navigate("profile"));
  const followups = (
    <CareerTasksPanel
      showTitle={false}
      onOpenChat={openChat}
      onOpenChatAction={openChatAction}
      onOpenOpportunity={openOpportunity}
      onOpenProfile={openProfile}
    />
  );
  const meSectionPushed = useRef(false);
  const meSection =
    router.query.section === "account" ||
    router.query.section === "profile" ||
    router.query.section === "automation"
      ? router.query.section
      : null;
  const isResourceRoute = /^\/career\/(opportunities|views|resources)(?:\/|$)/.test(router.asPath);
  const isHistoryPage = activeTab === "history";
  const historyDetail = isHistoryPage && Boolean(
    historyContent || isResourceRoute || router.query.id || router.query.company ||
      router.query.posting || router.query.reviewed
  );
  const mainPage = isHome ? "home" : activeTab === "chat" || isHistoryPage ? activeTab : null;
  // Theme A's phone pages sit side by side and swipe; theme B's come from its drawer, one at a time.
  const mobilePage =
    mobile && !dots && router.isReady && isOnboardingDone && inputMode !== "call" && !historyDetail
      ? mainPage
      : null;
  // A message sent from under a page is answered in the chat, so the chat comes forward.
  const showChatAfterSend = useEventCallback(() => {
    if (dotsMobile && !isConversation) return void navigate("home");
    openChat();
  });
  // Under a page on a theme B phone, the chat keeps only its composer.
  const chatDocked = dotsMobile && !isConversation;
  const { viewportRef, position, transition } = useCareerMobilePager(
    mobilePage,
    navigate
  );
  const pageVisible = (page: CareerMobilePage) =>
    mobilePage !== null &&
    (mobilePage === page || transition?.from === page || transition?.to === page);
  const showMobileChat = pageVisible("chat");
  const showMobileHome = pageVisible("home");
  const showMobileHistory = pageVisible("history");
  const showPanelBack = isDetail && activeTab !== "me";
  // Theme B's 자료 draws its own header (title, sort, view, search, 추가) the way Dots' library does.
  const dotsLibrary =
    dots && activeTab === "documents" && !router.query.documentId && !router.query.callNoteId;
  const showWorkspaceHeading =
    (showPanelBack && !dotsLibrary) ||
    (activeTab === "history" &&
      Boolean(historyContent || isResourceRoute) &&
      !router.query.id);
  const detailTitle =
    activeTab === "documents"
      ? t("career.sky.documents", "자료")
      : activeTab === "brief"
        ? t(
            "career.profile.career_profile_workspace.search_brief_tab",
            "원하는 조건"
          )
        : activeTab === "watchlist"
          ? t("career.sky.companies", "관심 회사")
          : activeTab === "work"
            ? t("career.work.title", "작업")
            : activeTab === "background"
              ? t("career.background.title", "백그라운드 작업")
              : activeTab === "explore"
                ? t("career.explore.title", "둘러보기")
                : activeTab === "feed"
                  ? t("career.feed.title", "피드")
                : dots
                ? t("career.dots.library.profile", "프로필")
                : t("career.workspace.my_information", "내 정보");
  // On a phone the profile menu is a page of its own: no top tabs, closed with its own button.
  const meSheet = mobile && activeTab === "me";
  // Pages outside the pager scroll with the document, so iOS Safari draws them under its floating toolbar. The pager
  // keeps its own scrollers: home, chat and opportunities sit side by side, each at its own scroll position.
  // Theme B's drawer pushes the whole screen aside, so its pages keep their own scroller.
  const documentScroll =
    mobile && !dots && !fillParent && !isConversation && mobilePage === null && inputMode !== "call";
  const BackButton = mobile ? CareerMobileBackButton : CareerBackButton;
  // In theme B the profile is a card inside 자료, so its back button returns there.
  const backToLibrary = dots && activeTab === "profile";
  // Dragged panel widths: a share of the two columns in theme B, one width per size in theme A
  // (career-floating-sky.css has A's defaults).
  const panelWidthStyle = (
    dots
      ? dotsRail
        ? { "--career-dots-panel-share": `${(dotsPanelRatio ?? CAREER_DOTS_PANEL_DEFAULT_RATIO) * 100}%` }
        : {}
      : {
          ...(panelWidths.small && { "--career-panel-small-width": `${panelWidths.small}px` }),
          ...(panelWidths.large && { "--career-panel-large-width": `${panelWidths.large}px` }),
        }
  ) as React.CSSProperties;
  const dotsPanelTitle =
    activeTab === "history"
      ? isResourceRoute || historyContent
        ? t("career.workspace.opportunities", "기회")
        : historyTabQuery === "saved"
          ? t("career.dots.nav.progress", "진행 상황")
          : t("career.dots.nav.recommended", "추천")
      : activeTab === "work"
        ? ""
        : dotsPlace === "me"
          ? t("career.workspace.my_information", "내 정보")
          : dotsPlace === "settings"
            ? t("career.common.career.1338q8i", "설정")
            : detailTitle;
  // The narrow column has a bar of its own: the way back on the left and a close button, with no page tools.
  const dotsAsidePanel = dotsLayout === "aside" && activeTab === "work";
  const dotsPanelChrome = useMemo(
    () =>
      dotsRail && !isConversation
        ? {
            backTarget: panelBackTarget,
            actionsTarget: dotsAsidePanel ? null : panelActionsTarget,
            identityTarget: dotsAsidePanel ? null : panelIdentityTarget,
          }
        : null,
    [
      dotsRail,
      isConversation,
      dotsAsidePanel,
      panelBackTarget,
      panelActionsTarget,
      panelIdentityTarget,
    ]
  );
  // The panel's scroller, as state: the bar follows how far it is scrolled.
  const [panelScroller, setPanelScroller] = useState<HTMLDivElement | null>(null);
  const setScrollNode = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    setPanelScroller(node);
  }, []);
  useDotsPanelScroll(panelScroller, Boolean(dotsPanelChrome) && !dotsAsidePanel);
  // Theme B reaches these pages from its rail or drawer, not from the chat.
  const panelBackButton = showPanelBack && !dots ? (
    <BackButton
      aria-label={
        backToLibrary
          ? t("career.dots.library.back", "자료로 돌아가기")
          : t("career.sky.back_to_chat", "채팅으로 돌아가기")
      }
      onClick={() => navigate(backToLibrary ? "documents" : activeTab === "explore" ? "home" : "chat")}
    />
  ) : null;

  // 내 정보's two pages: in the desktop panel's bar, at the top of the page on a phone. 관심 회사 is a list on 내 선호.
  const meTabs = dots && dotsPlace === "me" ? (
    <DotsSegment<"profile" | "brief">
      size="sm"
      className={DOTS_PANEL_TABS}
      label={t("career.workspace.my_information", "내 정보")}
      value={activeTab === "brief" || activeTab === "watchlist" ? "brief" : "profile"}
      items={[
        { value: "profile", label: t("career.dots.nav.profile", "프로필") },
        { value: "brief", label: t("career.dots.nav.criteria", "내 선호") },
      ]}
      onChange={(tab) => void navigate(tab)}
    />
  ) : null;

  const workspace = (
      <div
        ref={workspaceRef}
        className={cn(
          "career-workspace career-sky-canvas",
          fillParent && "!h-full"
        )}
        data-career-theme="sky"
        data-career-skin={dots ? "dots" : undefined}
        data-career-rail={dotsRail || undefined}
        data-career-layout={dotsLayout}
        style={panelWidthStyle}
        data-career-sheet={meSheet || undefined}
        data-career-document-scroll={documentScroll || undefined}
      >
        {mobile && panelBackButton}
        {mobile && activeTab === "history" && (
          // History's fixed back button sits outside the animated scroll content.
          <div ref={setMobileHistoryBackTarget} />
        )}
        {mobile && <CareerFormSheet />}
        {mobile && (
          <CareerMobileReplyNotice
            chatOpen={dotsMobile ? isConversation : activeTab === "chat"}
            aboveComposer={dotsMobile || mobilePage === "home"}
            onOpenChat={() => navigate(dotsMobile ? "home" : "chat")}
          />
        )}
        {dotsMobile && !meSheet ? (
          <CareerDotsMobileNav
            place={dotsPlace}
            title={dotsPanelTitle}
            chatShown={isConversation && inputMode !== "call"}
            recommendedCount={historyOpportunityCounts.new}
            harper={
              (isConversation || activeTab === "work") && inputMode !== "call"
                ? {
                    open: activeTab === "work",
                    onToggle: () => navigate(activeTab === "work" ? "home" : "work"),
                  }
                : null
            }
            onSelect={selectDotsPlace}
          />
        ) : dotsRail ? (
          <CareerDotsRail
            place={dotsPlace}
            chatShown={dotsLayout !== "panel"}
            recommendedCount={historyOpportunityCounts.new}
            onSelect={selectDotsPlace}
          />
        ) : !meSheet ? (
          <CareerWorkspaceNav
            activeTab={activeTab}
            isMobile={mobile}
            opportunityCount={historyOpportunityCounts.new}
            homeCount={contentSuggestions.newCount}
            onChangeTab={(tab) => navigate(tab)}
          />
        ) : null}
        <motion.div
          ref={viewportRef}
          className="career-workspace-body"
          data-career-mobile-pager={mobilePage === null ? undefined : mobilePage}
          style={{ "--career-mobile-page-position": position } as MotionStyle}
          data-panel={
            activeTab === "history"
              ? "history"
              : // 둘러보기 전체 보기 keeps the home's narrow panel.
                (isDetail && activeTab !== "explore") || formOpenBeside
                ? "detail"
                : "followups"
          }
          data-call={inputMode === "call" ? "true" : undefined}
        >
          <section
            id="career-chat-panel"
            className="career-chat-column"
            hidden={mobile && !dots && !isConversation && !showMobileHome && !showMobileChat}
            inert={mobilePage === "history" || dotsLayout === "panel"}
            data-career-dock={chatDocked || undefined}
            aria-label={t("career.sky.chat", "채팅")}
          >
            {dotsRail && inputMode !== "call" ? (
              <CareerDotsChatHeader
                open={activeTab === "work"}
                onToggle={() => navigate(activeTab === "work" ? "home" : "work")}
              />
            ) : null}
            <CareerChatPanel
              pendingAction={pendingAction}
              onPendingActionHandled={clearPendingAction}
              // Theme B's phone has no home page: the drawer leads to its parts and Harper's panel lists what waits.
              homeContent={mobile && !dots && (isHome || showMobileHome) ? followups : undefined}
              mobilePage={mobilePage}
              showMobileChat={showMobileChat}
              docked={chatDocked}
              onMessageSubmit={showChatAfterSend}
            />
          </section>
          <section
            id="career-right-panel"
            className={cn(
              "career-right-column group/panel",
              // Theme B's settings page sets its white cards on a grey page, as Pickle's My Pickle does.
              dots && !mobile && activeTab === "me" && "[--career-dots-page:#f7f7f7]"
            )}
            data-career-mobile-page-surface="history"
            hidden={mobile && isConversation && !showMobileHistory}
            inert={(mobile && isConversation) || dotsLayout === "chat"}
            aria-label={
              formOpenBeside
                ? t("career.forms.panel.label", "열어 둔 질문")
                : isConversation
                ? t("career.sky.followups", "지금 할 일")
                : activeTab === "history"
                  ? t("career.workspace.opportunities", "기회")
                  : detailTitle
            }
          >
            {!mobile &&
              (dots ? (
                dotsLayout === "split" && (
                  <CareerDotsPanelResizer
                    onResize={setDotsPanelRatio}
                    onClosePanel={() => {
                      closeFormPanel?.();
                      if (!isConversation) void navigate("home");
                    }}
                    onCloseChat={() => {
                      if (!isConversation) setBeside((current) => ({ ...current, chat: false }));
                    }}
                  />
                )
              ) : (
                <CareerPanelResizer
                  variable={(size) => `--career-panel-${size}-width`}
                  onResize={setPanelWidth}
                />
              ))}
            {dotsAsidePanel ? (
              <CareerDotsAsideHeader
                closeLabel={t("career.dots.harper.close", "Harper 닫기")}
                onClose={() => void navigate("home")}
                onBackTarget={setPanelBackTarget}
              />
            ) : dotsPanelChrome ? (
              <CareerDotsPanelHeader
                title={dotsPanelTitle}
                chatOpen={beside.chat}
                onToggleChat={() => showChatBeside(!beside.chat)}
                onBackTarget={setPanelBackTarget}
                onIdentityTarget={setPanelIdentityTarget}
                onActionsTarget={setPanelActionsTarget}
              />
            ) : null}
            <CareerDotsPanelChromeContext.Provider value={dotsPanelChrome}>
            {dotsPanelChrome && meTabs ? <CareerPanelActions>{meTabs}</CareerPanelActions> : null}
            <DocumentEditorPanelProvider onOpenDocument={scrollToTop}>
              <div ref={setScrollNode} className="career-right-scroll no-scrollbar">
                <CareerPanelPageHost>
                {dotsPanelChrome && !dotsAsidePanel ? (
                  <CareerDotsPageTitle title={dotsPanelTitle} />
                ) : null}
                {dotsMobile && meTabs ? <div className="mb-4">{meTabs}</div> : null}
                {/* Theme B names the page in its panel bar or, on a phone, its top bar. */}
                {showWorkspaceHeading && !dots && (
                  <header className="career-panel-heading">
                    {!mobile && panelBackButton}
                    <h1 className="me-auto">
                      {activeTab === "history"
                        ? t("career.workspace.opportunities", "기회")
                        : detailTitle}
                    </h1>
                  </header>
                )}

                {isHistoryPage || showMobileHistory ? (
                  historyContent ?? (isResourceRoute ? (
                    <ResourcePanel />
                  ) : (
                    <CareerHistoryPanel
                      isActive={isHistoryPage}
                      mobileBackTarget={
                        mobile && isHistoryPage ? mobileHistoryBackTarget : null
                      }
                    />
                  ))
                ) : isConversation ? (
                  !mobile && (formOpenBeside ? <FormPanelView /> : followups)
                ) : activeTab === "background" ? (
                  <BackgroundWorkScreen />
                ) : activeTab === "explore" ? (
                  <ExplorePage onOpenChat={openChat} />
                  /* 2026-12-14: the feed is switched off.
                ) : activeTab === "feed" ? (
                  <CareerFeedPage />
                  */
                ) : activeTab === "watchlist" && !dots ? (
                  // Theme B has no 관심 회사 page: its list is on 내 선호, shown below for this address too.
                  <CareerCompanyWatchlistPanel />
                ) : activeTab === "work" ? (
                  dots ? <HarperPanel /> : <CareerWorkSection />
                ) : activeTab === "me" && dots && !mobile ? (
                  <SettingsPage />
                ) : activeTab === "me" ? (
                  <CareerMePanel
                    section={meSection}
                    onNavigate={navigate}
                    onSelectSection={(section) => {
                      const query = { ...router.query };
                      delete query.tab;
                      delete query.section;
                      if (!section && meSectionPushed.current) {
                        meSectionPushed.current = false;
                        router.back();
                        return;
                      }
                      if (section) query.section = section;
                      meSectionPushed.current = Boolean(section);
                      void router[section ? "push" : "replace"](
                        { pathname: "/career/me", query },
                        undefined,
                        { shallow: true, scroll: false }
                      );
                    }}
                  />
                ) : (
                  <CareerProfileWorkspace
                    onChangeView={navigate}
                    view={
                      activeTab === "documents"
                        ? "documents"
                        : activeTab === "brief" || (dots && activeTab === "watchlist")
                          ? "brief"
                          : "profile"
                    }
                    onDetailOpen={scrollToTop}
                  />
                )}
                </CareerPanelPageHost>
              </div>
            </DocumentEditorPanelProvider>
            </CareerDotsPanelChromeContext.Provider>
          </section>
        </motion.div>
      </div>
  );

  return (
    <CareerDotsSkinContext.Provider value={dots}>
    <CareerWorkspaceNavigationContext.Provider value={navContext}>
      {/* The drawer slides the whole screen aside, as /org's does. */}
      {dotsMobile ? (
        <PushNavigationFrame className="h-dvh" surfaceClassName="bg-dots-page">
          {workspace}
        </PushNavigationFrame>
      ) : (
        workspace
      )}
    </CareerWorkspaceNavigationContext.Provider>
    </CareerDotsSkinContext.Provider>
  );
}

function CareerWorkspaceScreen({ children, ...props }: ScreenProps) {
  return (
    <main className="relative w-full text-neutral-primary">
      {children ?? <CareerWorkspaceRoot {...props} />}
    </main>
  );
}
export default React.memo(CareerWorkspaceScreen);
