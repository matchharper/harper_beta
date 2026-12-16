import "server-only";

import { gmailSenderDomains, gmailServiceAccountConfigured } from "@/lib/contentsEngine/gmail";
import type { GmailSpam } from "./postmaster";
import { readDomainGmailSpam, rememberedPostmasterReaders } from "./postmaster.server";
import { coldCapToday, coldStateLine, pooledPass, seedStreak } from "./coldPlan";
import { kstClock } from "./people";
import { SEED_ARMS_SINCE, seedArmResults, seedCheckLine, seedVerdicts, type SeedArmResult, type SeedCheckSummary } from "./seedChecks";
import { latestSeedChecksByMailbox, seedChecksNote } from "./seedChecks.server";
import { REPLY_WINDOW_DAYS } from "./replies";
import { coldState, effectiveSenders, senderBraked, senderDomain, senderProvider, type SenderBrake, type SenderProvider } from "./senders";
import { agentDeliveryStatsBySender, recentSenderAddresses, senderPeopleToday, senderSetupProblem, senderUseToday } from "./senders.server";
import { readAgentSettings, readSenderBrakes } from "./store.server";
import { firstMailsOn } from "./switches";
import { BRAKE_DAYS } from "./tickRules";

/**
 * /ops #5 설정 · 보내는 메일함 (agent/senders.ts): each mailbox's facts beside the list Ops edits: how it sends, whether it
 * can send now and why not, its mails today against its daily max, its last days as its brake counts them, and each
 * sending domain's Gmail spam rate (Postmaster Tools). Read only.
 */

export type AgentSenderFacts = {
  email: string;
  provider: SenderProvider;
  /** On the saved list (false: agent mail went from it lately and its replies are still read, but it sends nothing new). */
  listed: boolean;
  /** Why it cannot send now (the brake, no key on this server), or null. */
  problem: string | null;
  /** The brake's reason and time while it holds the mailbox off. */
  brake: SenderBrake | null;
  /** Its agent mails today (Korea time; candidates and companies, tests to matchharper.com aside), as its daily max counts. */
  sentToday: number;
  /** The candidates those mails went to (수치 · 후보 opens them). */
  todayPeople: string[];
  /** The last BRAKE_DAYS days (from when it was turned on again), as its brake counts them. */
  recent: { sent: number; bounced: number; complained: number };
  /** Its latest 시드 점검 (agent/seedChecks.ts seedCheckLine; alert: spam or not passed), or null (none yet). */
  seed: { text: string; alert: boolean } | null;
  /**
   * Its 콜드 한도 일정's state as saved (agent/coldPlan.ts coldStateLine: 시드 대기 · 보내는 중 · 자동 정지, with the passes
   * so far), or null (no plan, retired, off or stopped by hand).
   */
  cold: { text: string; alert: boolean } | null;
};

export type AgentSendersView = {
  /** A list is saved (false: the one sender of the older settings). */
  listed: boolean;
  /** Domains whose mailboxes send through the Gmail API (GTM_GMAIL_SENDER_DOMAINS). */
  gmailDomains: string[];
  /** This server has the key of the Workspace those mailboxes are on. */
  gmailReady: boolean;
  brakeDays: number;
  senders: AgentSenderFacts[];
  /** Each sending domain's Gmail spam rate, the last days (null: not read). */
  spam: Record<string, GmailSpam | null>;
  /** Why seed checks are not running (no MailReach key, its checks refused, no table yet), or null. */
  seedNote: string | null;
  /** The seed-only experiment's results by arm (SEED_ARMS, 12/15–12/18), every mailbox together; empty before any. */
  seedArms: SeedArmResult[];
};

export async function agentSendersView(now = new Date()): Promise<AgentSendersView> {
  const settings = await readAgentSettings();
  const gmailDomains = gmailSenderDomains();
  const listed = effectiveSenders(settings);
  const recentAddresses = await recentSenderAddresses(REPLY_WINDOW_DAYS);
  const emails = [...new Set([...listed.map((sender) => sender.email), ...recentAddresses])];
  const brakes = settings.senders.length ? await readSenderBrakes() : {};
  const [used, people, recent, seeds, seedNote] = await Promise.all([
    senderUseToday(now), senderPeopleToday(now), agentDeliveryStatsBySender(BRAKE_DAYS, emails, brakes),
    // 시드 점검 (E, Shaun 12/14): a line under each mailbox; a read that fails leaves it out, never the page.
    latestSeedChecksByMailbox(emails, 10).catch(() => new Map<string, SeedCheckSummary[]>()),
    seedChecksNote().catch(() => null),
  ]);
  const day = kstClock(now).day;
  // Each mailbox's read control checks; a waiting one may start on one clean pass when another passed lately (pooledPass).
  const verdictsOf = new Map(emails.map((email) => [email, seedVerdicts(seeds.get(email) ?? [])] as const));
  const pooledFor = (email: string) => pooledPass([...verdictsOf].filter(([other]) => other !== email).flatMap(([, list]) => list), now);
  const senders: AgentSenderFacts[] = emails.map((email) => {
    const brake = brakes[email];
    const braked = senderBraked(brake);
    const saved = settings.senders.find((sender) => sender.email === email);
    const state = saved ? coldState(saved, brake) : null;
    const verdicts = verdictsOf.get(email) ?? [];
    return {
      email,
      provider: senderProvider(email, gmailDomains),
      listed: listed.some((sender) => sender.email === email),
      problem: braked ? brake?.reason || "자동 정지 중이에요" : senderSetupProblem(email),
      brake: braked ? brake ?? null : null,
      sentToday: used.get(email) ?? 0,
      todayPeople: people.get(email) ?? [],
      recent: recent.get(email) ?? { sent: 0, bounced: 0, complained: 0 },
      seed: seedCheckLine(seeds.get(email)?.[0]),
      cold: saved && state ? coldStateLine(state, {
        streak: seedStreak(verdicts, state === "auto_stopped" ? brake?.at ?? null : null),
        capToday: coldCapToday(saved, day), firstMailsOn: firstMailsOn(settings), pooled: pooledFor(email),
      }) : null,
    };
  });
  // One read per domain, as each of its mailboxes in turn until one has access (postmaster.server.ts keeps a read an hour).
  const byDomain = new Map<string, string[]>();
  for (const email of emails) {
    const domain = senderDomain(email);
    if (domain) byDomain.set(domain, [...(byDomain.get(domain) ?? []), email]);
  }
  const remembered = await rememberedPostmasterReaders();
  const spam = Object.fromEntries(await Promise.all([...byDomain.entries()].map(async ([domain, list]) => [
    domain, await readDomainGmailSpam(list, null, now, remembered.get(domain)).catch(() => null),
  ] as const)));
  return {
    listed: settings.senders.length > 0,
    gmailDomains,
    gmailReady: gmailDomains.length > 0 && gmailServiceAccountConfigured(`check@${gmailDomains[0]}`),
    brakeDays: BRAKE_DAYS,
    senders,
    spam,
    seedNote,
    seedArms: seedArmResults([...seeds.values()].flat(), SEED_ARMS_SINCE),
  };
}
