import "server-only";

import { gtmRead } from "../db.server";
import { agentAlert } from "./alerts.server";
import {
  ADDRESS_SOURCES, SOURCE_GATE_DAYS, addressSourceOf, sourceBlockedText, sourceGateMode,
  type AddressSource, type SourceBounce, type SourceGateMode,
} from "./sourceGate";
import type { AgentPerson, AgentSettings } from "./types";

/**
 * 주소 출처 점검 (agent/sourceGate.ts): each address source's first mails of the last 30 days and their bounces, read
 * only. Kept for a few minutes per server instance: every person written or sent in a tick asks.
 */
const KEEP_MS = 5 * 60_000;
let kept: { at: number; stats: Partial<Record<AddressSource, SourceBounce>> } | null = null;

export async function readSourceBounces(now = Date.now()): Promise<Partial<Record<AddressSource, SourceBounce>>> {
  if (kept && now - kept.at < KEEP_MS) return kept.stats;
  const rows = await gtmRead((sql) => sql<Array<{ source: AddressSource | null; sent: number; bounced: number }>>`
    select case
        when p.email_source in ('vendor', 'post', 'lookup') then p.email_source
        when p.email_source = 'import' and p.method = 'applicant' then 'applicant_file'
        when p.email_source = 'import' and p.method = 'db' then 'purchased_db'
      end as source,
      count(*)::int as sent,
      count(*) filter (where m.delivery_status = 'bounced')::int as bounced
    from public.gtm_agent_people p
    join public.gtm_mails m on m.id = p.mail_id
    where m.campaign = 'agent' and m.audience = 'candidate' and m.status in ('sending', 'sent')
      and not p.is_test and p.method is distinct from 'request'
      and m.created_at >= now() - make_interval(days => ${SOURCE_GATE_DAYS}::int)
    group by 1
  `);
  const stats: Partial<Record<AddressSource, SourceBounce>> = {};
  for (const row of rows) if (row.source) stats[row.source] = { sent: Number(row.sent), bounced: Number(row.bounced) };
  kept = { at: now, stats };
  return stats;
}

/**
 * The gate for this person's address source. A read that fails lets the mail go as before (said in the log): the
 * tick's own check (alertBlockedSources) says in Slack when the numbers cannot be read.
 */
export async function sourceGateOf(person: Pick<AgentPerson, "emailSource" | "method">): Promise<SourceGateMode> {
  const source = addressSourceOf(person);
  if (!source) return "open";
  try {
    return sourceGateMode((await readSourceBounces())[source]);
  } catch (error) {
    console.error("[gtm-agent] address source gate not read", error);
    return "open";
  }
}

/**
 * Next to the channel brake (run.server.ts brakeIfNeeded): a blocked source is said in Slack (once a day per source
 * while it lasts, agent/alerts.ts source_blocked) and on the run.
 */
export async function alertBlockedSources(tick: { settings: AgentSettings; problems: string[]; bump: (key: string) => void }): Promise<void> {
  const stats = await readSourceBounces();
  for (const source of ADDRESS_SOURCES) {
    const numbers = stats[source];
    if (!numbers || sourceGateMode(numbers) !== "blocked") continue;
    const text = sourceBlockedText(source, numbers);
    tick.problems.push(text);
    tick.bump(`source_blocked_${source}`);
    await agentAlert("source_blocked", text, { key: source, mentionUserId: tick.settings.handoffSlackUserId });
  }
}
