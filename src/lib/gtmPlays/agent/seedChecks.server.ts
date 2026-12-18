import "server-only";

import { randomUUID } from "node:crypto";
import { gmailSenderDomains } from "@/lib/contentsEngine/gmail";
import { gmailFeedbackIdHeaders } from "@/lib/email/feedbackId";
import { sendResendEmail } from "@/lib/email/send";
import { gtmWritesEnabled } from "../constants";
import { gtmRead, gtmWrite } from "../db.server";
import { gtmUnsubscribeToken } from "../mailSend.server";
import { gtmFromHeader, gtmMailLinkOrigin } from "../shared";
import { agentAlert } from "./alerts.server";
import { coldEnded } from "./coldPlan";
import { firstMailPicks } from "./copySlots";
import { agentGmailMessageId } from "./gmailMime";
import { agentMailLinkUrls } from "./linkHost";
import { MailReachError, createSpamTest, mailreachConfigured, readSpamTest } from "./mailreach.server";
import { agentLeadLine, agentSubject, renderAgentMail, type AgentMailLanguage } from "./render";
import {
  SEED_PREVIEW_ARMS, checksForDue, SEEDS_PER_TICK, SEED_SCOPE, SEED_SHAPE, kstParts, nextSeedlist, seedBodyOptOutUrl, seedCheckClosesNow, seedCheckDue,
  seedArmRender, seedCheckVariant, seedCounts, seedListUnsubscribeHeaders, seedRecipients, type SeedCheckStatus, type SeedCheckSummary,
  type SeedResult, type SeedShape, type SeedVariant,
} from "./seedChecks";
import { cleanSenderEmail, coldState, senderBraked, senderProvider, type AgentSender, type SenderBrake } from "./senders";
import { sendThroughGmail } from "./senderSend.server";
import { firstMailsOn } from "./switches";
import { readAgentSettings, readSenderBrakes } from "./store.server";
import type { AgentPosting, AgentSettings } from "./types";

/**
 * #5 시드 점검 on the server (rules in agent/seedChecks.ts): the dispatch route's step that starts the day's due
 * checks and carries the open ones on (a few seeds a tick, then MailReach's result), within a small time budget, and
 * the reads /ops and the health gate (agent/healthGate.server.ts) use. Never throws: a check that fails is kept with
 * why, the tick goes on. Only while the agent is on (/ops 켜짐/꺼짐), GTM writes are on and MAILREACH_API_KEY is set.
 *
 * The seed mail is a real first mail: Chris's A copy rendered as a posting mail (agent/render.ts) for a sample person
 * ("Alex" / "지민") with the postings of the mailbox's latest first mail (company, title, place: public), its personal
 * lines replaced by a general one, from the mailbox itself through the same provider and headers as an agent mail
 * (agent/send.server.ts callProvider: the Gmail API for a Gmail sending domain, Resend otherwise; List-Unsubscribe,
 * Feedback-ID). Nothing about a real candidate goes to MailReach. The test's id is on its own line at the end of the
 * body. Seed mails are not agent mails: no gtm_mails row, so no mailbox count, report or metric includes them.
 */

const MISSING_TABLE = "42P01";
/** How long a tick holds a check while it sends its seeds (another overlapping tick leaves it alone). */
const CLAIM_MS = 2 * 60_000;
/** A check stuck in "starting" (a tick that died between the row and MailReach) is closed after this. */
const STARTING_STALE_MS = 10 * 60_000;
const OPEN_CHECKS_A_TICK = 10;

type SeedRow = {
  id: string; mailbox: string; check_day: string | Date; attempt: number; shape: SeedShape; seedlist: number | null;
  provider_test_id: string | null; public_full_id: string | null; status: SeedCheckStatus; sent_count: number;
  personal_gmail_total: number | null; personal_gmail_inbox: number | null; personal_gmail_tabs: number | null;
  personal_gmail_spam: number | null; personal_gmail_missing: number | null; results: unknown; error: string | null;
  created_at: string | Date; last_sent_at: string | Date | null; completed_at: string | Date | null;
};

