import { Archive } from "lucide-react";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { OpportunitySearchSpinner } from "../CareerInitialOpportunitySearchStatus";
import type { CareerHistoryOpportunity } from "../types";
import { DotsSegment } from "./CareerDotsControls";
import CareerDotsProgressBoard from "./CareerDotsProgressBoard";

type MineTab = "saved" | "applied" | "hidden";
type Group = "recommended" | "mine" | "all";

/**
 * Theme B's opportunity tabs.
 * - 추천: Harper's current picks, the ones still waiting for an answer (today's 새 기회).
 * - 진행 상황: what waits on the person first, then 저장 · 지원·연결 · 종료/보관 as tiles that pick the list.
 * - 전체: every posting and company Harper's searches looked at, searchable, opened as a tab
 *   instead of a page behind a button.
 */
export default function CareerDotsOpportunityTabs({
  activeTab,
  allOpen,
  counts,
  onApply,
  onOpenDetail,
  onSelectRecommended,
  onSelectMine,
  onSelectAll,
  onSelectArchived,
  searching = false,
}: {
  activeTab: "new" | MineTab | "archived";
  allOpen: boolean;
  counts?: { new?: number; saved?: number; applied: number; hidden: number };
  onApply?: (item: CareerHistoryOpportunity) => unknown;
  onOpenDetail?: (item: CareerHistoryOpportunity) => unknown;
  onSelectRecommended: () => void;
  onSelectMine: (tab: MineTab) => void;
  onSelectAll: () => void;
  onSelectArchived: () => void;
  searching?: boolean;
}) {
  const t = useCareerT();
  const title = t("career.workspace.opportunities", "기회");
  const archived = t(
    "career.history.saved_opportunity_status.archived",
    "숨긴 포지션"
  );
  const group: Group | null =
    activeTab === "archived"
      ? null
      : allOpen
        ? "all"
        : activeTab === "new"
          ? "recommended"
          : "mine";
  const mineCount =
    counts?.saved === undefined
      ? undefined
      : counts.saved + counts.applied + counts.hidden;

  return (
    <div className="career-dots-opportunity-nav">
      <header className="career-dots-opportunity-head">
        <h1 className="inline-flex items-center gap-2">
          {title}
          {searching && <OpportunitySearchSpinner />}
        </h1>
        <DotsSegment<Group>
          label={title}
          value={group}
          items={[
            {
              value: "recommended",
              label: t("career.dots.opportunities.recommended", "추천"),
              count: counts?.new,
            },
            {
              value: "mine",
              label: t("career.dots.opportunities.mine", "진행 상황"),
              count: mineCount,
            },
            {
              value: "all",
              label: t("career.dots.opportunities.all", "전체"),
            },
          ]}
          onChange={(next) => {
            if (next === group) return;
            if (next === "recommended") onSelectRecommended();
            else if (next === "mine") onSelectMine("saved");
            else onSelectAll();
          }}
        />
        <Tooltips text={archived} side="bottom">
          <BareButton
            type="button"
            aria-label={archived}
            aria-pressed={activeTab === "archived"}
            className="career-dots-icon-button"
            onClick={onSelectArchived}
          >
            <Archive aria-hidden />
          </BareButton>
        </Tooltips>
      </header>
      {group === "mine" ? (
        <CareerDotsProgressBoard
          activeTab={activeTab}
          counts={counts}
          onApply={onApply}
          onOpenDetail={onOpenDetail}
          onSelect={onSelectMine}
        />
      ) : null}
    </div>
  );
}
