// What Harper's other services already know about a person, read from Harper's database
// (read-only) by address. Their desk gets it as records; a search only learns that there is
// history, never which service or what was said, since that could tell a company that
// someone is looking for work.
import type { ExtraRecord } from "../render.js";
import type { PersonRec } from "../store.js";
import { fmt } from "../clock.js";
import { careerStatus, readPeopleData } from "../data.js";

const lower = (emails: string[]) => emails.map((e) => e.trim().toLowerCase()).filter(Boolean);
const cut = (t: unknown, n: number) => {
  const s = String(t ?? "").trim();
  return s.length > n ? `${s.slice(0, n)}… (${s.length - n} more characters)` : s;
};

export async function careerAccount(emails: string[]) {
  if (!emails.length) return null;
  const rows = await readPeopleData((q) =>
    q("select user_id::text as id from public.talent_users where lower(email) = any($1::text[]) and deleted_at is null order by created_at limit 1", [lower(emails)]),
  ).catch(() => []);
  return rows[0]?.id ?? null;
}

// Whether this member's own Harper brings them other people's requests (src/lib/connections/store.ts onPath). Such a person
// hears of an opening there; every other member is written to by mail.
export async function ownHarper(talentId: string) {
  const rows = await readPeopleData((q) => q("select 1 from public.harper_files where path = $1", [`on/${talentId}`])).catch(() => []);
  return rows.length > 0;
}

// A "stop writing to me" given to any Harper service counts for this one too: the mail comes
// from the same sender. On Career that is the paused or cancelled default periodic run, the one
// switch for Harper writing first (12/17; src/lib/career/schedules/server.ts periodicContactOffSql).
// A failed read throws, so nothing is sent on an unknown answer.
export async function optedOut(emails: string[]): Promise<{ at: string; reason: string } | null> {
  if (!emails.length) return null;
  const rows = await readPeopleData((q) =>
    q(
      `select at, reason from (
         select r.updated_at as at, 'stopped Harper Career from writing first' as reason
           from public.talent_agent_schedules r join public.talent_users u on u.user_id = r.talent_id
          where lower(u.email) = any($1::text[]) and r.schedule_key = 'career_check_in' and r.status in ('paused', 'cancelled')
         union all
         select unsubscribed_at, 'unsubscribed from Harper outreach mail' from public.gtm_mails
          where lower(to_email) = any($1::text[]) and unsubscribed_at is not null
         union all
         select stopped_at, 'asked Harper to stop writing' from public.network_threads
          where lower(email) = any($1::text[]) and stopped_at is not null
       ) x order by at limit 1`,
      [lower(emails)],
    ),
  );
  return rows[0] ? { at: new Date(rows[0].at).toISOString(), reason: rows[0].reason } : null;
}

type Mail = { at: Date; dir: string; who: string; subject: string | null; body: string; via: string };

async function earlierMail(emails: string[], talentId?: string): Promise<Mail[]> {
  const e = lower(emails);
  return readPeopleData(async (q) => {
    const career = talentId
      ? await q(
          `select occurred_at as at, direction as dir, subject, body_text as body from public.career_email_messages
            where talent_id = $1 order by occurred_at desc limit 40`,
          [talentId],
        )
      : [];
    const gtm = await q(
      `select occurred_at as at, direction as dir, subject, coalesce(new_text, body_text) as body from public.gtm_agent_messages
        where lower(counterpart_email) = any($1::text[]) order by occurred_at desc limit 40`,
      [e],
    );
    const network = await q(
      `select ev.created_at as at, case when ev.type = 'mail_in' then 'in' else 'out' end as dir, ev.subject, ev.body
         from public.network_events ev join public.network_threads t on t.id = ev.thread_id
        where lower(t.email) = any($1::text[]) and ev.type in ('mail_in', 'mail_out') order by ev.created_at desc limit 40`,
      [e],
    );
    const label = (via: string) => (r: any): Mail => ({ at: new Date(r.at), dir: String(r.dir).startsWith("in") ? "in" : "out", who: "", subject: r.subject, body: r.body ?? "", via });
    return [...career.map(label("Harper Career")), ...gtm.map(label("Harper outreach")), ...network.map(label("Harper /network"))].sort((a, b) => a.at.getTime() - b.at.getTime());
  }).catch(() => []);
}

