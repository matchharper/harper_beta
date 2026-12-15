import { useCareerT } from "@/i18n/useCareerT";
import { journalDisplayText } from "@/lib/career/journalDisplay";
import type { JournalListEntry } from "@/lib/career/workspace/adapters/journal";
import type { useCareerJournal } from "../../CareerWorkSection";
import { useHarperDayLabel } from "./harperDays";
import {
  HarperEmpty,
  HarperLoadError,
  HarperMoreButton,
  HarperRow,
  HarperRowsSkeleton,
  HarperSection,
} from "./HarperRows";

/** Journal entries carry the day they record as a day in Seoul (workspace/adapters/journal.ts). */
const JOURNAL_TIME_ZONE = "Asia/Seoul";

/**
 * 정리한 작업: what Harper wrote down about each piece of work when it looked back on the day, newest first under
 * the day it records. A row opens the entry in full.
 */
export function HarperNotesTab({
  journal,
  onOpen,
}: {
  journal: ReturnType<typeof useCareerJournal>;
  onOpen: (entry: JournalListEntry) => void;
}) {
  const t = useCareerT();
  const dayLabel = useHarperDayLabel(JOURNAL_TIME_ZONE);
  if (journal.loading)
    return (
      <HarperRowsSkeleton
        label={t("career.dots.harper.notes.loading", "정리한 작업을 불러오고 있어요")}
      />
    );

  const days: { day: string; entries: JournalListEntry[] }[] = [];
  for (const entry of journal.entries) {
    const last = days[days.length - 1];
    if (last?.day === entry.day) last.entries.push(entry);
    else days.push({ day: entry.day, entries: [entry] });
  }

  return (
    <>
      {journal.error ? <HarperLoadError message={journal.error} onRetry={journal.reload} /> : null}
      {!journal.error && !journal.entries.length ? (
        <HarperEmpty>{t("career.dots.harper.notes.empty", "아직 정리한 작업이 없어요")}</HarperEmpty>
      ) : null}
      {days.map(({ day, entries }) => (
        <HarperSection key={day} title={<time dateTime={day}>{dayLabel(day)}</time>}>
          {entries.map((entry) => (
            <HarperRow
              key={entry.id}
              emoji="📒"
              title={entry.title}
              detail={journalDisplayText(entry.content).replace(/\s+/g, " ")}
              detailLines={2}
              onSelect={() => onOpen(entry)}
            />
          ))}
        </HarperSection>
      ))}
      {journal.hasMore ? (
        <HarperMoreButton loading={journal.loadingMore} onClick={journal.loadMore} />
      ) : null}
    </>
  );
}
