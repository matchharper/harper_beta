import "server-only";

import { gtmRead, gtmWrite } from "../db.server";
import { GTM_HARPER_ORIGIN } from "../shared";
import { ASHLEY_SLACK_TITLE } from "./ashleyMail";
import { readConversationMessages } from "./conversationViews.server";
import { CARD_FRESH_MS, cardAction, cardReport, cardThread, replyCard, type ReplyCardLine, type ReplyCardNote, type ReplyCardPerson, type ReplyCardState } from "./replyCard";
import { deleteFromGtmTalent, latestDailyReportTs, postToGtmTalent, updateInGtmTalent } from "./slack.server";
import { readAgentSettings } from "./store.server";

/**
 * Keeps the reply cards (agent/replyCard.ts) as the conversations are: after the reply read and Ashley's answers in each
 * send tick, and after the morning's report. It reads what changed from the rows themselves, so every mail gets on the
 * card whoever wrote it, and a Slack failure is tried again on the next tick.
 */

const NOTES_KEPT = 5;
const NOTE_CHARS = 400;
/** People whose conversation moved in this long are looked at (and everyone whose card waits for a person). */
const LOOK_BACK_DAYS = 7;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/**
 * A line of Ashley's (AshleyIO.slack). About a person: on their card, which the same tick brings up to date; a mail to
 * them is in the card's conversation already. About no one person, or when the card cannot keep it: a comment under the
 * daily report, or a message of the channel when a person has to answer (replyCard.ts cardThread). Never throws (the
 * mail work is done).
 */
export async function addReplyCardLine(text: string, personId: string | null, line?: ReplyCardLine): Promise<void> {
  if (personId && line?.kind === "sent") return;
  try {
    if (personId) {
      const note: ReplyCardNote = {
        at: new Date().toISOString(),
        text: text.replace(`*${ASHLEY_SLACK_TITLE}* `, "").replace(/\s*\n[>\s]*/g, " ").slice(0, NOTE_CHARS),
        ...(line?.kind === "handoff" ? { handoff: { reason: line.reason, gmailUrl: line.gmailUrl, signupUrl: line.signupUrl, draft: line.draft } } : {}),
      };
      const kept = await gtmWrite((sql) => sql<Array<{ id: string }>>`
        update public.gtm_agent_people p set reply_card = jsonb_set(coalesce(p.reply_card, '{}'::jsonb), '{notes}', (
          select coalesce(jsonb_agg(n.value order by n.at), '[]'::jsonb) from (
            select value, ordinality as at
            from jsonb_array_elements(coalesce(p.reply_card -> 'notes', '[]'::jsonb) || jsonb_build_array(${sql.json(note as never)}::jsonb)) with ordinality
            order by ordinality desc limit ${NOTES_KEPT}
          ) n
        ))
        where p.id = ${personId}::uuid and exists (
          -- No card before they answered: the line goes under the report then.
          select 1 from public.gtm_agent_messages c
          where c.person_id = p.id and c.counterpart_kind = 'candidate' and c.direction = 'inbound'
        )
        returning p.id::text as id
      `).catch((error) => {
        console.warn("[gtm-agent] reply card line not kept", personId, errorText(error));
        return [];
      });
      if (kept.length) return;
    }
    const threadTs = line?.kind === "handoff" ? null : await latestDailyReportTs().catch(() => null);
    const posted = await postToGtmTalent(text, undefined, { threadTs });
    if (!posted.ok) console.warn("[gtm-agent] Ashley line not posted to Slack", personId, posted.error);
  } catch (error) {
    console.warn("[gtm-agent] Ashley line not posted to Slack", personId, errorText(error));
  }
}

type Candidate = ReplyCardPerson & { state: ReplyCardState; stamp: string };

/**
 * Everyone whose card may have to change, with a stamp of the rows it is made from; the oldest news first. Someone
 * without a card is here only while their last mail is fresh enough for one (replyCard.ts CARD_FRESH_MS): the others
 * would be read on every tick for nothing, before the new ones, until the tick's time is gone (12/15).
 */
