/**
 * The three switches under the agent's 켜짐/꺼짐 (Shaun 12/14, the spam restart), and the restart's 2-week exception.
 * Pure: the store, the ticks, the reply agent and /ops share it.
 *
 * - 켜짐/꺼짐 (enabled) still stops everything. Under it:
 *   - 첫 메일 (firstMailEnabled): candidate and customer-Role first mails, and finding and writing new people.
 *   - 후속 메일 (followupEnabled): follow-ups.
 *   - Ashley 답장 (replyAgentEnabled): Ashley's replies and the mails replies lead to (company and interest mails, their
 *     nudges, job-page requests).
 *   Replies are still read and stored while a switch is off (agent/replies.server.ts); only what goes out waits.
 * - Before the migration that adds first_mail_enabled (20261214120000_gtm_agent_switches.sql) the row has none of the
 *   switches: all three follow 켜짐/꺼짐, as they did (reply_agent_enabled was not read then, Shaun 11/22).
 * - 2-week exception: when follow-ups come back on (켜짐/꺼짐 and 후속 메일 both on, from either being off), their 30%
 *   share of a mailbox's day (agent/followupGate.ts) is lifted for FOLLOWUP_FREE_DAYS, so the people who reacted before
 *   the stop get theirs first. Turning them off and on again inside the window does not extend it; after it, a new
 *   window starts.
 */

export const FOLLOWUP_FREE_DAYS = 14;
const DAY_MS = 86_400_000;

export type AgentSwitches = {
  firstMailEnabled: boolean;
  followupEnabled: boolean;
  replyAgentEnabled: boolean;
  followupShareFreeUntil: string | null;
};

type SwitchRow = {
  enabled?: boolean | null;
  first_mail_enabled?: boolean | null;
  followup_enabled?: boolean | null;
  reply_agent_enabled?: boolean | null;
  followup_share_free_until?: string | Date | null;
};

/** Whether the row has the switch columns (their migration is applied). */
export function hasSwitchColumns(row: object): boolean {
  return "first_mail_enabled" in row;
}

/** The switches as the row stores them; before their migration all three follow 켜짐/꺼짐 (true here). */
export function switchesFromRow(row: SwitchRow): AgentSwitches {
  if (!hasSwitchColumns(row)) return { firstMailEnabled: true, followupEnabled: true, replyAgentEnabled: true, followupShareFreeUntil: null };
  const until = row.followup_share_free_until ? new Date(row.followup_share_free_until) : null;
  return {
    firstMailEnabled: row.first_mail_enabled !== false,
    followupEnabled: row.followup_enabled !== false,
    replyAgentEnabled: row.reply_agent_enabled === true,
    followupShareFreeUntil: until && !Number.isNaN(until.getTime()) ? until.toISOString() : null,
  };
}

type On = { enabled: boolean } & Pick<AgentSwitches, "firstMailEnabled" | "followupEnabled" | "replyAgentEnabled">;

export const firstMailsOn = (settings: On): boolean => settings.enabled && settings.firstMailEnabled;
export const followupsOn = (settings: On): boolean => settings.enabled && settings.followupEnabled;
export const repliesOn = (settings: On): boolean => settings.enabled && settings.replyAgentEnabled;

/** The 2-week window after a change of the switches: a new one when follow-ups come back on and none is running. */
export function nextFollowupFreeUntil(
  before: On & Pick<AgentSwitches, "followupShareFreeUntil">, after: On, now: Date,
): string | null {
  const running = before.followupShareFreeUntil && Date.parse(before.followupShareFreeUntil) > now.getTime();
  if (!followupsOn(before) && followupsOn(after) && !running) return new Date(now.getTime() + FOLLOWUP_FREE_DAYS * DAY_MS).toISOString();
  return before.followupShareFreeUntil;
}

/** Whether follow-ups have no 30% share at `now` (inside the window). */
export function followupShareFree(settings: Pick<AgentSwitches, "followupShareFreeUntil">, now: Date): boolean {
  return Boolean(settings.followupShareFreeUntil) && Date.parse(settings.followupShareFreeUntil as string) > now.getTime();
}

/** /ops: "후속 메일 몫: 1/5까지 상한 없음" while the window runs; null otherwise. Korea-time date. */
export function followupShareNote(settings: Pick<AgentSwitches, "followupShareFreeUntil">, now: Date): string | null {
  if (!followupShareFree(settings, now)) return null;
  const until = new Date(Date.parse(settings.followupShareFreeUntil as string) + 9 * 3_600_000);
  return `후속 메일 몫: ${until.getUTCMonth() + 1}/${until.getUTCDate()}까지 상한 없음 (다시 켠 뒤 2주)`;
}
