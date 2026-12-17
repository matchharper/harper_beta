import type { ReactNode } from "react";
import { MessageCircleMore } from "@/components/animate-ui/icons/hugeicons/message-circle-more";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerWorkspaceNavigation } from "../../CareerWorkspaceNavigationContext";
import { useOpportunityAsk } from "../../history/OpportunityAskActions";
import type { CareerHistoryOpportunity } from "../../types";
import { DotsListItem } from "./DotsListItem";
import { DotsLogo } from "./DotsLogo";
import { getDotsStageLabel, type DotsStage } from "./labels";
import type { CardDeadline } from "./opportunityFacts";
import type { ProgressTone } from "./progressStatus";
import { DotsIcon } from "../DotsIcon";
import { cn } from "@/lib/utils";
import {
  DOTS_FEED_NOTE,
  DOTS_FEED_TEXT,
  DotsCompanyName,
  DotsFact,
  DotsFacts,
  DotsFeedActions,
  DotsFeedItem,
  dotsFeedAction,
  PROGRESS_TONE,
} from "./DotsFeed";

/**
 * One opportunity on 진행 상황, drawn as an item of the same feed as 추천: the logo, then the title with when it
 * last moved and ⋯, who it is with and the facts of 추천 (a deadline first), a tag with where it stands now, one
 * sentence on what is happening, the person's latest memo, Harper's reason, and the thing to do next. The title
 * opens the opportunity.
 */
export function DotsProgressItem({
  opportunityId,
  item,
  logoUrl,
  title,
  company,
  deadline = null,
  facts = [],
  memo = null,
  why = null,
  movedAgo,
  stage,
  preparing,
  tone,
  live,
  body,
  bodyTone,
  onOpen,
  action,
  menu,
}: {
  opportunityId?: string;
  item: CareerHistoryOpportunity | null;
  logoUrl: string | null;
  title: string;
  company: string | null;
  /** When a saved posting closes, or that it has. */
  deadline?: CardDeadline | null;
  /** Who can apply, where and how, pay: the facts 추천 shows. */
  facts?: readonly string[];
  /** The person's latest memo. */
  memo?: string | null;
  /** Harper's reason for recommending it. */
  why?: string | null;
  /** When it last moved: saved, applied, Harper's last step. */
  movedAgo: string | null;
  stage: DotsStage;
  /** Harper is preparing the application: the track is on its way from 저장 to 지원. `step` is 1 to 3. */
  preparing: { step: number | null } | null;
  tone: ProgressTone;
  live: boolean;
  /** What is happening now, in one sentence. */
  body: string | null;
  bodyTone?: "attention" | "critical" | null;
  onOpen?: () => void;
  /** The thing to do next, in black. */
  action?: ReactNode;
  menu?: ReactNode;
}) {
  const t = useCareerT();
  return (
    <DotsListItem enter="open" opportunityId={opportunityId}>
      <DotsFeedItem
        logo={<DotsLogo url={logoUrl} size="card" />}
        title={title}
        label={title}
        open={onOpen ? { onClick: onOpen } : null}
        time={movedAgo}
        menu={menu}
      >
        {company || deadline || facts.length ? (
          <DotsFacts>
            {company ? <DotsCompanyName>{company}</DotsCompanyName> : null}
            {deadline ? <DotsFact tone={deadline.tone}>{deadline.label}</DotsFact> : null}
            {facts.map((fact, index) => (
              <DotsFact key={`${index}:${fact}`}>{fact}</DotsFact>
            ))}
          </DotsFacts>
        ) : null}
        <DotsStatusTag stage={stage} preparing={preparing} tone={tone} live={live} />
        {body ? (
          <p
            data-dots-part="progress-body"
            data-tone={bodyTone ?? undefined}
            className={cn(DOTS_FEED_TEXT, bodyTone && BODY_TONE[bodyTone])}
          >
            {body}
          </p>
        ) : null}
        {why ? <p className={DOTS_FEED_NOTE}>{why}</p> : null}
        {memo ? (
          <p className={DOTS_FEED_NOTE}>
            <span className="mr-2 font-dots-medium text-dots-secondary">
              {t("career.dots.detail.section.memo", "메모")}
            </span>
            {memo}
          </p>
        ) : null}
        {action || item ? (
          <DotsFeedActions>
            {action}
            {item ? <AskAction item={item} /> : null}
          </DotsFeedActions>
        ) : null}
      </DotsFeedItem>
    </DotsListItem>
  );
}

/** What is happening now, in one sentence; a color only when it asks something of the person or went wrong. */
const BODY_TONE = {
  attention: "font-dots-medium text-dots-attention-text",
  critical: "font-dots-medium text-critical",
} as const;

/** 질문하기: the question starts in the composer as a reply about this opportunity, and the chat comes forward. */
function AskAction({ item }: { item: CareerHistoryOpportunity }) {
  const t = useCareerT();
  const navigation = useCareerWorkspaceNavigation();
  const { ask, canAsk } = useOpportunityAsk(item);
  if (!canAsk) return null;
  return (
    <BareButton
      type="button"
      className={dotsFeedAction()}
      onClick={() => {
        if (ask()) navigation?.openChat();
      }}
    >
      <DotsIcon icon={MessageCircleMore} variant="control" />
      {t("career.dots.opportunities.ask", "질문")}
    </BareButton>
  );
}

/**
 * Where an opportunity stands now, as one tag: its stage's name on a tint of its status's color, with a dot. While
 * Harper prepares the application, the tag says so with the step Harper is on.
 */
export function DotsStatusTag({
  stage,
  preparing,
  tone,
  live,
}: {
  stage: DotsStage;
  preparing: { step: number | null } | null;
  tone: ProgressTone;
  live: boolean;
}) {
  const t = useCareerT();
  const label = preparing
    ? preparing.step
      ? t("career.dots.progress.track.preparing_step", "지원 준비 {step}/3", {
          values: { step: preparing.step },
        })
      : t("career.dots.progress.track.preparing", "지원 준비 중")
    : getDotsStageLabel(stage, t);
  return (
    <p
      data-dots-part="status-tag"
      data-tone={tone}
      data-live={live || undefined}
      className={cn(
        "mt-2.5 inline-flex w-fit items-center gap-[7px] self-start rounded-full py-[3px] pr-3 pl-2.5",
        "text-dots-xs font-dots-medium whitespace-nowrap",
        // The stage's name on a light tint of its status's color, the words a step toward ink.
        "bg-(--tone)/10 text-[color-mix(in_srgb,var(--tone)_85%,var(--career-dots-ink))]",
        PROGRESS_TONE[tone] ?? "[--tone:var(--career-dots-secondary)]"
      )}
    >
      <span
        aria-hidden
        className={cn("size-[7px] flex-none rounded-full bg-(--tone)", live && "animate-dots-live motion-reduce:animate-none")}
      />
      {label}
    </p>
  );
}
