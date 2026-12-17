import { useEffect, useRef, type ReactNode } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { BareButton } from "@/components/ui/button";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { DOTS_KEPT_NOTICE_MS, useDotsKeptNotice } from "./keptNotice";
import { getDotsOpportunityName } from "./labels";
import { DotsButton } from "../CareerDotsControls";
import { dotsText } from "../DotsText";

/**
 * The notice beside 진행 상황 after a recommendation is saved: where it went, 취소하기 (nothing is sent) and
 * 이동하기 (the save goes through and 진행 상황 opens). It stays while the pointer is on it and ends on its own
 * after a few seconds, which sends the save; so does Escape. Working elsewhere on the page leaves it up: the list
 * moves focus when an item leaves, and a click on the next item should not take this one's 취소하기 away.
 */
export function DotsKeptNoticeAnchor({
  side = "right",
  onOpenProgress,
  children,
}: {
  /** The notice sits right of the rail's icon, below the mobile menu button. */
  side?: "right" | "bottom";
  onOpenProgress: () => void;
  children: ReactNode;
}) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const notice = useDotsKeptNotice((state) => state.notice);
  const timer = useRef<number | null>(null);

  const stopTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const startTimer = () => {
    stopTimer();
    if (!notice) return;
    timer.current = window.setTimeout(() => {
      logCareerEvent("dots_kept_notice_closed", { ...ids(notice.item), reason: "timeout" });
      notice.settle(true);
    }, DOTS_KEPT_NOTICE_MS);
  };

  useEffect(() => {
    if (!notice) return;
    logCareerEvent("view_dots_kept_notice", ids(notice.item));
    startTimer();
    return stopTimer;
    // A new notice restarts the window; the timer helpers read the notice they were made with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice]);

  return (
    <Popover
      open={Boolean(notice)}
      onOpenChange={(open) => {
        if (open || !notice) return;
        logCareerEvent("dots_kept_notice_closed", { ...ids(notice.item), reason: "dismiss" });
        notice.settle(true);
      }}
    >
      <PopoverAnchor asChild>
        {/* A box of its own (not display: contents) so the notice can measure where to sit. */}
        <div className="grid">{children}</div>
      </PopoverAnchor>
      {notice ? (
        <PopoverContent
          side={side}
          align={side === "right" ? "center" : "start"}
          sideOffset={12}
          className="grid w-66 gap-0.5 rounded-(--radius-menu) pt-3.5 pr-3.5 pb-3 pl-4 origin-(--radix-popover-content-transform-origin) animate-dots-menu-in motion-reduce:animate-none"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onPointerEnter={stopTimer}
          onPointerLeave={startTimer}
        >
          <p className={dotsText("label")} role="status">
            {t("career.dots.kept_notice.title", "진행 상황으로 옮겼어요")}
          </p>
          <p className={dotsText("meta", "truncate")}>{getDotsOpportunityName(notice.item)}</p>
          <div className="mt-2.5 flex justify-end gap-1">
            <DotsButton
              variant="ghost"
              size="sm"
              onClick={() => {
                logCareerEvent("click_dots_kept_notice_undo", ids(notice.item));
                notice.settle(false);
              }}
            >
              {t("career.dots.kept_notice.undo", "취소하기")}
            </DotsButton>
            <DotsButton
              variant="primary"
              size="sm"
              onClick={() => {
                logCareerEvent("click_dots_kept_notice_open", ids(notice.item));
                notice.settle(true);
                onOpenProgress();
              }}
            >
              {t("career.dots.kept_notice.open", "이동하기")}
            </DotsButton>
          </div>
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

const ids = (item: { id: string; roleId: string }) => ({ opportunityId: item.id, roleId: item.roleId });
