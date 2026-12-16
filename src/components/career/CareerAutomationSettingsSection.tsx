import { useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
import {
  useCareerScheduleAction,
  useCareerSchedulesQuery,
  type ScheduleAction,
} from "@/hooks/career/useCareerWork";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { BareButton, MuteButton as Button } from "@/components/ui/button";
import { GroupedList } from "@/components/ui/grouped-list";
import { AppleSwitch } from "@/components/ui/switch";
import { cn } from "@/lib/cn";
import type { CareerSchedule } from "@/lib/career/schedules/server";
import { CareerPageBack } from "./dots/CareerDotsPanelChrome";

type CareerT = ReturnType<typeof useCareerT>;

/** The person's saved schedules from the shared query cache, with paging and the actions. */
export function useCareerSchedules() {
  const t = useCareerT();
  const query = useCareerSchedulesQuery();
  const action = useCareerScheduleAction();
  const [actionFailed, setActionFailed] = useState(false);
  const pages = query.data?.pages ?? [];
  const act = (item: CareerSchedule, next: ScheduleAction) => {
    setActionFailed(false);
    action.mutate({ item, action: next }, { onError: () => setActionFailed(true) });
  };
  const error = query.isError
    ? t("career.automation.load_failed", "예약된 작업을 불러오지 못했어요. 다시 시도해 주세요.")
    : actionFailed
      ? t("career.automation.update_failed", "변경하지 못했어요. 새로 불러온 뒤 다시 시도해 주세요.")
      : "";
  return {
    schedules: pages.flatMap((page) => page.schedules),
    total: pages[0]?.total ?? null,
    nextOffset: query.hasNextPage ? 1 : null,
    busy: query.isFetchingNextPage
      ? "more"
      : action.isPending
        ? (action.variables?.item.id ?? null)
        : null,
    error,
    loading: query.isPending,
    loadFailed: query.isError && !pages.length,
    reload: async () => {
      setActionFailed(false);
      await query.refetch();
    },
    act,
    loadMore: async () => {
      await query.fetchNextPage();
    },
  };
}

export type CareerSchedulesState = ReturnType<typeof useCareerSchedules>;

/** The schedule list with its empty, error and paging states. */
export function CareerSchedulesView({
  state,
  onOpen,
}: {
  state: CareerSchedulesState;
  onOpen?: (item: CareerSchedule) => void;
}) {
  const t = useCareerT();
  if (state.loading)
    return (
      <p className="text-sm text-neutral-muted">
        {t("career.automation.loading", "불러오는 중…")}
      </p>
    );
  return (
    <div className="space-y-3">
      <ScheduleError state={state} />
      {!state.loadFailed && !state.schedules.length && (
        <p className="py-6 text-center text-sm text-neutral-muted">
          {t("career.automation.no_schedules", "예약된 작업이 없습니다.")}
        </p>
      )}
      <CareerScheduleList
        schedules={state.schedules}
        busy={state.busy}
        onAction={(item, action) => void state.act(item, action)}
        onOpen={onOpen}
      />
      {state.nextOffset !== null && (
        <Button
          size="sm"
          pending={state.busy === "more"}
          onClick={() => void state.loadMore()}
        >
          {t("career.automation.more", "더 보기")}
        </Button>
      )}
    </div>
  );
}

function ScheduleError({ state }: { state: CareerSchedulesState }) {
  const t = useCareerT();
  if (!state.error) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-sm text-critical">
        {state.error}
      </p>
      <Button size="sm" onClick={() => void state.reload()}>
        {t("career.automation.retry", "다시 불러오기")}
      </Button>
    </div>
  );
}

/** Schedules only, as Harper shows them in the chat. */
export function CareerAutomationSettingsSection({
  hideScheduleHeading = false,
}: {
  /** The surrounding page or modal already titles the schedule list. */
  hideScheduleHeading?: boolean;
} = {}) {
  const t = useCareerT();
  const state = useCareerSchedules();
  return (
    <section>
      {!hideScheduleHeading && (
        <h3 className="mb-3 text-sm font-medium text-neutral-primary">
          {t("career.automation.schedules", "예약된 작업")}
        </h3>
      )}
      <CareerSchedulesView state={state} />
    </section>
  );
}

const isRecurring = (item: CareerSchedule) =>
  Boolean(item.recurrence) ||
  (item.interval_days != null && Number(item.interval_days) > 0);
/** A schedule that can be turned off and on again: one still waiting to run, or one paused. */
export const isCareerScheduleSwitchable = (item: CareerSchedule) =>
  item.status === "active" || item.status === "paused";
const isEnded = (item: CareerSchedule) =>
  item.status === "completed" ||
  item.status === "cancelled" ||
  item.last_run?.status === "cancelled";

