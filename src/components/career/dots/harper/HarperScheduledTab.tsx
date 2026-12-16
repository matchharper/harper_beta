import { AppleSwitch } from "@/components/ui/switch";
import { useCareerT } from "@/i18n/useCareerT";
import type { CareerSchedule } from "@/lib/career/schedules/server";
import {
  isCareerScheduleEnded,
  isCareerScheduleRecurring,
  isCareerScheduleSwitchable,
  orderCareerSchedules,
  useCareerScheduleText,
  type CareerSchedulesState,
} from "../../CareerAutomationSettingsSection";
import {
  HarperEmpty,
  HarperLoadError,
  HarperMoreButton,
  HarperRow,
  HarperRowsSkeleton,
  HarperSection,
} from "./HarperRows";

/** The picture for a schedule: a calendar for one that repeats, a clock for one run, otherwise where it stands. */
const scheduleEmoji = (item: CareerSchedule) => {
  if (item.status === "active") return isCareerScheduleRecurring(item) ? "📆" : "⏰";
  if (item.status === "paused") return "💤";
  if (item.status === "cancelled" || item.last_run?.status === "cancelled") return "🚫";
  if (item.status === "triggered" && item.last_run?.status === "failed") return "❗";
  if (item.status === "triggered" && item.last_run?.status !== "completed") return "⏳";
  return "✅";
};

/**
 * 예약된 작업: what Harper will do and when. Each row says what the schedule does, when it runs next and how often;
 * a paused or ended one is dimmed and says so where the time would be. A schedule that can run carries its on/off
 * switch at the right edge; the row itself opens the schedule, where it can also be cancelled.
 */
export function HarperScheduledTab({
  state,
  onOpen,
}: {
  state: CareerSchedulesState;
  onOpen: (item: CareerSchedule) => void;
}) {
  const t = useCareerT();
  const text = useCareerScheduleText();
  if (state.loading)
    return (
      <HarperRowsSkeleton
        label={t("career.dots.harper.scheduled.loading", "예약된 작업을 불러오고 있어요")}
      />
    );

  const waiting = orderCareerSchedules(state.schedules.filter((item) => !isCareerScheduleEnded(item)));
  const ended = orderCareerSchedules(state.schedules.filter(isCareerScheduleEnded));
  const rows = (items: CareerSchedule[]) =>
    items.map((item) => {
      const runsNext = item.status === "active" && item.next_run_at ? item.next_run_at : null;
      return (
        <HarperRow
          key={item.id}
          emoji={scheduleEmoji(item)}
          title={text.title(item)}
          detail={text.description(item)}
          aside={runsNext ? text.formatWhen(runsNext, item.timezone) : text.state(item)}
          note={isCareerScheduleRecurring(item) ? text.cadence(item) : null}
          detailLines={2}
          dateTime={runsNext}
          muted={item.status === "paused" || isCareerScheduleEnded(item)}
          onSelect={() => onOpen(item)}
          trailing={
            isCareerScheduleSwitchable(item) ? (
              <AppleSwitch
                checked={item.status === "active"}
                disabled={state.busy === item.id}
                aria-label={text.title(item)}
                onCheckedChange={(on) => void state.act(item, on ? "resume" : "pause")}
              />
            ) : null
          }
        />
      );
    });

  return (
    <>
      {state.error ? (
        <HarperLoadError message={state.error} onRetry={() => void state.reload()} />
      ) : null}
      {!state.loadFailed && !state.schedules.length ? (
        <HarperEmpty>{t("career.dots.harper.scheduled.empty", "예약된 작업이 없어요")}</HarperEmpty>
      ) : null}
      {waiting.length ? (
        <HarperSection
          title={
            // With pages still to come the number loaded is not the number there is.
            state.nextOffset === null
              ? t("career.dots.harper.scheduled.count", "예약된 작업 {count}개", {
                  values: { count: waiting.length },
                })
              : t("career.automation.schedules", "예약된 작업")
          }
        >
          {rows(waiting)}
        </HarperSection>
      ) : null}
      {ended.length ? (
        <HarperSection title={t("career.dots.harper.scheduled.ended", "종료된 작업")}>
          {rows(ended)}
        </HarperSection>
      ) : null}
      {state.nextOffset !== null ? (
        <HarperMoreButton loading={state.busy === "more"} onClick={() => void state.loadMore()} />
      ) : null}
    </>
  );
}