async function candidates(): Promise<Candidate[]> {
  const rows = await gtmRead((sql) => sql<Array<{
    id: string; name: string | null; email: string; source: string | null; is_test: boolean | null; reply_card: ReplyCardState | null; rows: string;
  }>>`
    select p.id::text as id, p.name, p.email, p.source, p.is_test, p.reply_card,
      md5(string_agg(concat_ws(':', c.id, c.decision, c.send_status), ',' order by c.occurred_at, c.id)) as rows
    from public.gtm_agent_people p join public.gtm_agent_messages c on c.person_id = p.id and c.counterpart_kind = 'candidate'
    where p.email is not null
    group by p.id
    having bool_or(c.direction = 'inbound')
      and (max(greatest(c.created_at, c.decided_at)) > now() - make_interval(days => ${LOOK_BACK_DAYS}) or p.reply_card ->> 'waiting' = 'true')
      and (p.reply_card ->> 'ts' is not null
        or max(c.occurred_at) filter (where c.direction = 'inbound' or c.send_status = 'sent') > now() - make_interval(secs => ${CARD_FRESH_MS / 1000}::int))
    order by max(c.created_at)
  `);
  return rows.map((row) => {
    const state = row.reply_card ?? {};
    return {
      id: row.id, name: row.name, email: row.email, source: row.source, isTest: Boolean(row.is_test), state,
      stamp: `${row.rows}|${state.notes?.at(-1)?.at ?? ""}`,
    };
  });
}

/** Keeps the card's new place and look, unless another run moved the card meanwhile. `notes` are never touched here. */
async function saveState(id: string, before: string | undefined, state: Omit<ReplyCardState, "notes">): Promise<boolean> {
  const rows = await gtmWrite((sql) => sql<Array<{ id: string }>>`
    update public.gtm_agent_people set reply_card = coalesce(reply_card, '{}'::jsonb) || ${sql.json(state as never)}::jsonb
    where id = ${id}::uuid and reply_card ->> 'ts' is not distinct from ${before ?? null}
    returning id::text as id
  `);
  return rows.length > 0;
}

export type ReplyCardSync = { posted: number; updated: number; error?: string };

/** Brings every card up to date, within `budgetMs`. Never throws: what is left is done on the next tick. */
export async function syncReplyCards({ budgetMs }: { budgetMs: number }): Promise<ReplyCardSync> {
  const result: ReplyCardSync = { posted: 0, updated: 0 };
  const deadline = Date.now() + budgetMs;
  const failed = (error: unknown, personId?: string) => {
    result.error = errorText(error);
    console.warn("[gtm-agent] reply cards", personId ?? "", result.error);
  };
  try {
    const [people, latestThread, settings] = await Promise.all([candidates(), latestDailyReportTs(), readAgentSettings()]);
    for (const person of people) {
      if (Date.now() > deadline) break;
      try {
        const done = await syncCard(person, latestThread, settings.handoffSlackUserId);
        if (done) result[done] += 1;
      } catch (error) {
        // One card Slack refuses never holds the others; a rate limit holds them all until the next tick.
        failed(error, person.id);
        if (errorText(error) === "ratelimited") break;
      }
    }
  } catch (error) {
    failed(error);
  }
  return result;
}

/** One person's card; throws when Slack or the database did not take it. */
async function syncCard(person: Candidate, latestThread: string | null, mentionUserId: string | null): Promise<"posted" | "updated" | null> {
  const { state, stamp } = person;
  const moved = Boolean(state.waiting) && cardReport(state) !== latestThread;
  if (state.ts && state.stamp === stamp && !moved) return null;
  const messages = await gtmRead((sql) => readConversationMessages(sql, { personId: person.id, email: null }));
  const card = replyCard({ person, messages, notes: state.notes ?? [], mentionUserId, origin: GTM_HARPER_ORIGIN });
  if (!card) return null;
  const now = new Date();
  const action = cardAction({ state, card, stamp, latestThread, now });
  if (action === "none") return null;
  const look = { stamp, lastId: card.lastId, waiting: card.waitingSince !== null };
  if (action === "update" && state.ts) {
    const sent = await updateInGtmTalent(state.ts, card.text, card.blocks);
    if (!sent.ok) throw new Error(sent.error);
    await saveState(person.id, state.ts, look);
    return "updated";
  }
  const thread = cardThread(card, latestThread);
  const sent = await postToGtmTalent(card.text, card.blocks, { threadTs: thread });
  if (!sent.ok || !sent.ts) throw new Error(sent.ok ? "Slack gave no ts" : sent.error);
  // The new card is up before the old one goes, so a failure in between leaves two, never none.
  const saved = await saveState(person.id, state.ts, { ...look, ts: sent.ts, thread, report: latestThread, postedAt: now.toISOString() })
    .catch(async (error) => {
      await deleteFromGtmTalent(sent.ts as string);
      throw error;
    });
  const old = saved ? state.ts : sent.ts;
  if (old) await deleteFromGtmTalent(old);
  return saved ? "posted" : null;
}
