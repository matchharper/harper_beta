"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { FluentEmoji } from "@lobehub/fluent-emoji";
import { Check, ChevronRight, EyeOff } from "lucide-react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { MuteButton } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { useCareerExplore } from "@/hooks/career/useCareerExplore";
import { useCareerCalendar } from "@/hooks/career/useCareerCalendar";
import { useGmailIntegration } from "@/hooks/career/useGmailIntegration";
import { EXPLORE_PINNED_CARD_ID, exploreHomeCards, type ExploreShownCard } from "@/lib/career/explore/home";
import type { ExploreCategory, ExploreSurface } from "@/lib/career/explore/types";
import { cn } from "@/lib/utils";
import { openGoogleAuthorization } from "@/lib/harperApp";
import { useCareerT } from "@/i18n/useCareerT";
import { CareerAnimatedRegion } from "../CareerAnimatedRegion";
import {
  useCareerConversationId,
  useOptionalCareerChatActions,
  useOptionalCareerChatActivityContext,
  useOptionalCareerChatSession,
} from "../CareerChatPanelContext";
import { useOptionalCareerSidebarContext } from "../CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import { gmailCardUnavailable } from "../chat/GmailIntegrationAction";
import { ExploreAiImportModal } from "./ExploreAiImportModal";

/**
 * 둘러보기: work a person can hand Harper, from `career_explore_cards`. The home shows the day's three; 전체 보기 lists
 * every card by category. 시작하기 sends a message card's request as the person's words, opens the composer on a reply
 * card (the way a 팔로업 reply does) so the person answers it, or opens the screen a screen card names (the 다른 AI 정보
 * 옮기기 screen sends what the person pastes there; 기회 더 찾아줘 sends the same request as the button that was above the
 * chat input). Every message carries the card, so Harper reads what it promised.
 * Seeing 둘러보기, opening, starting and hiding are logged per person.
 */

/** A card's 3D emoji from the Fluent Emoji library; the native emoji shows if the image does not load. */
export function ExploreIcon({ emoji, size }: { emoji: string | null; size: number }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      {emoji ? <FluentEmoji emoji={emoji} size={size} type="3d" /> : null}
    </span>
  );
}

/** A card this person already handed Harper, marked on its icon with the done check a finished plan step has. */
function ExploreCardIcon({ emoji, size, started }: { emoji: string | null; size: number; started: boolean }) {
  const t = useCareerT();
  return (
    <span className="relative shrink-0">
      <ExploreIcon emoji={emoji} size={size} />
      {started && (
        <span
          role="img"
          aria-label={t("career.explore.started", "시작했어요")}
          className="absolute -bottom-1 -right-1 flex size-4 items-center justify-center rounded-full bg-action text-white"
        >
          <Check aria-hidden className="size-3" strokeWidth={3} />
        </span>
      )}
    </span>
  );
}

