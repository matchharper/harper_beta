import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { nextScheduleOccurrence, type CareerSchedule } from "./server";
import { CONTACT_HOURS, contactTime, contactTimeZone, inContactHours, type ContactHours } from "./contactHours";

export type DailySource = {
  id: string;
  available_at: string;
  event: { sourceKind: string; startsAt?: string; [key: string]: unknown };
};
export type ProcessingCandidate = {
  talentId: string;
  sources: DailySource[];
  schedules: CareerSchedule[];
};
export const careerDay = (date: Date) =>
  new Date(date.getTime() + 9 * 3600_000).toISOString().slice(0, 10);

/** How far ahead Harper's default run joins a daily check that is going out anyway, so the day's news and the
 * run's finds reach them as one email instead of two a few hours apart. */
const DEFAULT_RUN_JOINS_WITHIN_MS = 24 * 3600_000;
/** Harper's default run once signup is finished. Before that the same reservation is the fixed contact for an
 * unfinished signup (target_refs.flexibleTiming=false, ensure_career_check_in), which keeps its own times. */
const isDefaultRun = (s: CareerSchedule) => s.schedule_key === "career_check_in" && s.target_refs?.flexibleTiming !== false;

/**
 * Where a listed default run should stand: inside the person's contact hours, and not come due while it is
 * their night. Null when it already stands there. collectCareerProcessing saves the moved time, so a run that
 * waits for their day is not listed as due at every collection in between.
 */
export function settledDefaultRunTime(
  s: CareerSchedule,
  now: Date,
  timeZone: string,
  hours: ContactHours | null = CONTACT_HOURS
) {
  if (!isDefaultRun(s) || !s.next_run_at) return null;
  const saved = new Date(s.next_run_at);
  let at = contactTime(saved, timeZone, hours);
  // Due inside the hours but not picked up before their night: half a day on from now is their day.
  if (at.getTime() <= now.getTime() && !inContactHours(now, timeZone, hours)) at = new Date(now.getTime() + 12 * 3_600_000);
  return at.getTime() === saved.getTime() ? null : at.toISOString();
}

/**
 * Existing reservations stay fixed unless their saved contract permits merging. What Harper starts on its own
 * follows the person's contact hours (contactHours.ts): the default run starts only inside them, a night-time
 * occurrence moving 12 hours on, and the daily check waits for them unless it carries an appointment. The
 * default run also joins a daily check made within a day before it.
 */
export function planCareerProcessing(
  candidate: ProcessingCandidate,
  now: Date,
  timeZone = "Asia/Seoul",
  hours: ContactHours | null = CONTACT_HOURS
) {
  const day = careerDay(now);
  const dailyAt = new Date(`${day}T09:00:00+09:00`).getTime();
  const awake = inContactHours(now, timeZone, hours);
  const runsAt = (s: CareerSchedule) => {
    const at = Date.parse(s.next_run_at!);
    return isDefaultRun(s) ? contactTime(new Date(at), timeZone, hours).getTime() : at;
  };
  const isDue = (s: CareerSchedule) =>
    Boolean(s.next_run_at) && runsAt(s) <= now.getTime() && (awake || !isDefaultRun(s));
  const due = candidate.schedules.filter(isDue);
  const futureFixed = candidate.schedules.filter(
    (s) =>
      s.next_run_at &&
      Date.parse(s.next_run_at) > now.getTime() &&
      careerDay(new Date(s.next_run_at)) === day &&
      // A default run that cannot join now (their night) is waited for like a fixed reservation.
      (isDefaultRun(s) ? !awake : s.target_refs.flexibleTiming !== true)
  );
  const firstFixed = Math.min(...futureFixed.map(runsAt));
  const firstAppointment = Math.min(
    ...candidate.sources.flatMap((s) =>
      s.event.sourceKind === "appointment" && s.event.startsAt
        ? [Date.parse(s.event.startsAt)]
        : []
    )
  );
  // Attach to an already planned call unless that misses today's appointment.
  const waitForReservation =
    !due.length && Number.isFinite(firstFixed) && firstFixed < firstAppointment;
  // The day's check is Harper's own contact too: it waits for their day, unless a meeting is among its news.
  const waitForDay = !awake && !Number.isFinite(firstAppointment);
  if (
    !due.length &&
    (!candidate.sources.length || now.getTime() < dailyAt || waitForReservation || waitForDay)
  )
    return null;
  const joins = (s: CareerSchedule) =>
    isDefaultRun(s)
      ? awake && candidate.sources.length > 0 && runsAt(s) <= now.getTime() + DEFAULT_RUN_JOINS_WITHIN_MS
      : s.target_refs.flexibleTiming === true && careerDay(new Date(s.next_run_at!)) === day;
  const schedules = candidate.schedules.filter(
    (s) => s.next_run_at && (isDue(s) || joins(s))
  );
  return {
    sources: candidate.sources.map((s) => s.id),
    schedules: schedules.map((s) => {
      // A default run that rides along ran now, so its interval counts from now.
      const ranAt = isDefaultRun(s) && !isDue(s) ? now.getTime() : Math.max(now.getTime(), Date.parse(s.next_run_at!));
      const nextAt = nextScheduleOccurrence(s.recurrence, s.timezone, new Date(ranAt), s.interval_days);
      return {
        id: s.id,
        revision: s.revision,
        dueAt: s.next_run_at,
        nextAt: nextAt && isDefaultRun(s) ? contactTime(new Date(nextAt), timeZone, hours).toISOString() : nextAt,
        // Not yet due: it rides along with the daily check (migration 20261210220000 accepts it).
        ...(isDefaultRun(s) && !isDue(s) ? { joinedAhead: true } : {}),
      };
    }),
  };
}

