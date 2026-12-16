import type {
  CareerApplicationProgress,
  CareerApplicationStepKey,
} from "@/lib/career/applicationProgress/types";
import { isCareerHistoryOpportunityExpired } from "../../history/opportunityPostingStatus";
import { getSavedOpportunityManagementStatus } from "../../history/savedOpportunityStatus";
import type { CareerHistoryOpportunity, CareerTalentRoleActivity } from "../../types";

/**
 * Theme B's 진행 상황 page, as data. Every opportunity the person kept sits in exactly one section, picked by what it
 * asks of them now: something only they can do, something Harper is doing, something they only saved, something
 * already sent. The row says no more than a record backs: "Harper가 제출" needs Harper's own submission record, and
 * "직접 지원으로 표시" needs the record that the person moved the stage.
 */
export type ProgressSection = "needs_you" | "preparing" | "saved" | "applied" | "ended";

/** The dot before a row's status: attention waits on the person, working is Harper, positive has gone out. */
export type ProgressTone = "attention" | "working" | "idle" | "positive" | "ended";

export type ProgressStatusKey =
  /** The application's own line, the same one the chat panel shows (statusLine). */
  | "application"
  | "meeting"
  | "closing"
  | "saved"
  | "harper_submitted"
  | "marked_applied"
  | "applied"
  | "in_progress"
  | "offer"
  | "closed"
  | "kept";

export type ProgressNextAction =
  | { kind: "answer_form"; formId: number }
  | { kind: "open_browser"; sessionId: string }
  /** Harper waits for an answer in the chat. */
  | { kind: "reply_in_chat" }
  /** The application stopped; what happened is in the chat. */
  | { kind: "see_chat" }
  | { kind: "apply" };

export type ProgressRowStatus = {
  section: ProgressSection;
  status: ProgressStatusKey;
  tone: ProgressTone;
  /** The one button on the row. null: the row only opens the opportunity. */
  next: ProgressNextAction | null;
  /** The moment the status names: when it went out, when the meeting starts, when the posting closes. ISO 8601. */
  at: string | null;
  /** While Harper prepares an application: the step it is on, and which of the three it is (1 to 3). */
  step: { key: CareerApplicationStepKey; number: number } | null;
};

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** A saved posting closing within this many days is something to act on now. */
export const PROGRESS_CLOSING_SOON_DAYS = 7;

const row = (
  section: ProgressSection,
  status: ProgressStatusKey,
  tone: ProgressTone,
  rest: Partial<Pick<ProgressRowStatus, "next" | "at" | "step">> = {}
): ProgressRowStatus => ({ section, status, tone, next: null, at: null, step: null, ...rest });

/** The step the application is on: the first one not finished. */
function applicationStep(application: CareerApplicationProgress): ProgressRowStatus["step"] {
  const index = application.steps.findIndex(
    (step) => step.state !== "done" && step.state !== "skipped"
  );
  const step = application.steps[index < 0 ? application.steps.length - 1 : index];
  return step ? { key: step.key, number: (index < 0 ? application.steps.length - 1 : index) + 1 } : null;
}

function applicationAction(application: CareerApplicationProgress): ProgressNextAction {
  const action = application.action;
  if (action?.kind === "answer_form") return { kind: "answer_form", formId: action.formId };
  if (action?.kind === "open_browser") return { kind: "open_browser", sessionId: action.sessionId };
  // A closed login browser, a stopped run and a turn on hold all go on from the chat.
  return { kind: "reply_in_chat" };
}

/** Harper tried and could not submit. A stop the person asked for, or a closed posting, is not a failure to show. */
const failedToSubmit = (application: CareerApplicationProgress) =>
  application.status === "failed" &&
  application.failure?.reason !== "stopped" &&
  application.failure?.reason !== "closed";

/**
 * Who moved the stage, when the server sends it. talent_role_activity.metadata.actor holds it ("harper_submission":
 * Harper's confirmed submission; "user": the person's own status change; "harper": Harper recording what the person
 * said), but the opportunity payload does not carry it yet, so today this reads null and the row stays neutral.
 */
