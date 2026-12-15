import type { useCareerT } from "@/i18n/useCareerT";
import type { Locale } from "@/i18n/useMessage";
import { formatCareerMeetingDateTimeRange } from "@/lib/career/meetingDisplay";
import { formatRelativeTime } from "@/lib/utils";
import { applicationName, statusLine } from "../../chat/CareerApplicationProgressPanel";
import { getOpportunityDeadlineLabel } from "../../history/opportunityPostingStatus";
import { getDotsOpportunityName, getDotsStageLabel } from "./labels";
import { getCardDeadline } from "./opportunityFacts";
import type { ProgressRow } from "./progressStatus";

type T = ReturnType<typeof useCareerT>;

export type ProgressRowText = {
  name: string;
  status: string;
  /** One more thing known about the status: a date, a step, a deadline. */
  fact: string | null;
  factTone: "critical" | "attention" | null;
  /** The status is a problem to look at. */
  critical: boolean;
  /** Harper is working on it right now. */
  live: boolean;
};

const dayLabel = (at: string | null, locale: Locale) => {
  const time = at ? Date.parse(at) : Number.NaN;
  if (!Number.isFinite(time)) return null;
  return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "ko-KR", {
    month: locale === "en" ? "short" : "long",
    day: "numeric",
  }).format(time);
};

/**
 * A row's words. An application's line is the one the chat panel shows for it (statusLine), so the page and the
 * chat never say two things; a stage's word comes from getDotsStageLabel, the same as in the status menu.
 */
export function describeProgressRow(
  row: ProgressRow,
  { t, locale, now }: { t: T; locale: Locale; now: number }
): ProgressRowText {
  const { item, application, state } = row;
  const text = (
    status: string,
    fact: string | null = null,
    rest: Partial<Pick<ProgressRowText, "factTone" | "critical" | "live">> = {}
  ): ProgressRowText => ({
    name: item ? getDotsOpportunityName(item) : application ? applicationName(application, t) : "",
    status,
    fact,
    factTone: null,
    critical: false,
    live: false,
    ...rest,
  });
  const day = dayLabel(state.at, locale);

  switch (state.status) {
    case "application": {
      if (!application) return text(getDotsStageLabel("saved", t));
      const line = statusLine(application, now, t, locale);
      return text(
        line.text,
        state.step
          ? t("career.dots.progress.step_of", "3단계 중 {number}단계", {
              values: { number: state.step.number },
            })
          : null,
        { critical: Boolean(line.critical), live: application.status === "running" }
      );
    }
    case "meeting": {
      const meeting = item?.upcomingMeeting;
      const when = meeting ? formatCareerMeetingDateTimeRange({ ...meeting, locale }) : null;
      return text(
        t("career.dots.progress.meeting", "미팅 예정"),
        [meeting?.title?.trim(), when].filter(Boolean).join(" · ") || null
      );
    }
    case "closing":
      return text(
        (item ? getOpportunityDeadlineLabel(item, locale, t, now) : null) ??
          t("career.dots.progress.closing", "곧 마감"),
        getDotsStageLabel("saved", t)
      );
    case "saved": {
      const deadline = item ? getCardDeadline(item, locale, t, now) : null;
      return text(
        getDotsStageLabel("saved", t),
        deadline?.label ?? (item ? formatRelativeTime(item.feedbackAt ?? item.recommendedAt, locale) : null),
        { factTone: deadline && deadline.tone !== "plain" ? deadline.tone : null }
      );
    }
    case "harper_submitted":
      return text(t("career.dots.progress.harper_submitted", "Harper가 제출"), day);
    case "marked_applied":
      return text(t("career.dots.progress.marked_applied", "직접 지원으로 표시"), day);
    case "applied":
      return text(getDotsStageLabel("applied", t), day);
    case "in_progress":
      return text(getDotsStageLabel("connected", t));
    case "offer":
      return text(getDotsStageLabel("offer", t));
    case "closed":
      return text(getDotsStageLabel("closed", t));
    case "kept":
      return text(getDotsStageLabel("hidden", t));
  }
}
