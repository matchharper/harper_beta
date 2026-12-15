import { Loader2 } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useRef } from "react";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatRelativeTime } from "@/lib/utils";
import { useCareerChatPanelContext } from "../CareerChatPanelContext";
import { useCareerProfileContext } from "../CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import type { CareerHistoryOpportunity } from "../types";
import CareerDotsOpportunityCard, {
  type CareerDotsOpportunityActions,
} from "./CareerDotsOpportunityCard";
import { DotsListItem } from "./opportunities/DotsListItem";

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
};

const isInternalItem = (item: CareerHistoryOpportunity) =>
  item.isInternal || item.sourceType === "internal";

/** Companies waiting on an answer first, then Harper's picks, newest first. */
const byAnswerOrder = (
  left: CareerHistoryOpportunity,
  right: CareerHistoryOpportunity
) =>
  Number(isInternalItem(right)) - Number(isInternalItem(left)) ||
  Date.parse(right.recommendedAt) - Date.parse(left.recommendedAt);

/**
 * Theme B's 새 추천: every recommendation still waiting for an answer, in one list like muse.ai's feed. Companies
 * waiting on an answer come first, then Harper's picks from the newest; when each came is on the item itself, so
 * older ones are not put away under a fold. While Harper is searching, one line above the list says so.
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
  ...actions
}: Props) {
  const t = useCareerT();
  const sorted = useMemo(() => [...items].sort(byAnswerOrder), [items]);

  if (!items.length && !(totalCount ?? 0)) {
    return (
      <CareerDotsRecommendedEmpty
        lastSearchAt={lastSearchAt}
        notStarted={notStarted}
        searching={searching}
      />
    );
  }

  return (
    <div className="career-dots-recommended">
      {searching ? (
        <p className="career-dots-opp-searching" role="status">
          <HarperFace state="browsing" size={20} compact />
          {t(
            "career.dots.opportunities.searching",
            "Harper가 새 기회를 찾고 있어요."
          )}
        </p>
      ) : null}
      {/* The list stays mounted when its last item is answered, so that item still folds away. */}
      <ul className="career-dots-opp-list">
        <AnimatePresence>
          {sorted.map((item, index) => (
            <DotsListItem
              key={item.id}
              enter="rise"
              index={index}
              opportunityId={item.id}
            >
              <CareerDotsOpportunityCard
                item={item}
                pending={Boolean(pendingOpportunityIds?.has(item.id))}
                {...actions}
              />
            </DotsListItem>
          ))}
        </AnimatePresence>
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
  const t = useCareerT();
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
  return (
    <div ref={sentinelRef} className="career-dots-load-more">
      <BareButton
        type="button"
        className="career-dots-button"
        data-variant="ghost"
        disabled={loading}
        onClick={onLoadMore}
      >
        {loading ? <Loader2 aria-hidden className="animate-spin" /> : null}
        {t("career.dots.opportunities.more", "더 보기")}
      </BareButton>
    </div>
  );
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
  const { talentPreferences } = useCareerProfileContext();
  const { onSendChatMessage } = useCareerChatPanelContext();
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
    <section className="career-dots-opp-empty">
      <HarperFace
        state={searching ? "browsing" : notStarted ? "listening" : "idle"}
        size={56}
      />
      <h2>{title}</h2>
      {body ? <p>{body}</p> : null}
      {!searching && talentPreferences?.getExternalRecommendation === false ? (
        <p>
          {t(
            "career.history.new_opportunity_list.external_recommendations_off",
            "직접 지원 기회 받기가 꺼져 있어요. Harper에게 요청하면 채용 페이지에서 지원할 수 있는 기회도 찾아드려요."
          )}
        </p>
      ) : null}
      {notStarted ? (
        <BareButton
          type="button"
          className="career-dots-button"
          data-variant="primary"
          onClick={() => navigation?.openChat()}
        >
          {t("career.common.career_history_panel.11oeye3", "Harper와 대화하기")}
        </BareButton>
      ) : !searching ? (
        <div className="career-dots-opp-suggestions">
          {suggestions.map((text) => (
            <BareButton
              key={text}
              type="button"
              className="career-dots-button"
              onClick={() => {
                void onSendChatMessage({ text });
                navigation?.openChat();
              }}
            >
              {text}
            </BareButton>
          ))}
        </div>
      ) : null}
    </section>
  );
}
