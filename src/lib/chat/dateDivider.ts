// Made once per language: the chat lays out its dividers again with every streamed word, and building an Intl
// formatter costs far more than using one.
const formatters = new Map<
  string,
  { day: Intl.DateTimeFormat; relative: Intl.RelativeTimeFormat; time: Intl.DateTimeFormat }
>();
function formattersFor(language: string) {
  let found = formatters.get(language);
  if (!found) {
    found = {
      day: new Intl.DateTimeFormat(language, { month: "long", day: "numeric", weekday: "long" }),
      relative: new Intl.RelativeTimeFormat(language, { numeric: "auto" }),
      time: new Intl.DateTimeFormat(language, { hour: "numeric", minute: "2-digit", hour12: true }),
    };
    formatters.set(language, found);
  }
  return found;
}

export function formatChatDateDividerLabel(
  createdAt: string,
  locale: "ko" | "en",
  now = new Date()
) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";

  const language = locale === "ko" ? "ko-KR" : "en-US";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const relativeDay =
    date.toDateString() === now.toDateString()
      ? 0
      : date.toDateString() === yesterday.toDateString()
        ? -1
        : null;
  const format = formattersFor(language);
  let dateLabel =
    relativeDay === null
      ? format.day.format(date)
      : format.relative.format(relativeDay, "day");
  if (locale === "en") {
    dateLabel = dateLabel.charAt(0).toUpperCase() + dateLabel.slice(1);
  }
  const timeLabel = format.time.format(date);

  return `${dateLabel}${locale === "en" ? " at " : " "}${timeLabel}`;
}
