import { useState } from "react";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { harperActivityDay } from "@/lib/career/harperActivity";

/**
 * Names a calendar day (YYYY-MM-DD) for a list heading in Harper's panel: 오늘, 어제, then the date. Today is read
 * in `timeZone` when the panel opens (the runtime's zone when none is given).
 */
export function useHarperDayLabel(timeZone?: string) {
  const t = useCareerT();
  const { locale } = useMessages();
  const [today] = useState(() => harperActivityDay(Date.now(), timeZone));
  const before = new Date(`${today}T00:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  const yesterday = before.toISOString().slice(0, 10);
  return (day: string) => {
    if (day === today) return t("career.dots.harper.day.today", "오늘");
    if (day === yesterday) return t("career.dots.harper.day.yesterday", "어제");
    const date = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return day;
    return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
      timeZone: "UTC",
      year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
      month: "long",
      day: "numeric",
    }).format(date);
  };
}

/** The clock time of a moment, as a row shows it under its day's heading. */
export function useHarperClockTime() {
  const { locale } = useMessages();
  return (at: string) => {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  };
}