function useScheduleText() {
  const t = useCareerT();
  const { locale } = useMessages();
  const formatWhen = (value: string, timeZone?: string) => {
    try {
      return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
        timeZone,
        month: "short",
        day: "numeric",
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(value));
    } catch {
      return new Date(value).toLocaleString();
    }
  };
  return {
    formatWhen,
    ...scheduleText(t, formatWhen),
  };
}

function scheduleText(
  t: CareerT,
  formatWhen: (value: string, timeZone?: string) => string
) {
  const cadence = (item: CareerSchedule) => {
    const days = Number(item.interval_days);
    if (item.interval_days != null && Number.isFinite(days) && days > 0) {
      if (days < 1)
        return t("career.automation.every_hours", "{hours}시간마다", {
          values: { hours: Math.round(days * 24) },
        });
      if (days === 1) return t("career.automation.daily", "매일");
      if (days === 7) return t("career.automation.weekly", "매주");
      return t("career.automation.every_days", "{days}일마다", {
        values: { days },
      });
    }
    if (item.recurrence) return t("career.automation.repeats", "반복");
    return t("career.automation.once", "한 번");
  };
  // Where the schedule stands now, in a few words.
  const state = (item: CareerSchedule) => {
    if (item.status === "active" && item.next_run_at)
      return `${t("career.automation.next_run", "다음 실행")} ${formatWhen(item.next_run_at, item.timezone)}`;
    if (item.status === "paused")
      return t("career.automation.paused", "일시 중지");
    if (item.status === "cancelled" || item.last_run?.status === "cancelled")
      return t("career.automation.cancelled", "취소됨");
    if (item.status === "triggered" && item.last_run?.status === "failed")
      return t("career.automation.failed", "실행 실패");
    if (item.status === "triggered" && item.last_run?.status !== "completed")
      return t("career.automation.in_progress", "진행 중");
    const doneAt = item.last_run?.completed_at;
    return doneAt
      ? `${t("career.automation.completed", "완료")} · ${formatWhen(doneAt, item.timezone)}`
      : t("career.automation.completed", "완료");
  };
  // Harper's default run is stored as an instruction to Harper; it reads as what it does.
  const periodic = (item: CareerSchedule) =>
    item.schedule_key === "career_check_in";
  const title = (item: CareerSchedule) =>
    periodic(item)
      ? t("career.automation.periodic_title", "정기 확인")
      : item.title;
  const description = (item: CareerSchedule) =>
    periodic(item)
      ? t(
          "career.automation.periodic_description",
          "Harper가 새 기회와 전할 만한 소식을 찾아보고, 알려 드릴 게 있으면 연락드려요."
        )
      : item.instruction;
  return { cadence, state, title, description };
}

// Waiting ones by their next run, then the ones that ended; the server's order otherwise.
function ordered(items: CareerSchedule[]) {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ended = Number(isEnded(a.item)) - Number(isEnded(b.item));
      if (ended) return ended;
      const next = (item: CareerSchedule) =>
        item.next_run_at ? Date.parse(item.next_run_at) : Infinity;
      return next(a.item) - next(b.item) || a.index - b.index;
    })
    .map(({ item }) => item);
}

/** Recurring schedules first, then one-time ones, each in its own section. */
export function CareerScheduleList({
  schedules,
  busy,
  onAction,
  onOpen,
}: {
  schedules: CareerSchedule[];
  busy?: string | null;
  onAction: (item: CareerSchedule, action: ScheduleAction) => void;
  onOpen?: (item: CareerSchedule) => void;
}) {
  const t = useCareerT();
  const text = useScheduleText();
  if (!schedules.length) return null;
  const sections = [
    {
      key: "recurring",
      label: t("career.work.recurring", "반복하는 작업"),
      items: ordered(schedules.filter(isRecurring)),
    },
    {
      key: "once",
      label: t("career.work.one_time", "한 번 하는 작업"),
      items: ordered(schedules.filter((item) => !isRecurring(item))),
    },
  ].filter((section) => section.items.length);

  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <section key={section.key} aria-label={section.label}>
          <h3 className="mb-2 px-1 text-[13px] font-medium leading-5 text-neutral-600">
            {section.label}
          </h3>
          <GroupedList asChild>
            <ul>
              {section.items.map((item) => {
                const ended = isEnded(item);
                const summary = isRecurring(item)
                  ? `${text.cadence(item)} · ${text.state(item)}`
                  : text.state(item);
                const body = (
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block truncate text-[15px] leading-6",
                        ended ? "text-neutral-600" : "text-neutral-primary"
                      )}
                    >
                      {text.title(item)}
                    </span>
                    <span className="mt-0.5 block truncate text-[13px] leading-5 text-neutral-600">
                      {summary}
                    </span>
                  </span>
                );
                return (
                  <li
                    key={item.id}
                    data-schedule-status={item.status}
                    className="flex min-h-[60px] items-center gap-3"
                  >
                    {onOpen ? (
                      <BareButton
                        type="button"
                        onClick={() => onOpen(item)}
                        className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
                      >
                        {body}
                        {!isCareerScheduleSwitchable(item) && (
                          <ChevronRight
                            aria-hidden="true"
                            className="size-4 shrink-0 text-neutral-soft"
                          />
                        )}
                      </BareButton>
                    ) : (
                      <div className="flex min-w-0 flex-1 py-3">{body}</div>
                    )}
                    {isCareerScheduleSwitchable(item) && (
                      <AppleSwitch
                        checked={item.status === "active"}
                        disabled={busy === item.id}
                        aria-label={text.title(item)}
                        onCheckedChange={(on) =>
                          onAction(item, on ? "resume" : "pause")
                        }
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </GroupedList>
        </section>
      ))}
    </div>
  );
}

