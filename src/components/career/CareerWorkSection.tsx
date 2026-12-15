import { useRef } from "react";
import { useRouter } from "next/router";
import { ChevronRight } from "lucide-react";
import {
  useCareerJournalQuery,
  useCareerScheduleDetail,
} from "@/hooks/career/useCareerWork";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { BareButton, MuteButton as Button } from "@/components/ui/button";
import { GroupedList } from "@/components/ui/grouped-list";
import RichText from "@/components/ui/rich-text";
import { TabBoxes } from "@/components/ui/tab-boxes";
import { journalDisplayText } from "@/lib/career/journalDisplay";
import type { JournalListEntry } from "@/lib/career/workspace/adapters/journal";
import { careerPanelScroller } from "./careerPanelScroller";
import { CareerPageBack } from "./dots/CareerDotsPanelChrome";
import {
  CareerScheduleDetail,
  CareerSchedulesView,
  WorkBackButton,
  useCareerSchedules,
} from "./CareerAutomationSettingsSection";

type WorkTab = "schedules" | "journal";

/** What Harper's nightly review wrote down about each piece of work (harness 4.6). */
export function useCareerJournal() {
  const t = useCareerT();
  const query = useCareerJournalQuery();
  const pages = query.data?.pages ?? [];
  return {
    entries: pages.flatMap((page) => page.entries),
    total: pages[0]?.total ?? null,
    hasMore: Boolean(query.hasNextPage),
    loading: query.isPending,
    loadingMore: query.isFetchingNextPage,
    error: query.isError
      ? t("career.work.journal_load_failed", "수행한 작업을 불러오지 못했어요. 다시 시도해 주세요.")
      : "",
    reload: () => void query.refetch(),
    loadMore: () => void query.fetchNextPage(),
  };
}

function useDayLabel() {
  const { locale } = useMessages();
  const thisYear = new Date().getFullYear();
  return (day: string) => {
    const date = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return day;
    return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
      timeZone: "UTC",
      year: date.getUTCFullYear() === thisYear ? undefined : "numeric",
      month: "long",
      day: "numeric",
      weekday: "long",
    }).format(date);
  };
}

/** Entry titles grouped by the day they record, newest day first. */
export function CareerJournalList({
  entries,
  onOpen,
}: {
  entries: JournalListEntry[];
  onOpen: (entry: JournalListEntry) => void;
}) {
  const dayLabel = useDayLabel();
  const days: { day: string; entries: JournalListEntry[] }[] = [];
  for (const entry of entries) {
    const last = days[days.length - 1];
    if (last?.day === entry.day) last.entries.push(entry);
    else days.push({ day: entry.day, entries: [entry] });
  }

  return (
    <div className="space-y-6">
      {days.map(({ day, entries: dayEntries }) => (
        <section key={day} aria-label={dayLabel(day)}>
          <h3 className="mb-2 px-1 text-[13px] font-medium leading-5 text-neutral-600">
            <time dateTime={day}>{dayLabel(day)}</time>
          </h3>
          <GroupedList asChild>
            <ol>
              {dayEntries.map((entry) => (
                <li key={entry.id}>
                  <BareButton
                    type="button"
                    onClick={() => onOpen(entry)}
                    className="flex min-h-[52px] w-full items-center gap-3 py-3 text-left"
                  >
                    <span className="min-w-0 flex-1 text-[15px] leading-6 text-neutral-primary">
                      {entry.title}
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 text-neutral-soft"
                    />
                  </BareButton>
                </li>
              ))}
            </ol>
          </GroupedList>
        </section>
      ))}
    </div>
  );
}

/** One entry in full, opened from the list. */
export function CareerJournalDetail({
  entry,
  backLabel,
  onBack,
}: {
  entry: JournalListEntry;
  backLabel: string;
  onBack: () => void;
}) {
  const dayLabel = useDayLabel();
  const body = journalDisplayText(entry.content);
  return (
    <article className="space-y-5">
      <CareerPageBack label={backLabel} onBack={onBack}>
        <WorkBackButton label={backLabel} onClick={onBack} />
      </CareerPageBack>
      <header className="px-1">
        <p className="text-[13px] leading-5 text-neutral-600">
          <time dateTime={entry.day}>{dayLabel(entry.day)}</time>
        </p>
        <h2 className="mt-1 text-[20px] font-medium leading-7 text-neutral-primary">
          {entry.title}
        </h2>
      </header>
      {body && (
        <GroupedList className="py-4">
          <RichText variant="career" typography="body-sm">
            {body}
          </RichText>
        </GroupedList>
      )}
    </article>
  );
}