function stageActor(activity: CareerTalentRoleActivity): string | null {
  const actor = (activity as CareerTalentRoleActivity & { actor?: unknown }).actor;
  return typeof actor === "string" ? actor : null;
}

/** The newest record of this opportunity moving to 지원함. Loaded with the opportunity's timeline, not with lists. */
function appliedActivity(item: CareerHistoryOpportunity) {
  return (item.talentRoleActivities ?? [])
    .filter((activity) => activity.kind === "saved_stage_changed" && activity.savedStage === "applied")
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))[0];
}

function meetingAhead(item: CareerHistoryOpportunity, now: number) {
  const meeting = item.upcomingMeeting;
  if (!meeting) return null;
  const start = Date.parse(meeting.startAt);
  if (!Number.isFinite(start)) return null;
  // A meeting set for a day, with no time, counts through that day; a timed one until it ends.
  const end = meeting.calendarDate
    ? start + DAY_MS
    : meeting.endAt && Number.isFinite(Date.parse(meeting.endAt))
      ? Date.parse(meeting.endAt)
      : start + HOUR_MS;
  return end >= now ? meeting : null;
}

/**
 * Where one row belongs and what it says. `item` is the person's opportunity when the lists have it; `application`
 * is Harper's delegated application for it in this conversation, when there is one. null: nothing to show (an
 * application that ended with no opportunity beside it).
 */
export function getProgressRowStatus({
  item,
  application,
  now,
}: {
  item: CareerHistoryOpportunity | null;
  application: CareerApplicationProgress | null;
  now: number;
}): ProgressRowStatus | null {
  const stage = item ? getSavedOpportunityManagementStatus(item) : null;

  if (application) {
    // An application that is moving shows wherever the opportunity itself stands.
    if (application.status === "needs_you") {
      return row("needs_you", "application", "attention", {
        next: applicationAction(application),
        step: applicationStep(application),
      });
    }
    if (application.status === "running" || application.status === "waiting") {
      return row("preparing", "application", "working", { step: applicationStep(application) });
    }
    // A finished one only while the opportunity has not moved past it (the person may have applied since).
    if (failedToSubmit(application) && (stage === null || stage === "saved")) {
      return row("needs_you", "application", "attention", { next: { kind: "see_chat" } });
    }
    if (
      application.status === "submitted" &&
      (stage === null || stage === "saved" || stage === "applied")
    ) {
      return row("applied", "harper_submitted", "positive", {
        at: application.submittedAt ?? application.updatedAt,
      });
    }
  }
  if (!item || !stage) return null;

  if (stage === "closed") return row("ended", "closed", "ended");
  if (stage === "hidden") return row("ended", "kept", "ended");

  const meeting = meetingAhead(item, now);
  if (meeting) return row("needs_you", "meeting", "attention", { at: meeting.startAt });

  if (stage === "offer") return row("applied", "offer", "positive");
  if (stage === "connected") return row("applied", "in_progress", "positive");
  if (stage === "applied") {
    const activity = appliedActivity(item);
    const actor = activity ? stageActor(activity) : null;
    return row(
      "applied",
      actor === "harper_submission" ? "harper_submitted" : actor === "user" ? "marked_applied" : "applied",
      "positive",
      { at: activity?.createdAt ?? null }
    );
  }

  const closesAt = item.expiresAt ? Date.parse(item.expiresAt) : Number.NaN;
  if (isProgressPostingExpired(item, now)) return row("saved", "saved", "idle");
  if (Number.isFinite(closesAt) && closesAt - now <= PROGRESS_CLOSING_SOON_DAYS * DAY_MS) {
    return row("needs_you", "closing", "attention", { next: { kind: "apply" }, at: item.expiresAt ?? null });
  }
  return row("saved", "saved", "idle", { next: { kind: "apply" } });
}

export type ProgressRow = {
  key: string;
  item: CareerHistoryOpportunity | null;
  application: CareerApplicationProgress | null;
  state: ProgressRowStatus;
};

export type ProgressSections = Record<Exclude<ProgressSection, "ended">, ProgressRow[]>;

