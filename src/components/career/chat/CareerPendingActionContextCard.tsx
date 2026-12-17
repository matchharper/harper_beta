"use client";

import {
  ChevronDown,
  CircleHelp,
  CornerDownRight,
  FileText,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { CompanyLogo } from "@/components/career/watchlist/CompanyLogo";
import { BareButton, CardButton, MuteButton } from "@/components/ui/button";
import type { CareerComposerReplyTarget } from "@/components/career/types";
import type { CareerHighlightedAction } from "@/lib/career/actionItems";
import { useCareerT } from "@/i18n/useCareerT";
import { getDisplayableCompanyLogoUrl } from "@/lib/imageUrl";
import { cn } from "@/lib/utils";
import { DotsIconButton } from "../dots/DotsIcon";
import { dotsText } from "../dots/DotsText";
import { dotsButton } from "../dots/dotsStyles";
import type {
  CareerExploreReplyAction,
  CareerPendingCompanyRequestAction,
  CareerPendingFitQuestionAction,
} from "@/lib/career/pendingActions";

/** Who a quoted message is from, as the reply UI names them. */
export function useCareerReplyAuthorLabel() {
  const t = useCareerT();
  return (role: "user" | "assistant") =>
    role === "assistant" ? "Harper" : t("career.dots.chat.reply_author_me", "나");
}

/** How many lines the passage shows before it is opened. */
const QUOTE_CLAMP = { 1: "line-clamp-1", 2: "line-clamp-2", 3: "line-clamp-3" } as const;

/**
 * Theme B: what the next message answers, inside the composer above the input, as muse.ai draws a reply. A grey
 * box says in a quiet line what is being answered, the passage itself sits under it, and a round X at its corner
 * lets it go; the X's hover and its press are the same circle. A long passage can open in place.
 */
export function CareerComposerQuote({
  label,
  children,
  lines = 1,
  footer,
  dismissLabel,
  onDismiss,
  ...rest
}: {
  label: ReactNode;
  children: ReactNode;
  /** How many lines the passage shows before it can be opened. */
  lines?: 1 | 2 | 3;
  /** Something to do about it, under the passage (an upload a company asked for). */
  footer?: ReactNode;
  dismissLabel: string;
  onDismiss: () => void;
} & Record<`data-${string}`, string | undefined>) {
  const [open, setOpen] = useState(false);
  const labelId = useId();
  return (
    <section
      // Its corner is the composer's 28px less the 10px it sits in from the composer's edge.
      className="relative min-w-0 animate-dots-rise rounded-[18px] bg-dots-fill pt-2.5 pr-12 pb-3 pl-4 motion-reduce:animate-none"
      aria-labelledby={labelId}
      // The quote is part of the composer: pressing it keeps the cursor in the input. On a phone a press that took
      // the focus away would close the keyboard, and the screen growing back would carry the X out from under the
      // finger before the tap landed.
      onMouseDown={(event) => event.preventDefault()}
      {...rest}
    >
      <p id={labelId} className={dotsText("meta", "wrap-anywhere")} data-career-quote-label="">
        {label}
      </p>
      <BareButton
        type="button"
        className={dotsText(
          "body-line",
          cn(
            "mt-0.5 block w-full text-left whitespace-pre-line wrap-anywhere",
            open
              ? "max-h-[min(240px,28dvh)] cursor-default overflow-y-auto overscroll-contain"
              : cn("cursor-pointer", QUOTE_CLAMP[lines])
          )
        )}
        data-career-quote-body=""
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {children}
      </BareButton>
      {footer ? <div className="mt-2">{footer}</div> : null}
      <DotsIconButton
        icon={Cancel01}
        label={dismissLabel}
        variant="plain"
        size="xs"
        tooltip={false}
        className="absolute top-[9px] right-[9px]"
        onClick={(event) => {
          event.stopPropagation();
          onDismiss();
        }}
      />
    </section>
  );
}

/**
 * What the next message is about (theme B): the message 답장하기 was chosen on (who wrote it and its words), the
 * opportunity (회사 · 직무) or document (its name) 질문하기 was chosen on, or the criteria 수정 was chosen on.
 */
export function CareerReplyTargetCard({
  target,
  onDismiss,
}: {
  target: CareerComposerReplyTarget;
  onDismiss: () => void;
}) {
  const t = useCareerT();
  const label =
    target.kind === "opportunity"
      ? t("career.dots.chat.asking_about", "이 기회에 대해 묻는 중")
      : target.kind === "document"
        ? t("career.dots.chat.asking_about_document", "이 자료에 대해 묻는 중")
        : target.kind === "brief"
          ? t("career.dots.chat.editing_brief", "선호 기준 수정")
          : target.role === "assistant"
          ? t("career.dots.chat.replying_to_harper", "Harper에게 답장하는 중")
          : t("career.dots.chat.replying_to_self", "내 메시지에 답장하는 중");
  return (
    <CareerComposerQuote
      data-career-reply-target={target.kind}
      label={label}
      dismissLabel={t("career.dots.chat.reply_target_dismiss", "답장 대상 지우기")}
      onDismiss={onDismiss}
    >
      {target.kind === "opportunity"
        ? target.mention.label
        : target.kind === "document" || target.kind === "brief"
          ? target.title
          : target.excerpt}
    </CareerComposerQuote>
  );
}

/**
 * A card being answered, in theme B's composer: a 할 일 or 둘러보기 item, or what a company asked. Same box as a reply,
 * its label naming what is answered and the company's ask openable in place.
 */
export function CareerPendingActionQuote({
  action,
  onDismiss,
  onUploadResume,
  resumeUploadPending = false,
}: {
  action: PendingQuestionAction;
  onDismiss: () => void;
  onUploadResume?: () => void;
  resumeUploadPending?: boolean;
}) {
  const t = useCareerT();
  const dismissLabel = t(
    "career.chat.pending_action_context.dismiss_aria",
    "선택한 항목 닫기"
  );
  if (action.kind === "action_item" || action.kind === "explore_card") {
    return (
      <CareerComposerQuote
        label={
          action.kind === "action_item"
            ? t("career.dots.chat.answering_task", "할 일에 답하는 중")
            : t("career.dots.chat.answering_explore", "둘러보기에서 고른 일")
        }
        lines={2}
        dismissLabel={dismissLabel}
        onDismiss={onDismiss}
      >
        {action.title}
        {action.description ? (
          <span className="text-dots-secondary"> {action.description}</span>
        ) : null}
      </CareerComposerQuote>
    );
  }
  const label =
    action.kind === "internal_fit_question"
      ? t("career.chat.pending_action_context.fit_question_label", "정보가 필요합니다")
      : action.requestMode === "resume"
        ? t("career.chat.pending_action_context.resume_request_label", "회사 요청 · 이력서")
        : t("career.chat.pending_action_context.company_request_label", "회사에서 온 요청");
  return (
    <CareerComposerQuote
      label={
        action.kind === "company_request"
          ? `${label} · ${action.companyName} · ${action.roleTitle}`
          : label
      }
      lines={3}
      dismissLabel={dismissLabel}
      onDismiss={onDismiss}
      footer={
        action.kind === "company_request" &&
        action.requestMode === "resume" &&
        onUploadResume ? (
          <BareButton
            type="button"
            className={dotsButton({ variant: "white", size: "xs" })}
            disabled={resumeUploadPending}
            onClick={onUploadResume}
          >
            {resumeUploadPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" />
            )}
            {t("career.chat.pending_action_context.upload_resume", "이력서 업로드")}
          </BareButton>
        ) : undefined
      }
    >
      {action.prompt}
    </CareerComposerQuote>
  );
}