export function useExploreActions(onOpenChat: () => void) {
  // Not the whole chat context, which changes with every streamed word.
  const session = useOptionalCareerChatSession();
  const conversationId = useCareerConversationId();
  const inputMode = useOptionalCareerChatActivityContext()?.inputMode;
  const actions = useOptionalCareerChatActions();
  const requestMoreOpportunities = useOptionalCareerSidebarContext()?.onRequestMoreOpenPositions;
  const navigation = useCareerWorkspaceNavigation();
  const router = useRouter();
  const t = useCareerT();
  const userId = session?.user?.id ?? null;
  const explore = useCareerExplore(userId);
  const gmail = useGmailIntegration(userId);
  const calendar = useCareerCalendar(userId ?? "");
  const [error, setError] = useState<{ cardId: string; message: string } | null>(null);
  const [importing, setImporting] = useState<{ card: ExploreShownCard; surface: ExploreSurface } | null>(null);
  const ready = Boolean(session?.user && conversationId && !session.sessionPending && !session.profilePending && inputMode !== "call");

  /** A screen card is shown only when its screen can open here. */
  const available = (card: ExploreShownCard) => {
    if (card.action !== "screen") return true;
    if (card.screen === "call") return Boolean(actions?.onStartCallMode);
    if (card.screen === "gmail")
      return gmail.status !== "active" && !gmailCardUnavailable({ connected: false, status: gmail.status, canConnectMailbox: gmail.canConnectMailbox, signedIn: Boolean(session?.user) });
    if (card.screen === "calendar") return calendar.status.data?.status !== "active";
    // The button it replaces showed only after onboarding.
    if (card.screen === "more_opportunities") return Boolean(requestMoreOpportunities && session?.isOnboardingDone);
    return card.screen === "evaluated" || card.screen === "ai_import";
  };

  /** Cards that send a message wait for the chat; 기회 더 찾아줘 sends one too. */
  const needsChat = (card: ExploreShownCard) => card.action !== "screen" || card.screen === "more_opportunities";

  const start = (card: ExploreShownCard, surface: ExploreSurface) => {
    setError(null);
    // The import screen counts as started once its answer is sent.
    if (card.screen === "ai_import") return setImporting({ card, surface });
    explore.logEvent(card.id, "start", surface);
    if (card.action === "screen") {
      if (card.screen === "call") void actions?.onStartCallMode?.({ conversationStarterId: "match_quality" });
      else if (card.screen === "gmail")
        void gmail.connect({ capability: "read", conversationId, source: "explore" })
          .catch(() => setError({ cardId: card.id, message: t("career.explore.gmail_failed", "Gmail 연결을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.") }));
      else if (card.screen === "calendar")
        // Google returns to the profile's 링크·연결 section, where the existing calendar row saves the connection.
        void calendar.connect.mutateAsync()
          .then(result => { if (result.status === "redirect") openGoogleAuthorization(result.authorizeUrl); })
          .catch(() => setError({ cardId: card.id, message: t("career.explore.calendar_failed", "캘린더 연결을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.") }));
      else if (card.screen === "evaluated") void router.push("/career/history?reviewed=roles");
      else if (card.screen === "more_opportunities") {
        onOpenChat();
        void requestMoreOpportunities?.({ exploreCard: { id: card.id, surface, title: card.title } });
      }
      return;
    }
    if (card.action === "reply") {
      if (!navigation) return onOpenChat();
      navigation.openChatAction({ description: card.description, id: card.id, kind: "explore_card", surface, title: card.title });
      return;
    }
    onOpenChat();
    void actions?.onSendChatMessage({
      channel: "chat",
      text: card.request || card.title,
      exploreCard: { id: card.id, surface, title: card.title },
    });
  };

  /** 제출하기 on the import screen: the pasted answer goes to Harper as the person's message, with the card. */
  const submitImport = (answer: string) => {
    if (!importing) return;
    const { card, surface } = importing;
    setImporting(null);
    explore.logEvent(card.id, "start", surface);
    onOpenChat();
    void actions?.onSendChatMessage({ channel: "chat", text: answer, exploreCard: { id: card.id, surface, title: card.title } });
  };

  return { ...explore, available, needsChat, start, ready, error, importing, closeImport: () => setImporting(null), submitImport };
}

type ExploreActions = ReturnType<typeof useExploreActions>;

/**
 * A ref for the element that shows 둘러보기: once its top 160px (the title and the first card) is on screen, the day's
 * view for this surface is recorded (the denominator of the 둘러보기 rows on /ops/update-metrics). The home passes its
 * cards, so a card that replaces a hidden or started one is recorded as shown too.
 */