const NEEDS_YOU_ORDER: Partial<Record<ProgressStatusKey, number>> = {
  application: 0,
  meeting: 1,
  closing: 2,
};
/** 지원했어요 leads with what has gone furthest, so an offer or an interview is not under a long run of applications. */
const APPLIED_ORDER: Partial<Record<ProgressStatusKey, number>> = {
  offer: 0,
  in_progress: 1,
};

/** Earliest first; a row without a time keeps its place after the ones that have one. */
const byTime = (left: string | null | undefined, right: string | null | undefined) => {
  const [a, b] = [left, right].map((value) => (value ? Date.parse(value) : Number.NaN));
  if (Number.isFinite(a) && Number.isFinite(b)) return a - b;
  return Number(Number.isFinite(b)) - Number(Number.isFinite(a));
};

/**
 * The page's sections from what is loaded: the person's kept opportunities (in the order their lists give) and
 * Harper's applications. An application whose opportunity is not loaded still gets its row, named by the application.
 */
export function buildProgressSections({
  items,
  applications,
  now,
}: {
  items: readonly CareerHistoryOpportunity[];
  applications: readonly CareerApplicationProgress[];
  now: number;
}): ProgressSections {
  const sections: ProgressSections = { needs_you: [], preparing: [], saved: [], applied: [] };
  const applicationById = new Map(applications.map((application) => [application.id, application]));
  const used = new Set<string>();
  const seen = new Set<string>();

  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const application = applicationById.get(item.roleId) ?? applicationById.get(item.id) ?? null;
    if (application) used.add(application.id);
    const state = getProgressRowStatus({ item, application, now });
    if (!state || state.section === "ended") continue;
    sections[state.section].push({ key: item.id, item, application, state });
  }
  for (const application of applications) {
    if (used.has(application.id)) continue;
    const state = getProgressRowStatus({ item: null, application, now });
    if (!state || state.section === "ended") continue;
    sections[state.section].push({
      key: `application:${application.id}`,
      item: null,
      application,
      state,
    });
  }

  // What Harper asks first, then meetings by when they start, then postings by when they close.
  sections.needs_you.sort(
    (left, right) =>
      (NEEDS_YOU_ORDER[left.state.status] ?? 9) - (NEEDS_YOU_ORDER[right.state.status] ?? 9) ||
      byTime(left.state.at, right.state.at)
  );
  // The application Harper touched last comes first.
  sections.preparing.sort((left, right) =>
    byTime(right.application?.updatedAt, left.application?.updatedAt)
  );
  // Furthest along first; within a stage the list's own order (newest first) stands.
  sections.applied.sort(
    (left, right) => (APPLIED_ORDER[left.state.status] ?? 2) - (APPLIED_ORDER[right.state.status] ?? 2)
  );
  return sections;
}

/**
 * A saved posting that can no longer be applied to: its own closed mark, then its deadline read against `now` like
 * every other time on the page. 진행 상황 keeps these under 완료 › 만료된 공고 instead of 저장함.
 */
export function isProgressPostingExpired(
  item: Pick<CareerHistoryOpportunity, "expiresAt" | "isExpired" | "status">,
  now: number
) {
  const closesAt = item.expiresAt ? Date.parse(item.expiresAt) : Number.NaN;
  return (
    isCareerHistoryOpportunityExpired({ expiresAt: null, isExpired: item.isExpired, status: item.status }) ||
    (Number.isFinite(closesAt) && closesAt < now)
  );
}

/** The stages 진행 상황 lays an opportunity along, in order. Being prepared by Harper sits between 저장 and 지원. */
export const PROGRESS_STAGES = ["saved", "applied", "connected", "offer"] as const;
export type ProgressStage = (typeof PROGRESS_STAGES)[number];

/**
 * How far along a row is. A submission Harper confirmed counts as 지원 even before the stage moves; an application
 * being prepared is still 저장, and the track says Harper is on the way to 지원.
 */
export function getProgressStage(row: ProgressRow): ProgressStage {
  const { item, state } = row;
  if (state.status === "offer") return "offer";
  if (state.status === "in_progress") return "connected";
  if (state.section === "applied") return "applied";
  const stage = item ? getSavedOpportunityManagementStatus(item) : null;
  return stage === "applied" || stage === "connected" || stage === "offer" ? stage : "saved";
}
