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
 * - 자동 시작·정지·재개 (Shaun 12/14 "자동으로"): a plan without a start is 시드 대기: no first mails from the mailbox
 *   (follow-ups go, its first day's cap holding them). While first mails are on, it starts on the day its last 2 seed
 *   checks passed, or its last one passed clean while another mailbox passed lately (startReady, 12/15; 3 before). A mailbox the health gate (D) stopped comes back by itself after 2 passing checks (12/15; 3 before)
 *   since the stop, one step lower (resumedPlan); one stopped for bounces or complaints waits for Ops.
 * - Today's cold cap is the smaller of the schedule and the mailbox's daily max. Company mails, consented mails and
 *   Ashley's replies are outside it (they still count against the daily max).
 * - A domain with a warming mailbox sends at most 1.3 times its cold mails of the day before (domainColdRoom).
 * - A mailbox without a plan has no cold cap (its daily max alone, as before).
 * - 첫 메일 끝남 (Shaun 12/18, matchharper.com): a taper with endedOn never starts (no first mails, whatever its seed
 *   checks say, and it is no longer seed-checked); follow-ups to people who reacted go on within its first week's cap,
 *   as while it waited. Company mails, consented mails and Ashley's replies go on from it.
 * - 조기 감속 (Shaun 12/18, seedSlowdownStep): a sending mailbox's failing control seed check (fewer than 80% of the
 *   personal-Gmail seeds in the inbox: 4 or fewer of 6) holds its cold cap where it is for the week and has it checked
 *   every weekday until one passes; two failing in a row halve its cold cap until one passes, with a Slack alert. 2+
 *   seeds in spam still stop it (agent/healthGate.ts D).
 */

export const TAPER_STEPS = [40, 20, 10, 0] as const;
export const WARMUP_BASE = 30;
export const WARMUP_MAX = 150;
export const WARMUP_RAISE = 1.2;
export const DOMAIN_DAY_GROWTH = 1.3;

/**
 * 조기 감속 (Shaun 12/18, seedSlowdownStep): what a sending mailbox's failing control seed checks set on its plan.
 * - failedAt: the newest failing check it answered (ISO; each check is answered once).
 * - holdUntil / heldCap: through holdUntil (Korea-time day: the failure's day and 6 more) the cold cap stays at most
 *   heldCap (what it was on the failure's day): "그 주 한도 올리기 멈춤".
 * - half: two or more failing checks in a row: the cold cap is halved until a check passes.
 * - recheck: the newest check failed: the mailbox is checked every weekday (agent/seedChecks.ts) until one passes.
 */
export type ColdSlowdown = { failedAt: string; holdUntil: string; heldCap: number; half?: boolean; recheck?: boolean };

export type ColdPlan =
  | {
    kind: "taper"; start: string | null; zeroUntil?: string | null;
    /** When it last became 시드 대기 (ISO): the 14일 막힘 알림 counts from it (coldStuck). */
    waitingSince?: string | null;
    /** 첫 메일 끝남 (Korea-time day, Shaun 12/18): it never starts; follow-ups keep its first week's cap (coldEnded). */
    endedOn?: string | null;
    slowdown?: ColdSlowdown;
  }
  | {
    kind: "warmup"; start: string | null;
    /** When it last became 시드 대기 (ISO): the 14일 막힘 알림 counts from it (coldStuck). */
    waitingSince?: string | null;
    /** Past the first two weeks: today's level (WARMUP_BASE..WARMUP_MAX). */
    level?: number;
    /** The Korea-time day the level last changed (a week's raise happens once). */
    levelOn?: string | null;
    slowdown?: ColdSlowdown;
  };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** A stored plan, cleaned (unknown kinds and bad days dropped). */
