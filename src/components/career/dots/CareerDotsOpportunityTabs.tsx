import type { ReactNode } from "react";
import { ArrowLeft01 } from "@/components/animate-ui/icons/hugeicons/arrow-left-01";
import { SlidersHorizontal } from "@/components/animate-ui/icons/hugeicons/sliders-horizontal";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { DotsSegment } from "./CareerDotsControls";
import { CareerPageBack, CareerPanelActions } from "./CareerDotsPanelChrome";
import { getDotsPlaceLabels } from "./opportunities/labels";

/** What theme B's opportunity panel shows when no single opportunity is open. */
export type DotsOpportunityView =
  | "new"
  | "reviewed"
  | "passed"
  | "progress";
type ListView = Exclude<DotsOpportunityView, "progress">;
type Place = "recommended" | "progress";

/**
 * Theme B's opportunity pages keep nothing of their own at the top: the panel bar names the page, and this puts the
 * page's switch or tools at the bar's right.
 * - 추천: 추천 (what waits for an answer) | 전체 보기 (everything Harper's searches looked at), and at the far
 *   right the criteria recommendations follow: 내 선호 opens with the chat beside it, set to change them (aboutBrief).
 * - 진행 상황: the page's tools (`progressTools`, the way to 넘긴 기회 among them).
 * - 넘긴 기회, opened from 진행 상황: the way back there, and one list.
 * Where there is no panel bar (theme B on a phone) the same controls sit in the page; its drawer moves between
 * 추천 and 진행 상황, as the rail does.
 */
export default function CareerDotsOpportunityTabs({
  view,
  newCount,
  onSelectView,
  onBackToProgress,
  onOpenCriteria,
  progressTools,
}: {
  view: DotsOpportunityView;
  newCount?: number;
  onSelectView: (view: ListView) => void;
  onBackToProgress: () => void;
  /** Opens 내 선호 with the chat beside it, set to change what Harper looks for and weighs: where recommendations are tuned. */
  onOpenCriteria?: () => void;
  progressTools?: ReactNode;
}) {
  const t = useCareerT();
  const places = getDotsPlaceLabels(t);
  const archive = view === "passed";
  const place: Place =
    view === "progress" || archive ? "progress" : "recommended";

  return (
    <div className="career-dots-opp-nav">
      {archive ? (
        <CareerPageBack label={places.progress} onBack={onBackToProgress}>
          <BareButton
            type="button"
            className="career-dots-button"
            data-variant="ghost"
            onClick={onBackToProgress}
          >
            <ArrowLeft01 size={18} />
            {places.progress}
          </BareButton>
        </CareerPageBack>
      ) : null}
      <CareerPanelActions>
        {place === "recommended" ? (
          <>
            <DotsSegment<ListView>
              size="sm"
              className="career-dots-panel-tabs"
              label={places.recommended}
              value={view === "reviewed" ? view : "new"}
              items={[
                { value: "new", label: places.fresh, count: newCount },
                { value: "reviewed", label: places.reviewed },
              ]}
              onChange={(next) => {
                if (next !== view) onSelectView(next);
              }}
            />
            {onOpenCriteria ? (
              <BareButton
                type="button"
                className="career-dots-icon-button career-dots-opp-criteria"
                aria-label={t("career.dots.recommended.criteria", "추천 기준")}
                onClick={onOpenCriteria}
              >
                <SlidersHorizontal size={20} />
              </BareButton>
            ) : null}
          </>
        ) : archive ? null : (
          progressTools
        )}
      </CareerPanelActions>
    </div>
  );
}
