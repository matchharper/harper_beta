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
import { FaceLoading } from "@/components/ui/face-loading";
import { CareerPanelPageHost } from "./CareerPanelPage";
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
import { ConnectionRequestsPage } from "./connections/ConnectionRequestsPage";
import { ConnectionRoomPage } from "./connections/ConnectionRoomPage";
import { ConnectionRoomsPage } from "./connections/ConnectionRoomsPage";
import { RoomMobileNav, RoomRail } from "./connections/RoomRail";
import { useCareerConnections } from "@/hooks/career/useCareerConnections";
// 2026-12-14: the feed is switched off (collection stopped, no way in). Uncomment to bring it back.
// import { CareerFeedPage } from "./feed/CareerFeedPage";
import CareerProfileWorkspace from "./profile/CareerProfileWorkspace";
import { getRequestFromPath, getRoomFromPath, type CareerWorkspaceTab } from "./CareerWorkspaceNav";
import {
  useCareerHistoryContext,
} from "./CareerSidebarContext";
import { useCareerDotsRootSkin } from "./dots/CareerDotsSkin";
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
import {
  CAREER_DOTS_PANEL_DEFAULT_RATIO,
  useCareerWorkspaceUiStore,
} from "@/store/useCareerWorkspaceUiStore";
import {
  CareerWorkspaceNavigationContext,
  type CareerWorkspaceNavigationOptions,
} from "./CareerWorkspaceNavigationContext";
import { DocumentEditorPanelProvider } from "@/components/ui/document-editor";
import { useCareerT } from "@/i18n/useCareerT";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { CareerMePanel } from "./CareerSettingsModal";
import { CareerDotsSettingsPage } from "./dots/CareerDotsSettingsPage";
import { getDotsPlaceLabels } from "./dots/opportunities/labels";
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