export function cleanColdPlan(raw: unknown): ColdPlan | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const record = raw as Record<string, unknown>;
  const day = (value: unknown) => (typeof value === "string" && DAY.test(value) ? value : null);
  const moment = (value: unknown) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
  const start = day(record.start);
  // Only a waiting plan keeps when it began waiting.
  const waiting = !start && moment(record.waitingSince) ? { waitingSince: moment(record.waitingSince) } : {};
  const slowdown = cleanSlowdown(record.slowdown);
  const slow = slowdown ? { slowdown } : {};
  if (record.kind === "taper") {
    return {
      kind: "taper", start, ...(day(record.zeroUntil) ? { zeroUntil: day(record.zeroUntil) } : {}), ...waiting,
      ...(day(record.endedOn) ? { endedOn: day(record.endedOn) } : {}), ...slow,
    };
  }
  if (record.kind === "warmup") {
    const level = typeof record.level === "number" && Number.isFinite(record.level)
      ? Math.min(WARMUP_MAX, Math.max(WARMUP_BASE, Math.round(record.level))) : undefined;
    return { kind: "warmup", start, ...(level ? { level } : {}), ...(day(record.levelOn) ? { levelOn: day(record.levelOn) } : {}), ...waiting, ...slow };
  }
  return undefined;
}

/** A stored 조기 감속, cleaned (null when malformed). */
function cleanSlowdown(raw: unknown): ColdSlowdown | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const failedAt = typeof record.failedAt === "string" && Number.isFinite(Date.parse(record.failedAt)) ? new Date(record.failedAt).toISOString() : null;
  const holdUntil = typeof record.holdUntil === "string" && DAY.test(record.holdUntil) ? record.holdUntil : null;
  const heldCap = typeof record.heldCap === "number" && Number.isFinite(record.heldCap) ? Math.max(0, Math.round(record.heldCap)) : null;
  if (!failedAt || !holdUntil || heldCap === null) return null;
  return { failedAt, holdUntil, heldCap, ...(record.half === true ? { half: true } : {}), ...(record.recheck === true ? { recheck: true } : {}) };
}

/** 첫 메일 끝남 (Shaun 12/18): a taper ended before it started; it never sends first mails again. */
export function coldEnded(plan: ColdPlan | null | undefined): boolean {
  return plan?.kind === "taper" && Boolean(plan.endedOn);
}

/** A plan's 첫 메일 끝남 from `day` (Ops' 첫 메일 끝냄): a taper waiting for good (first week's cap for follow-ups). */
export function endedPlan(day: string): ColdPlan {
  return { kind: "taper", start: null, endedOn: day };
}

/** Whole days from `start` to `day` (Korea-time dates), 0 on the start; 0 when the plan has not started. */
export function planDay(start: string | null, day: string): number {
  if (!start) return 0;
  return Math.max(0, Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS));
}

/** The schedule's cold mails for `day` (before the daily max), with its 조기 감속 (held for the week, halved). */
export function scheduledColdCap(plan: ColdPlan, day: string): number {
  const planned = plannedColdCap(plan, day);
  const slow = plan.slowdown;
  if (!slow) return planned;
  const held = day <= slow.holdUntil ? Math.min(planned, slow.heldCap) : planned;
  return slow.half ? Math.floor(held / 2) : held;
}

/** The schedule alone (no 조기 감속). */
function plannedColdCap(plan: ColdPlan, day: string): number {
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
  if (coldEnded(plan)) {
    return `첫 메일 끝남 (${shortDay(plan.kind === "taper" ? plan.endedOn ?? day : day)}부터 · 반응한 사람의 후속 메일만 하루 ${cap}통까지)`;
  }
  const waiting = plan.start ? "" : ", 후속 메일만 · 첫 메일은 시드 점검을 통과하면 시작";
  const slow = slowdownLabel(plan, day);
  if (plan.kind === "taper") {
    const zero = plan.zeroUntil && day <= plan.zeroUntil ? ", 신호가 나빠 이번 주 0통" : "";
    const week = Math.floor(d / 7) + 1;
    return `오늘 콜드 한도 ${cap}통 (줄이는 중 ${week >= TAPER_STEPS.length ? `${TAPER_STEPS.length}주차 이후` : `${week}주차`}${zero}${waiting}${slow})`;
  }
  return d < 14
    ? `오늘 콜드 한도 ${cap}통 (워밍업 ${d + 1}일째${waiting}${slow})`
    : `오늘 콜드 한도 ${cap}통 (워밍업 끝, 건강하면 매주 20%씩 ${WARMUP_MAX}통까지${slow})`;
}

