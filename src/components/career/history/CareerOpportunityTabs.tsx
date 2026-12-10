"use client";

import { Archive } from "lucide-react";
import type { ReactNode } from "react";
import { TabBoxes } from "@/components/ui/tab-boxes";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { cn } from "@/lib/utils";
import { OpportunitySearchSpinner } from "../CareerInitialOpportunitySearchStatus";
import {
  getEndedOpportunityTabs,
  getMyOpportunityActiveTabs,
} from "./savedOpportunityStatus";

type OpportunityTab =
  | "new"
  | "saved"
  | "applied"
  | "closed"
  | "kept"
  | "disliked";
type Group = "new" | "mine" | "ended";

const ENDED_TABS = new Set<string>(["closed", "kept", "disliked"]);

export default function CareerOpportunityTabs({
  activeTab,
  counts,
  onChange,
  actions,
  className,
  searching = false,
}: {
  activeTab: string;
  counts?: {
    new?: number;
    saved?: number;
    applied: number;
    closed: number;
    kept: number;
    disliked: number;
  };
  onChange: (tab: OpportunityTab) => void;
  actions?: ReactNode;
  className?: string;
  searching?: boolean;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const mineCount =
    counts?.saved === undefined ? undefined : counts.saved + counts.applied;
  const group: Group =
    activeTab === "new"
      ? "new"
      : ENDED_TABS.has(activeTab)
        ? "ended"
        : "mine";
  const title = t("career.workspace.opportunities", "기회");
  const mine = t("career.workspace.my_opportunities", "내 기회");
  const ended = t("career.history.ended_tabs.group", "종료·보관·싫어요");
  // 내 기회 and the trash icon open the same row of tabs under the header.
  const subTabs =
    group === "mine"
      ? getMyOpportunityActiveTabs(t)
      : group === "ended"
        ? getEndedOpportunityTabs(t)
        : null;

  return (
    <div className={cn("mb-4 min-w-0", className)}>
      <header className="career-panel-heading flex-wrap">
        <div className="flex items-center gap-2">
          <h1>{title}</h1>
          {searching && <OpportunitySearchSpinner />}
          {group === "new" && actions}
        </div>
        <TabBoxes<Group>
          aria-label={title}
          className="ms-auto w-auto max-w-full"
          variant="text"
          activeValue={group}
          items={[
            {
              value: "new",
              label: t("career.common.career_history_panel.02i826z", "새 기회"),
              count: counts?.new?.toLocaleString(locale) ?? "–",
            },
            {
              value: "mine",
              label: mine,
              count: mineCount?.toLocaleString(locale) ?? "–",
            },
            {
              value: "ended",
              label: (
                <span title={ended}>
                  <Archive aria-hidden className="size-[18px]" />
                  <span className="sr-only">{ended}</span>
                </span>
              ),
            },
          ]}
          onValueChange={(value) => {
            if (value === group) return;
            onChange(
              value === "mine" ? "saved" : value === "ended" ? "closed" : value
            );
          }}
        />
      </header>
      <div className="flex items-center justify-end gap-2">
        {subTabs && (
          <TabBoxes<OpportunityTab>
            aria-label={group === "mine" ? mine : ended}
            variant="neutral"
            activeValue={activeTab as OpportunityTab}
            items={subTabs.map(({ id, label }) => ({
              value: id,
              label,
              count: counts?.[id] || undefined,
            }))}
            onValueChange={onChange}
          />
        )}
        {group !== "new" && actions}
      </div>
    </div>
  );
}
