import type { ReactNode } from "react";
import { ArrowLeft01 } from "@/components/animate-ui/icons/hugeicons/arrow-left-01";
import { SlidersHorizontal } from "@/components/animate-ui/icons/hugeicons/sliders-horizontal";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { DotsSegment, DotsButton } from "./CareerDotsControls";
import { CareerPageBack, CareerPanelActions, DOTS_PANEL_TABS } from "./CareerDotsPanelChrome";
import { getDotsPlaceLabels } from "./opportunities/labels";
import { DotsIcon } from "./DotsIcon";
import { dotsIconButton } from "./dotsStyles";
import { cn } from "@/lib/utils";

/** What the opportunity panel shows when no single opportunity is open. */
export type DotsOpportunityView =
  | "new"
  | "reviewed"
  | "passed"
  | "progress";
type ListView = Exclude<DotsOpportunityView, "progress">;
type Place = "recommended" | "progress";

/**
 * The opportunity pages keep nothing of their own at the top: the panel bar names the page, and this puts the
 * page's switch or tools at the bar's right.
 * - 추천: 추천 (what waits for an answer) | 전체 보기 (everything Harper's searches looked at), and at the far
 *   right the criteria recommendations follow: 내 선호 opens with the chat beside it, set to change them (aboutBrief).
 *   For a person with connections (`divided`) it is 기회: its categories stand in the bar in place of its name
 *   (connections/ConnectionCategories.tsx), the button at the far right changes what comes into the one in view, and
 *   전체 보기 opens from the end of the list and leads back.
 * - 진행 상황: the page's tools (`progressTools`, the way to 넘긴 기회 among them).
 * - 넘긴 기회, opened from 진행 상황: the way back there, and one list.
 * Where there is no panel bar (on a phone) the same controls sit in the page; its drawer moves between
 * 추천 and 진행 상황, as the rail does.
 */
export default function CareerDotsOpportunityTabs({
  view,
  newCount,
  onSelectView,
  onBackToProgress,
  onOpenCriteria,
  criteriaLabel,
  divided = false,
  start,
  progressTools,
}: {
  view: DotsOpportunityView;
  newCount?: number;
  onSelectView: (view: ListView) => void;
  onBackToProgress: () => void;
  /** Opens 내 선호 with the chat beside it, set to change what Harper looks for and weighs: where recommendations are tuned. */
  onOpenCriteria?: () => void;
  /** What the button of `onOpenCriteria` changes, when it is not 추천 기준. */
  criteriaLabel?: string;
  /** The page is 기회, divided into categories. */
  divided?: boolean;
  /** What stands before that button (더보기 of 기회). */
  start?: ReactNode;
  progressTools?: ReactNode;
}) {
  const t = useCareerT();
  const places = getDotsPlaceLabels(t, divided);
  const archive = view === "passed";
  const place: Place =
    view === "progress" || archive ? "progress" : "recommended";

  return (
    // Where there is no panel bar (on a phone) the page's switch and tools sit here; in the panel it is empty.
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
      {archive ? (
        <CareerPageBack label={places.progress} onBack={onBackToProgress}>
          <DotsButton
            variant="ghost"
            onClick={onBackToProgress}
          >
            <DotsIcon icon={ArrowLeft01} variant="control" />
            {places.progress}
          </DotsButton>
        </CareerPageBack>
      ) : null}
      {divided && view === "reviewed" ? (
        <CareerPageBack label={places.recommended} onBack={() => onSelectView("new")} toParent>
          <DotsButton variant="ghost" onClick={() => onSelectView("new")}>
            <DotsIcon icon={ArrowLeft01} variant="control" />
            {places.recommended}
          </DotsButton>
        </CareerPageBack>
      ) : null}
      <CareerPanelActions>
        {place === "recommended" ? (
          <>
            {divided ? null : (
              <DotsSegment<ListView>
                className={DOTS_PANEL_TABS}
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
            )}
            {start}
            {onOpenCriteria ? (
              <BareButton
                type="button"
                className={cn(dotsIconButton(), "ml-auto")}
                aria-label={criteriaLabel ?? t("career.dots.recommended.criteria", "추천 기준")}
                onClick={onOpenCriteria}
              >
                <DotsIcon icon={SlidersHorizontal} variant="control" />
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