/** "12/18" from a Korea-time day. */
function shortDay(day: string): string {
  const [, month, date] = day.split("-");
  return `${Number(month)}/${Number(date)}`;
}

/** The label's 조기 감속 part: ", 조기 감속: 절반 · 12/24까지 14통에서 멈춤" (empty without one in force). */
function slowdownLabel(plan: ColdPlan, day: string): string {
  const slow = plan.slowdown;
  if (!slow) return "";
  const parts = [
    slow.half ? "절반" : "",
    day <= slow.holdUntil ? `${shortDay(slow.holdUntil)}까지 ${slow.heldCap}통에서 멈춤` : "",
    slow.recheck ? "평일마다 다시 점검" : "",
  ].filter(Boolean);
  return parts.length ? `, 조기 감속: ${parts.join(" · ")}` : "";
}

/**
 * A planned mailbox's state (agent/senders.ts coldState): 시드 대기 (no start yet: no first mails), 보내는 중, or 자동 정지
 * (the health gate stopped it; it comes back by itself). Null: no plan, retired, off or stopped by hand or by the
 * bounce/complaint brake (as before: Ops turns it on).
 */
export type ColdState = "waiting" | "sending" | "auto_stopped";

/**
 * Passing control seed checks a mailbox needs (Shaun 12/15: "3일로 둘 필요는 꼭 없다"; 12/14 it was 3 in a row for both).
 * - To come back after an automatic stop, or for a retired mailbox's return: SEED_PASSES_TO_RESUME in a row, finished
 *   after the stop (a stop is the domain's reputation moving: one day is not enough).
 * - To start a waiting mailbox: SEED_PASSES_TO_START in a row; or one clean pass (passing, no seed in spam) when another
 *   mailbox's control check passed in the last SEED_POOL_DAYS days (the same real-mail form already passed elsewhere:
 *   12/15 the results did not swing between days, 6 of 6 either way).
 */
export const SEED_PASSES_TO_RESUME = 2;
export const SEED_PASSES_TO_START = 2;
export const SEED_POOL_DAYS = 3;
/** The most passes any rule waits for (the 14일 막힘 알림: no start or comeback possible all that time). */
export const SEED_PASSES_TO_GO = SEED_PASSES_TO_RESUME;

/** A read seed check as these rules see it (agent/seedChecks.ts summarizes a check to this): when it finished, its counts. */
export type SeedVerdict = {
  at: string; personalGmailTotal: number; personalGmailInbox: number; personalGmailSpam: number;
  /** Seeds in Gmail's tabs (not the inbox); the 14일 막힘 알림 says it. */
  personalGmailTabs?: number;
};

const SEED_PASS_SHARE = 0.8;

export function seedPasses(check: SeedVerdict): boolean {
  return check.personalGmailTotal > 0 && check.personalGmailInbox / check.personalGmailTotal >= SEED_PASS_SHARE;
}

/** A pass with no personal-Gmail seed in the spam folder: the one pass a pooled start takes. */
export function seedPassesClean(check: SeedVerdict): boolean {
  return seedPasses(check) && check.personalGmailSpam === 0;
}

/**
 * Whether another mailbox's control check passed in the last SEED_POOL_DAYS days (`others`: the other mailboxes' read
 * control checks): the pooled evidence that lets a waiting mailbox start on one clean pass.
 */
export function pooledPass(others: readonly SeedVerdict[], now: Date): boolean {
  const from = now.getTime() - SEED_POOL_DAYS * DAY_MS;
  return others.some((check) => Date.parse(check.at) >= from && seedPasses(check));
}

/** Passes a waiting mailbox needs now: one with pooled evidence, otherwise SEED_PASSES_TO_START. */
export const passesToStart = (pooled: boolean): number => (pooled ? 1 : SEED_PASSES_TO_START);

/** Whether a waiting mailbox may start (`seeds`: its read control checks, newest first). */
export function startReady(seeds: readonly SeedVerdict[], pooled: boolean): boolean {
  if (pooled && seeds[0] && seedPassesClean(seeds[0])) return true;
  return seedStreak(seeds, null, SEED_PASSES_TO_START) >= SEED_PASSES_TO_START;
}