type PendingQuestionAction =
  | CareerExploreReplyAction
  | CareerHighlightedAction
  | CareerPendingCompanyRequestAction
  | CareerPendingFitQuestionAction;

export function CareerPendingActionContextCard({
  action,
  expanded,
  onDismiss,
  onUploadResume,
  onToggleExpanded,
  resumeUploadPending = false,
}: {
  action: PendingQuestionAction;
  expanded: boolean;
  onDismiss: () => void;
  onUploadResume?: () => void;
  onToggleExpanded: () => void;
  resumeUploadPending?: boolean;
}) {
  const t = useCareerT();
  const titleId = useId();
  const promptId = useId();
  // A 팔로업 or 둘러보기 card being answered: one passage, its title running into its description, cut at three lines.
  if (action.kind === "action_item" || action.kind === "explore_card") {
    return (
      <section
        className="career-reply-card career-reply-inline career-glass career-work-surface"
        aria-labelledby={titleId}
      >
        <CornerDownRight className="career-reply-marker" aria-hidden="true" />
        <p id={titleId} className="career-reply-text line-clamp-3">
          <span className="career-reply-text-title">{action.title}</span>
          {action.description ? ` ${action.description}` : null}
        </p>
        <MuteButton
          aria-label={t(
            "career.chat.pending_action_context.dismiss_aria",
            "선택한 항목 닫기"
          )}
          className="career-reply-dismiss"
          size="sm"
          variant="transparent"
          onClick={onDismiss}
        >
          <X className="h-3.5 w-3.5" />
        </MuteButton>
      </section>
    );
  }
  const canUploadResume =
    action.kind === "company_request" && action.requestMode === "resume";
  const isCompanyRequest =
    action.kind === "company_request" && action.requestMode === "question";
  const eyebrow =
    action.kind === "internal_fit_question"
      ? t(
          "career.chat.pending_action_context.fit_question_label",
          "정보가 필요합니다"
        )
      : action.requestMode === "resume"
        ? t(
            "career.chat.pending_action_context.resume_request_label",
            "회사 요청 · 이력서"
          )
        : t(
            "career.chat.pending_action_context.company_request_label",
            "회사에서 온 요청"
          );
  const Icon = action.kind === "internal_fit_question" ? CircleHelp : FileText;

  return (
    <section
      className="career-reply-card career-glass career-work-surface career-reply-request"
      aria-labelledby={titleId}
    >
      <CardButton
        aria-expanded={expanded}
        aria-controls={promptId}
        aria-label={
          expanded
            ? t(
                "career.chat.pending_action_context.collapse_aria",
                "요청 내용 접기"
              )
            : t(
                "career.chat.pending_action_context.expand_aria",
                "요청 내용 더 보기"
              )
        }
        onClick={onToggleExpanded}
        className={cn(
          "career-reply-toggle group min-h-0 border-none bg-transparent p-0 pr-7 shadow-none"
        )}
      >
        <span className="flex min-w-0 flex-1 items-start gap-3">
          {isCompanyRequest ? (
            <CompanyLogo
              logoUrl={getDisplayableCompanyLogoUrl(action.companyLogoUrl)}
              name={action.companyName}
              size="sm"
            />
          ) : (
            <span className="career-reply-icon">
              <Icon className="h-4 w-4" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="mb-1 flex min-w-0 items-center gap-2">
              <span
                id={titleId}
                className="text-xs font-normal text-neutral-muted"
              >
                {eyebrow}
              </span>
            </span>
            {action.kind === "company_request" ? (
              <span className="career-reply-role">
                {action.companyName} · {action.roleTitle}
              </span>
            ) : null}
            <span
              id={promptId}
              className={cn(
                "career-reply-description block",
                expanded
                  ? "max-h-[min(240px,28dvh)] overflow-y-auto overscroll-contain pr-1"
                  : "line-clamp-3"
              )}
            >
              {action.prompt}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn("career-reply-chevron", expanded && "rotate-180")}
          />
        </span>
      </CardButton>
      {canUploadResume && onUploadResume ? (
        <MuteButton
          className="ml-12 mt-3"
          disabled={resumeUploadPending}
          onClick={onUploadResume}
          size="sm"
          type="button"
          variant="default"
        >
          {resumeUploadPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload className="h-3.5 w-3.5" />
          )}
          {t(
            "career.chat.pending_action_context.upload_resume",
            "이력서 업로드"
          )}
        </MuteButton>
      ) : null}
      <MuteButton
        aria-label={t(
          "career.chat.pending_action_context.dismiss_aria",
          "선택한 항목 닫기"
        )}
        className="career-reply-dismiss"
        onClick={(event) => {
          event.stopPropagation();
          onDismiss();
        }}
        size="sm"
        type="button"
        variant="transparent"
      >
        <X className="h-3.5 w-3.5" />
      </MuteButton>
    </section>
  );
}