/** Everything about one schedule, opened from the list. */
export function CareerScheduleDetail({
  schedule,
  requestText,
  requestAt,
  busy,
  backLabel,
  onBack,
  onAction,
}: {
  schedule: CareerSchedule;
  /** What the person said when asking for it, when the server has it. */
  requestText?: string | null;
  /** When they said it. */
  requestAt?: string | null;
  busy?: boolean;
  backLabel: string;
  onBack: () => void;
  onAction: (item: CareerSchedule, action: ScheduleAction) => void;
}) {
  const t = useCareerT();
  const text = useScheduleText();
  const [cancelPressed, setCancelPressed] = useState(false);
  const rows = [
    {
      label: t("career.work.detail_what", "하는 일"),
      value: text.description(schedule),
    },
    {
      label: t("career.work.detail_cadence", "주기"),
      value: text.cadence(schedule),
    },
    {
      label: t("career.work.detail_state", "상태"),
      value: text.state(schedule),
    },
    {
      label: t("career.work.detail_last_run", "마지막 실행"),
      value: schedule.last_run?.completed_at
        ? text.formatWhen(schedule.last_run.completed_at, schedule.timezone)
        : "",
    },
    {
      label: t("career.work.detail_request", "부탁하신 말"),
      value: requestText ?? "",
      note: requestText && requestAt ? text.formatWhen(requestAt, schedule.timezone) : "",
    },
  ].filter((row) => row.value) as { label: string; value: string; note?: string }[];

  return (
    <div className="space-y-5">
      <CareerPageBack label={backLabel} onBack={onBack}>
        <WorkBackButton label={backLabel} onClick={onBack} />
      </CareerPageBack>
      <h2 className="px-1 text-[20px] font-medium leading-7 text-neutral-primary">
        {text.title(schedule)}
      </h2>
      {isCareerScheduleSwitchable(schedule) && (
        <GroupedList>
          <div className="flex min-h-[52px] items-center gap-3 py-3">
            <span className="min-w-0 flex-1 text-[15px] leading-6">
              {t("career.work.detail_switch", "이 작업 실행하기")}
            </span>
            <AppleSwitch
              checked={schedule.status === "active"}
              disabled={busy}
              aria-label={t("career.work.detail_switch", "이 작업 실행하기")}
              onCheckedChange={(on) => {
                setCancelPressed(false);
                onAction(schedule, on ? "resume" : "pause");
              }}
            />
          </div>
        </GroupedList>
      )}
      <GroupedList asChild>
        <dl>
          {rows.map((row) => (
            <div key={row.label} className="py-3.5">
              <dt className="text-[13px] leading-5 text-neutral-600">
                {row.label}
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-6 text-neutral-primary">
                {row.value}
              </dd>
              {row.note && (
                <dd className="mt-1 text-[12px] leading-4 text-neutral-600">
                  {row.note}
                </dd>
              )}
            </div>
          ))}
        </dl>
      </GroupedList>
      {["active", "paused", "triggered"].includes(schedule.status) && (
        <div className="px-1">
          <BareButton
            type="button"
            disabled={busy}
            pending={Boolean(busy) && cancelPressed}
            onClick={() => {
              setCancelPressed(true);
              onAction(schedule, "cancel");
            }}
            className="min-h-11 text-sm text-critical disabled:opacity-55"
          >
            {t("career.work.cancel_task", "작업 취소")}
          </BareButton>
        </div>
      )}
    </div>
  );
}

/** The schedule helpers Harper's panel in theme B draws its own rows with. */
export {
  isEnded as isCareerScheduleEnded,
  isRecurring as isCareerScheduleRecurring,
  ordered as orderCareerSchedules,
  useScheduleText as useCareerScheduleText,
};

/** The arrow back above an opened item, where the screen has no panel bar to hold it (theme A, mobile). */
export function WorkBackButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <BareButton
      type="button"
      onClick={onClick}
      className="-ml-1 inline-flex min-h-9 items-center gap-1.5 px-1 text-sm text-neutral-600 hover:text-neutral-primary"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {label}
    </BareButton>
  );
}