/** The last `n` checks all passed (none or fewer than n: null, unknown). */
export function lastSeedsPass(checks: readonly SeedVerdict[], n = SEED_PASSES_TO_GO): boolean | null {
  if (checks.length < n) return null;
  return checks.slice(0, n).every(seedPasses);
}

/**
 * Passing checks in a row from the newest (`checks` newest first), counting only those that finished after `after`
 * (an automatic stop's time; null: all), at most `n`.
 */
export function seedStreak(checks: readonly SeedVerdict[], after: string | null = null, n = SEED_PASSES_TO_GO): number {
  const from = after ? Date.parse(after) : Number.NEGATIVE_INFINITY;
  let streak = 0;
  for (const check of checks) {
    if (!(Date.parse(check.at) > from)) break;
    if (!seedPasses(check)) break;
    streak += 1;
    if (streak >= n) break;
  }
  return streak;
}

/** A waiting plan started on `day` (a taper's old zero week and the time it began waiting do not carry over). */
export function startedPlan(plan: ColdPlan, day: string): ColdPlan {
  if (plan.kind === "taper") return { kind: "taper", start: day };
  const started: ColdPlan = { ...plan, start: day };
  delete started.waitingSince;
  return started;
}

/** Days a mailbox may stay 시드 대기 or 자동 정지 without starting or coming back before Ops is told (Shaun 12/15). */
export const COLD_STUCK_DAYS = 14;

/**
 * 14일 막힘 알림 (Shaun 12/15): a mailbox 시드 대기 or 자동 정지 for COLD_STUCK_DAYS or more (`since`: when it began
 * waiting, or the automatic stop's time) whose seed checks since have not passed SEED_PASSES_TO_GO times in a row (a
 * pooled start on one pass would already have started it). It
 * only tells Ops: nothing turns on by itself after this. `seeds`: its read control checks, newest first. Null: not stuck.
 */
export function coldStuck(args: {
  state: ColdState | null; since: string | null; now: Date; seeds: readonly SeedVerdict[];
}): { days: number; latest: SeedVerdict | null } | null {
  if (args.state !== "waiting" && args.state !== "auto_stopped") return null;
  const since = args.since ? Date.parse(args.since) : Number.NaN;
  if (!Number.isFinite(since)) return null;
  const days = Math.floor((args.now.getTime() - since) / DAY_MS);
  if (days < COLD_STUCK_DAYS) return null;
  if (seedStreak(args.seeds, args.since) >= SEED_PASSES_TO_GO) return null;
  return { days, latest: args.seeds[0] ?? null };
}

/** The Slack line of a stuck mailbox (no person in it). */
export function coldStuckLine(mailbox: string, stuck: { days: number; latest: SeedVerdict | null }): string {
  const latest = stuck.latest;
  const when = latest ? new Date(Date.parse(latest.at) + 9 * 3_600_000) : null;
  const recent = latest && when
    ? `최근 ${when.getUTCMonth() + 1}/${when.getUTCDate()} 받은편지함 ${latest.personalGmailInbox}/${latest.personalGmailTotal} · 탭 ${latest.personalGmailTabs ?? 0} · 스팸 ${latest.personalGmailSpam}`
    : "최근 읽은 시드 점검 없음";
  return `${mailbox}: ${stuck.days}일째 시드 점검을 통과하지 못했어요 (${recent}). 저절로는 다시 시작하지 않아요. 원인을 확인해 주세요.`;
}

/**
 * The plan of a mailbox coming back after the health gate stopped it: a warmup past its first two weeks one level
 * lower; one inside its first two weeks from day 1 again; a taper as it was (its zero week rule unchanged); a plan
 * that had not started stays waiting.
 */
export function resumedPlan(plan: ColdPlan, day: string): ColdPlan {
  if (plan.kind !== "warmup" || !plan.start) return plan;
  return plan.level ? stepDownWarmup(plan, day) : warmupFromToday(day);
}

/** What the automatic step does to one mailbox today, with the Slack line; null: nothing. */
export type AutoColdMove = { enable: boolean; coldPlan: ColdPlan | undefined; line: string };

