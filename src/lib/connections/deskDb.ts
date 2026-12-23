/**
 * The headhunter's database (harper_beta/headhunter/), where the desks live that look for people for full-time hires
 * (hiringDesk.ts), and what its mails to a member say about asking them for something else.
 */
type Row = Record<string, any>;
export type DeskQuery = (text: string, params?: unknown[]) => Promise<Row[]>;
export type DeskDb = { query: DeskQuery; tx<T>(work: (query: DeskQuery) => Promise<T>): Promise<T> };

const OVERRIDE = Symbol.for("harper.connections.deskDb");
const held = globalThis as unknown as Record<symbol, DeskDb | null | undefined>;
/** Tests and local runs put a database of their own here. Kept on globalThis like the store override. */
export function setDeskDb(db: DeskDb | null) {
  held[OVERRIDE] = db;
}

let said = false;
/**
 * Null outside production unless HEADHUNTER_DATABASE_URL names a database on this machine: without it the headhunter
 * code writes to the production tables (headhunter/db.server.ts), where a desk made here would write to real people.
 */
export async function deskDb(): Promise<DeskDb | null> {
  if (held[OVERRIDE]) return held[OVERRIDE]!;
  if (process.env.NODE_ENV !== "production" && !/@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(process.env.HEADHUNTER_DATABASE_URL ?? "")) {
    if (!said) console.warn("[connections] full-time hires stay in the local store: HEADHUNTER_DATABASE_URL does not name a database on this machine.");
    said = true;
    return null;
  }
  const { hhQuery, hhTransaction } = await import("@/lib/headhunter/db.server");
  return { query: hhQuery, tx: hhTransaction };
}

/**
 * For a full-time hire: how many people its desks wrote to, when first and last, how many of them wrote back, and whom
 * they introduced to the company by mail. `written` is `false` while nobody was written to; null where there is no desk
 * database or it could not be read. Members are asked in their own conversation with Harper (channel 'harper') and
 * are counted from the request's own record (views.ts), so only what went out by mail is counted here. The asker's
 * Harper speaks of the looking as its own work and is asked about it ("have you really written to anyone, to how
 * many?"), so it has to know what it did; who they are stays on the desks (views.ts `hireStanding`).
 */
export type Outreach = { first: string; last: string; people: number; answered: number };
/** Someone outside Harper whom the desk introduced to the company by a mail both received, and the video talk set with it. */
export type Introduced = { name: string; at: string; meeting: { at: string; minutes: number; link: string } | null; /** Their public page, where the desk knows one. */ page: string | null };

export async function hireOutreach(requestId: string): Promise<{ written: Outreach | false; introduced: Introduced[] } | null> {
  try {
    const db = await deskDb();
    if (!db) return null;
    const [[row], intros] = await Promise.all([
      db.query(`
        select min(o.first) as first, max(o.last) as last, count(*) as people, count(*) filter (where o.answered) as answered
          from (
            select l.person_id, min(m.ts) as first, max(m.ts) as last,
                   exists (select 1 from public.headhunter_messages x where x.desk = 'people/' || l.person_id and x.party = 'person' and x.dir = 'in' and x.ts >= l.opened_at) as answered
              from public.headhunter_searches s
              join public.headhunter_links l on l.search_id = s.id
              join public.headhunter_messages m on m.desk = 'people/' || l.person_id and m.party = 'person' and m.dir = 'out' and m.delivery = 'sent' and m.channel <> 'harper' and m.ts >= l.opened_at
             where s.request_id = $1
             group by l.person_id, l.opened_at
          ) o`, [requestId]),
      db.query(`
        select p.name, p.refs, m.ts, m.meta->'meeting' as meeting
          from public.headhunter_searches s
          join public.headhunter_messages m on m.desk = 'searches/' || s.id and m.intro_for is not null and m.dir = 'out' and m.delivery = 'sent'
          join public.headhunter_people p on 'people/' || p.id = m.intro_for
         where s.request_id = $1
         order by m.ts`, [requestId]),
    ]);
    return {
      written: row?.first ? { first: new Date(row.first).toISOString(), last: new Date(row.last).toISOString(), people: Number(row.people), answered: Number(row.answered) } : false,
      introduced: intros.map(intro => {
        const meeting = typeof intro.meeting === "string" ? JSON.parse(intro.meeting) : intro.meeting;
        const page = (Array.isArray(intro.refs) ? intro.refs : []).map(String).find(ref => /^https?:\/\//.test(ref)) ?? null;
        return { name: String(intro.name), at: new Date(intro.ts).toISOString(), meeting: meeting?.at ? { at: String(meeting.at), minutes: Number(meeting.minutes), link: String(meeting.link) } : null, page };
      }),
    };
  } catch (error) {
    console.warn("[connections] a hire's outreach could not be read", { requestId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/**
 * Members the headhunter wrote to by mail: to them it is the same Harper that brings them requests. `stopped`: they told
 * it to stop writing. `mailedAt`: when it wrote and `answered`: whether they wrote back since. One entry for each
 * person's desk, however many mails it took. A failed read throws, so that nobody is asked on an unknown answer.
 */
export async function membersMailed(): Promise<Array<{ personId: string; stopped: boolean; mailedAt: string | null; answered: boolean }>> {
  const db = await deskDb();
  if (!db) return [];
  const rows = await db.query(`
    select p.talent_id::text as person, p.suppressed_at is not null as stopped,
           min(m.ts) filter (where m.dir = 'out' and m.ts > coalesce(i.last_in, '-infinity')) as unanswered_since,
           max(m.ts) filter (where m.dir = 'out') as last_out
      from public.headhunter_people p
      left join public.headhunter_messages m on m.desk = 'people/' || p.id and m.party = 'person' and m.channel = 'email' and (m.dir = 'in' or m.delivery = 'sent')
      left join lateral (select max(ts) as last_in from public.headhunter_messages x where x.desk = 'people/' || p.id and x.party = 'person' and x.dir = 'in') i on true
     where p.talent_id is not null
     group by p.id, p.talent_id, p.suppressed_at, i.last_in`);
  return rows.filter(row => row.stopped || row.last_out).map(row => {
    const at = row.unanswered_since ?? row.last_out;
    return { personId: String(row.person), stopped: Boolean(row.stopped), mailedAt: at ? new Date(at).toISOString() : null, answered: !row.unanswered_since };
  });
}