/** Each candidate's time zone, read once per page. */
async function readContactTimeZones(admin: TalentAdminClient, candidates: ProcessingCandidate[]) {
  const ids = candidates.map(c => c.talentId);
  const { data, error } = await (admin as any).from("talent_users")
    .select("user_id,time_zone,current_location,location").in("user_id", ids);
  // Without it the run keeps the reservation's own zone; the hours still apply.
  if (error) console.warn("[career] contact time zones not read", error.message);
  const people = new Map<string, Record<string, string | null>>((data ?? []).map((row: any) => [String(row.user_id), row]));
  return new Map(candidates.map(c => [c.talentId,
    contactTimeZone(people.get(c.talentId), c.schedules.find(isDefaultRun)?.timezone ?? "Asia/Seoul")]));
}

/** Saves a default run's moved time (settledDefaultRunTime). The write names the revision and time it read, so
 * a reservation changed meanwhile is left alone; unsaved, the plan still waits and the run is listed again. */
async function settleDefaultRuns(
  admin: TalentAdminClient,
  candidate: ProcessingCandidate,
  now: Date,
  timeZone: string | undefined,
  hours: ContactHours | null
): Promise<ProcessingCandidate> {
  const schedules = await Promise.all(candidate.schedules.map(async (s) => {
    const to = settledDefaultRunTime(s, now, timeZone ?? "Asia/Seoul", hours);
    if (!to) return s;
    const { error } = await (admin as any).from("talent_agent_schedules")
      .update({ next_run_at: to, updated_at: now.toISOString() })
      .eq("id", s.id).eq("revision", s.revision).eq("status", "active").eq("next_run_at", s.next_run_at);
    if (error) {
      console.warn("[career] default run's contact time not saved", { scheduleId: s.id, error: error.message });
      return s;
    }
    return { ...s, next_run_at: to };
  }));
  return { ...candidate, schedules };
}

/** Candidates read per call. Not the run capacity: with one free slot, a page of one would walk every candidate
 * whose work waits (a reservation later today, their night) one call at a time. */
const CANDIDATE_PAGE = 100;

export async function collectCareerProcessing(args: {
  admin: TalentAdminClient;
  now?: Date;
  limit?: number;
  /** The hours the default run may start in, in each person's time; null for any hour. Default CONTACT_HOURS. */
  contactHours?: ContactHours | null;
}) {
  if (args.limit === 0) return { runIds: [] as string[], scheduleCount: 0 };
  const now = args.now ?? new Date();
  const rpc = async (name: string, input: Record<string, unknown>) => {
    const { data, error } = await (args.admin.rpc as any)(name, input);
    if (error) throw new Error(error.message);
    return data;
  };
  await rpc("collect_career_daily_sources", { p_now: now.toISOString() });
  const runIds: string[] = [];
  const capacity = args.limit ?? 100;
  const page = Math.max(capacity, CANDIDATE_PAGE);
  const hours = args.contactHours === undefined ? CONTACT_HOURS : args.contactHours;
  let after: string | null = null;
  while (runIds.length < capacity) {
    const candidates: ProcessingCandidate[] = await rpc(
      "list_career_processing_candidates",
      {
        p_now: now.toISOString(),
        p_limit: page,
        p_after: after,
      }
    );
    if (!candidates.length) break;
    const timeZones = await readContactTimeZones(args.admin, candidates);
    const settled = await Promise.all(candidates.map((candidate) =>
      settleDefaultRuns(args.admin, candidate, now, timeZones.get(candidate.talentId), hours)));
    for (const candidate of settled) {
      after = candidate.talentId;
      const plan = planCareerProcessing(candidate, now, timeZones.get(candidate.talentId), hours);
      if (!plan) continue;
      const enqueue = (schedules: typeof plan.schedules) => rpc("enqueue_career_processing", {
        p_talent: candidate.talentId,
        p_sources: plan.sources,
        p_schedules: schedules,
        p_now: now.toISOString(),
      });
      const ahead = plan.schedules.some((s) => "joinedAhead" in s);
      // A database without migration 20261210220000 refuses a default run that is not yet due, and the day's
      // check with it; the check then goes without the run, as before.
      const id = (await enqueue(plan.schedules))
        ?? (ahead ? await enqueue(plan.schedules.filter((s) => !("joinedAhead" in s))) : null);
      if (id) runIds.push(id);
      if (runIds.length === capacity) break;
    }
    if (candidates.length < page) break;
  }
  // After the day's batches, the nightly memory review of yesterday (migration 20261125150000, README 6.6).
  // Its absence (migration not yet applied) leaves the day's processing as it was.
  const reviews = runIds.length < capacity
    ? await rpc("enqueue_career_memory_reviews", { p_now: now.toISOString(), p_limit: capacity - runIds.length })
      .catch((error: unknown) => { console.warn("[career] memory reviews not queued", String(error)); return []; })
    : [];
  return { runIds: [...runIds, ...(Array.isArray(reviews) ? reviews : [])], scheduleCount: runIds.length };
}