/**
 * The automatic moves of one planned mailbox on `day` (Shaun 12/14, rules 12/15): 자동 재개 (an automatic stop with
 * SEED_PASSES_TO_RESUME passing checks in a row finished after it, while the agent is on) and 자동 시작 (a waiting plan
 * that startReady lets go: 2 passes in a row, or 1 clean pass with `pooled` evidence; while first mails are on). Both
 * can happen at once (a waiting mailbox stopped and back). `seeds`: its read control checks, newest first. A mailbox
 * stopped by hand or by the bounce/complaint brake never moves here.
 */
export function autoColdStep(args: {
  sender: { email: string; dailyCap: number | null; coldPlan?: ColdPlan };
  state: ColdState | null; brakeAt: string | null; seeds: readonly SeedVerdict[];
  agentOn: boolean; firstMailsOn: boolean; day: string;
  /** Another mailbox's control check passed in the last SEED_POOL_DAYS days (pooledPass). */
  pooled?: boolean;
}): AutoColdMove | null {
  const { sender, state, day } = args;
  let plan = sender.coldPlan;
  if (!plan || !state || state === "sending") return null;
  const parts: string[] = [];
  let enable = false;
  if (state === "auto_stopped") {
    if (!args.agentOn || seedStreak(args.seeds, args.brakeAt, SEED_PASSES_TO_RESUME) < SEED_PASSES_TO_RESUME) return null;
    enable = true;
    const before = plan;
    plan = resumedPlan(plan, day);
    const how = !before.start ? ""
      : before.kind === "warmup" && before.level && plan.kind === "warmup" ? `, 한 단계 낮춰 ${before.level}→${plan.level}통`
        : before.kind === "warmup" ? ", 워밍업 1일째부터" : "";
    parts.push(`자동 정지 뒤 시드 점검 ${SEED_PASSES_TO_RESUME}번 연속 통과해서 다시 보내요${how}`);
  }
  if (!plan.start) {
    const pooled = Boolean(args.pooled);
    if (args.firstMailsOn && startReady(args.seeds, pooled)) {
      plan = startedPlan(plan, day);
      const why = seedStreak(args.seeds, null, SEED_PASSES_TO_START) >= SEED_PASSES_TO_START
        ? `시드 점검 ${SEED_PASSES_TO_START}번 연속 통과해서`
        : "시드 점검을 통과했고 다른 메일함도 최근 통과해서";
      parts.push(`${why} 오늘부터 첫 메일을 보내요`);
    } else if (enable) {
      parts.push("첫 메일은 시드 점검을 통과하면 시작해요");
    }
  }
  if (!parts.length) return null;
  const cap = plan.start ? ` (오늘 콜드 한도 ${coldCapToday({ coldPlan: plan, dailyCap: sender.dailyCap }, day) ?? 0}통)` : "";
  return { enable, coldPlan: plan, line: `${sender.email}: ${parts.join(". ")}${cap}` };
}

/** /ops, a planned mailbox's state line (alert: stopped). `pooled`: another mailbox passed lately (pooledPass). */
export function coldStateLine(
  state: ColdState, args: { streak: number; capToday: number | null; firstMailsOn: boolean; pooled?: boolean },
): { text: string; alert: boolean } {
  if (state === "sending") return { text: `보내는 중 · 오늘 콜드 한도 ${args.capToday ?? 0}통`, alert: false };
  if (state === "auto_stopped") {
    const passed = `통과 ${Math.min(args.streak, SEED_PASSES_TO_RESUME)}/${SEED_PASSES_TO_RESUME}`;
    return { text: `자동 정지 · ${passed} (${SEED_PASSES_TO_RESUME}번 연속 통과하면 한 단계 낮춰 자동 재개)`, alert: true };
  }
  const need = passesToStart(Boolean(args.pooled));
  const passed = `통과 ${Math.min(args.streak, need)}/${need}`;
  const rule = args.pooled ? "다른 메일함이 최근 통과해서, 스팸 없이 1번 통과하면 자동 시작" : `${need}번 연속 통과하면 자동 시작`;
  return {
    text: `시드 대기 · ${passed} (${rule}${args.firstMailsOn ? "" : ", 첫 메일 스위치가 켜져 있을 때"})`,
    alert: false,
  };
}

