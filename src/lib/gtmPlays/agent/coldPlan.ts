/**
 * 콜드 한도 일정 (Shaun 12/14, A and C of the spam restart): a mailbox's candidate cold mails (first mails and
 * follow-ups) a day follow a schedule kept on the mailbox (gtm_agent_settings.senders[].coldPlan, no migration). Pure:
 * the sender plan, /ops and the tests share it.
 *
 * - 줄이기 (taper, A, matchharper.com): 40, 20, 10, then 0 a day, a week each, from the plan's start. A bad day (its
 *   Postmaster spam rate over 0.3%, or 2+ personal-Gmail seeds in spam) makes the rest of that week 0 (zeroUntil).
 * - 워밍업 (warmup, C, talentharper.com): week 1 from 10 to 18, week 2 from 20 to 25, then 30; past 30 it rises 20% a
 *   week up to 150 while the mailbox's health passes (nextWarmupLevel), and after a stop by the health gate (D) it starts
 *   again one step lower.
 * - The plan starts the day first mails are turned on again (startColdPlans); until then it reads as its first day.
 * - Today's cold cap is the smaller of the schedule and the mailbox's daily max. Company mails, consented mails and
 *   Ashley's replies are outside it (they still count against the daily max).
 * - A domain with a warming mailbox sends at most 1.3 times its cold mails of the day before (domainColdRoom).
 * - A mailbox without a plan has no cold cap (its daily max alone, as before).
 */

export const TAPER_STEPS = [40, 20, 10, 0] as const;
export const WARMUP_BASE = 30;
export const WARMUP_MAX = 150;
export const WARMUP_RAISE = 1.2;
export const DOMAIN_DAY_GROWTH = 1.3;

export type ColdPlan =
  | { kind: "taper"; start: string | null; zeroUntil?: string | null }
  | {
    kind: "warmup"; start: string | null;
    /** Past the first two weeks: today's level (WARMUP_BASE..WARMUP_MAX). */
    level?: number;
    /** The Korea-time day the level last changed (a week's raise happens once). */
    levelOn?: string | null;
  };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** A stored plan, cleaned (unknown kinds and bad days dropped). */
export function cleanColdPlan(raw: unknown): ColdPlan | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const day = (value: unknown) => (typeof value === "string" && DAY.test(value) ? value : null);
  if (record.kind === "taper") return { kind: "taper", start: day(record.start), ...(day(record.zeroUntil) ? { zeroUntil: day(record.zeroUntil) } : {}) };
  if (record.kind === "warmup") {
    const level = typeof record.level === "number" && Number.isFinite(record.level)
      ? Math.min(WARMUP_MAX, Math.max(WARMUP_BASE, Math.round(record.level))) : undefined;
    return { kind: "warmup", start: day(record.start), ...(level ? { level } : {}), ...(day(record.levelOn) ? { levelOn: day(record.levelOn) } : {}) };
  }
  return undefined;
}

/** Whole days from `start` to `day` (Korea-time dates), 0 on the start; 0 when the plan has not started. */
export function planDay(start: string | null, day: string): number {
  if (!start) return 0;
  return Math.max(0, Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS));
}

/** The schedule's cold mails for `day` (before the daily max). */
export function scheduledColdCap(plan: ColdPlan, day: string): number {
  const d = planDay(plan.start, day);
  if (plan.kind === "taper") {
    if (plan.zeroUntil && day <= plan.zeroUntil) return 0;
    return TAPER_STEPS[Math.min(TAPER_STEPS.length - 1, Math.floor(d / 7))];
  }
  if (d < 7) return 10 + Math.round((8 * d) / 6);
  if (d < 14) return 20 + Math.round((5 * (d - 7)) / 6);
  return plan.level ?? WARMUP_BASE;
}

/** Today's cold cap of a mailbox: the schedule and its daily max, the smaller; null without a plan (no cold cap). */
export function coldCapToday(sender: { coldPlan?: ColdPlan; dailyCap: number | null }, day: string): number | null {
  if (!sender.coldPlan) return null;
  const scheduled = scheduledColdCap(sender.coldPlan, day);
  return sender.dailyCap === null ? scheduled : Math.min(scheduled, sender.dailyCap);
}

/** A warming domain's room today: 1.3 times yesterday's cold mails, less today's; unlimited without a day before. */
export function domainColdRoom(yesterday: number, today: number): number {
  if (yesterday <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor(yesterday * DOMAIN_DAY_GROWTH) - today);
}

