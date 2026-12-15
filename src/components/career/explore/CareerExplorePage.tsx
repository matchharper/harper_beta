"use client";

import { useState } from "react";
import { TabBoxes } from "@/components/ui/tab-boxes";
import { exploreRecommendedCards } from "@/lib/career/explore/home";
import { useCareerT } from "@/i18n/useCareerT";
import { ExploreIcon, ExploreList, useExploreActions, useExploreViewRef } from "./CareerExploreSection";

const RECOMMENDED = "recommended";

/**
 * 전체 보기: every 둘러보기 card. 추천 comes first in this person's order (today's pick, then the 추천 cards); each
 * category lists its cards in the table's order, without the category under each card.
 */
export function CareerExplorePage({ onOpenChat }: { onOpenChat: () => void }) {
  const actions = useExploreActions(onOpenChat);
  const t = useCareerT();
  const [tab, setTab] = useState<string>(RECOMMENDED);
  const viewRef = useExploreViewRef(actions.logView, "all");
  const state = actions.state;
  if (!state) return null;
  const hidden = new Set(state.hidden);
  const cards = state.cards.filter(card => actions.available(card));
  const shown = tab === RECOMMENDED
    ? exploreRecommendedCards({ ...state, cards })
    : cards.filter(card => card.categoryId === tab && !hidden.has(card.id));
  const items = [
    { value: RECOMMENDED, label: <span className="flex items-center gap-1.5"><ExploreIcon emoji="⭐" size={18} />{t("career.explore.recommended", "추천")}</span> },
    ...state.categories
      .filter(category => cards.some(card => card.categoryId === category.id && !hidden.has(card.id)))
      .map(category => ({
        value: category.id,
        label: <span className="flex items-center gap-1.5"><ExploreIcon emoji={category.icon} size={18} />{category.label}</span>,
      })),
  ];
  return (
    <div ref={viewRef} className="pb-10">
      {/* Theme B keeps the categories under the panel bar while the cards scroll. */}
      <div className="career-explore-tabs">
        <TabBoxes aria-label={t("career.explore.categories", "둘러보기 분류")} items={items} activeValue={tab} onValueChange={setTab} animateSelection className="-mx-1 px-1 pb-1" />
      </div>
      <div className="mt-3">
        <ExploreList
          key={tab}
          cards={shown}
          categories={state.categories}
          showCategory={tab === RECOMMENDED}
          actions={actions}
          surface="all"
        />
      </div>
    </div>
  );
}