/**
 * The mailbox's own daily max holds its schedule (the daily max is not raised by itself): below today's cold cap, or,
 * for a warmup, below WARMUP_MAX, where it would stop rising. Null: nothing holds it.
 */
export function dailyCapHoldsCold(sender: { coldPlan?: ColdPlan; dailyCap: number | null }, day: string): string | null {
  const plan = sender.coldPlan;
  if (!plan || sender.dailyCap === null) return null;
  const scheduled = scheduledColdCap(plan, day);
  if (sender.dailyCap < scheduled) return `하루 최대 ${sender.dailyCap}통이 오늘 콜드 한도(${scheduled}통)를 막고 있어요`;
  if (plan.kind === "warmup" && sender.dailyCap < WARMUP_MAX) {
    return `워밍업은 ${WARMUP_MAX}통까지 저절로 올라가는데, 하루 최대 ${sender.dailyCap}통에서 멈춰요`;
  }
  return null;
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
  // 조기 감속: no raise while the week's hold lasts or the cap is halved.
  if (plan.slowdown && (plan.slowdown.half || day <= plan.slowdown.holdUntil)) return plan;
  const level = plan.level ?? WARMUP_BASE;
  const since = plan.levelOn ? planDay(plan.levelOn, day) : planDay(plan.start, day) - 14;
  if (since < 7 || level >= WARMUP_MAX || !healthLetsRaise(health)) return plan;
  return { ...plan, level: Math.min(WARMUP_MAX, Math.round(level * WARMUP_RAISE)), levelOn: day };
}

/**
 * Whether a warmed mailbox turned on again on `sinceDay` (its brake's since) still owes its step down: only when its
 * level has not moved since then. 자동 재개 steps down on the day it turns the mailbox on (levelOn = since's day), so
 * it never steps twice.
 */