export function useExploreViewRef(
  logView: (surface: ExploreSurface, cards?: string[]) => void,
  surface: ExploreSurface,
  cards?: string[],
) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const shown = cards?.join(",");
  useEffect(() => {
    if (!node) return;
    const ids = shown?.split(",");
    if (typeof IntersectionObserver === "undefined") return logView(surface, ids);
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      logView(surface, ids);
      observer.disconnect();
    }, { rootMargin: "0px 0px -160px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [logView, node, shown, surface]);
  return setNode;
}

function ExploreSteps({ steps }: { steps: string[] }) {
  const t = useCareerT();
  if (!steps.length) return null;
  return (
    <>
      <p className="text-[14px] font-semibold text-neutral-primary">{t("career.explore.steps_title", "이렇게 할게요")}</p>
      <ol className="mt-3 space-y-2.5">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-3 text-[14px] leading-[1.5] text-neutral-primary">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-neutral-1000-a05 text-[12px] font-semibold">
              {index + 1}
            </span>
            <span className="pt-0.5">{step}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

function ExploreRow({
  card,
  category,
  expanded,
  actions,
  surface,
  onToggle,
}: {
  card: ExploreShownCard;
  category: ExploreCategory | null;
  expanded: boolean;
  actions: ExploreActions;
  surface: ExploreSurface;
  onToggle: () => void;
}) {
  const reduced = useReducedMotion();
  const t = useCareerT();
  const meta = category?.label ?? null;
  // The pinned card is pressed again and again, so it never shows as done.
  const started = card.id !== EXPLORE_PINNED_CARD_ID && (actions.state?.started.includes(card.id) ?? false);
  // A changed list uses the Slide Blur Swap (Design.md): the old card slides right and blurs out, the new one comes in from the left.
  return (
    <motion.li
      layout={reduced ? false : "position"}
      initial={reduced ? { opacity: 0 } : { opacity: 0, x: -6, filter: "blur(3px)" }}
      animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, x: 6, filter: "blur(3px)" }}
      transition={{ duration: reduced ? 0 : 0.5, ease: "easeInOut" }}
      className="border-b border-neutral-1000-a05 last:border-b-0"
    >
      {/* The whole row opens the card: the title button opens it by its click reaching this row. A press that starts on
          a button and ends beside it (Career buttons move 1px while pressed) still reaches it. 시작 starts the card
          itself, without opening it, on a phone as on a desktop. */}
      <div className="cursor-pointer py-4" onClick={onToggle}>
        <button type="button" aria-expanded={expanded} className="flex w-full items-start gap-3 text-left">
          <ExploreCardIcon emoji={card.icon} size={28} started={started} />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold leading-[21px] text-neutral-primary">{card.title}</span>
            <span className={cn("mt-1 block text-[14px] leading-[21px] text-neutral-muted", !expanded && "line-clamp-3")}>
              {card.description}
            </span>
          </span>
        </button>
        {(meta || !expanded) && (
          <div className="mt-2 flex items-center justify-between gap-3 ps-10">
            <span className="min-w-0 text-[13px] text-neutral-soft">{meta}</span>
            {!expanded && (
              <MuteButton
                variant="dark"
                size="sm"
                className="shrink-0"
                disabled={actions.needsChat(card) && !actions.ready}
                onClick={event => {
                  event.stopPropagation();
                  actions.start(card, surface);
                }}
              >
                {t("career.explore.open", "시작")}
              </MuteButton>
            )}
          </div>
        )}
        {!expanded && actions.error?.cardId === card.id && (
          <p className="mt-2 ps-10 text-[13px] text-feedback-danger">{actions.error.message}</p>
        )}
      </div>
      <CareerAnimatedRegion open={expanded}>
        <div className="pb-5 ps-10">
          <ExploreSteps steps={card.steps} />
          <div className="mt-5 flex items-center gap-2">
            {card.id !== EXPLORE_PINNED_CARD_ID && (
              <MuteButton variant="neutral" onClick={() => actions.logEvent(card.id, "hide", surface)}>
                <EyeOff aria-hidden className="size-4" />
                {t("career.explore.hide", "숨기기")}
              </MuteButton>
            )}
            <MuteButton
              variant="dark"
              disabled={actions.needsChat(card) && !actions.ready}
              onClick={() => actions.start(card, surface)}
            >
              {t("career.explore.start", "시작하기")}
            </MuteButton>
          </div>
          {actions.error?.cardId === card.id && <p className="mt-2 text-[13px] text-feedback-danger">{actions.error.message}</p>}
        </div>
      </CareerAnimatedRegion>
    </motion.li>
  );
}

/** On a phone a card opens in a bottom sheet with the same steps and buttons. */
function ExploreSheet({
  card,
  actions,
  surface,
  onClose,
}: {
  card: ExploreShownCard | null;
  actions: ExploreActions;
  surface: ExploreSurface;
  onClose: () => void;
}) {
  const t = useCareerT();
  return (
    <TalentCareerModal
      open={card !== null}
      onClose={onClose}
      mobileBottomSheet
      showCloseButton={false}
      bodyClassName="px-6 pt-3"
      footerClassName="px-6 pb-6"
      ariaLabel={card?.title}
      footer={
        card ? (
          <div className="flex items-center gap-3">
            {card.id !== EXPLORE_PINNED_CARD_ID && (
              <MuteButton
                aria-label={t("career.explore.hide", "숨기기")}
                variant="neutral"
                size="lg"
                className="shrink-0"
                onClick={() => {
                  actions.logEvent(card.id, "hide", surface);
                  onClose();
                }}
              >
                <EyeOff aria-hidden className="size-5" />
              </MuteButton>
            )}
            <MuteButton
              variant="dark"
              size="lg"
              className="flex-1"
              disabled={actions.needsChat(card) && !actions.ready}
              onClick={() => {
                actions.start(card, surface);
                if (card.screen !== "gmail" && card.screen !== "calendar") onClose();
              }}
            >
              {t("career.explore.start", "시작하기")}
            </MuteButton>
          </div>
        ) : null
      }
    >
      {card ? (
        <div className="pb-2">
          <div className="flex items-center gap-3">
            <ExploreCardIcon emoji={card.icon} size={32} started={card.id !== EXPLORE_PINNED_CARD_ID && (actions.state?.started.includes(card.id) ?? false)} />
            <p className="text-[17px] font-semibold leading-snug">{card.title}</p>
          </div>
          <p className="mt-3 text-[14px] leading-[1.55] text-neutral-muted">{card.description}</p>
          {card.steps.length > 0 && <div className="my-5 h-px bg-neutral-1000-a05" />}
          <ExploreSteps steps={card.steps} />
          {actions.error?.cardId === card.id && <p className="mt-3 text-[13px] text-feedback-danger">{actions.error.message}</p>}
        </div>
      ) : null}
    </TalentCareerModal>
  );
}

/** Rows that open one at a time (desktop) or in a sheet (phone). The order of `cards` is the order shown. */
export function ExploreList({
  cards,
  categories,
  showCategory,
  actions,
  surface,
}: {
  cards: ExploreShownCard[];
  categories: ExploreCategory[];
  showCategory: boolean;
  actions: ExploreActions;
  surface: ExploreSurface;
}) {
  const mobile = useIsMobile();
  const [openId, setOpenId] = useState<string | null>(null);
  const byId = new Map(categories.map(category => [category.id, category]));
  const toggle = (card: ExploreShownCard) => {
    if (openId === card.id) return setOpenId(null);
    setOpenId(card.id);
    actions.logEvent(card.id, "open", surface);
  };
  return (
    <>
      <ul className="relative">
        <AnimatePresence initial={false} mode="popLayout">
          {cards.map(card => (
            <ExploreRow
              key={card.id}
              card={card}
              category={showCategory && card.categoryId ? byId.get(card.categoryId) ?? null : null}
              expanded={!mobile && openId === card.id}
              actions={actions}
              surface={surface}
              onToggle={() => toggle(card)}
            />
          ))}
        </AnimatePresence>
      </ul>
      {mobile && (
        <ExploreSheet
          card={cards.find(card => card.id === openId) ?? null}
          actions={actions}
          surface={surface}
          onClose={() => setOpenId(null)}
        />
      )}
      <ExploreAiImportModal open={actions.importing !== null} ready={actions.ready} onClose={actions.closeImport} onSubmit={actions.submitImport} />
    </>
  );
}

/** The home's 둘러보기: today's three, under 지원 현황. */
export function CareerExploreSection({ onOpenChat }: { onOpenChat: () => void }) {
  const actions = useExploreActions(onOpenChat);
  const navigation = useCareerWorkspaceNavigation();
  const t = useCareerT();
  const cards = actions.state ? exploreHomeCards({
    ...actions.state,
    cards: actions.state.cards.filter(card => actions.available(card)),
  }) : [];
  const viewRef = useExploreViewRef(actions.logView, "home", cards.map(card => card.id));
  if (!actions.state) return null;
  if (!cards.length) return null;
  return (
    <section ref={viewRef} className="mt-8" aria-labelledby="career-explore-title">
      <header className="career-followups-header flex items-end justify-between gap-3">
        <h1 id="career-explore-title">{t("career.explore.title", "둘러보기")}</h1>
        {navigation && (
          <button
            type="button"
            onClick={() => navigation.navigate("explore")}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-sm text-[14px] text-dots-link transition-colors hover:text-dots-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dots-focus"
          >
            {t("career.explore.see_all", "전체 보기")}
            <ChevronRight aria-hidden className="size-4" />
          </button>
        )}
      </header>
      <ExploreList cards={cards} categories={actions.state.categories} showCategory actions={actions} surface="home" />
    </section>
  );
}