export async function personRecords(person: PersonRec): Promise<ExtraRecord[]> {
  const records: ExtraRecord[] = [];
  if (person.talentId) {
    const career = await readPeopleData(async (q) => {
      const [user] = await q("select created_at, headline from public.talent_users where user_id = $1", [person.talentId]);
      const [setting] = await q(
        `select s.status, left(s.status_updated_at::text, 10) status_at, s.blocked_companies, s.engagement_types,
           (select json_build_object('by', e.source, 'why', e.summary) from public.talent_activity_events e where e.talent_id = s.user_id and 'talent_setting_status' = any(e.changed_domains) order by e.created_at desc limit 1) status_change
         from public.talent_setting s where s.user_id = $1`,
        [person.talentId],
      );
      const rows = await q(
        `select collection, label, content, importance, updated_at from public.talent_contexts
          where talent_id = $1 and deleted_at is null and company_workspace_id is null
          order by collection, importance desc nulls last, updated_at desc limit 60`,
        [person.talentId],
      );
      return { user, setting, rows };
    }).catch(() => null);
    if (career?.user) {
      const lines = [
        `They use Harper Career, Harper's service that looks for opportunities for them; they signed up ${fmt(career.user.created_at)}. What they told Harper there is below. It is theirs: use it to understand them and to avoid asking again, and pass on to a company only what they agree to, as with anything else.`,
        career.setting?.status ? `${careerStatus(career.setting.status, career.setting.status_at, career.setting.status_change)}.` : "",
        career.setting?.blocked_companies?.length ? `Companies they asked Harper Career never to show them to: ${career.setting.blocked_companies.join(", ")}.` : "",
      ];
      const brief = career.rows.filter((r: any) => r.collection === "brief").map((r: any) => `- ${r.label ? `${r.label}: ` : ""}${cut(r.content, 600)}`);
      const memory = career.rows.filter((r: any) => r.collection === "memory").map((r: any) => `- ${cut(r.content, 400)} (${fmt(r.updated_at)})`);
      if (brief.length) lines.push(`\nWhat they are looking for:\n${brief.join("\n")}`);
      if (memory.length) lines.push(`\nWhat Harper Career has noted about them:\n${memory.join("\n")}`);
      records.push({ name: "their Harper Career account", body: lines.filter(Boolean).join("\n") });
    }
  }
  const mails = await earlierMail(person.emails, person.talentId);
  if (mails.length) {
    // What they wrote themselves is kept before Harper's own mails; past the limit the input says
    // so and where the rest is.
    const theirs = mails.filter((m) => m.dir === "in").slice(-12);
    const ours = mails.filter((m) => m.dir !== "in").slice(-Math.max(4, 16 - theirs.length));
    const kept = mails.filter((m) => theirs.includes(m) || ours.includes(m));
    const left = mails.length - kept.length;
    const shown = kept.map((m) =>
      `<message from="${m.dir === "in" ? person.name : `Harper (${m.via})`}" at="${fmt(m.at)}" via="${m.via}${m.subject ? `; subject: ${m.subject.replace(/"/g, "'")}` : ""}">\n${cut(m.body, 1200)}\n</message>`,
    );
    const rest = left || mails.length >= 40 ? `\n\n(${left || "some"} older mails are not shown${mails.length >= 40 ? ", and there may be more" : ""}: they are in public.career_email_messages, public.gtm_agent_messages and public.network_events, which \`hh sql\` reads.)` : "";
    records.push({ name: "earlier mail between Harper's other services and them, oldest first", body: shown.join("\n\n") + rest });
  }
  return records;
}

export async function priorContact(person: PersonRec) {
  const mails = await earlierMail(person.emails, person.talentId);
  if (!mails.length && !person.talentId) return null;
  return "Harper's other services have been in touch with them before; their Harper can see that history.";
}
