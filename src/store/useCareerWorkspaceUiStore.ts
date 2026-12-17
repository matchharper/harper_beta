import type { CareerConversationVersion } from "@/lib/career/conversationVersion";
import { DEFAULT_CAREER_RECOMMENDATION_PACE, isCareerRecommendationPace, type CareerRecommendationPace } from "@/lib/career/recommendationPace";
import { CAREER_DECISIONS_MODELS, type CareerDecisionsModel } from "@/lib/career/evaluatorChoice";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { CareerHistoryOpportunity } from "@/components/career/types";

export type CareerDesignTheme = "current" | "dots";
/** The right panel is small beside the chat and the opportunity list, large on detail pages, 작업 and 내 정보. */
export type CareerPanelSize = "small" | "large";
export type CareerPanelWidths = Record<CareerPanelSize, number | null>;

const readPanelWidth = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * Theme B's panel beside the chat: its share of the two columns. The panel never goes under 45%; the chat opens
 * beside a page a little narrower than the page (사용자 12/15).
 */
export const CAREER_DOTS_PANEL_MIN_RATIO = 0.45;
export const CAREER_DOTS_PANEL_DEFAULT_RATIO = 0.6;
const readPanelRatio = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= CAREER_DOTS_PANEL_MIN_RATIO && value < 1
    ? value
    : null;

export const CAREER_CHAT_PANEL_MIN_WIDTH_PCT = 34;
export const CAREER_CHAT_PANEL_MAX_WIDTH_PCT = 62;
export const CAREER_CHAT_PANEL_DEFAULT_WIDTH_PCT = 52;

const clampChatPanelWidthPct = (value: number) =>
  Math.min(
    CAREER_CHAT_PANEL_MAX_WIDTH_PCT,
    Math.max(CAREER_CHAT_PANEL_MIN_WIDTH_PCT, value)
  );

export const normalizeCareerChatPanelWidthPct = (value: unknown) => {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return CAREER_CHAT_PANEL_DEFAULT_WIDTH_PCT;
  return Math.round(clampChatPanelWidthPct(numeric) * 100) / 100;
};

type CareerWorkspaceUiStoreState = {
  lastMyOpportunitiesTab: "saved" | "applied" | "hidden" | "archived";
  setLastMyOpportunitiesTab: (
    tab: "saved" | "applied" | "hidden" | "archived"
  ) => void;
  conversationVersion: CareerConversationVersion;
  setConversationVersion: (version: CareerConversationVersion) => void;
  recommendationPace: CareerRecommendationPace;
  setRecommendationPace: (pace: CareerRecommendationPace) => void;
  /** Dev controls: the Decisions model that scores searches; null keeps the configured one. */
  decisionsModel: CareerDecisionsModel | null;
  setDecisionsModel: (model: CareerDecisionsModel | null) => void;
  chatPanelWidthPct: number;
  desktopSidebarCollapsed: boolean;
  devControlsHidden: boolean;
  setDevControlsHidden: (hidden: boolean) => void;
  /** Dev only: keep the mobile "Harper replied" notice on every non-chat page. */
  replyNoticePreview: boolean;
  setReplyNoticePreview: (on: boolean) => void;
  /** Their first search after signup is still on its way (from /api/talent/opportunity-runs/latest). */
  firstSearchInProgress: boolean;
  setFirstSearchInProgress: (inProgress: boolean) => void;
  /** Dev only: show the first search as in progress. */
  firstSearchPreview: boolean;
  setFirstSearchPreview: (on: boolean) => void;
  /** Dev only: A is the current Floating Sky; B is the Dots-based structure and tokens. */
  designTheme: CareerDesignTheme;
  setDesignTheme: (theme: CareerDesignTheme) => void;
  /** Dev only: theme B's avatar (chat head, Harper's panel) is the ball instead of the flat face. */
  ballAvatar: boolean;
  setBallAvatar: (on: boolean) => void;
  /** The share of the chat-and-panel width the person dragged theme B's panel to; null keeps the default. */
  dotsPanelRatio: number | null;
  setDotsPanelRatio: (ratio: number | null) => void;
  /** Widths the person dragged theme A's right panel to, one per size; null keeps that size's default. */
  panelWidths: CareerPanelWidths;
  setPanelWidth: (size: CareerPanelSize, width: number | null) => void;
  companyJobsOpportunity: CareerHistoryOpportunity | null;
  companyJobsOnOpenChat: (() => void) | null;
  setCompanyJobsOpportunity: (
    item: CareerHistoryOpportunity | null,
    onOpenChat?: () => void
  ) => void;
  desktopRoleActionOpportunity: CareerHistoryOpportunity | null;
  desktopRoleActionScope: "role" | "company";
  setChatPanelWidthPct: (value: number) => void;
  setDesktopSidebarCollapsed: (collapsed: boolean) => void;
  setDesktopRoleActionOpportunity: (
    opportunity: CareerHistoryOpportunity | null,
    scope?: "role" | "company"
  ) => void;
};

