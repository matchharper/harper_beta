import type {
  CareerHistoryOpportunity,
  CareerTalentDocument,
} from "@/components/career/types";
import type { CareerActionItem } from "@/lib/career/actionItems";
import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";
import type { CareerBackgroundWork } from "@/lib/career/backgroundWork/types";
import type {
  CareerContentKind,
  CareerContentSuggestion,
} from "@/lib/career/contentSuggestions";

/**
 * What Harper did for the person, as one list (Harper's panel in theme B, 활동). There is no feed on the server:
 * each kind is read from the record the client already holds for it, at the time that record gives. An entry is
 * something that changes what the person has or has to do: opportunities recommended, an application prepared or
 * submitted, a company asked for a connection or connected, a to-do proposed, something to read or attend found, a
 * document written, a background job finished. A record without a usable time is left out, never dated by a guess.
 * Pure: the same sources and time zone give the same list.
 */

export type HarperActivityOpportunity = Pick<
  CareerHistoryOpportunity,
  | "id"
  | "roleId"
  | "companyName"
  | "title"
  | "recommendedAt"
  | "isUserAdded"
  | "internalProgress"
  | "companyRequestIntroProgress"
>;
export type HarperActivityApplication = Pick<
  CareerApplicationProgress,
  "id" | "kind" | "companyName" | "title" | "status" | "steps" | "submittedAt"
>;
export type HarperActivityBackgroundWork = Pick<
  CareerBackgroundWork,
  "id" | "title" | "status" | "finishedAt"
>;
export type HarperActivityActionItem = Pick<CareerActionItem, "id" | "title" | "createdAt">;
export type HarperActivityContentSuggestion = Pick<
  CareerContentSuggestion,
  "id" | "kind" | "title" | "url" | "createdAt"
>;
export type HarperActivityDocument = Pick<
  CareerTalentDocument,
  "id" | "kind" | "fileName" | "originType" | "createdAt"
>;

export type HarperActivitySources = {
  opportunities?: readonly HarperActivityOpportunity[];
  applications?: readonly HarperActivityApplication[];
  backgroundWorks?: readonly HarperActivityBackgroundWork[];
  actionItems?: readonly HarperActivityActionItem[];
  contentSuggestions?: readonly HarperActivityContentSuggestion[];
  documents?: readonly HarperActivityDocument[];
};

export type HarperActivityOpportunityRef = {
  opportunityId: string;
  roleId: string;
  companyName: string;
  title: string;
};

export type HarperActivityItem = {
  /** Stable across rebuilds: the kind and the record (or the day) it stands for. */
  id: string;
  /** When it happened. ISO 8601. */
  at: string;
} & (
  | {
      /** A day's recommendations as one entry. */
      kind: "recommended";
      count: number;
      /** The companies recommended that day, newest first, each once. */
      companies: string[];
      /** The opportunity itself when the day has one. */
      opportunity: HarperActivityOpportunityRef | null;
    }
  | {
      kind: "application_prepared" | "application_submitted";
      /** The role id, or the opportunity id when `applicationKind` is "opportunity". */
      applicationId: string;
      applicationKind: "role" | "opportunity";
      companyName: string | null;
      title: string | null;
    }
  | ({
      kind: "connection_requested" | "connected" | "message_relayed";
    } & HarperActivityOpportunityRef)
  | { kind: "todo_suggested"; title: string }
  | {
      kind: "content_suggested";
      suggestionId: string;
      contentKind: CareerContentKind;
      title: string;
      url: string;
    }
  | {
      kind: "document_written";
      documentId: string;
      /** The document's kind as stored ("resume", "document", …). */
      documentKind: string;
      fileName: string;
    }
  | { kind: "background_finished"; title: string }
);

export type HarperActivityKind = HarperActivityItem["kind"];

/** Documents Harper wrote: a resume it generated, or a document it authored. */
const HARPER_DOCUMENT_ORIGINS = new Set(["harper_generated_resume", "harper_authored_document"]);
/** An accepted internal opportunity whose introduction never went to the company (talentOpportunity.ts). */
const NOT_INTRODUCED_CODES = new Set(["not_shared_with_company", "rejected_by_talent"]);

const timeOf = (value: string | null | undefined) => {
  const ms = Date.parse(value ?? "");
  return Number.isFinite(ms) ? ms : null;
};
const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * The calendar day (YYYY-MM-DD) a time falls on in `timeZone`; the runtime's zone when none is given. Empty for a
 * value that is not a time.
 */
export function harperActivityDay(at: string | number | Date, timeZone?: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const key = timeZone ?? "";
  let formatter = dayFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormatters.set(key, formatter);
  }
  const parts = new Map(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
}

const opportunityRef = (item: HarperActivityOpportunity): HarperActivityOpportunityRef => ({
  opportunityId: item.id,
  roleId: item.roleId,
  companyName: item.companyName,
  title: item.title,
});

/** One entry per day Harper recommended something; a day with one opportunity names it. */
function recommendations(
  opportunities: readonly HarperActivityOpportunity[],
  timeZone: string | undefined
) {
  const byDay = new Map<string, { item: HarperActivityOpportunity; time: number }[]>();
  for (const item of opportunities) {
    // What the person added themselves is theirs, not a recommendation.
    if (item.isUserAdded) continue;
    const time = timeOf(item.recommendedAt);
    if (time === null) continue;
    const day = harperActivityDay(time, timeZone);
    const group = byDay.get(day);
    if (group) group.push({ item, time });
    else byDay.set(day, [{ item, time }]);
  }
  return [...byDay].map<HarperActivityItem>(([day, group]) => {
    const newestFirst = [...group].sort(
      (left, right) => right.time - left.time || compareText(left.item.id, right.item.id)
    );
    return {
      id: `recommended:${day}`,
      kind: "recommended",
      at: newestFirst[0].item.recommendedAt,
      count: newestFirst.length,
      companies: [
        ...new Set(newestFirst.map(({ item }) => item.companyName.trim()).filter(Boolean)),
      ],
      opportunity: newestFirst.length === 1 ? opportunityRef(newestFirst[0].item) : null,
    };
  });
}

