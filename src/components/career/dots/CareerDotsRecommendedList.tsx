import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { HarperFace } from "@/components/career/face/HarperFace";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages, type Locale } from "@/i18n/useMessage";
import { cn, formatRelativeTime } from "@/lib/utils";
import { useCareerChatActions } from "../CareerChatPanelContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import type { CareerHistoryOpportunity } from "../types";
import CareerDotsOpportunityCard, {
  type CareerDotsOpportunityActions,
} from "./CareerDotsOpportunityCard";
import { inAnswerOrder } from "./answerOrder";
import { DotsListItem } from "./opportunities/DotsListItem";
import { DotsButton } from "./CareerDotsControls";
import { dotsText } from "./DotsText";
import {
  DOTS_LIST,
  DOTS_RECOMMENDED_PAGE,
  DOTS_RECOMMENDED_UNHUNG,
  DotsEmpty,
  DotsLoadMore,
} from "./opportunities/DotsFeed";

type Props = CareerDotsOpportunityActions & {
  hasMore?: boolean;
  items: readonly CareerHistoryOpportunity[];
  /** When Harper's last search for this person finished (the latest opportunity run). */
  lastSearchAt?: string | null;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  pendingOpportunityIds?: ReadonlySet<string>;
  /** Harper is searching right now. */
  searching?: boolean;
  /** Onboarding is not finished: Harper has not started looking. */
  notStarted?: boolean;
  totalCount?: number;
  /** Other people's requests that stand among the recommendations (connections/ConnectionCategories.tsx). */
  others?: readonly { key: string; at: string; first: boolean; node: ReactNode }[];
  /** What the page says when it has nothing, in place of CareerDotsRecommendedEmpty. */
  empty?: ReactNode;
};

const NONE: NonNullable<Props["others"]> = [];

const isInternalItem = (item: CareerHistoryOpportunity) =>
  Boolean(item.isInternal || item.sourceType === "internal");

const dayStart = (time: number) => {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

/** The day a recommendation came, as a phone's list names it between items: 오늘, 어제, a weekday this week, a date. */
function dayHeading(time: number, locale: Locale) {
  const language = locale === "ko" ? "ko" : "en";
  const days = Math.round((dayStart(Date.now()) - dayStart(time)) / 86_400_000);
  const date = new Date(time);
  const words =
    days <= 1
      ? new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(-Math.max(days, 0), "day")
      : days < 7
        ? new Intl.DateTimeFormat(language, { weekday: "long" }).format(date)
        : new Intl.DateTimeFormat(language, {
            month: "long",
            day: "numeric",
            ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const }),
          }).format(date);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A phone's list: the name of the group that starts here, outside the items. */
const GROUP_HEADING = dotsText("overline", "pt-6 pb-0.5 first:pt-1");

/**
 * 새 추천: every recommendation still waiting for an answer, in one list like muse.ai's feed. Companies
 * waiting on an answer come first, then Harper's picks from the newest; when each came is on the item itself, so
 * older ones are not put away under a fold. On a phone the items drop their time and the list names the day between
 * them instead (the companies waiting on an answer under one name of their own). While Harper is searching, one line
 * above the list says so.
 */
