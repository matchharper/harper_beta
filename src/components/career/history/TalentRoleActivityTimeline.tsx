import {
  ArrowDown,
  ArrowRight,
  CalendarClock,
  Loader2,
  StickyNote,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type {
  CareerHistoryOpportunity,
  CareerOpportunityMeeting,
  CareerTalentRoleActivity,
} from "../types";
import { BareButton, MuteButton } from "@/components/ui/button";
import RichText from "@/components/ui/rich-text";
import { Textarea } from "@/components/ui/textarea";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import {
  formatCareerActivityRelativeTime,
  formatCareerMeetingDateTimeRange,
} from "@/lib/career/meetingDisplay";
import { cn } from "@/lib/utils";
import { getDotsStageLabel } from "../dots/opportunities/labels";
import { getSavedOpportunityStatusLabel } from "./savedOpportunityStatus";
import { DotsButton } from "../dots/CareerDotsControls";
import { dotsText } from "../dots/DotsText";
import {
  DetailSubheading,
  detailError,
} from "../dots/opportunities/detail/DetailParts";

type TimelineEntry =
  | {
      activity: CareerTalentRoleActivity;
      id: string;
      occurredAt: string;
      type: "activity";
    }
  | {
      id: string;
      meeting: CareerOpportunityMeeting;
      occurredAt: string;
      type: "meeting";
    };

export function buildTimelineEntries(item: CareerHistoryOpportunity) {
  const entries: TimelineEntry[] = [];
  for (const activity of item.talentRoleActivities ?? []) {
    entries.push({
      activity,
      id: `activity-${activity.id}`,
      occurredAt: activity.createdAt,
      type: "activity",
    });
  }
  for (const meeting of item.confirmedMeetings ?? []) {
    entries.push({
      id: `meeting-${meeting.id}`,
      meeting,
      occurredAt: meeting.startAt,
      type: "meeting",
    });
  }
  return entries.sort(
    (left, right) =>
      new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime()
  );
}

type AddTalentMemo = (
  item: CareerHistoryOpportunity,
  talentMemo: string
) => void | Promise<void>;

/** The memo being written for one opportunity, and saving it. The draft belongs to the opportunity it was typed on. */
function useTalentMemoDraft(
  item: CareerHistoryOpportunity,
  onAddTalentMemo: AddTalentMemo | undefined,
  pending: boolean
) {
  const t = useCareerT();
  const [draftState, setDraftState] = useState({ draft: "", itemId: item.id });
  const [saveError, setSaveError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const draft = draftState.itemId === item.id ? draftState.draft : "";
  const disabled = pending || submitting;

  const handleSubmit = async () => {
    const content = draft.trim();
    if (!content || !onAddTalentMemo || disabled) return;

    setSaveError("");
    setSubmitting(true);
    try {
      await onAddTalentMemo(item, content);
      setDraftState({ draft: "", itemId: item.id });
    } catch {
      setSaveError(
        t(
          "career.common.career_hook_messages.1it3b7e",
          "메모를 저장하지 못했습니다."
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  return {
    draft,
    setDraft: (value: string) =>
      setDraftState({ draft: value, itemId: item.id }),
    disabled,
    submitting,
    saveError,
    handleSubmit,
  };
}

export default function TalentRoleActivityTimeline({
  item,
  showMemo = false,
  loadError,
  onAddTalentMemo,
  pending,
}: {
  item: CareerHistoryOpportunity;
  onAddTalentMemo?: AddTalentMemo;
  loadError?: ReactNode;
  pending: boolean;
  showMemo?: boolean;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const [renderedAt] = useState(Date.now);
  const { draft, setDraft, disabled, submitting, saveError, handleSubmit } =
    useTalentMemoDraft(item, onAddTalentMemo, pending);
  const timelineEntries = buildTimelineEntries(item);

  return (
    <section className="mt-6">
      <div className="flex items-center gap-2 text-[13px] font-normal leading-5 text-neutral-primary">
        <StickyNote className="h-4 w-4" />
        <span>
          {showMemo
            ? t("career.history.opportunity_detail_content.memo", "내 메모")
            : t(
                "career.history.talent_role_activity_timeline.title",
                "내 활동"
              )}
        </span>
      </div>

      {showMemo &&
        item.talentMemo &&
        !item.talentRoleActivities?.some(
          (activity) => activity.content === item.talentMemo
        ) && (
          <div className="mt-3 border-l-2 border-stroke-subtle pl-3">
            <RichText variant="career" typography="body-compact">
              {item.talentMemo}
            </RichText>
          </div>
        )}
      {onAddTalentMemo ? (
        <div className="mt-3">
          <div className="relative">
            <Textarea
              aria-label={t(
                "career.history.talent_role_activity_timeline.add_memo_aria",
                "메모 추가"
              )}
              rows={showMemo ? 2 : 4}
              autoResize={showMemo}
              className={cn(
                "block pr-12",
                showMemo ? "max-h-64 min-h-16" : "min-h-[82px] pb-0"
              )}
              disabled={disabled}
              maxLength={10_000}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={t(
                "career.history.feedback_modal.12volkp",
                "이 포지션에 대해 기억해둘 내용이나 확인할 점을 적어주세요."
              )}
              value={draft}
            />
            <MuteButton
              aria-label={t(
                "career.history.talent_role_activity_timeline.add_memo_aria",
                "메모 추가"
              )}
              className="absolute bottom-2 right-2"
              disabled={disabled || !draft.trim()}
              onClick={() => void handleSubmit()}
              size="sm"
              type="button"
              variant="primary"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowDown className="h-4 w-4" />
              )}
            </MuteButton>
          </div>
        </div>
      ) : null}

      {saveError && (
        <p className="mt-2 text-sm text-critical" role="alert">
          {saveError}
        </p>
      )}
      <div
        className={
          item.activityTimelineLoaded === false || timelineEntries.length
            ? "mt-5"
            : undefined
        }
      >
        {loadError ||
          (item.activityTimelineLoaded === false ? (
            <div className="flex items-center gap-2 text-[13px] leading-5 text-neutral-soft">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t(
                "career.history.talent_role_activity_timeline.loading",
                "활동을 불러오는 중입니다."
              )}
            </div>
          ) : timelineEntries.length === 0 ? null : (
            <ol
              aria-label={t(
                "career.history.talent_role_activity_timeline.title",
                "내 활동"
              )}
            >
              {timelineEntries.map((entry) => {
                if (entry.type === "meeting") {
                  const meetingDateTime = formatCareerMeetingDateTimeRange({
                    endAt: entry.meeting.endAt,
                    locale,
                    startAt: entry.meeting.startAt,
                  });
                  const confirmedTime = entry.meeting.confirmedAt
                    ? formatCareerActivityRelativeTime(
                        entry.meeting.confirmedAt,
                        locale,
                        new Date(renderedAt)
                      )
                    : null;
                  const isPast =
                    new Date(entry.meeting.endAt).getTime() < renderedAt;
                  const meetingTitle =
                    entry.meeting.title ??
                    (isPast
                      ? t(
                          "career.history.talent_role_activity_timeline.past_meeting",
                          "지난 미팅"
                        )
                      : t(
                          "career.history.talent_role_activity_timeline.upcoming_meeting",
                          "예정된 미팅"
                        ));

                  return (
                    <li
                      className="flex items-start gap-3 py-2 first:pt-0"
                      key={entry.id}
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-bg-weak text-neutral-muted">
                        <CalendarClock className="h-3.5 w-3.5" />
                      </span>
                      <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[13px] font-normal leading-5 text-neutral-primary">
                            {meetingTitle}
                          </div>
                          {meetingDateTime ? (
                            <div className="mt-0.5 text-[13px] leading-5 text-neutral-muted">
                              {meetingDateTime}
                            </div>
                          ) : null}
                        </div>
                        {confirmedTime ? (
                          <div className="ml-auto shrink-0 text-right text-[12px] leading-5 text-neutral-soft">
                            {confirmedTime}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                }

                const activityTime = formatCareerActivityRelativeTime(
                  entry.activity.createdAt,
                  locale,
                  new Date(renderedAt)
                );
                const isStageChange =
                  entry.activity.kind === "saved_stage_changed";
                const isMemo = entry.activity.kind === "memo";
                // The company opening the profile after the introduction (Shaun 12/01): shown in their language.
                const activityContent =
                  entry.activity.kind === "company_profile_viewed"
                    ? t(
                        "career.history.talent_role_activity_timeline.company_profile_viewed",
                        "회사가 프로필을 열어봤어요"
                      )
                    : entry.activity.content;
                const previousStage = entry.activity.previousStage
                  ? getSavedOpportunityStatusLabel(
                      entry.activity.previousStage,
                      t
                    )
                  : null;
                const savedStage = entry.activity.savedStage
                  ? getSavedOpportunityStatusLabel(entry.activity.savedStage, t)
                  : null;
                const activityLabel = isStageChange
                  ? t(
                      "career.history.talent_role_activity_timeline.stage_changed",
                      "단계 변경"
                    )
                  : isMemo
                    ? t(
                        "career.history.talent_role_activity_timeline.memo",
                        "메모"
                      )
                    : t(
                        "career.history.talent_role_activity_timeline.activity",
                        "활동"
                      );

                return (
                  <li
                    className={cn(
                      "flex gap-3 py-3 first:pt-0",
                      isMemo ? "items-start" : "items-center"
                    )}
                    key={entry.id}
                  >
                    <span
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-bg-weak text-neutral-muted",
                        isMemo && "mt-0.5"
                      )}
                    >
                      {isStageChange ? (
                        <ArrowRight className="h-3.5 w-3.5" />
                      ) : (
                        <StickyNote className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 text-[13px] font-normal leading-5 text-neutral-primary">
                          {activityLabel}
                        </span>
                        {isStageChange && savedStage ? (
                          <span className="flex min-w-0 items-center gap-1 text-[13px] leading-5 text-neutral-muted">
                            {previousStage ? (
                              <span className="truncate">{previousStage}</span>
                            ) : null}
                            {previousStage ? (
                              <ArrowRight className="h-3 w-3 shrink-0" />
                            ) : null}
                            <span className="truncate">{savedStage}</span>
                          </span>
                        ) : !isMemo && activityContent ? (
                          <span className="min-w-0 truncate text-[13px] leading-5 text-neutral-muted">
                            {activityContent}
                          </span>
                        ) : null}
                        {activityTime ? (
                          <span className="ml-auto shrink-0 text-right text-[12px] leading-5 text-neutral-soft">
                            {activityTime}
                          </span>
                        ) : null}
                      </div>
                      {isMemo && entry.activity.content ? (
                        <div className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-6 text-neutral-primary">
                          {entry.activity.content}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          ))}
      </div>
    </section>
  );
}

/** One line of 기록: what happened, what it changed, when. */
const LOG_ROW = cn(
  dotsText("note"),
  "flex items-baseline gap-2 border-dots-border py-1.75 first:pt-0 last:pb-0 not-first:border-t"
);
const LOG_WHAT = dotsText("label", "max-w-full flex-none");
/** A line in the company's or Harper's own words: it wraps instead of naming a change. */
const LOG_TEXT = "min-w-0 flex-auto whitespace-pre-wrap wrap-anywhere";
const LOG_DETAIL = "min-w-0 flex-auto truncate text-dots-secondary";
const LOG_TIME = dotsText("meta", "ml-auto flex-none tabular-nums");

/**
 * Theme B's 기록: what happened with one opportunity, newest first, one line each (meetings, changes of state, what
 * the company did). The person's own memos are under 메모.
 */
export function TalentRoleActivityLog({
  item,
  loadError,
}: {
  item: CareerHistoryOpportunity;
  loadError?: ReactNode;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const [renderedAt] = useState(Date.now);
  // Memos have their own section; a record with nothing to say (no known kind, no text) is not a row.
  const entries = buildTimelineEntries(item).filter(
    (entry) =>
      entry.type === "meeting" ||
      entry.activity.kind === "saved_stage_changed" ||
      entry.activity.kind === "company_profile_viewed" ||
      (entry.activity.kind !== "memo" && Boolean(entry.activity.content))
  );
  const label = t("career.dots.detail.log.title", "기록");

  if (loadError) return <div>{loadError}</div>;
  // Nothing while it loads: a section that showed a spinner and then turned out empty would flash on the page.
  if (item.activityTimelineLoaded === false || entries.length === 0) return null;

  return (
    <div>
      <DetailSubheading>{label}</DetailSubheading>
      <ol aria-label={label}>
        {entries.map((entry) => {
          if (entry.type === "meeting") {
            const dateTime = formatCareerMeetingDateTimeRange({
              endAt: entry.meeting.endAt,
              locale,
              startAt: entry.meeting.startAt,
            });
            const past = new Date(entry.meeting.endAt).getTime() < renderedAt;
            return (
              <li key={entry.id} className={LOG_ROW}>
                <span className={LOG_WHAT}>
                  {entry.meeting.title ??
                    (past
                      ? t(
                          "career.history.talent_role_activity_timeline.past_meeting",
                          "지난 미팅"
                        )
                      : t(
                          "career.history.talent_role_activity_timeline.upcoming_meeting",
                          "예정된 미팅"
                        ))}
                </span>
                {dateTime ? (
                  <span className={LOG_DETAIL}>
                    {dateTime}
                  </span>
                ) : null}
                {entry.meeting.confirmedAt ? (
                  <time
                    className={LOG_TIME}
                    dateTime={entry.meeting.confirmedAt}
                  >
                    {formatCareerActivityRelativeTime(
                      entry.meeting.confirmedAt,
                      locale,
                      new Date(renderedAt)
                    )}
                  </time>
                ) : null}
              </li>
            );
          }

          const { activity } = entry;
          const stageChange = activity.kind === "saved_stage_changed";
          return (
            <li key={entry.id} className={LOG_ROW}>
              {stageChange ? (
                <>
                  <span className={LOG_WHAT}>
                    {t("career.dots.detail.log.stage_changed", "상태 변경")}
                  </span>
                  {activity.savedStage ? (
                    <span className={LOG_DETAIL}>
                      {activity.previousStage
                        ? t(
                            "career.dots.detail.log.stage_from_to",
                            "{from} → {to}",
                            {
                              values: {
                                from: getDotsStageLabel(
                                  activity.previousStage,
                                  t
                                ),
                                to: getDotsStageLabel(activity.savedStage, t),
                              },
                            }
                          )
                        : getDotsStageLabel(activity.savedStage, t)}
                    </span>
                  ) : null}
                </>
              ) : (
                <span className={LOG_TEXT}>
                  {activity.kind === "company_profile_viewed"
                    ? t(
                        "career.history.talent_role_activity_timeline.company_profile_viewed",
                        "회사가 프로필을 열어봤어요"
                      )
                    : activity.content}
                </span>
              )}
              <time
                className={LOG_TIME}
                dateTime={activity.createdAt}
              >
                {formatCareerActivityRelativeTime(
                  activity.createdAt,
                  locale,
                  new Date(renderedAt)
                )}
              </time>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Theme B's 메모: the person's own notes on one opportunity, the field first, then what they wrote, newest first. */
export function TalentRoleMemo({
  item,
  onAddTalentMemo,
  pending,
}: {
  item: CareerHistoryOpportunity;
  onAddTalentMemo: AddTalentMemo;
  pending: boolean;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const [renderedAt] = useState(Date.now);
  const { draft, setDraft, disabled, submitting, saveError, handleSubmit } =
    useTalentMemoDraft(item, onAddTalentMemo, pending);
  const memos = (item.talentRoleActivities ?? [])
    .filter((activity) => activity.kind === "memo" && activity.content)
    .sort(
      (left, right) =>
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    );
  // A memo saved before memos were kept one by one has no record of its own.
  const legacyMemo =
    item.talentMemo && !memos.some((memo) => memo.content === item.talentMemo)
      ? item.talentMemo
      : null;
  const fieldLabel = t(
    "career.history.talent_role_activity_timeline.add_memo_aria",
    "메모 추가"
  );

  return (
    <div className="grid gap-3.5">
      <div
        className={cn(
          "flex items-end gap-2 rounded-dots-card bg-dots-fill py-2 pr-2 pl-4",
          "transition-[background-color,box-shadow] duration-(--career-dots-fast) ease-dots",
          "focus-within:bg-white focus-within:inset-ring focus-within:inset-ring-dots-border-heavy",
          // The field has an edge, so it sits 6px further from the heading and the memos than text would.
          "first:mt-1.5 last:mb-1.5"
        )}
      >
        <Textarea
          unstyled
          aria-label={fieldLabel}
          rows={1}
          autoResize
          className={dotsText(
            "body",
            "min-w-0 flex-1 resize-none bg-transparent py-1 outline-none placeholder:text-dots-tertiary"
          )}
          data-detail-memo-input=""
          disabled={disabled}
          maxLength={10_000}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder={t(
            "career.dots.detail.memo.placeholder",
            "기억해 둘 내용을 적어 두세요"
          )}
          value={draft}
        />
        <DotsButton
          size="sm"
          disabled={disabled || !draft.trim()}
          onClick={() => void handleSubmit()}
        >
          {submitting ? (
            <Loader2 aria-hidden className="animate-spin" />
          ) : null}
          {t("career.dots.detail.memo.save", "저장")}
        </DotsButton>
      </div>
      {saveError ? (
        <p className={detailError} role="alert">
          {saveError}
        </p>
      ) : null}
      {legacyMemo || memos.length ? (
        <ul className="grid gap-3">
          {legacyMemo ? (
            <li>
              <p className="whitespace-pre-wrap wrap-anywhere">{legacyMemo}</p>
            </li>
          ) : null}
          {memos.map((memo) => (
            <li key={memo.id}>
              <p className="whitespace-pre-wrap wrap-anywhere">{memo.content}</p>
              <time className={dotsText("meta")} dateTime={memo.createdAt}>
                {formatCareerActivityRelativeTime(
                  memo.createdAt,
                  locale,
                  new Date(renderedAt)
                )}
              </time>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