/**
 * Harper asked a company to meet the person (dated when the person accepted the proposal, which is when the
 * introduction goes out), the two connected, or Harper passed the person's message on.
 */
function connections(opportunities: readonly HarperActivityOpportunity[]) {
  const items: HarperActivityItem[] = [];
  for (const item of opportunities) {
    const internal = item.internalProgress;
    const intro = item.companyRequestIntroProgress;
    if (internal && !NOT_INTRODUCED_CODES.has(internal.code)) {
      items.push({
        id: `connection_requested:${item.id}`,
        kind: "connection_requested",
        at: internal.acceptedAt,
        ...opportunityRef(item),
      });
    }
    const connectedAt =
      intro?.connectedAt ?? (internal?.stage === "connected" ? internal.stageChangedAt : null);
    if (connectedAt) {
      items.push({
        id: `connected:${item.id}`,
        kind: "connected",
        at: connectedAt,
        ...opportunityRef(item),
      });
    }
    if (intro?.latestCandidateRelayStatus === "sent" && intro.latestCandidateRelayAt) {
      items.push({
        id: `message_relayed:${item.id}`,
        kind: "message_relayed",
        at: intro.latestCandidateRelayAt,
        ...opportunityRef(item),
      });
    }
  }
  return items;
}

/** An application Harper filled in, and one it submitted, each at the time its step finished. */
function applications(list: readonly HarperActivityApplication[]) {
  const items: HarperActivityItem[] = [];
  for (const app of list) {
    const applicationKind: "role" | "opportunity" = app.kind ?? "role";
    const about = {
      applicationId: app.id,
      applicationKind,
      companyName: app.companyName,
      title: app.title,
    };
    const fill = app.steps.find((step) => step.key === "fill");
    if (fill?.state === "done" && fill.at) {
      items.push({
        id: `application_prepared:${app.id}`,
        kind: "application_prepared",
        at: fill.at,
        ...about,
      });
    }
    if (app.status !== "submitted") continue;
    const submit = app.steps.find((step) => step.key === "submit");
    const submittedAt = app.submittedAt ?? (submit?.state === "done" ? submit.at : undefined);
    if (submittedAt) {
      items.push({
        id: `application_submitted:${app.id}`,
        kind: "application_submitted",
        at: submittedAt,
        ...about,
      });
    }
  }
  return items;
}

/** Everything Harper did that the sources record, newest first. */
export function buildHarperActivity(
  sources: HarperActivitySources,
  options: { timeZone?: string } = {}
): HarperActivityItem[] {
  const opportunities = sources.opportunities ?? [];
  const items: HarperActivityItem[] = [
    ...recommendations(opportunities, options.timeZone),
    ...connections(opportunities),
    ...applications(sources.applications ?? []),
  ];
  for (const work of sources.backgroundWorks ?? []) {
    // Work the person stopped is theirs to know; only work Harper finished is listed.
    if (work.status !== "done" || !work.finishedAt) continue;
    items.push({
      id: `background_finished:${work.id}`,
      kind: "background_finished",
      at: work.finishedAt,
      title: work.title.trim(),
    });
  }
  for (const item of sources.actionItems ?? []) {
    if (!item.createdAt) continue;
    items.push({
      id: `todo_suggested:${item.id}`,
      kind: "todo_suggested",
      at: item.createdAt,
      title: item.title.trim(),
    });
  }
  for (const item of sources.contentSuggestions ?? []) {
    items.push({
      id: `content_suggested:${item.id}`,
      kind: "content_suggested",
      at: item.createdAt,
      suggestionId: item.id,
      contentKind: item.kind,
      title: item.title.trim(),
      url: item.url,
    });
  }
  for (const document of sources.documents ?? []) {
    if (!HARPER_DOCUMENT_ORIGINS.has(document.originType ?? "")) continue;
    items.push({
      id: `document_written:${document.id}`,
      kind: "document_written",
      at: document.createdAt,
      documentId: document.id,
      documentKind: document.kind,
      fileName: document.fileName.trim(),
    });
  }
  // A time that does not parse drops the entry here, whichever source it came from.
  return items
    .map((item) => ({ item, time: timeOf(item.at) }))
    .filter((entry): entry is { item: HarperActivityItem; time: number } => entry.time !== null)
    .sort((left, right) => right.time - left.time || compareText(left.item.id, right.item.id))
    .map(({ item }) => item);
}

export type HarperActivityDay = { day: string; items: HarperActivityItem[] };

/** The list cut into calendar days in `timeZone`, in the order given (newest first from buildHarperActivity). */
export function groupHarperActivityByDay(
  items: readonly HarperActivityItem[],
  options: { timeZone?: string } = {}
): HarperActivityDay[] {
  const days = new Map<string, HarperActivityItem[]>();
  for (const item of items) {
    const day = harperActivityDay(item.at, options.timeZone);
    const group = days.get(day);
    if (group) group.push(item);
    else days.set(day, [item]);
  }
  return [...days].map(([day, dayItems]) => ({ day, items: dayItems }));
}
