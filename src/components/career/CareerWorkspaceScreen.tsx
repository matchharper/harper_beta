import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/router";
import { FaceLoading } from "@/components/ui/face-loading";
import { CareerBackButton } from "./CareerBackButton";
import CareerChatPanel from "./CareerChatPanel";
import { useCareerChatActivityContext } from "./CareerChatPanelContext";
import CareerResourcePanel from "./resources/CareerResourcePanel";
import CareerHistoryPanel from "./CareerHistoryPanel";
import CareerTasksPanel from "./CareerTasksPanel";
import CareerProfileWorkspace from "./profile/CareerProfileWorkspace";
import CareerCompanyWatchlistPanel from "./watchlist/CareerCompanyWatchlistPanel";
import { CareerWorkSection } from "./CareerWorkSection";
import CareerWorkspaceNav, {
  type CareerWorkspaceTab,
} from "./CareerWorkspaceNav";
import { useCareerHistoryContext } from "./CareerSidebarContext";
import { useCareerContentSuggestions } from "@/hooks/career/useCareerContentSuggestions";
import {
  CareerWorkspaceNavigationContext,
  type CareerWorkspaceNavigationOptions,
} from "./CareerWorkspaceNavigationContext";
import { DocumentEditorPanelProvider } from "@/components/ui/document-editor";
import { useCareerT } from "@/i18n/useCareerT";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { CareerMePanel } from "./CareerSettingsModal";
import { cn } from "@/lib/utils";
import type { CareerComposerPendingAction } from "@/lib/career/pendingActions";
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
  ) => void;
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

function CareerWorkspaceRoot({
  activeTab: controlledTab,
  historyContent,
  fillParent,
  forcedViewport,
  initialMobileChatOpen = false,
  onChangeTab,
}: ScreenProps) {
  const t = useCareerT();
  const router = useRouter();
  const detectedMobile = useIsMobile();
  const mobile = forcedViewport ? forcedViewport === "mobile" : detectedMobile;
  const { inputMode } = useCareerChatActivityContext();
  const { historyOpportunityCounts } = useCareerHistoryContext();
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
  const navigate = useCallback(
    (tab: CareerWorkspaceTab, options?: CareerWorkspaceNavigationOptions) => {
      if (onChangeTab) onChangeTab(tab, options);
      else setLocalTab(tab);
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
  const scrollToTop = useCallback(
    () => scrollRef.current?.scrollTo({ top: 0 }),
    []
  );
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
  const showPanelBack = isDetail && activeTab !== "me";
  const showWorkspaceHeading =
    showPanelBack ||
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
            : t("career.workspace.my_information", "내 정보");
  // On a phone the profile menu is a page of its own: no top tabs, closed with its own button.
  const meSheet = mobile && activeTab === "me";
  const panelBackButton = showPanelBack ? (
    <CareerBackButton
      aria-label={t("career.sky.back_to_chat", "채팅으로 돌아가기")}
      className={
        mobile
          ? "fixed top-[max(0.5rem,env(safe-area-inset-top))] left-2 z-40 size-10"
          : undefined
      }
      iconClassName={mobile ? "size-5" : undefined}
      onClick={() => navigate("chat")}
    />
  ) : null;

  return (
    <CareerWorkspaceNavigationContext.Provider value={navContext}>
      <div
        className={cn(
          "career-workspace career-sky-canvas",
          fillParent && "!h-full"
        )}
        data-career-theme="sky"
        data-career-sheet={meSheet || undefined}
      >
        {mobile && panelBackButton}
        {!meSheet && (
          <CareerWorkspaceNav
            activeTab={activeTab}
            isMobile={mobile}
            opportunityCount={historyOpportunityCounts.new}
            homeCount={contentSuggestions.newCount}
            onChangeTab={(tab) => navigate(tab)}
          />
        )}
        <div
          className="career-workspace-body"
          data-panel={
            activeTab === "history"
              ? "history"
              : isDetail
                ? "detail"
                : "followups"
          }
          data-call={inputMode === "call" ? "true" : undefined}
        >
          <section
            id="career-chat-panel"
            className="career-chat-column"
            hidden={mobile && !isConversation}
            aria-label={t("career.sky.chat", "채팅")}
          >
            <CareerChatPanel
              pendingAction={pendingAction}
              onPendingActionHandled={clearPendingAction}
              homeContent={mobile && isHome ? followups : undefined}
              onMessageSubmit={openChat}
            />
          </section>
          <section
            id="career-right-panel"
            className="career-right-column"
            hidden={mobile && isConversation}
            aria-label={
              isConversation
                ? t("career.sky.followups", "Harper의 제안")
                : activeTab === "history"
                  ? t("career.workspace.opportunities", "기회")
                  : detailTitle
            }
          >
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

                {isConversation ? (
                  !mobile && followups
                ) : activeTab === "history" ? (
                  (historyContent ?? (isResourceRoute ? <CareerResourcePanel/> : <CareerHistoryPanel />))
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
        </div>
      </div>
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
