import "server-only";

import { gtmRead } from "../db.server";
import { GTM_SENDER_DOMAIN } from "../shared";
import { agentAlert } from "./alerts.server";
import {
  SEED_PASSES_TO_RESUME, autoColdStep, coldStuck, coldStuckLine, lastSeedsPass, pooledPass, nextWarmupLevel, owesStepDown, planDay, seedSlowdownStep, stepDownWarmup, taperZeroWeek,
  WARMUP_MAX, type ColdPlan, type SeedVerdict, type WarmupHealth,
} from "./coldPlan";
import { kstClock } from "./people";
import { seedVerdicts } from "./seedChecks";
import { latestSeedCheckDoneAt, latestSeedChecks } from "./seedChecks.server";
import { coldState, normalizeSenderBrakes, type AgentSender, type SenderBrake } from "./senders";
import { readAgentSettings, readSenderBrakes, saveSenderPlans } from "./store.server";
import { firstMailsOn } from "./switches";
import { REAL_MAIL_FORM_SINCE } from "./unsubscribeHeader";

/**
 * The step of the 콜드 한도 일정 (agent/coldPlan.ts), run from the send tick once a Korea-time day per server, and again
 * the same day after a seed check finishes or the settings change (so a third pass in the afternoon starts a mailbox
 * on the next tick, not the next day):
 * - 자동 시작 (Shaun 12/14): while first mails are on, a 시드 대기 mailbox (its plan has no start) whose last 3 seed
 *   checks passed (≥80% of the personal-Gmail seeds in the inbox, agent/seedChecks.ts) starts today.
 * - 자동 재개 (Shaun 12/14): while the agent is on, a mailbox the health gate (D) stopped, with 2 passing checks (12/15; 3 before) that
 *   finished after the stop, is turned on again (its count starts then, as when Ops turns it on): a warmup one step
 *   lower (in its first two weeks: day 1 again), a taper as it was. Stops for bounces or complaints wait for Ops.
 * - 줄이기 (A): a bad day for its domain (Postmaster spam rate over 0.3% on the last two days, or the mailbox's latest
 *   seed check with 2+ personal-Gmail seeds in spam) zeroes the rest of that week.
 * - 워밍업 (C): once a week past the first two weeks, 20% up to 150 when the health passes; after a brake that Ops
 *   turned on again, one step lower.
 * - 은퇴 auto-return (H, 12/14; 2 in a row since 12/15): a retired mailbox whose last 2 seed checks passed comes back on warmup day 1, unless
 *   marked 자동 복귀 안 함.
 * - 14일 막힘 알림 (Shaun 12/15): while the agent is on, a mailbox 시드 대기 or 자동 정지 for 14 days or more (since its
 *   plan's waitingSince, or the stop's time) without starting or coming back since is told to Slack once a week
 *   (agent/coldPlan.ts coldStuck); nothing else changes. A waiting plan without waitingSince gets it now (saved once).
 * - 조기 감속 (Shaun 12/18): a sending mailbox's newest control seed check that failed holds its cold cap for the week
 *   and has it checked every weekday; two in a row halve it (Slack, with a mention); a pass lifts the half
 *   (agent/coldPlan.ts seedSlowdownStep). Read before the taper and warmup moves below, which then see the slowdown.
 * Each change goes out as one save of the list and one Slack line per mailbox. Never throws (the tick goes on).
 */

export type ColdPlanDeps = {
  /** The mailbox's latest read seed checks, newest first (default: agent/seedChecks.server.ts, E). */
  seedChecks?: (mailbox: string, n: number) => Promise<SeedVerdict[]>;
};

/**
 * The mailbox's last `n` seed checks that were read (done, with personal-Gmail seeds counted), newest first. A check
 * still waiting or one that failed is skipped, as agent/seedChecks.ts passesInARow does. Errors read as none.
 */
export async function readSeedVerdicts(mailbox: string, n: number): Promise<SeedVerdict[]> {
  try {
    return seedVerdicts(await latestSeedChecks(mailbox, Math.max(n * 3, 5))).slice(0, n);
  } catch (error) {
    console.warn("[gtm-agent] cold plan seed checks", error instanceof Error ? error.message : String(error));
    return [];
  }
}

