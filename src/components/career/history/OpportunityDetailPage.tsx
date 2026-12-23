import { ArrowLeft } from "lucide-react";
import { createPortal } from "react-dom";
import { MuteButton } from "@/components/ui/button";
import { CareerMobileBackButton } from "../CareerBackButton";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";
import CareerDotsOpportunityDetail, {
  type CareerDotsOpportunityDecision,
} from "../dots/opportunities/detail/CareerDotsOpportunityDetail";
import type { CareerHistoryOpportunity } from "../types";

type OpportunityDetailPageProps = {
  backLabel: string;
  /** The answers to an opportunity the person has not kept yet, drawn in the page's own action bar. */
  decision?: CareerDotsOpportunityDecision;
  /** An answer that could not be saved, shown under the action bar. */
  error?: string;
  item: CareerHistoryOpportunity;
  mobileBackTarget?: HTMLElement | null;
  onBack: () => void;
  onOpenCompany?: (item: CareerHistoryOpportunity) => void;
  onOpenLink: (url: string) => void;
  /** Opens one of the similar opportunities shown under the posting. */
  onOpenSimilar?: (item: CareerHistoryOpportunity) => void;
  /** Keeps the person's memo on it. Without it the page offers none. */
  onUpdateTalentMemo?: (
    item: CareerHistoryOpportunity,
    talentMemo: string | null
  ) => void | Promise<void>;
  /** A posting opened on its own, which is not the person's until they keep it. */
  posting?: boolean;
};

/**
 * The page's one way back: in the panel bar on desktop, in the mobile header on a phone, and the page's own control
 * where there is neither.
 */
function OpportunityDetailBack({
  backLabel,
  mobileBackTarget,
  onBack,
}: Pick<
  OpportunityDetailPageProps,
  "backLabel" | "mobileBackTarget" | "onBack"
>) {
  return (
    <CareerPageBack toParent label={backLabel} onBack={onBack}>
      {mobileBackTarget ? (
        createPortal(
          <CareerMobileBackButton aria-label={backLabel} onClick={onBack} />,
          mobileBackTarget
        )
      ) : (
        <div className="mb-2 flex items-center">
          <MuteButton variant="transparent" onClick={onBack}>
            <ArrowLeft aria-hidden className="size-4" />
            {backLabel}
          </MuteButton>
        </div>
      )}
    </CareerPageBack>
  );
}

/**
 * One opportunity as its own page. Every state of an opportunity is drawn with one design
 * (CareerDotsOpportunityDetail).
 */
export default function OpportunityDetailPage(
  props: OpportunityDetailPageProps
) {
  const { backLabel, item, mobileBackTarget, onBack } = props;
  return (
    <CareerDotsOpportunityDetail
      key={item.id}
      item={item}
      back={
        <OpportunityDetailBack
          backLabel={backLabel}
          mobileBackTarget={mobileBackTarget}
          onBack={onBack}
        />
      }
      posting={props.posting}
      decision={props.decision}
      onUpdateTalentMemo={props.onUpdateTalentMemo}
      error={props.error}
      onOpenCompany={props.onOpenCompany}
      onOpenLink={props.onOpenLink}
      onOpenSimilar={props.onOpenSimilar}
    />
  );
}