export default function CareerDotsRecommendedList({
  hasMore = false,
  items,
  lastSearchAt,
  loadingMore = false,
  onLoadMore,
  pendingOpportunityIds,
  searching = false,
  notStarted = false,
  totalCount,
  others = NONE,
  empty,
  ...actions
}: Props) {
  const t = useCareerT();
  const { locale } = useMessages();
  const phone = useIsMobile();
  const sorted = useMemo(() => inAnswerOrder(items, isInternalItem), [items]);
  const rows: ReactNode[] = [];
  let group: string | null = null;
  /** On a phone, the heading of the group an item starts. */
  const startGroup = (at: string, internal: boolean) => {
    if (!phone) return;
    const time = Date.parse(at);
    const key = internal ? "internal" : String(dayStart(time));
    if (key === group) return;
    group = key;
    rows.push(
      <li key={`day:${key}`} className={GROUP_HEADING} role="presentation">
        {internal
          ? t("career.history.new_opportunity_list.internal_connection_label", "Harper 연결")
          : dayHeading(time, locale)}
      </li>
    );
  };
  const pushOther = (other: (typeof others)[number]) => {
    if (!other.first) startGroup(other.at, false);
    rows.push(
      <DotsListItem key={other.key} enter="rise" index={rows.length}>
        {other.node}
      </DotsListItem>
    );
  };
  const [first, among] = [others.filter((other) => other.first), others.filter((other) => !other.first)];
  first.forEach(pushOther);
  // The rest stand by when they came. One older than everything read so far waits for the page it belongs to.
  const waiting = among.sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  sorted.forEach((item, index) => {
    const internal = isInternalItem(item);
    while (!internal && waiting.length && Date.parse(waiting[0].at) > Date.parse(item.recommendedAt)) pushOther(waiting.shift()!);
    startGroup(item.recommendedAt, internal);
    rows.push(
      <DotsListItem key={item.id} enter="rise" index={index} opportunityId={item.id}>
        <CareerDotsOpportunityCard
          item={item}
          pending={Boolean(pendingOpportunityIds?.has(item.id))}
          phone={phone}
          {...actions}
        />
      </DotsListItem>
    );
  });
  if (!hasMore) waiting.forEach(pushOther);

  if (!items.length && !others.length && !(totalCount ?? 0)) {
    return empty ?? (
      <CareerDotsRecommendedEmpty
        lastSearchAt={lastSearchAt}
        notStarted={notStarted}
        searching={searching}
      />
    );
  }

  return (
    <div className={DOTS_RECOMMENDED_PAGE}>
      {searching ? (
        <p
          className={dotsText("description", cn("mb-2 flex items-center gap-2", DOTS_RECOMMENDED_UNHUNG))}
          role="status"
        >
          <HarperFace state="browsing" size={20} compact />
          {t(
            "career.dots.opportunities.searching",
            "Harper가 새 기회를 찾고 있어요."
          )}
        </p>
      ) : null}
      {/* The list stays mounted when its last item is answered, so that item still folds away. */}
      <ul className={DOTS_LIST}>
        <AnimatePresence>{rows}</AnimatePresence>
      </ul>
      {hasMore && onLoadMore ? (
        <LoadMore loading={loadingMore} onLoadMore={onLoadMore} />
      ) : null}
    </div>
  );
}

function LoadMore({
  loading,
  onLoadMore,
}: {
  loading: boolean;
  onLoadMore: () => void;
}) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || loading) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMore();
      },
      { rootMargin: "360px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loading, onLoadMore]);
  return <DotsLoadMore ref={sentinelRef} loading={loading} onLoadMore={onLoadMore} />;
}

/**
 * Nothing to answer: what Harper is doing about it, and what the person can ask for. A suggestion is sent as the
 * person's own message, so Harper picks it up like anything typed.
 */
export function CareerDotsRecommendedEmpty({
  lastSearchAt,
  notStarted,
  searching,
}: {
  lastSearchAt?: string | null;
  notStarted: boolean;
  searching: boolean;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  // The chat's actions, not the whole chat context, which changes with every streamed word.
  const { onSendChatMessage } = useCareerChatActions();
  const navigation = useCareerWorkspaceNavigation();
  const lastSearchAgo = formatRelativeTime(lastSearchAt, locale);
  const suggestions = notStarted
    ? []
    : [
        t("career.dots.opportunities.ask_more", "새 기회를 더 찾아 줘"),
        t("career.dots.opportunities.ask_change", "찾는 조건을 바꾸고 싶어"),
      ];

  const title = searching
    ? t(
        "career.dots.opportunities.empty_searching",
        "Harper가 기회를 찾고 있어요"
      )
    : notStarted
      ? t(
          "career.dots.opportunities.empty_not_started",
          "대화를 마치면 기회를 찾기 시작해요"
        )
      : t("career.dots.opportunities.empty", "지금 답할 추천이 없어요");
  const body = searching
    ? t(
        "career.dots.opportunities.empty_searching_body",
        "고른 기회는 여기에 바로 올라와요."
      )
    : notStarted
      ? t(
          "career.dots.opportunities.empty_not_started_body",
          "어떤 일을 찾는지 Harper에게 알려 주세요."
        )
      : lastSearchAgo
        ? t(
            "career.dots.opportunities.empty_last_search",
            "마지막으로 찾아본 때는 {time}이에요.",
            {
              values: { time: lastSearchAgo },
            }
          )
        : null;

  return (
    <DotsEmpty
      face={<HarperFace state={searching ? "browsing" : notStarted ? "listening" : "idle"} size={56} />}
      title={title}
      body={body}
    >
      {notStarted ? (
        <DotsButton
          variant="primary"
          onClick={() => navigation?.openChat()}
        >
          {t("career.common.career_history_panel.11oeye3", "Harper와 대화하기")}
        </DotsButton>
      ) : !searching ? (
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {suggestions.map((text) => (
            <DotsButton
              key={text}
              onClick={() => {
                void onSendChatMessage({ text });
                navigation?.openChat();
              }}
            >
              {text}
            </DotsButton>
          ))}
        </div>
      ) : null}
    </DotsEmpty>
  );
}
