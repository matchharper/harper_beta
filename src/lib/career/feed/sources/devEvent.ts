import { type FeedDraft } from "../types";

/**
 * Dev-Event (github.com/brave-people/Dev-Event): a public list of developer events in Korea kept as one README.
 * Each entry is a title with its link, then lines for 분류 (online or the district, free or paid, the type, the
 * field), 주최 (organizer) and either 일시 (when it takes place) or 접수 (when sign-up is open). The list's own
 * type says what it is: 대회 (a contest) and 교육 (a course or cohort) are things to apply for, the rest (모임,
 * 세미나, ...) somewhere to go. Read as text, no model.
 */
const README = "https://raw.githubusercontent.com/brave-people/Dev-Event/master/README.md";
const KST = "+09:00";
const APPLY_TYPES = new Set(["대회", "교육"]);

/** "12. 14(월) 19:00" under a "26년 12월" heading. A month far from the heading's belongs to the year next to it. */
function dateAt(text: string, heading: { year: number; month: number }, endOfDay: boolean) {
  const match = text.match(/(\d{1,2})\.\s*(\d{1,2})(?:\([^)]*\))?(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!match) return null;
  const month = Number(match[1]), day = Number(match[2]);
  const year = month - heading.month > 6 ? heading.year - 1 : heading.month - month > 6 ? heading.year + 1 : heading.year;
  const time = match[3] ? `${match[3].padStart(2, "0")}:${match[4]}:00` : endOfDay ? "23:59:00" : "00:00:00";
  const value = new Date(`${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${time}${KST}`);
  return Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

export function parseDevEvent(markdown: string, now: Date): FeedDraft[] {
  const drafts: FeedDraft[] = [];
  let heading: { year: number; month: number } | null = null;
  const lines = markdown.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const section = lines[index].match(/^##\s+`(\d{2})년\s+(\d{1,2})월`/);
    if (section) { heading = { year: 2000 + Number(section[1]), month: Number(section[2]) }; continue; }
    const entry = lines[index].match(/^- __\[(.+)\]\((https?:\/\/[^)\s]+)\)__\s*$/);
    if (!entry || !heading) continue;
    const fields: Record<string, string> = {};
    for (let next = index + 1; next < lines.length; next += 1) {
      const field = lines[next].match(/^\s+-\s+([^:]+):\s*(.+)$/);
      if (!field) break;
      fields[field[1].trim()] = field[2].trim();
    }
    const tags = [...(fields["분류"] ?? "").matchAll(/`([^`]+)`/g)].map(match => match[1]);
    const place = tags.map(tag => tag.match(/^오프라인\((.+)\)$/)?.[1]).find(Boolean) ?? null;
    const period = fields["접수"] ?? fields["일시"] ?? "";
    const [from, to] = period.split("~").map(part => part.trim());
    const signUp = Boolean(fields["접수"]);
    const kind = tags.some(tag => APPLY_TYPES.has(tag)) ? "apply" as const : "meet" as const;
    const startsAt = from ? dateAt(from, heading, false) : null;
    const endsAt = dateAt(to || from || "", heading, true);
    if (!endsAt || Date.parse(endsAt) < now.getTime()) continue;
    drafts.push({
      kind,
      source: "dev_event",
      sourceKey: entry[2],
      url: entry[2],
      title: entry[1].trim(),
      body: null,
      countries: ["KR"],
      location: place,
      startsAt: signUp ? null : startsAt,
      endsAt: signUp ? null : endsAt,
      deadline: signUp ? endsAt : null,
      expiresAt: endsAt,
      facts: {
        online: !place,
        host: fields["주최"] ?? null,
        tags: tags.filter(tag => !/^오프라인\(/.test(tag)),
        opensAt: signUp ? startsAt : null,
        language: "ko",
      },
    });
  }
  return drafts;
}

export async function collectDevEvent(args: { now: Date; fetchText?: (url: string) => Promise<string> }) {
  const read = args.fetchText ?? (async (url: string) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Dev-Event answered ${response.status}`);
    return response.text();
  });
  const drafts = parseDevEvent(await read(README), args.now);
  return { drafts, report: { entries: drafts.length } };
}

/** The short links of entries hosted on Luma, so the Luma collector reads those events and their organizers. */
export const lumaSlugs = (drafts: FeedDraft[]) => drafts.flatMap(draft => {
  const match = draft.url?.match(/^https?:\/\/(?:www\.)?(?:lu\.ma|luma\.com)\/([A-Za-z0-9_-]+)\/?(?:[?#].*)?$/);
  return match ? [match[1]] : [];
});