const iso = (value: string | Date | null | undefined) => (value ? new Date(value).toISOString() : null);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error ?? ""));
const missingTable = (error: unknown) => (error as { code?: string })?.code === MISSING_TABLE;

function resultsOf(raw: unknown): SeedResult[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): SeedResult[] => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
    if (!email) return [];
    return [{
      email, provider: typeof row.provider === "string" ? row.provider : null, sent: row.sent === true,
      receivedIn: typeof row.receivedIn === "string" && row.receivedIn ? row.receivedIn : null,
    }];
  });
}

function summaryOf(row: SeedRow): SeedCheckSummary {
  const results = resultsOf(row.results);
  // A finished check keeps its counts; an open one is counted from what has arrived so far.
  const counts = row.status === "done" && row.personal_gmail_total !== null
    ? {
      total: Number(row.personal_gmail_total ?? 0), inbox: Number(row.personal_gmail_inbox ?? 0), tabs: Number(row.personal_gmail_tabs ?? 0),
      spam: Number(row.personal_gmail_spam ?? 0), missing: Number(row.personal_gmail_missing ?? 0),
    }
    : seedCounts(results);
  return {
    ...counts, id: row.id, mailbox: row.mailbox, shape: row.shape, seedlist: row.seedlist, status: row.status,
    sentCount: Number(row.sent_count ?? 0), error: row.error, createdAt: iso(row.created_at) as string, completedAt: iso(row.completed_at),
  };
}

/** A mailbox's last `n` checks, newest first (any status). None before the table's migration. */
export async function latestSeedChecks(mailbox: string, n = 5): Promise<SeedCheckSummary[]> {
  return (await latestSeedChecksByMailbox([mailbox], n)).get(cleanSenderEmail(mailbox)) ?? [];
}

