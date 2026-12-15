import type { ReactNode } from "react";
import { MessageCircleMore } from "@/components/animate-ui/icons/hugeicons/message-circle-more";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerWorkspaceNavigation } from "../../CareerWorkspaceNavigationContext";
import { useOpportunityAsk } from "../../history/OpportunityAskActions";
import type { CareerHistoryOpportunity } from "../../types";
import { DotsListItem } from "./DotsListItem";
import { DotsLogo } from "./DotsLogo";
import { getDotsStageLabel } from "./labels";
import type { CardDeadline } from "./opportunityFacts";
import type { ProgressStage, ProgressTone } from "./progressStatus";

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
  stage: ProgressStage;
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
      <article className="career-dots-opp">
        <DotsLogo url={logoUrl} size="card" />
        <div className="career-dots-opp-body">
          <header className="career-dots-opp-head">
            {onOpen ? (
              <BareButton
                type="button"
                className="career-dots-opp-open"
                aria-label={title}
                onClick={onOpen}
              >
                <span className="career-dots-opp-title">{title}</span>
              </BareButton>
            ) : (
              <span className="career-dots-opp-open">
                <span className="career-dots-opp-title">{title}</span>
              </span>
            )}
            <div className="career-dots-opp-side">
              {movedAgo ? (
                <span className="career-dots-opp-time">{movedAgo}</span>
              ) : null}
              {menu}
            </div>
          </header>
          {company || deadline || facts.length ? (
            <p className="career-dots-opp-facts">
              {company ? (
                <span className="career-dots-opp-company">{company}</span>
              ) : null}
              {deadline ? (
                <span data-tone={deadline.tone}>{deadline.label}</span>
              ) : null}
              {facts.map((fact, index) => (
                <span key={`${index}:${fact}`}>{fact}</span>
              ))}
            </p>
          ) : null}
          <DotsStatusTag
            stage={stage}
            preparing={preparing}
            tone={tone}
            live={live}
          />
          {body ? (
            <p
              className="career-dots-progress-body"
              data-tone={bodyTone ?? undefined}
            >
              {body}
            </p>
          ) : null}
          {why ? <p className="career-dots-progress-why">{why}</p> : null}
          {memo ? (
            <p className="career-dots-progress-memo">
              <span>{t("career.dots.detail.section.memo", "메모")}</span>
              {memo}
            </p>
          ) : null}
          {action || item ? (
            <div className="career-dots-opp-actions">
              {action}
              {item ? <AskAction item={item} /> : null}
            </div>
          ) : null}
        </div>
      </article>
    </DotsListItem>
  );
}

/** 질문하기: the question starts in the composer as a reply about this opportunity, and the chat comes forward. */
function AskAction({ item }: { item: CareerHistoryOpportunity }) {
  const t = useCareerT();
  const navigation = useCareerWorkspaceNavigation();
  const { ask, canAsk } = useOpportunityAsk(item);
  if (!canAsk) return null;
  return (
    <BareButton
      type="button"
      className="career-dots-opp-action"
      onClick={() => {
        if (ask()) navigation?.openChat();
      }}
    >
      <MessageCircleMore size={18} />
      {t("career.history.job_actions.ask", "질문하기")}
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
  stage: ProgressStage;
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
    <p className="career-dots-status-tag" data-tone={tone} data-live={live || undefined}>
      <span className="career-dots-status-tag-dot" aria-hidden />
      {label}
    </p>
  );
}