export const useCareerWorkspaceUiStore = create<CareerWorkspaceUiStoreState>()(
  persist(
    (set) => ({
      lastMyOpportunitiesTab: "saved",
      setLastMyOpportunitiesTab: (lastMyOpportunitiesTab) =>
        set({ lastMyOpportunitiesTab }),
      conversationVersion: "professional",
      setConversationVersion: (conversationVersion) => set({ conversationVersion }),
      recommendationPace: DEFAULT_CAREER_RECOMMENDATION_PACE,
      setRecommendationPace: (recommendationPace) => set({ recommendationPace }),
      decisionsModel: null,
      setDecisionsModel: (decisionsModel) => set({ decisionsModel }),
      chatPanelWidthPct: CAREER_CHAT_PANEL_DEFAULT_WIDTH_PCT,
      desktopSidebarCollapsed: false,
      devControlsHidden: false,
      setDevControlsHidden: (devControlsHidden) => set({ devControlsHidden }),
      replyNoticePreview: false,
      setReplyNoticePreview: (replyNoticePreview) => set({ replyNoticePreview }),
      firstSearchInProgress: false,
      setFirstSearchInProgress: (firstSearchInProgress) => set({ firstSearchInProgress }),
      firstSearchPreview: false,
      setFirstSearchPreview: (firstSearchPreview) => set({ firstSearchPreview }),
      designTheme: "current",
      setDesignTheme: (designTheme) => set({ designTheme }),
      ballAvatar: false,
      setBallAvatar: (ballAvatar) => set({ ballAvatar }),
      dotsPanelRatio: null,
      setDotsPanelRatio: (dotsPanelRatio) => set({ dotsPanelRatio }),
      panelWidths: { small: null, large: null },
      setPanelWidth: (size, width) =>
        set((state) => ({ panelWidths: { ...state.panelWidths, [size]: width } })),
      companyJobsOpportunity: null,
      companyJobsOnOpenChat: null,
      setCompanyJobsOpportunity: (item, onOpenChat) =>
        set({
          companyJobsOpportunity: item,
          companyJobsOnOpenChat: item ? (onOpenChat ?? null) : null,
        }),
      desktopRoleActionOpportunity: null,
      desktopRoleActionScope: "role",
      setChatPanelWidthPct: (value) =>
        set({ chatPanelWidthPct: normalizeCareerChatPanelWidthPct(value) }),
      setDesktopSidebarCollapsed: (collapsed) =>
        set({ desktopSidebarCollapsed: collapsed }),
      setDesktopRoleActionOpportunity: (opportunity, scope = "role") =>
        set({
          desktopRoleActionOpportunity: opportunity,
          desktopRoleActionScope: scope,
        }),
    }),
    {
      name: "career-workspace-ui",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        lastMyOpportunitiesTab: state.lastMyOpportunitiesTab,
        conversationVersion: state.conversationVersion,
        recommendationPace: state.recommendationPace,
        decisionsModel: state.decisionsModel,
        chatPanelWidthPct: state.chatPanelWidthPct,
        desktopSidebarCollapsed: state.desktopSidebarCollapsed,
        devControlsHidden: state.devControlsHidden,
        replyNoticePreview: state.replyNoticePreview,
        firstSearchPreview: state.firstSearchPreview,
        designTheme: state.designTheme,
        ballAvatar: state.ballAvatar,
        dotsPanelRatio: state.dotsPanelRatio,
        panelWidths: state.panelWidths,
      }),
      merge: (persistedState, currentState) => {
        const state =
          persistedState as Partial<CareerWorkspaceUiStoreState> | null;

        return {
          ...currentState,
          conversationVersion: state?.conversationVersion === "friendly" ? "friendly" : "professional",
          recommendationPace: isCareerRecommendationPace(state?.recommendationPace)
            ? state.recommendationPace : DEFAULT_CAREER_RECOMMENDATION_PACE,
          decisionsModel: (CAREER_DECISIONS_MODELS as readonly string[]).includes(String(state?.decisionsModel))
            ? state!.decisionsModel! : null,
          lastMyOpportunitiesTab:
            state?.lastMyOpportunitiesTab === "applied" ||
            state?.lastMyOpportunitiesTab === "hidden" ||
            state?.lastMyOpportunitiesTab === "archived"
              ? state.lastMyOpportunitiesTab
              : "saved",
          chatPanelWidthPct: normalizeCareerChatPanelWidthPct(
            state?.chatPanelWidthPct
          ),
          desktopSidebarCollapsed: state?.desktopSidebarCollapsed === true,
          devControlsHidden: state?.devControlsHidden === true,
          replyNoticePreview: state?.replyNoticePreview === true,
          firstSearchPreview: state?.firstSearchPreview === true,
          designTheme: state?.designTheme === "dots" ? "dots" : "current",
          ballAvatar: state?.ballAvatar === true,
          dotsPanelRatio: readPanelRatio(state?.dotsPanelRatio),
          panelWidths: {
            small: readPanelWidth(state?.panelWidths?.small),
            large: readPanelWidth(state?.panelWidths?.large),
          },
        };
      },
    }
  )
);