const POSTMASTER_ZERO_RATE = 0.003;
const POSTMASTER_RAISE_RATE = 0.001;
const SEED_SPAM_STOP = 2;
/** Read checks looked at for a stop's way back (the ones finished after the stop, newest first). */
const SEEDS_LOOKED_AT = 10;

const ranOn = new Map<string, string>();

async function postmasterRates(domain: string): Promise<number[]> {
  const rows = await gtmRead((sql) => sql<Array<{ value: number | null }>>`
    select value from public.gmail_postmaster_stats
    where domain = ${domain} and metric = 'spam_rate' and key = '' and day >= current_date - 2 and value is not null
    order by day desc
  `);
  return rows.map((row) => Number(row.value));
}

/** A mailbox's candidate first mails' signals: 24h page visits to personal Gmail (7 days vs the 14 before) and unsubscribes. */
async function mailboxSignals(mailbox: string): Promise<Pick<WarmupHealth, "visitsPass" | "unsubscribesPass">> {
  const [row] = await gtmRead((sql) => sql<Array<{
    recent: number; recent_visits: number; prior: number; prior_visits: number; week: number; week_unsub: number;
  }>>`
    with first as (
      select m.created_at, m.first_opened_at, m.unsubscribed_at,
        split_part(lower(m.to_email), '@', 2) in ('gmail.com', 'googlemail.com') as gmail
      from public.gtm_mails m join public.gtm_agent_people p on p.mail_id = m.id
      where lower(btrim(m.from_email)) = ${mailbox} and m.status in ('sending', 'sent') and not coalesce(p.is_test, false)
        and m.to_email not like ${`%@${GTM_SENDER_DOMAIN}`} and m.created_at >= now() - interval '22 days'
        and m.created_at < now() - interval '24 hours'
    )
    select
      count(*) filter (where gmail and created_at >= now() - interval '8 days')::int as recent,
      count(*) filter (where gmail and created_at >= now() - interval '8 days' and first_opened_at < created_at + interval '24 hours')::int as recent_visits,
      count(*) filter (where gmail and created_at < now() - interval '8 days')::int as prior,
      count(*) filter (where gmail and created_at < now() - interval '8 days' and first_opened_at < created_at + interval '24 hours')::int as prior_visits,
      count(*) filter (where created_at >= now() - interval '8 days')::int as week,
      count(*) filter (where created_at >= now() - interval '8 days' and unsubscribed_at is not null)::int as week_unsub
    from first
  `);
  const recentRate = row && row.recent >= 30 ? row.recent_visits / row.recent : null;
  const priorRate = row && row.prior >= 30 ? row.prior_visits / row.prior : null;
  return {
    visitsPass: recentRate === null || priorRate === null ? null : recentRate >= priorRate * 0.8,
    unsubscribesPass: !row || row.week === 0 || row.week_unsub / row.week < 0.02,
  };
}