/** What /ops says on the mailbox row: "오늘 콜드 한도 20통 (줄이는 중 2주차)", "오늘 콜드 한도 18통 (워밍업 5일째)". */
export function coldPlanLabel(sender: { coldPlan?: ColdPlan; dailyCap: number | null }, day: string): string | null {
  const plan = sender.coldPlan;
  if (!plan) return null;
  const cap = coldCapToday(sender, day) ?? 0;
  const d = planDay(plan.start, day);
  const waiting = plan.start ? "" : ", 첫 메일을 켜면 시작";
  if (plan.kind === "taper") {
    const zero = plan.zeroUntil && day <= plan.zeroUntil ? ", 신호가 나빠 이번 주 0통" : "";
    const week = Math.floor(d / 7) + 1;
    return `오늘 콜드 한도 ${cap}통 (줄이는 중 ${week >= TAPER_STEPS.length ? `${TAPER_STEPS.length}주차 이후` : `${week}주차`}${zero}${waiting})`;
  }
  return d < 14
    ? `오늘 콜드 한도 ${cap}통 (워밍업 ${d + 1}일째${waiting})`
    : `오늘 콜드 한도 ${cap}통 (워밍업 끝, 건강하면 매주 20%씩 ${WARMUP_MAX}통까지)`;
}

/** Plans without a start begin on `day` (when first mails are turned on again). */
export function startColdPlans<T extends { coldPlan?: ColdPlan }>(senders: readonly T[], day: string): T[] {
  return senders.map((sender) => (sender.coldPlan && !sender.coldPlan.start ? { ...sender, coldPlan: { ...sender.coldPlan, start: day } } : sender));
}

export type WarmupHealth = {
  /** The last 3 seed checks each had ≥80% of the personal-Gmail seeds in the inbox (null: fewer than 3 checks). */
  seedsPass: boolean | null;
  /** Personal-Gmail 24h page visits at least 80% of the prior 2 weeks' rate (null: too few mails to judge). */
  visitsPass: boolean | null;
  /** Unsubscribes under 2% over the last 7 days. */
  unsubscribesPass: boolean;
  /** Postmaster spam rate under 0.1% (null: Google gave no number). */
  postmasterPass: boolean | null;
};

/** Whether the week's checks let a warmed mailbox go up: unknown seeds or visits hold it; no Postmaster number does not. */
export function healthLetsRaise(health: WarmupHealth): boolean {
  return health.seedsPass === true && health.visitsPass !== false && health.unsubscribesPass && health.postmasterPass !== false;
}

/**
 * The warmup's next level on `day`: once a week past the first two weeks, 20% up to WARMUP_MAX when the health lets it;
 * otherwise as it is. Returns the plan unchanged when nothing moves.
 */
export function nextWarmupLevel(plan: ColdPlan, day: string, health: WarmupHealth): ColdPlan {
  if (plan.kind !== "warmup" || planDay(plan.start, day) < 14 || !plan.start) return plan;
  const level = plan.level ?? WARMUP_BASE;
  const since = plan.levelOn ? planDay(plan.levelOn, day) : planDay(plan.start, day) - 14;
  if (since < 7 || level >= WARMUP_MAX || !healthLetsRaise(health)) return plan;
  return { ...plan, level: Math.min(WARMUP_MAX, Math.round(level * WARMUP_RAISE)), levelOn: day };
}

/** After the health gate (D) stopped a warmed mailbox and Ops turned it on again: one step lower (not under 30). */
export function stepDownWarmup(plan: ColdPlan, day: string): ColdPlan {
  if (plan.kind !== "warmup" || !plan.level) return plan;
  return { ...plan, level: Math.max(WARMUP_BASE, Math.round(plan.level / WARMUP_RAISE)), levelOn: day };
}

/** A taper's bad day: the rest of its week reads 0 (the week's last day, Korea time). */
export function taperZeroWeek(plan: ColdPlan, day: string): ColdPlan {
  if (plan.kind !== "taper") return plan;
  const d = planDay(plan.start, day);
  const weekEnd = new Date(Date.parse(`${day}T00:00:00Z`) + (6 - (d % 7)) * DAY_MS).toISOString().slice(0, 10);
  return { ...plan, zeroUntil: weekEnd };
}

/** A retired mailbox coming back (agent/senders.ts 은퇴, auto-return after 3 passing seed checks): warmup from day 1. */
export function warmupFromToday(day: string): ColdPlan {
  return { kind: "warmup", start: day };
}