/** The same for several mailboxes at once (by address). */
export async function latestSeedChecksByMailbox(mailboxes: readonly string[], n = 5): Promise<Map<string, SeedCheckSummary[]>> {
  const emails = [...new Set(mailboxes.map(cleanSenderEmail).filter(Boolean))];
  const found = new Map<string, SeedCheckSummary[]>();
  if (!emails.length) return found;
  try {
    const rows = await gtmRead((sql) => sql<SeedRow[]>`
      select * from (
        select c.*, row_number() over (partition by c.mailbox order by c.created_at desc) as nth
        from public.gtm_seed_checks c where c.mailbox = any(${emails}::text[])
      ) ranked where nth <= ${Math.max(1, Math.min(50, n))}::int
      order by mailbox, created_at desc
    `);
    for (const row of rows) found.set(row.mailbox, [...(found.get(row.mailbox) ?? []), summaryOf(row)]);
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
  return found;
}

/** When the latest check finished (any mailbox), or null: the 콜드 한도 일정's step runs again after a new one. */
export async function latestSeedCheckDoneAt(): Promise<string | null> {
  try {
    const [row] = await gtmRead((sql) => sql<Array<{ at: string | Date | null }>>`
      select max(completed_at) as at from public.gtm_seed_checks where status = 'done'
    `);
    return row?.at ? new Date(row.at).toISOString() : null;
  } catch (error) {
    if (missingTable(error)) return null;
    throw error;
  }
}

/**
 * /ops: why checks are not running when that is so (no key on this server, MailReach refused for credits lately, the
 * table not there yet); null when they run.
 */
export async function seedChecksNote(): Promise<string | null> {
  if (!mailreachConfigured()) return "시드 점검을 하지 않고 있어요: 이 서버에 MailReach API 키(MAILREACH_API_KEY)가 없어요";
  try {
    const [refused] = await gtmRead((sql) => sql<Array<{ error: string }>>`
      select error from public.gtm_seed_checks
      where status = 'failed' and error like 'MailReach가 점검을 거절했어요%' and created_at > now() - interval '1 day'
      order by created_at desc limit 1
    `);
    return refused ? `시드 점검이 멈췄어요: ${refused.error}` : null;
  } catch (error) {
    if (missingTable(error)) return "시드 점검 표가 아직 없어요 (마이그레이션 적용 전)";
    throw error;
  }
}

/**
 * The mailboxes checked: every listed one that is on, stopped by its brake (its way back), or retired (its return); not
 * one whose first mails ended (agent/coldPlan.ts coldEnded, Shaun 12/18: no check can start it again).
 */
function checkedMailboxes(settings: AgentSettings, brakes: Record<string, SenderBrake>): AgentSender[] {
  return (settings.senders ?? []).filter((sender) => !coldEnded(sender.coldPlan)
    && (sender.retired || sender.enabled || senderBraked(brakes[sender.email])));
}

// ----- the seed mail -----

const SAMPLE_NAME: Record<AgentMailLanguage, string> = { en: "Alex", ko: "지민" };
const SAMPLE_FOCUS: Record<AgentMailLanguage, string> = { en: "product engineering", ko: "프로덕트 개발" };
const SAMPLE_FIT: Record<AgentMailLanguage, string> = {
  en: "The team needs someone who has built and run product features end to end, which matches this background.",
  ko: "팀이 찾는 제품 기능을 처음부터 끝까지 만들고 운영해 본 경험이 이력과 잘 맞아요.",
};
/** Without any first mail to borrow postings from (a fresh setup). */
const FALLBACK_POSTINGS: ReadonlyArray<Pick<AgentPosting, "companyName" | "title" | "location">> = [
  { companyName: "Northwind Labs", title: "Product Engineer", location: "Seoul" },
  { companyName: "Bluefield", title: "Software Engineer, Product", location: "Seoul" },
  { companyName: "Cobalt Works", title: "Full-stack Engineer", location: "Seoul" },
];

type SeedSample = { language: AgentMailLanguage; postings: AgentPosting[] };

/** The postings of the mailbox's latest first mail (or any mailbox's), their personal lines replaced. */
async function seedSample(mailbox: string): Promise<SeedSample> {
  const rows = await gtmRead((sql) => sql<Array<{ language: string | null; postings: unknown; mine: boolean }>>`
    select p.language, p.postings, lower(btrim(m.from_email)) = ${mailbox} as mine
    from public.gtm_mails m join public.gtm_agent_people p on p.mail_id = m.id
    where m.campaign = 'agent' and m.status = 'sent' and not coalesce(p.is_test, false) and p.method is distinct from 'request'
      and jsonb_typeof(p.postings) = 'array' and jsonb_array_length(p.postings) between 2 and 3
      and m.created_at > now() - interval '30 days'
    order by (lower(btrim(m.from_email)) = ${mailbox}) desc, m.created_at desc
    limit 1
  `).catch(() => []);
  const row = rows[0];
  const language: AgentMailLanguage = row?.language === "ko" ? "ko" : "en";
  const borrowed = Array.isArray(row?.postings) ? (row?.postings as Array<Record<string, unknown>>) : [];
  const base = borrowed.length ? borrowed : FALLBACK_POSTINGS.map((posting) => ({ ...posting }));
  const postings = base.map((raw): AgentPosting => ({
    ...(raw as unknown as AgentPosting),
    why: SAMPLE_FIT[language], summary: SAMPLE_FIT[language], fit: [],
  }));
  return { language, postings };
}

/** The links an agent mail carries (agent/send.server.ts deliverAgentMail): the invite page and the opt-out. */
/** The links a first mail from this mailbox carries (G, agent/linkHost.ts: jobs.talentharper.com for talentharper.com). */
function seedLinks(mailId: string, sender: AgentSender): { harperUrl: string; unsubscribeUrl: string } {
  return agentMailLinkUrls({ mailId, token: gtmUnsubscribeToken(mailId), fromEmail: sender.email, origin: gtmMailLinkOrigin() });
}

/** The test's id on its own line at the end of the body (MailReach matches the copy by it). */
function withTestId(mail: { subject: string; html: string; text: string }, publicFullId: string) {
  const line = `<p>${publicFullId.replace(/[<>&"]/g, "")}</p>`;
  const html = /<\/body>/i.test(mail.html) ? mail.html.replace(/<\/body>/i, `${line}</body>`) : `${mail.html}${line}`;
  return { subject: mail.subject, html, text: `${mail.text}\n\n${publicFullId}` };
}

function seedMail(
  sample: SeedSample, sender: AgentSender, shape: SeedShape, publicFullId: string, mailId: string, variant: SeedVariant,
) {
  const { language, postings } = sample;
  const links = seedLinks(mailId, sender);
  // As a real first mail goes (F, agent/copySlots.ts): a hash pick of the sentence slots per seed mail, in the check's
  // shape; an experiment's arm leaves out what it tests (SEED_ARMS: the opt-out link, the posting list, every link).
  const rendered = renderAgentMail({
    language, subject: agentSubject({ language, name: SAMPLE_NAME[language], count: postings.length }),
    body: agentLeadLine(language, SAMPLE_FOCUS[language]), name: SAMPLE_NAME[language], harperUrl: links.harperUrl,
    postings, senderName: sender.name, senderEmail: sender.email, unsubscribeUrl: seedBodyOptOutUrl(variant, links.unsubscribeUrl),
    copy: "a", form: "a", slots: { ...firstMailPicks(mailId), shape }, seedArm: seedArmRender(variant),
  });
  return { mail: withTestId(rendered, publicFullId), links };
}

/** One seed mail from the mailbox, as agent/send.server.ts callProvider sends an agent first mail (but a variant's headers). */
async function sendSeedMail(args: {
  sender: AgentSender; to: string; ref: string; mail: { subject: string; html: string; text: string }; unsubscribeUrl: string;
  variant: SeedVariant;
}) {
  const { sender, to, ref, mail, unsubscribeUrl, variant } = args;
  const headers = seedListUnsubscribeHeaders(variant, unsubscribeUrl, sender.email);
  if (senderProvider(sender.email, gmailSenderDomains()) === "gmail") {
    await sendThroughGmail({
      mailId: null, ref, messageId: agentGmailMessageId(ref, sender.email), to, subject: mail.subject, html: mail.html, text: mail.text,
      fromName: sender.name, fromEmail: sender.email, headers: { ...headers, ...gmailFeedbackIdHeaders("gtm-first") },
    }, { timeoutMs: 15_000 });
    return;
  }
  await sendResendEmail({
    from: gtmFromHeader({ fromName: sender.name, fromEmail: sender.email }), to, subject: mail.subject, html: mail.html, text: mail.text,
    replyTo: sender.email, headers, idempotencyKey: `gtm-seed:${ref}`, mailKind: "gtm-first", signal: AbortSignal.timeout(15_000),
  });
}

// ----- the step -----

export type SeedTickResult = {
  ran: boolean; reason?: string; started: number; sent: number; closed: number; failed: number; problems: string[];
};

async function claim(id: string): Promise<SeedRow | null> {
  const [row] = await gtmWrite((sql) => sql<SeedRow[]>`
    update public.gtm_seed_checks set claimed_until = now() + make_interval(secs => ${CLAIM_MS / 1000}::int), updated_at = now()
    where id = ${id}::uuid and status in ('starting', 'sending', 'waiting') and (claimed_until is null or claimed_until < now())
    returning *
  `);
  return row ?? null;
}

async function saveRow(id: string, patch: {
  status?: SeedCheckStatus; results?: SeedResult[]; sentCount?: number; lastSentAt?: boolean; error?: string | null;
  counts?: ReturnType<typeof seedCounts>; scores?: { btoc: number | null; btob: number | null }; completed?: boolean;
  test?: { providerTestId: string; publicFullId: string };
}): Promise<void> {
  await gtmWrite((sql) => sql`
    update public.gtm_seed_checks set
      status = coalesce(${patch.status ?? null}::text, status),
      results = coalesce(${patch.results ? sql.json(patch.results as never) : null}::jsonb, results),
      sent_count = coalesce(${patch.sentCount ?? null}::int, sent_count),
      last_sent_at = case when ${patch.lastSentAt === true}::boolean then now() else last_sent_at end,
      error = case when ${patch.error !== undefined}::boolean then ${patch.error ?? null}::text else error end,
      personal_gmail_total = coalesce(${patch.counts?.total ?? null}::int, personal_gmail_total),
      personal_gmail_inbox = coalesce(${patch.counts?.inbox ?? null}::int, personal_gmail_inbox),
      personal_gmail_tabs = coalesce(${patch.counts?.tabs ?? null}::int, personal_gmail_tabs),
      personal_gmail_spam = coalesce(${patch.counts?.spam ?? null}::int, personal_gmail_spam),
      personal_gmail_missing = coalesce(${patch.counts?.missing ?? null}::int, personal_gmail_missing),
      btoc_score = coalesce(${patch.scores?.btoc ?? null}::numeric, btoc_score),
      btob_score = coalesce(${patch.scores?.btob ?? null}::numeric, btob_score),
      provider_test_id = coalesce(${patch.test?.providerTestId ?? null}::text, provider_test_id),
      public_full_id = coalesce(${patch.test?.publicFullId ?? null}::text, public_full_id),
      completed_at = case when ${patch.completed === true}::boolean then now() else completed_at end,
      claimed_until = null, updated_at = now()
    where id = ${id}::uuid
  `);
}

/** Starts the due checks: one row a mailbox a day (the unique day and try), then MailReach's test on it. */
async function startDueChecks(settings: AgentSettings, now: Date, deadline: number, result: SeedTickResult): Promise<void> {
  const brakes = await readSenderBrakes();
  const mailboxes = checkedMailboxes(settings, brakes);
  if (!mailboxes.length) return;
  const { day } = kstParts(now);
  const recent = await latestSeedChecksByMailbox(mailboxes.map((sender) => sender.email), 5);
  for (const sender of mailboxes) {
    if (Date.now() > deadline) return;
    const checks = recent.get(sender.email) ?? [];
    const today = checks.filter((check) => kstParts(new Date(check.createdAt)).day === day);
    const due = seedCheckDue({
      now, retired: Boolean(sender.retired), firstMailsOn: firstMailsOn(settings), cold: coldState(sender, brakes[sender.email]),
      recheck: Boolean(sender.coldPlan?.slowdown?.recheck),
      window: { startHour: settings.sendStartHour, endHour: settings.sendEndHour }, today: checksForDue(sender.email, today),
    });
    if (!due) continue;
    const last = checks.find((check) => check.status !== "failed") ?? null;
    const shape = SEED_SHAPE;
    const seedlist = nextSeedlist(last);
    const [row] = await gtmWrite((sql) => sql<Array<{ id: string }>>`
      insert into public.gtm_seed_checks (mailbox, check_day, attempt, shape, seedlist, status)
      values (${sender.email}, ${day}::date, ${today.length + 1}::int, ${shape}, ${seedlist}::int, 'starting')
      on conflict (mailbox, check_day, attempt) do nothing
      returning id
    `);
    if (!row) continue;
    try {
      const test = await createSpamTest(seedlist);
      const results = test.seeds.map((seed): SeedResult => ({ email: seed.email, provider: seed.provider, sent: false, receivedIn: null }));
      await saveRow(row.id, { status: "sending", results, test: { providerTestId: test.publicId, publicFullId: test.publicFullId } });
      result.started += 1;
    } catch (error) {
      const message = errorText(error).slice(0, 300);
      await saveRow(row.id, { status: "failed", error: message });
      result.failed += 1;
      result.problems.push(`${sender.email} 시드 점검을 시작하지 못했어요 · ${message}`);
      // No credits or no key: the other mailboxes would be refused the same.
      if (error instanceof MailReachError && (error.kind === "credits" || error.kind === "no_key")) {
        await agentAlert("seed_check", message);
        return;
      }
    }
  }
}

/** A check with seeds still to send: the next SEEDS_PER_TICK, one mail each; all out, it waits for MailReach. */
async function sendSeeds(row: SeedRow, settings: AgentSettings, deadline: number, result: SeedTickResult): Promise<void> {
  const sender = (settings.senders ?? []).find((item) => item.email === row.mailbox);
  const results = resultsOf(row.results);
  if (!sender || !row.public_full_id) {
    await saveRow(row.id, { status: row.sent_count ? "waiting" : "failed", error: sender ? "MailReach 점검 번호가 없어요" : "목록에서 빠진 메일함이에요" });
    return;
  }
  const recipients = new Set(seedRecipients(results, SEED_SCOPE).map((seed) => seed.email));
  const todo = results.filter((seed) => recipients.has(seed.email) && !seed.sent).slice(0, SEEDS_PER_TICK);
  const sample = await seedSample(row.mailbox);
  const variant = seedCheckVariant(row.mailbox, iso(row.created_at) ?? new Date().toISOString());
  let sentNow = 0;
  let problem: string | null = null;
  for (const seed of todo) {
    if (Date.now() > deadline) break;
    const mailId = randomUUID();
    const { mail, links } = seedMail(sample, sender, row.shape, row.public_full_id, mailId, variant);
    try {
      await sendSeedMail({ sender, to: seed.email, ref: `seed-${row.id}-${mailId}`, mail, unsubscribeUrl: links.unsubscribeUrl, variant });
      seed.sent = true;
      sentNow += 1;
    } catch (error) {
      problem = `${row.mailbox}에서 시드 메일을 보내지 못했어요 · ${errorText(error).slice(0, 200)}`;
      break;
    }
  }
  const sentCount = results.filter((seed) => seed.sent).length;
  const left = results.some((seed) => recipients.has(seed.email) && !seed.sent);
  result.sent += sentNow;
  if (problem) {
    result.problems.push(problem);
    // Nothing went out: the check failed (the day's second try may come); some did: it waits with what went.
    await saveRow(row.id, { status: sentCount ? "waiting" : "failed", results, sentCount, lastSentAt: sentNow > 0, error: problem });
    if (!sentCount) result.failed += 1;
    return;
  }
  await saveRow(row.id, { status: left ? "sending" : "waiting", results, sentCount, lastSentAt: sentNow > 0 });
  // The lighter-header arms: one copy to Shaun's own Gmail (GTM_SEED_PREVIEW_TO, Vercel) once the seeds are out, so he
  // can see whether Gmail shows its own unsubscribe. Not a seed: not in the results, not scored.
  const previewTo = process.env.GTM_SEED_PREVIEW_TO?.trim();
  if (!left && sentNow > 0 && previewTo && SEED_PREVIEW_ARMS.has(variant)) {
    const mailId = randomUUID();
    const { mail, links } = seedMail(sample, sender, row.shape, row.public_full_id, mailId, variant);
    await sendSeedMail({ sender, to: previewTo, ref: `seed-${row.id}-preview`, mail, unsubscribeUrl: links.unsubscribeUrl, variant })
      .catch((error) => result.problems.push(`${row.mailbox} 미리보기 메일을 보내지 못했어요 · ${errorText(error).slice(0, 200)}`));
  }
}

/** A check waiting for MailReach: where the copies landed; closed when all read, waited long enough, or too old. */
async function readSeeds(row: SeedRow, now: Date, result: SeedTickResult): Promise<void> {
  const results = resultsOf(row.results);
  let completed = false;
  let scores: { btoc: number | null; btob: number | null } | undefined;
  if (row.provider_test_id) {
    try {
      const test = await readSpamTest(row.provider_test_id);
      completed = test.completed;
      scores = { btoc: test.btocScore, btob: test.btobScore };
      const landed = new Map(test.seeds.map((seed) => [seed.email, seed.receivedIn] as const));
      for (const seed of results) seed.receivedIn = landed.get(seed.email) ?? seed.receivedIn;
    } catch (error) {
      result.problems.push(`${row.mailbox} 시드 점검 결과를 읽지 못했어요 · ${errorText(error).slice(0, 200)}`);
    }
  }
  const closes = seedCheckClosesNow({ now, createdAt: iso(row.created_at) as string, lastSentAt: iso(row.last_sent_at), completed, results });
  if (!closes) {
    await saveRow(row.id, { results, scores });
    return;
  }
  await saveRow(row.id, { status: "done", results, scores, counts: seedCounts(results), completed: true });
  result.closed += 1;
}

/** Carries the open checks on: stuck starts closed, seeds sent, results read. */
async function continueOpenChecks(settings: AgentSettings, now: Date, deadline: number, result: SeedTickResult): Promise<void> {
  const open = await gtmRead((sql) => sql<Array<{ id: string }>>`
    select id from public.gtm_seed_checks
    where status in ('starting', 'sending', 'waiting') and (claimed_until is null or claimed_until < now())
    order by created_at limit ${OPEN_CHECKS_A_TICK}::int
  `);
  for (const { id } of open) {
    if (Date.now() > deadline) return;
    const row = await claim(id);
    if (!row) continue;
    try {
      if (row.status === "starting") {
        if (now.getTime() - Date.parse(iso(row.created_at) as string) > STARTING_STALE_MS) {
          await saveRow(row.id, { status: "failed", error: "MailReach 점검을 만들다 멈췄어요" });
          result.failed += 1;
        } else {
          await saveRow(row.id, {});
        }
      } else if (row.status === "sending") {
        await sendSeeds(row, settings, deadline, result);
      } else {
        await readSeeds(row, now, result);
      }
    } catch (error) {
      result.problems.push(`${row.mailbox} 시드 점검 · ${errorText(error).slice(0, 200)}`);
      await saveRow(row.id, {}).catch(() => undefined);
    }
  }
}

/**
 * The dispatch route's step (every 5 minutes): open checks first (their seeds and results), then the day's due ones,
 * within `budgetMs`. Never throws.
 */
export async function runSeedChecks(args: { now?: Date; budgetMs?: number } = {}): Promise<SeedTickResult> {
  const now = args.now ?? new Date();
  const deadline = Date.now() + Math.max(1_000, args.budgetMs ?? 20_000);
  const result: SeedTickResult = { ran: false, started: 0, sent: 0, closed: 0, failed: 0, problems: [] };
  try {
    if (!gtmWritesEnabled()) return { ...result, reason: "writes_off" };
    if (!mailreachConfigured()) return { ...result, reason: "no_key" };
    const settings = await readAgentSettings();
    if (!settings.enabled) return { ...result, reason: "off" };
    result.ran = true;
    await continueOpenChecks(settings, now, deadline, result);
    if (Date.now() < deadline) await startDueChecks(settings, now, deadline, result);
  } catch (error) {
    if (missingTable(error)) return { ...result, ran: false, reason: "not_migrated" };
    console.error("[gtm-agent] seed checks", error);
    result.problems.push(errorText(error).slice(0, 300));
  }
  if (result.problems.length) console.warn("[gtm-agent] seed checks", JSON.stringify(result.problems));
  return result;
}
