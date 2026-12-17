"use client";

import { Building2, CalendarDays, ChartColumn, ClipboardPen, Scale, Users } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { MessageCircleMore } from "@/components/animate-ui/icons/hugeicons/message-circle-more";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { useCareerFeed } from "@/hooks/career/useCareerFeed";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { CareerFeedEntry, FeedKind, FeedReaction } from "@/lib/career/feed/types";
import { cn, formatRelativeTime } from "@/lib/utils";
import { useCareerChatActions } from "../CareerChatPanelContext";
import { useCareerSidebarContext } from "../CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import { DotsPillTabs } from "../dots/CareerDotsControls";
import { DotsIcon } from "../dots/DotsIcon";
import {
  DOTS_FEED_TEXT,
  DOTS_RECOMMENDED_PAGE,
  DotsEmpty,
  DotsFact,
  DotsFacts,
  DotsFeedActions,
  DotsFeedItem,
  dotsFeedAction,
} from "../dots/opportunities/DotsFeed";

type T = ReturnType<typeof useCareerT>;
type Filter = "all" | FeedKind;
const KIND_ORDER: FeedKind[] = ["meet", "apply", "company", "hiring", "market", "policy"];
const KIND_ICON = { meet: CalendarDays, apply: ClipboardPen, company: Building2, hiring: Users, market: ChartColumn, policy: Scale } as const;
/** An item counts as seen once this much of it has stayed on screen this long. */
const SEEN_AFTER_MS = 1200;
const DAY_MS = 86_400_000;

const kindLabel = (kind: FeedKind, t: T) => ({
  meet: t("career.feed.kind.meet", "행사"),
  apply: t("career.feed.kind.apply", "모집"),
  company: t("career.feed.kind.company", "회사 소식"),
  hiring: t("career.feed.kind.hiring", "대규모 채용"),
  market: t("career.feed.kind.market", "시장"),
  policy: t("career.feed.kind.policy", "제도"),
})[kind];

const reasonLabel = (reason: NonNullable<CareerFeedEntry["reason"]>, t: T) => ({
  applied: t("career.feed.reason.applied", "지원한 회사"),
  saved: t("career.feed.reason.saved", "저장한 회사"),
  followed: t("career.feed.reason.followed", "관심 회사"),
  liked: t("career.feed.reason.liked", "좋아요한 회사"),
})[reason];

const host = (url: string | null) => {
  try { return url ? new URL(url).hostname.replace(/^www\./, "") : null; } catch { return null; }
};

function whenLabel(value: string, locale: string) {
  const date = new Date(value);
  const timed = date.getHours() !== 0 || date.getMinutes() !== 0;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "ko-KR", {
    month: locale === "en" ? "short" : "long", day: "numeric", weekday: "short", ...(timed ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

/** The sign-up deadline, colored only when it is close. */
function deadlineFact(value: string, locale: string, t: T): { tone?: "critical" | "attention"; label: string } {
  const days = Math.ceil((Date.parse(value) - Date.now()) / DAY_MS);
  const day = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "ko-KR", { month: locale === "en" ? "short" : "long", day: "numeric" }).format(new Date(value));
  return {
    tone: days <= 1 ? "critical" : days <= 3 ? "attention" : undefined,
    label: days <= 0
      ? t("career.feed.deadline_today", "오늘 마감")
      : t("career.feed.deadline", "{day} 마감 · {days}일 남음", { values: { day, days } }),
  };
}

/** Calls `onSeen` once when the element has stayed mostly on screen. */
function useSeen(enabled: boolean, onSeen: () => void) {
  const ref = useRef<HTMLElement>(null);
  const seen = useRef(onSeen);
  useEffect(() => { seen.current = onSeen; });
  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element || typeof IntersectionObserver === "undefined") return;
    let timer: number | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer);
      if (!entry?.isIntersecting) return;
      timer = window.setTimeout(() => { observer.disconnect(); seen.current(); }, SEEN_AFTER_MS);
    }, { threshold: 0.6 });
    observer.observe(element);
    return () => { window.clearTimeout(timer); observer.disconnect(); };
  }, [enabled]);
  return ref;
}

/**
 * One feed item, drawn like a recommendation in theme B's 추천 (muse.ai's feed): no card around it, a mark at the
 * left, the title, one line of facts, the text, then what the person can do with it. The title opens the source in
 * a new tab; unlike a recommendation, the rest of the item is not part of that link.
 */
