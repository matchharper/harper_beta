import React, { useEffect, useMemo, useState } from "react";
import { Check, Minus, Plus, Square, Tag, X } from "lucide-react";
import {
  CANDIDATE_MARK_OPTIONS,
  CandidateMarkIconKey,
  CandidateMarkStatus,
  getCandidateMarkMeta,
} from "@/lib/candidates/mark";
import { useSetCandidateMark } from "@/hooks/candidates/useCandidateMark";
import { showToast } from "@/components/toast/toast";
import {
  ActionDropdown,
  ActionDropdownItem,
  ActionDropdownSeparator,
} from "@/components/ui/action-dropdown";
import { Tooltips } from "@/components/ui/tooltip";
import { BareButton } from "@/components/ui/button";

type CandidateMarkButtonProps = {
  userId?: string;
  candidId: string;
  initialStatus?: CandidateMarkStatus | null;
  compact?: boolean;
  align?: "start" | "center" | "end";
  onChange?: (status: CandidateMarkStatus | null) => void;
};

function MarkIcon({
  iconKey,
  className = "",
}: {
  iconKey: CandidateMarkIconKey;
  className?: string;
}) {
  if (iconKey === "top_priority") {
    return <Plus className={className} strokeWidth={2.2} />;
  }
  if (iconKey === "not_fit") {
    return <Minus className={className} strokeWidth={2} />;
  }
  if (iconKey === "hold") {
    return <Square fill="currentColor" className={className} strokeWidth={2} />;
  }
  if (iconKey === "not_interested") {
    return <X className={className} strokeWidth={2} />;
  }
  return <Check className={className} strokeWidth={2} />;
}

export default function CandidateMarkButton({
  userId,
  candidId,
  initialStatus = null,
  compact = false,
  align = "end",
  onChange,
}: CandidateMarkButtonProps) {
  const [status, setStatus] = useState<CandidateMarkStatus | null>(
    initialStatus ?? null
  );
  const { mutateAsync: setCandidateMark, isPending } = useSetCandidateMark();

  useEffect(() => {
    setStatus(initialStatus ?? null);
  }, [initialStatus]);

  const meta = useMemo(() => getCandidateMarkMeta(status), [status]);
  const tooltipText = meta ? `태그: ${meta.label}` : "태그 남기기";

  const handleClickCapture = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleSelect = async (nextStatus: CandidateMarkStatus | null) => {
    if (!userId || isPending) return;

    try {
      await setCandidateMark({ userId, candidId, status: nextStatus });
      setStatus(nextStatus);
      onChange?.(nextStatus);
    } catch (error) {
      console.error("candidate mark save error:", error);
      showToast({
        message: "태그 저장에 실패했습니다.",
        variant: "white",
      });
    }
  };

  const trigger = (
    <BareButton
      type="button"
      onMouseDown={handleClickCapture}
      onClick={handleClickCapture}
      disabled={!userId}
      pending={isPending}
      className={[
        "inline-flex flex-row gap-2 items-center justify-center rounded-md border transition-colors duration-200 disabled:opacity-60",
        compact ? "h-[32px] px-2 text-sm" : "h-[32px] px-2 text-sm",
        meta
          ? `${meta.borderClassName} ${meta.bgClassName} ${meta.textClassName} hover:brightness-110`
          : "border-neutral-1000-a05 bg-bg-floating text-neutral-primary hover:bg-bg-default hover:text-neutral-primary",
      ].join(" ")}
    >
      {isPending ? null : meta ? (
        <MarkIcon
          iconKey={meta.iconKey}
          className={meta.shortLabel === "보류" ? "h-3 w-3" : "h-4 w-4"}
        />
      ) : (
        <Tag className="h-4 w-4 mx-0.5" strokeWidth={1.7} />
      )}
      {meta?.shortLabel}
    </BareButton>
  );

  return (
    <Tooltips text={tooltipText} side="bottom">
      <span onMouseDown={handleClickCapture} onClick={handleClickCapture}>
        <ActionDropdown
          align={align}
          sideOffset={8}
          contentClassName="min-w-[180px]"
          trigger={trigger}
        >
          {CANDIDATE_MARK_OPTIONS.map((option) => {
            const isSelected = option.value === status;
            return (
              <ActionDropdownItem
                key={option.value}
                disabled={isPending}
                onSelect={() => {
                  void handleSelect(option.value);
                }}
                className="flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={[
                      "inline-flex h-6 w-6 items-center justify-center rounded-md border",
                      option.borderClassName,
                      option.bgClassName,
                      option.textClassName,
                    ].join(" ")}
                  >
                    <MarkIcon
                      iconKey={option.iconKey}
                      className="h-3.5 w-3.5"
                    />
                  </span>
                  <span>{option.label}</span>
                </div>
                {isSelected && (
                  <Check className="h-4 w-4 text-primary" strokeWidth={1.8} />
                )}
              </ActionDropdownItem>
            );
          })}

          {status && (
            <>
              <ActionDropdownSeparator />
              <ActionDropdownItem
                disabled={isPending}
                onSelect={() => {
                  void handleSelect(null);
                }}
                className="text-neutral-muted"
              >
                태그 해제
              </ActionDropdownItem>
            </>
          )}
        </ActionDropdown>
      </span>
    </Tooltips>
  );
}
