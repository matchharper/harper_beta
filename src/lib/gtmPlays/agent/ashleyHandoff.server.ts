import "server-only";

import { gtmWrite } from "../db.server";

const UNDEFINED_COLUMN = "42703";
const MISSING_TABLE = "42P01";
const missingSchema = (error: unknown) => [UNDEFINED_COLUMN, MISSING_TABLE].includes(String((error as { code?: string }).code));

/**
 * The candidate joined Harper (the sign-up hook, same address as the mail) after a company's words or wish to talk
 * reached them: the join is recorded on each of their pairs (gtm_agent_relays.joined_noted_at, once), and nothing else
 * happens here. A join that does not come through here (signed up on their own) is found by the tick
 * (ashleyReply.server.ts relays.noteMemberJoins). Ashley's tick then tells the company, inside the sending hours (ashleyAgent.ts tellJoinedCompanies:
 * its joined mail, or Harper's connection request for a member when it asked on Harper), with no person in between
 * (Shaun 11/22 16:08; this used to @mention a person on Slack). Never throws: sign-up must go on.
 */
export async function noteJoinedRelays(mailId: string): Promise<number> {
  try {
    const rows = await gtmWrite((sql) => sql<Array<{ person_id: string }>>`
      update public.gtm_agent_relays r set joined_noted_at = now()
      from public.gtm_mails m
      where m.id = ${mailId}::uuid and r.person_id = m.agent_person_id and r.joined_noted_at is null
      returning r.person_id::text as person_id
    `);
    return rows.length;
  } catch (error) {
    if (!missingSchema(error)) console.warn("[gtm-agent] joined relay not recorded", mailId, error instanceof Error ? error.message : String(error));
    return 0;
  }
}