const FeedItem = memo(function FeedItem({ entry, onReact, onAsk }: {
  entry: CareerFeedEntry;
  onReact: (id: string, reaction: FeedReaction) => void;
  onAsk: (entry: CareerFeedEntry) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const [imageFailed, setImageFailed] = useState(false);
  const unread = entry.status === "new";
  const ref = useSeen(unread, () => onReact(entry.id, "seen"));
  const Icon = KIND_ICON[entry.kind];
  const deadline = entry.deadline ? deadlineFact(entry.deadline, locale, t) : null;
  const published = entry.kind === "meet" || entry.kind === "apply" ? null : formatRelativeTime(entry.publishedAt, locale);
  const site = entry.kind === "market" ? null : host(entry.url);
  const facts = [
    entry.startsAt ? whenLabel(entry.startsAt, locale) : null,
    entry.online ? t("career.feed.online", "온라인") : entry.location,
    entry.host ?? (entry.company && !entry.title.includes(entry.company.name) ? entry.company.name : null),
    entry.kind === "market" ? t("career.feed.market_basis", "Harper가 모은 공고 기준") : null,
    !entry.host && site ? site : null,
    published,
  ].filter((fact): fact is string => Boolean(fact));
  const mark = entry.imageUrl && !imageFailed && !entry.company ? "cover" : undefined;
  return (
    <DotsFeedItem
      ref={ref}
      data-unread={unread ? "" : undefined}
      logo={
        <span className="career-dots-opp-logo" data-size="card" aria-hidden>
          {entry.imageUrl && !imageFailed ? (
            // An event's cover fills its mark; `!`: the logo's own rule (career-dots-opportunities.css) fits an image in.
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="" loading="lazy" src={entry.imageUrl} className={mark === "cover" ? "!object-cover" : undefined} onError={() => setImageFailed(true)} />
          ) : <Icon />}
        </span>
      }
      title={entry.title}
      // The title opens another site in a new tab, so only the title is the link: nothing covers the rest of the item.
      open={entry.url ? { href: entry.url, onClick: () => onReact(entry.id, "opened") } : null}
      unread={unread ? t("career.feed.unread", "아직 안 본 소식") : null}
      time={kindLabel(entry.kind, t)}
    >
      {facts.length || deadline || entry.reason ? (
        <DotsFacts>
          {entry.reason ? <DotsFact tone="harper">{reasonLabel(entry.reason, t)}</DotsFact> : null}
          {deadline ? <DotsFact tone={deadline.tone}>{deadline.label}</DotsFact> : null}
          {facts.map((fact, index) => <DotsFact key={`${index}:${fact}`}>{fact}</DotsFact>)}
        </DotsFacts>
      ) : null}
      {entry.body ? <div className={DOTS_FEED_TEXT}><p className="line-clamp-4 @max-[440px]:line-clamp-3">{entry.body}</p></div> : null}
      <DotsFeedActions>
        <BareButton type="button" className={dotsFeedAction()} onClick={() => onAsk(entry)}>
          <DotsIcon icon={MessageCircleMore} variant="control" />
          {t("career.feed.ask", "Harper에게 묻기")}
        </BareButton>
        <BareButton type="button" className={dotsFeedAction()} onClick={() => onReact(entry.id, "dismissed")}>
          <DotsIcon icon={Cancel01} variant="control" />
          {t("career.feed.dismiss", "그만 보기")}
        </BareButton>
      </DotsFeedActions>
    </DotsFeedItem>
  );
});

/**
 * The feed: things worth knowing for the person's career that are not a posting to apply to. What was chosen
 * before shows at once; today's choice is made when the page opens and joins on top (useCareerFeed).
 */
export function CareerFeedPage() {
  const t = useCareerT();
  const { user } = useCareerSidebarContext();
  // The chat's actions, not the whole chat context, which changes with every streamed word.
  const { onSendChatMessage } = useCareerChatActions();
  const navigation = useCareerWorkspaceNavigation();
  const feed = useCareerFeed(user?.id ?? null);
  const [filter, setFilter] = useState<Filter>("all");
  const kinds = useMemo(() => KIND_ORDER.filter(kind => feed.items.some(item => item.kind === kind)), [feed.items]);
  const shown = filter === "all" ? feed.items : feed.items.filter(item => item.kind === filter);
  const ask = (entry: CareerFeedEntry) => {
    feed.react(entry.id, "opened");
    void onSendChatMessage({
      text: `${t("career.feed.ask_message", "피드에서 본 이 소식을 더 알려줘: {title}", { values: { title: entry.title } })}${entry.url ? `\n${entry.url}` : ""}`,
    });
    navigation?.openChat();
  };
  if (feed.loading) return <div className={cn(DOTS_RECOMMENDED_PAGE, "grid gap-3")} aria-busy="true" />;
  if (!feed.items.length) {
    return (
      <DotsEmpty
        face={<HarperFace state={feed.choosing ? "browsing" : "idle"} size={56} />}
        title={feed.choosing
          ? t("career.feed.empty_choosing", "오늘 볼 만한 소식을 고르고 있어요")
          : t("career.feed.empty", "아직 올라온 소식이 없어요")}
        body={t("career.feed.empty_body", "행사, 마감이 있는 모집, 관심 회사의 움직임, 내 분야의 숫자를 골라 여기에 올려 둬요.")}
      />
    );
  }
  return (
    <div className={DOTS_RECOMMENDED_PAGE}>
      {kinds.length > 1 ? (
        <div
          className={cn(
            "pt-1 pb-2",
            // In the panel (md and up) the kinds stay under its bar while the list scrolls, like 둘러보기's categories
            // (career-dots.css): the scroller's top padding is taken back, and the band reaches over the scroller's
            // 28px sides in the page's own colour, so nothing shows behind the tabs.
            "md:sticky md:top-[calc(-1*var(--career-dots-scroll-top,0px))] md:z-2 md:-mx-7 md:bg-dots-page md:px-7 md:pt-2 md:pb-1"
          )}
        >
          <DotsPillTabs
            label={t("career.feed.kinds", "소식 종류")}
            value={filter}
            onChange={setFilter}
            items={[{ value: "all" as Filter, label: t("career.feed.kind.all", "전체") }, ...kinds.map(kind => ({ value: kind as Filter, label: kindLabel(kind, t) }))]}
          />
        </div>
      ) : null}
      {shown.map(entry => <FeedItem key={entry.id} entry={entry} onReact={feed.react} onAsk={ask} />)}
    </div>
  );
}