export function owesStepDown(plan: ColdPlan, sinceDay: string | null): boolean {
  return Boolean(sinceDay) && plan.kind === "warmup" && Boolean(plan.level) && (!plan.levelOn || plan.levelOn < (sinceDay as string));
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

/** A retired mailbox coming back (agent/senders.ts 은퇴, auto-return after 2 passing seed checks in a row): warmup from day 1. */
export function warmupFromToday(day: string): ColdPlan {
  return { kind: "warmup", start: day };
}

/** The step's answer to a sending mailbox's control seed checks (seedSlowdownStep). `alert`: tell Slack with a mention. */
export type SlowdownMove = { coldPlan: ColdPlan; line: string | null; alert: boolean };

/** Failing control checks in a row from the newest (`checks` newest first), at most `n`. */
export function seedFailStreak(checks: readonly SeedVerdict[], n = 2): number {
  let streak = 0;
  for (const check of checks) {
    if (seedPasses(check)) break;
    streak += 1;
    if (streak >= n) break;
  }
  return streak;
}

/** "12/18" in Korea time from an ISO moment. */
function kstShort(iso: string): string {
  const kst = new Date(Date.parse(iso) + 9 * 3_600_000);
  return `${kst.getUTCMonth() + 1}/${kst.getUTCDate()}`;
}

/** A Korea-time day plus `days`. */
function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * 조기 감속 (Shaun 12/18) for a sending mailbox on `day`, from its read control checks (`checks`, newest first: a
 * seed-only experiment's check never counts). 12/15~12/18 the real mail's form (no List-Unsubscribe header) failed 0 of
 * 5 checks (a failure: fewer than 80% of the personal-Gmail seeds in the inbox, 4 or fewer of 6), so one failure is a
 * signal (to be set again after about 4 weeks, ~60 checks):
 * - a new failing check: the cold cap is held for the week (holdUntil: the day and 6 more, at what it is today) and
 *   the mailbox is checked again every weekday (recheck) until one passes;
 * - two failing in a row: the cold cap is halved until a check passes, and Slack is told (alert). Checking another
 *   approved form is skipped: the real mail's form is the only approved one (new forms need Chris's approval), so the
 *   alert says so;
 * - 2+ personal-Gmail seeds in spam: the health gate (agent/healthGate.ts D) stops the mailbox, as before;
 * - a passing check lifts the half and the daily rechecks; the week's hold runs out on its own.
 * Checks from before the real mail's form last changed (`formSince`) tested another mail and do not count.
 * Null: nothing changes.
 */
export function seedSlowdownStep(args: {
  email: string; plan: ColdPlan; checks: readonly SeedVerdict[]; day: string; dailyCap: number | null;
  /** Only checks of the real mail as it goes now count (agent/unsubscribeHeader.ts REAL_MAIL_FORM_SINCE). */
  formSince?: string | null;
}): SlowdownMove | null {
  const { email, plan, day } = args;
  const since = args.formSince ? Date.parse(args.formSince) : Number.NEGATIVE_INFINITY;
  const checks = args.checks.filter((check) => Date.parse(check.at) >= since);
  const slow = plan.slowdown;
  const newest = checks[0];
  if (!newest) return null;
  if (seedPasses(newest)) {
    if (!slow) return null;
    const expired = day > slow.holdUntil;
    if (!slow.half && !slow.recheck) return expired ? { coldPlan: withoutSlowdown(plan), line: null, alert: false } : null;
    const next: ColdPlan = expired ? withoutSlowdown(plan) : { ...plan, slowdown: { failedAt: slow.failedAt, holdUntil: slow.holdUntil, heldCap: slow.heldCap } };
    const cap = coldCapToday({ coldPlan: next, dailyCap: args.dailyCap }, day) ?? 0;
    const hold = expired ? "" : ` (${shortDay(slow.holdUntil)}까지는 ${slow.heldCap}통에서 더 올리지 않아요)`;
    return {
      coldPlan: next,
      line: `${email}: 시드 점검을 다시 통과했어요 (개인 Gmail 받은편지함 ${newest.personalGmailInbox}/${newest.personalGmailTotal})${slow.half ? ` · 하루 콜드 한도를 원래대로 돌려요 (오늘 ${cap}통)` : ""}${hold}`,
      alert: false,
    };
  }
  if (slow && Date.parse(slow.failedAt) >= Date.parse(newest.at)) return null;
  const fails = seedFailStreak(checks, 2);
  // Today's cap before this failure: the schedule with the week's hold still in force, not halved.
  const holding = slow && day <= slow.holdUntil ? slow : undefined;
  const base = plannedColdCap(plan, day);
  const heldCap = Math.min(holding ? Math.min(base, holding.heldCap) : base, args.dailyCap ?? Number.POSITIVE_INFINITY);
  const half = fails >= 2 || Boolean(slow?.half);
  const next: ColdPlan = { ...plan, slowdown: { failedAt: new Date(newest.at).toISOString(), holdUntil: addDays(day, 6), heldCap, ...(half ? { half: true } : {}), recheck: true } };
  const placed = `개인 Gmail 받은편지함 ${newest.personalGmailInbox}/${newest.personalGmailTotal}${newest.personalGmailTabs ? ` · 탭 ${newest.personalGmailTabs}` : ""}${newest.personalGmailSpam ? ` · 스팸 ${newest.personalGmailSpam}` : ""}, ${kstShort(newest.at)}`;
  if (fails < 2) {
    return {
      coldPlan: next,
      line: `${email}: 시드 점검 실패 1번 (${placed}) · 다음 평일에 다시 점검하고, ${shortDay(addDays(day, 6))}까지 콜드 한도를 ${heldCap}통에서 더 올리지 않아요`,
      alert: false,
    };
  }
  const halved = Math.floor(heldCap / 2);
  return {
    coldPlan: next,
    line: `${email}: 시드 점검이 ${slow?.half ? "또" : "2번 연속"} 실패했어요 (${placed}) · 하루 콜드 한도를 절반(${heldCap}→${halved}통)으로 줄이고, 통과할 때까지 평일마다 다시 점검해요. 승인된 메일 형식이 하나뿐이라 다른 형식 점검은 건너뛰어요`,
    alert: !slow?.half,
  };
}

/** The plan without its 조기 감속. */
function withoutSlowdown(plan: ColdPlan): ColdPlan {
  const next = { ...plan };
  delete next.slowdown;
  return next;
}
