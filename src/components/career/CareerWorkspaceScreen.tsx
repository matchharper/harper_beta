import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useRouter } from "next/router";
import { motion, type MotionStyle } from "motion/react";
import { FaceLoading } from "@/components/ui/face-loading";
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
} from "./dots/CareerDotsSkin";
import CareerDotsRail from "./dots/CareerDotsRail";
import { CareerPanelResizer } from "./CareerPanelResizer";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";
import { useCareerContentSuggestions } from "@/hooks/career/useCareerContentSuggestions";
import {
  CareerWorkspaceNavigationContext,
  type CareerWorkspaceNavigationOptions,
} from "./CareerWorkspaceNavigationContext";
import { DocumentEditorPanelProvider } from "@/components/ui/document-editor";
import { useCareerT } from "@/i18n/useCareerT";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { CareerMePanel } from "./CareerSettingsModal";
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
      className="career-sky-canvas flex min-h-svh items-center justify-center"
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
  const dots = useResolveCareerDotsSkin(user?.email);
  const dotsPanelWidth = useCareerWorkspaceUiStore((state) => state.dotsPanelWidth);
  const setDotsPanelWidth = useCareerWorkspaceUiStore((state) => state.setDotsPanelWidth);
  const panelWidths = useCareerWorkspaceUiStore((state) => state.panelWidths);
  const setPanelWidth = useCareerWorkspaceUiStore((state) => state.setPanelWidth);
  const dotsRail = dots && !mobile;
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
  const navigate = useCallback(
    (tab: CareerWorkspaceTab, options?: CareerWorkspaceNavigationOptions) => {
      if (onChangeTab) return onChangeTab(tab, options);
      setLocalTab(tab);
    },
    [onChangeTab]
  );
  const focusComposer = useCallback(() => {
    requestAnimationFrame(() =>
      document.getElementById("career-chat-composer")?.focus()
    );
  }, []);
  const openChat = useCallback(() => {
    if (mobile) navigate("chat");
    focusComposer();
  }, [focusComposer, mobile, navigate]);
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
  const closeFormPanel = formPanel?.close;
  useEffect(() => {
    if (!isConversation) closeFormPanel?.();
  }, [isConversation, closeFormPanel]);
  const scrollToTop = useCallback(
    () => careerPanelScroller(scrollRef.current)?.scrollTo({ top: 0 }),
    []
  );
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

  const followups = (
    <CareerTasksPanel
      showTitle={false}
      onOpenChat={openChat}
      onOpenChatAction={openChatAction}
      onOpenOpportunity={(roleId, historyTab, savedStage) =>
        navigate("history", {
          historyTarget: { roleId, historyTab, savedStage },
        })
      }
      onOpenProfile={() => navigate("profile")}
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
  const mobilePage =
    mobile && router.isReady && isOnboardingDone && inputMode !== "call" && !historyDetail
      ? mainPage
      : null;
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
                : dots
                ? t("career.dots.library.profile", "프로필")
                : t("career.workspace.my_information", "내 정보");
  // On a phone the profile menu is a page of its own: no top tabs, closed with its own button.
  const meSheet = mobile && activeTab === "me";
  // Pages outside the pager scroll with the document, so iOS Safari draws them under its floating toolbar. The pager
  // keeps its own scrollers: home, chat and opportunities sit side by side, each at its own scroll position.
  const documentScroll =
    mobile && !fillParent && !isConversation && mobilePage === null && inputMode !== "call";
  const BackButton = mobile ? CareerMobileBackButton : CareerBackButton;
  // In theme B the profile is a card inside 자료, so its back button returns there.
  const backToLibrary = dots && activeTab === "profile";
  // Dragged panel widths: one in theme B, one per size in theme A (career-floating-sky.css has the defaults).
  const panelWidthStyle = (
    dots
      ? dotsRail && dotsPanelWidth
        ? { "--career-dots-panel-width": `${dotsPanelWidth}px` }
        : {}
      : {
          ...(panelWidths.small && { "--career-panel-small-width": `${panelWidths.small}px` }),
          ...(panelWidths.large && { "--career-panel-large-width": `${panelWidths.large}px` }),
        }
  ) as React.CSSProperties;
  const panelBackButton = showPanelBack ? (
    <BackButton
      aria-label={
        backToLibrary
          ? t("career.dots.library.back", "자료로 돌아가기")
          : t("career.sky.back_to_chat", "채팅으로 돌아가기")
      }
      onClick={() => navigate(backToLibrary ? "documents" : activeTab === "explore" ? "home" : "chat")}
    />
  ) : null;

  return (
    <CareerDotsSkinContext.Provider value={dots}>
    <CareerWorkspaceNavigationContext.Provider value={navContext}>
      <div
        className={cn(
          "career-workspace career-sky-canvas",
          fillParent && "!h-full"
        )}
        data-career-theme="sky"
        data-career-skin={dots ? "dots" : undefined}
        data-career-rail={dotsRail || undefined}
        data-career-panel-resized={
          dotsRail && dotsPanelWidth ? "true" : undefined
        }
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
            chatOpen={activeTab === "chat"}
            aboveComposer={mobilePage === "home"}
            onOpenChat={() => navigate("chat")}
          />
        )}
        {dotsRail ? (
          <CareerDotsRail
            activeTab={activeTab}
            opportunityCount={historyOpportunityCounts.new}
            onChangeTab={(tab) => navigate(tab)}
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
            hidden={mobile && !isConversation && !showMobileHome && !showMobileChat}
            inert={mobilePage === "history"}
            aria-label={t("career.sky.chat", "채팅")}
          >
            <CareerChatPanel
              pendingAction={pendingAction}
              onPendingActionHandled={clearPendingAction}
              homeContent={mobile && (isHome || showMobileHome) ? followups : undefined}
              mobilePage={mobilePage}
              showMobileChat={showMobileChat}
              onMessageSubmit={openChat}
            />
          </section>
          <section
            id="career-right-panel"
            className="career-right-column"
            data-career-mobile-page-surface="history"
            hidden={mobile && isConversation && !showMobileHistory}
            inert={mobile && isConversation}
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
                <CareerPanelResizer
                  variable={() => "--career-dots-panel-width"}
                  onResize={(_, width) => setDotsPanelWidth(width)}
                />
              ) : (
                <CareerPanelResizer
                  variable={(size) => `--career-panel-${size}-width`}
                  onResize={setPanelWidth}
                />
              ))}
            <DocumentEditorPanelProvider onOpenDocument={scrollToTop}>
              <div ref={scrollRef} className="career-right-scroll no-scrollbar">
                {showWorkspaceHeading && (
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
                    <CareerResourcePanel />
                  ) : (
                    <CareerHistoryPanel
                      isActive={isHistoryPage}
                      mobileBackTarget={
                        mobile && isHistoryPage ? mobileHistoryBackTarget : null
                      }
                    />
                  ))
                ) : isConversation ? (
                  !mobile && (formOpenBeside ? <CareerFormPanelView /> : followups)
                ) : activeTab === "background" ? (
                  <CareerBackgroundWorkScreen />
                ) : activeTab === "explore" ? (
                  <CareerExplorePage onOpenChat={openChat} />
                ) : activeTab === "watchlist" ? (
                  <CareerCompanyWatchlistPanel />
                ) : activeTab === "work" ? (
                  <CareerWorkSection />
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
                        : activeTab === "brief"
                          ? "brief"
                          : "profile"
                    }
                    onDetailOpen={scrollToTop}
                  />
                )}
              </div>
            </DocumentEditorPanelProvider>
          </section>
        </motion.div>
      </div>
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