/**
 * The work list: what is scheduled and what Harper has done. The tab and the opened item live in
 * the URL (`workTab`, `workItem`), so back closes an opened item.
 */
export function CareerWorkSection() {
  const t = useCareerT();
  const router = useRouter();
  const tab: WorkTab = router.query.workTab === "done" ? "journal" : "schedules";
  const itemId = typeof router.query.workItem === "string" ? router.query.workItem : null;
  const schedules = useCareerSchedules();
  const journal = useCareerJournal();
  const detail = useCareerScheduleDetail(tab === "schedules" ? itemId : null);
  const openedHere = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const scheduledLabel = t("career.work.scheduled", "예약된 작업들");
  const doneLabel = t("career.work.journal", "수행한 작업들");

  const setQuery = (patch: Record<string, string | null>, mode: "push" | "replace") => {
    const query = { ...router.query };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete query[key];
      else query[key] = value;
    }
    void router[mode]({ pathname: router.pathname, query }, undefined, {
      shallow: true,
      scroll: false,
    });
  };
  const scrollTop = () =>
    careerPanelScroller(root.current)?.scrollTo({ top: 0 });
  const open = (id: string) => {
    openedHere.current = true;
    setQuery({ workItem: id }, "push");
    scrollTop();
  };
  const back = () => {
    if (openedHere.current) {
      openedHere.current = false;
      router.back();
    } else setQuery({ workItem: null }, "replace");
  };

  const schedule = tab === "schedules" && itemId ? schedules.schedules.find((item) => item.id === itemId) : undefined;
  const entry = tab === "journal" && itemId ? journal.entries.find((item) => item.id === itemId) : undefined;
  const listLoading = tab === "schedules" ? schedules.loading : journal.loading;

  if (itemId && (schedule || entry || !listLoading))
    return (
      <div ref={root}>
        {schedule ? (
          <CareerScheduleDetail
            schedule={schedule}
            requestText={detail.data?.last_change?.source_message_text?.trim() || null}
            requestAt={detail.data?.last_change?.source_message_created_at ?? null}
            busy={schedules.busy === schedule.id}
            backLabel={scheduledLabel}
            onBack={back}
            onAction={(item, action) => void schedules.act(item, action)}
          />
        ) : entry ? (
          <CareerJournalDetail entry={entry} backLabel={doneLabel} onBack={back} />
        ) : (
          <div className="space-y-4">
            <CareerPageBack label={tab === "schedules" ? scheduledLabel : doneLabel} onBack={back}>
              <WorkBackButton label={tab === "schedules" ? scheduledLabel : doneLabel} onClick={back} />
            </CareerPageBack>
            <p className="py-6 text-center text-sm text-neutral-muted">
              {t("career.work.not_found", "이 작업을 찾을 수 없어요.")}
            </p>
          </div>
        )}
      </div>
    );

  return (
    <div ref={root} className="space-y-5">
      <TabBoxes
        aria-label={t("career.work.title", "작업")}
        activeValue={tab}
        onValueChange={(next) =>
          setQuery({ workTab: next === "journal" ? "done" : null, workItem: null }, "replace")
        }
        variant="neutral"
        animateSelection
        items={[
          {
            value: "schedules",
            label: scheduledLabel,
            count: schedules.loading ? undefined : (schedules.total ?? undefined),
          },
          {
            value: "journal",
            label: doneLabel,
            count: journal.loading ? undefined : (journal.total ?? undefined),
          },
        ]}
      />
      <div role="tabpanel">
        {tab === "schedules" ? (
          <CareerSchedulesView state={schedules} onOpen={(item) => open(item.id)} />
        ) : journal.loading ? (
          <p className="text-sm text-neutral-muted">
            {t("career.automation.loading", "불러오는 중…")}
          </p>
        ) : (
          <div className="space-y-3">
            {journal.error && (
              <div className="flex flex-wrap items-center gap-3">
                <p role="alert" className="text-sm text-critical">
                  {journal.error}
                </p>
                <Button size="sm" onClick={journal.reload}>
                  {t("career.automation.retry", "다시 불러오기")}
                </Button>
              </div>
            )}
            {!journal.error && !journal.entries.length && (
              <p className="py-6 text-center text-sm text-neutral-muted">
                {t(
                  "career.work.journal_empty",
                  "아직 수행한 작업이 없어요. Harper가 하루를 돌아보며 그날 한 일을 여기에 남겨요."
                )}
              </p>
            )}
            <CareerJournalList entries={journal.entries} onOpen={(item) => open(item.id)} />
            {journal.hasMore && (
              <Button
                size="sm"
                disabled={journal.loadingMore}
                onClick={journal.loadMore}
              >
                {t("career.automation.more", "더 보기")}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