/** One pass of the step; returns the lines it told Slack (for the run's log and tests of the wiring). */
export async function runColdPlanStep(now: Date, deps: ColdPlanDeps = {}): Promise<string[]> {
  const day = kstClock(now).day;
  const settings = await readAgentSettings();
  const seedsDone = deps.seedChecks ? "" : await latestSeedCheckDoneAt().catch(() => "");
  const key = `${settings.version}:${day}:${seedsDone ?? ""}`;
  if (ranOn.get("step") === key) return [];
  ranOn.set("step", key);
  const lines: string[] = [];
  try {
    const brakes = normalizeSenderBrakes(await readSenderBrakes());
    const seeds = deps.seedChecks ?? readSeedVerdicts;
    const rates = new Map<string, number[]>();
    const ratesOf = async (domain: string) => rates.get(domain) ?? rates.set(domain, await postmasterRates(domain)).get(domain) ?? [];
    const nowIso = now.toISOString();
    let changed = false;
    let turnedOn = false;
    const nextBrakes: Record<string, SenderBrake> = { ...brakes };
    const next: AgentSender[] = [];
    const stuck: Array<{ mailbox: string; line: string }> = [];
    const slowAlerts: Array<{ mailbox: string; line: string }> = [];
    // Every mailbox's read control checks, once, sending ones included: a waiting mailbox may start on one clean pass
    // when another mailbox passed lately (agent/coldPlan.ts pooledPass, Shaun 12/15), as the /ops line says
    // (agent/senderViews.server.ts reads every mailbox too).
    const verdicts = new Map<string, SeedVerdict[]>();
    for (const sender of settings.senders) verdicts.set(sender.email, await seeds(sender.email, SEEDS_LOOKED_AT));
    const pooledFor = (email: string) => pooledPass([...verdicts].filter(([other]) => other !== email).flatMap(([, list]) => list), now);
    for (const original of settings.senders) {
      const domain = original.email.split("@")[1] ?? "";
      const brake = brakes[original.email];
      const state = coldState(original, brake);
      // 조기 감속 first (a sending mailbox only): the moves below start from the plan it leaves.
      let sender: AgentSender = original;
      if (state === "sending" && original.coldPlan) {
        const slow = seedSlowdownStep({
          email: original.email, plan: original.coldPlan, checks: verdicts.get(original.email) ?? [], day, dailyCap: original.dailyCap,
          formSince: REAL_MAIL_FORM_SINCE,
        });
        if (slow) {
          sender = { ...original, coldPlan: slow.coldPlan };
          if (slow.line) (slow.alert ? slowAlerts.push({ mailbox: original.email, line: slow.line }) : lines.push(slow.line));
        }
      }
      let item: AgentSender = sender;
      if (state === "waiting" || state === "auto_stopped") {
        // 자동 재개 and 자동 시작 (agent/coldPlan.ts autoColdStep).
        const checks = verdicts.get(sender.email) ?? await seeds(sender.email, SEEDS_LOOKED_AT);
        const move = autoColdStep({
          sender, state, brakeAt: brake?.at ?? null, seeds: checks,
          agentOn: settings.enabled, firstMailsOn: firstMailsOn(settings), day, pooled: pooledFor(sender.email),
        });
        if (move) {
          // Back from a stop but still waiting for its start: its wait (the 14일 막힘 알림) counts from now.
          const coldPlan = move.enable && move.coldPlan && !move.coldPlan.start ? { ...move.coldPlan, waitingSince: nowIso } : move.coldPlan;
          item = { ...sender, coldPlan, ...(move.enable ? { enabled: true } : {}) };
          if (move.enable) {
            // As when Ops turns it on (agent/senders.ts brakesAfterSave): its counts start now.
            nextBrakes[sender.email] = { ...(brake as SenderBrake), since: nowIso };
            turnedOn = true;
          }
          lines.push(move.line);
        } else {
          // 14일 막힘 알림: since it began waiting (stamped now the first time) or since the automatic stop.
          const plan = sender.coldPlan;
          if (state === "waiting" && plan && !plan.waitingSince) item = { ...sender, coldPlan: { ...plan, waitingSince: nowIso } };
          const since = state === "auto_stopped" ? brake?.at ?? null : plan?.waitingSince ?? null;
          const stuckNow = coldStuck({ state, since, now, seeds: checks });
          if (stuckNow) stuck.push({ mailbox: sender.email, line: coldStuckLine(sender.email, stuckNow) });
        }
      } else if (sender.retired) {
        // 은퇴 auto-return: SEED_PASSES_TO_RESUME passing seed checks in a row (checked twice a week by the seed checks).
        const back = verdicts.get(sender.email) ?? await seeds(sender.email, SEED_PASSES_TO_RESUME);
        if (!sender.noAutoReturn && lastSeedsPass(back, SEED_PASSES_TO_RESUME) === true) {
          // Back on the list as a mailbox that sends (on, with a daily max that lets the warmup grow), its warmup
          // 시드 대기: the same passes start it once first mails are on (autoColdStep), warmup day 1 (10 a day).
          const dailyCap = sender.dailyCap && sender.dailyCap > 0 ? sender.dailyCap : WARMUP_MAX;
          item = { ...sender, retired: undefined, enabled: true, dailyCap, coldPlan: { kind: "warmup", start: null, waitingSince: nowIso } };
          lines.push(`${sender.email}: 시드 점검 ${SEED_PASSES_TO_RESUME}번 연속 통과해서 은퇴를 풀었어요. 첫 메일이 켜져 있으면 워밍업 1일째(하루 10통)부터 보내요`);
        }
      } else if (sender.coldPlan?.kind === "taper" && sender.coldPlan.start && !(sender.coldPlan.zeroUntil && day <= sender.coldPlan.zeroUntil)) {
        const badRate = (await ratesOf(domain)).some((rate) => rate > POSTMASTER_ZERO_RATE);
        const [latest] = await seeds(sender.email, 1);
        const badSeeds = Boolean(latest && latest.personalGmailSpam >= SEED_SPAM_STOP);
        if (badRate || badSeeds) {
          item = { ...sender, coldPlan: taperZeroWeek(sender.coldPlan, day) };
          lines.push(`${sender.email}: ${badRate ? "Postmaster 신고율이 0.3%를 넘어" : "시드 점검에서 개인 Gmail 2개 이상이 스팸함이라"} 이번 주 남은 날은 콜드메일 0통이에요`);
        }
      } else if (sender.coldPlan?.kind === "warmup" && sender.coldPlan.start) {
        const plan: ColdPlan = sender.coldPlan;
        const sinceDay = brake?.since ? kstClock(new Date(brake.since)).day : null;
        if (owesStepDown(plan, sinceDay)) {
          // A brake Ops turned on again since the level last moved: one step lower (자동 재개 already stepped down on
          // its day, so its levelOn is that day and this does not step again).
          const lower = stepDownWarmup(plan, day);
          if (lower !== plan) {
            item = { ...sender, coldPlan: lower };
            lines.push(`${sender.email}: 자동 정지 뒤 다시 켜서 콜드 한도를 한 단계 내려요 (${plan.level}→${lower.kind === "warmup" ? lower.level : ""}통)`);
          }
        } else if (planDay(plan.start, day) >= 21) {
          const rate = (await ratesOf(domain))[0];
          const health: WarmupHealth = {
            seedsPass: lastSeedsPass(await seeds(sender.email, 3)),
            ...(await mailboxSignals(sender.email)),
            postmasterPass: rate === undefined ? null : rate < POSTMASTER_RAISE_RATE,
          };
          const raised = nextWarmupLevel(plan, day, health);
          if (raised !== plan && raised.kind === "warmup") {
            item = { ...sender, coldPlan: raised };
            lines.push(`${sender.email}: 건강 기준을 넘어 콜드 한도를 ${plan.level ?? 30}→${raised.level}통으로 올려요`);
          }
        }
      }
      if (item !== original) changed = true;
      next.push(item);
    }
    const saved = changed && await saveSenderPlans(next, settings.version, turnedOn ? { brakes: nextBrakes, dailyMailCap: settings.dailyMailCap } : undefined);
    // 14일 막힘 알림: only while the agent is on, once a week a mailbox (alerts.ts cold_stuck), whatever was saved.
    const told: string[] = [];
    if (settings.enabled) {
      for (const item of stuck) {
        if (await agentAlert("cold_stuck", item.line, { key: item.mailbox, mentionUserId: settings.handoffSlackUserId })) told.push(item.line);
      }
    }
    if (saved) {
      for (const line of lines) await agentAlert("cold_plan", line, { key: line.split(":")[0] });
      // The half (two failing checks in a row) tags the person Ops set, as a stop does (alerts.ts MENTION_KINDS).
      for (const item of slowAlerts) {
        await agentAlert("seed_slowdown", item.line, { key: item.mailbox, mentionUserId: settings.handoffSlackUserId });
      }
      return [...lines, ...slowAlerts.map((item) => item.line), ...told];
    }
    return told;
  } catch (error) {
    console.warn("[gtm-agent] cold plan step", error instanceof Error ? error.message : String(error));
    ranOn.delete("step");
    return [];
  }
}