/** How long the columns take to open or close; career-dots.css moves them at --career-dots-layout. */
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
  const { historyOpportunityCounts } = useCareerHistoryContext();
  useCareerDotsRootSkin(true);
  const dotsPanelRatio = useCareerWorkspaceUiStore((state) => state.dotsPanelRatio);
  const setDotsPanelRatio = useCareerWorkspaceUiStore((state) => state.setDotsPanelRatio);
  const formPanel = useCareerFormPanel();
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
  // A room (/career/rooms/<room>/<part>) is a place of its own: its pages fill the screen, its rail replaces the
  // person's, and nothing of theirs, their chat included, is in view. An address of a room they are not in shows the
  // list of rooms.
  const { data: connections, loading: connectionsLoading } = useCareerConnections();
  const roomAddress = activeTab === "rooms" ? getRoomFromPath(router.asPath) : null;
  const roomMissing = Boolean(roomAddress && !connectionsLoading && !connections?.rooms.some((item) => item.slug.normalize("NFC") === roomAddress.room));
  const room = roomMissing ? null : roomAddress;
  // One request's own page (/career/requests/<request>, or the same in a room), or one file of a room: the bar leads
  // back to the list.
  const requestOpen = activeTab === "requests" ? getRequestFromPath(router.asPath) : (room?.item ?? null);
  const roomName = room ? (connections?.rooms.find((item) => item.slug.normalize("NFC") === room.room)?.name ?? "") : "";
  const isHome = activeTab === "home" || activeTab === "tasks";
  const isConversation = isHome || activeTab === "chat";
  const isDetail = !isConversation && activeTab !== "history";
  const scrollRef = useRef<HTMLDivElement>(null);
  const [mobileHistoryBackTarget, setMobileHistoryBackTarget] =
    useState<HTMLDivElement | null>(null);
  // Desktop shows the chat alone, a page alone, or the two side by side. A page picked from the rail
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
  const [panelTabsTarget, setPanelTabsTarget] = useState<HTMLElement | null>(null);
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
  // The chat opening beside a page showing alone starts at the default width; a width dragged to lasts
  // while the chat stays open.
  const chatBeside = beside.chat;
  const showChatBeside = useEventCallback((show: boolean) => {
    if (show && !chatBeside) setDotsPanelRatio(null);
    setBeside((current) => (current.chat === show ? current : { ...current, chat: show }));
  });
  // 질문하기 and the like. On a phone the composer is already under the page, so it is focused in place; on desktop a
  // page showing alone makes room for the chat.
  const openChat = useEventCallback(() => {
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
  const dotsLayout: DotsLayout | undefined = mobile
    ? undefined
    : inputMode === "call"
      ? "chat"
      : (isConversation && !formOpenBeside) || activeTab === "work"
        ? "aside"
        : !panelShown
          ? "chat"
          : !room && (isConversation || beside.chat)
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
        : activeTab === "requests" || activeTab === "rooms"
          ? activeTab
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
  const pageKey = `${activeTab}:${room ? `${room.room}/${room.part}` : typeof historyTabQuery === "string" ? historyTabQuery : ""}`;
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
  // A message sent from under a page is answered in the chat, so the chat comes forward.
  const showChatAfterSend = useEventCallback(() => {
    if (mobile && !isConversation) return void navigate("home");
    openChat();
  });
  // Under a page on a phone, the chat keeps only its composer.
  const chatDocked = mobile && !isConversation;
  // A room has a composer of its own, for the room's conversation: the chat's docked one steps aside there, so
  // that a message meant for the room is not typed to Harper alone.
  const chatDockHidden = chatDocked && Boolean(room);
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
                : requestOpen
                  ? ""
                : activeTab === "requests" || room?.part === "requests"
                  ? t("career.connections.requests.title", "요청")
                : activeTab === "rooms"
                  ? !room
                    ? t("career.connections.rooms.nav", "방")
                    : room.part === "files"
                      ? t("career.connections.room.files", "자료")
                      : room.part === "settings"
                        ? t("career.connections.room.settings", "방 설정")
                        : ""
                : activeTab === "feed"
                  ? t("career.feed.title", "피드")
                : t("career.dots.library.profile", "프로필");
  // On a phone the profile menu is a page of its own: no top tabs, closed with its own button.
  const meSheet = mobile && activeTab === "me";
  // The dragged panel width, as a share of the two columns.
  const panelWidthStyle = (
    mobile ? {} : { "--career-dots-panel-share": `${panelShare * 100}%` }
  ) as React.CSSProperties;
  const dotsPanelTitle =
    activeTab === "history"
      ? isResourceRoute || historyContent
        ? t("career.workspace.opportunities", "기회")
        : historyTabQuery === "saved"
          ? t("career.dots.nav.progress", "진행 상황")
          : getDotsPlaceLabels(t, Boolean(connections)).recommended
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
      !mobile && !isConversation
        ? {
            backTarget: panelBackTarget,
            actionsTarget: dotsAsidePanel ? null : panelActionsTarget,
            identityTarget: dotsAsidePanel ? null : panelIdentityTarget,
            tabsTarget: dotsAsidePanel ? null : panelTabsTarget,
          }
        : null,
    [
      mobile,
      isConversation,
      dotsAsidePanel,
      panelBackTarget,
      panelActionsTarget,
      panelIdentityTarget,
      panelTabsTarget,
    ]
  );
  // The panel's scroller, as state: the bar follows how far it is scrolled.
  const [panelScroller, setPanelScroller] = useState<HTMLDivElement | null>(null);
  const setScrollNode = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    setPanelScroller(node);
  }, []);
  useDotsPanelScroll(panelScroller, Boolean(dotsPanelChrome) && !dotsAsidePanel);

  // 내 정보's two pages: in the desktop panel's bar, at the top of the page on a phone. 관심 회사 is a list on 내 선호.
  const meTabs = dotsPlace === "me" ? (
    <DotsSegment<"profile" | "brief">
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
        data-career-skin="dots"
        data-career-rail={!mobile || undefined}
        data-career-layout={dotsLayout}
        style={panelWidthStyle}
        data-career-sheet={meSheet || undefined}
      >
        {mobile && activeTab === "history" && (
          // History's fixed back button sits outside the animated scroll content.
          <div ref={setMobileHistoryBackTarget} />
        )}
        {mobile && <CareerFormSheet />}
        {mobile && !room && (
          <CareerMobileReplyNotice
            chatOpen={isConversation}
            onOpenChat={() => navigate("home")}
          />
        )}
        {room ? (
          mobile
            // The bar names the room, and which of its pages when it is not the conversation.
            ? <RoomMobileNav {...room} title={[roomName, detailTitle].filter(Boolean).join(" · ")} />
            : <RoomRail {...room} />
        ) : mobile && !meSheet ? (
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
        ) : !mobile ? (
          <CareerDotsRail
            place={dotsPlace}
            chatShown={dotsLayout !== "panel"}
            recommendedCount={historyOpportunityCounts.new}
            onSelect={selectDotsPlace}
          />
        ) : null}
        <div
          className="career-workspace-body"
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
            hidden={chatDockHidden}
            inert={dotsLayout === "panel"}
            data-career-dock={(chatDocked && !chatDockHidden) || undefined}
            aria-label={t("career.sky.chat", "채팅")}
          >
            {!mobile && inputMode !== "call" ? (
              <CareerDotsChatHeader
                open={activeTab === "work"}
                onToggle={() => navigate(activeTab === "work" ? "home" : "work")}
              />
            ) : null}
            <CareerChatPanel
              pendingAction={pendingAction}
              onPendingActionHandled={clearPendingAction}
              docked={chatDocked}
              onMessageSubmit={showChatAfterSend}
            />
          </section>
          <section
            id="career-right-panel"
            className={cn(
              "career-right-column group/panel",
              // The settings page sets its white cards on a grey page, as Pickle's My Pickle does.
              !mobile && activeTab === "me" && "[--career-dots-page:#f7f7f7]"
            )}
            hidden={mobile && isConversation}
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
            {dotsLayout === "split" && (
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
            )}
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
                onToggleChat={room ? undefined : () => showChatBeside(!beside.chat)}
                onBackTarget={setPanelBackTarget}
                onIdentityTarget={setPanelIdentityTarget}
                onTabsTarget={setPanelTabsTarget}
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
                {mobile && meTabs ? <div className="mb-4">{meTabs}</div> : null}
                {isHistoryPage ? (
                  historyContent ?? (isResourceRoute ? (
                    <ResourcePanel />
                  ) : (
                    <CareerHistoryPanel
                      mobileBackTarget={mobile ? mobileHistoryBackTarget : null}
                    />
                  ))
                ) : isConversation ? (
                  !mobile && (formOpenBeside ? <FormPanelView /> : followups)
                ) : activeTab === "background" ? (
                  <BackgroundWorkScreen />
                ) : activeTab === "requests" ? (
                  <ConnectionRequestsPage item={requestOpen} />
                ) : room ? (
                  <ConnectionRoomPage key={room.room} slug={room.room} part={room.part} item={room.item} />
                ) : activeTab === "rooms" ? (
                  <ConnectionRoomsPage missing={roomMissing} />
                ) : activeTab === "explore" ? (
                  <ExplorePage onOpenChat={openChat} />
                  /* 2026-12-14: the feed is switched off.
                ) : activeTab === "feed" ? (
                  <CareerFeedPage />
                  */
                ) : activeTab === "work" ? (
                  <HarperPanel />
                ) : activeTab === "me" && !mobile ? (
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
                        : activeTab === "brief" || activeTab === "watchlist"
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
        </div>
      </div>
  );

  return (
    <CareerWorkspaceNavigationContext.Provider value={navContext}>
      {/* The drawer slides the whole screen aside, as /org's does. */}
      {mobile ? (
        <PushNavigationFrame className="h-dvh" surfaceClassName="bg-dots-page">
          {workspace}
        </PushNavigationFrame>
      ) : (
        workspace
      )}
    </CareerWorkspaceNavigationContext.Provider>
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
