// What Harper's other services already know about a person, read from Harper's database
// (read-only) by address. Their desk gets it as records; a search only learns that there is
// history, never which service or what was said, since that could tell a company that
// someone is looking for work.
import type { ExtraRecord } from "../render.js";
import type { PersonRec } from "../store.js";
import { fmt } from "../clock.js";
import { readPeopleData } from "../data.js";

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

// A "stop writing to me" given to any Harper service counts for this one too: the mail comes
// from the same sender.
export async function optedOut(emails: string[]): Promise<{ at: string; reason: string } | null> {
  if (!emails.length) return null;
  const rows = await readPeopleData((q) =>
    q(
      `select at, reason from (
         select s.career_email_unsubscribed_at as at, 'unsubscribed from Harper Career mail' as reason
           from public.talent_setting s join public.talent_users u on u.user_id = s.user_id
          where lower(u.email) = any($1::text[]) and s.career_email_unsubscribed_at is not null
         union all
         select unsubscribed_at, 'unsubscribed from Harper outreach mail' from public.gtm_mails
          where lower(to_email) = any($1::text[]) and unsubscribed_at is not null
         union all
         select stopped_at, 'asked Harper to stop writing' from public.network_threads
          where lower(email) = any($1::text[]) and stopped_at is not null
       ) x order by at limit 1`,
      [lower(emails)],
    ),
  ).catch(() => []);
  return rows[0] ? { at: new Date(rows[0].at).toISOString(), reason: rows[0].reason } : null;
}

type Mail = { at: Date; dir: string; who: string; subject: string | null; body: string; via: string };

async function earlierMail(emails: string[], talentId?: string): Promise<Mail[]> {
  const e = lower(emails);
  return readPeopleData(async (q) => {
    const career = talentId
      ? await q(
          `select occurred_at as at, direction as dir, subject, body_text as body from public.career_email_messages
            where talent_id = $1 order by occurred_at desc limit 8`,
          [talentId],
        )
      : [];
    const gtm = await q(
      `select occurred_at as at, direction as dir, subject, coalesce(new_text, body_text) as body from public.gtm_agent_messages
        where lower(counterpart_email) = any($1::text[]) order by occurred_at desc limit 8`,
      [e],
    );
    const network = await q(
      `select ev.created_at as at, case when ev.type = 'mail_in' then 'in' else 'out' end as dir, ev.subject, ev.body
         from public.network_events ev join public.network_threads t on t.id = ev.thread_id
        where lower(t.email) = any($1::text[]) and ev.type in ('mail_in', 'mail_out') order by ev.created_at desc limit 8`,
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
      const [setting] = await q("select status, blocked_companies, engagement_types from public.talent_setting where user_id = $1", [person.talentId]);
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
        career.setting?.status ? `Search status they set: ${career.setting.status}.` : "",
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
    const shown = mails.slice(-12).map((m) =>
      `<message from="${m.dir === "in" ? person.name : `Harper (${m.via})`}" at="${fmt(m.at)}" via="${m.via}${m.subject ? `; subject: ${m.subject.replace(/"/g, "'")}` : ""}">\n${cut(m.body, 1200)}\n</message>`,
    );
    records.push({ name: "earlier mail between Harper's other services and them, oldest first", body: shown.join("\n\n") });
  }
  return records;
}

export async function priorContact(person: PersonRec) {
  const mails = await earlierMail(person.emails, person.talentId);
  if (!mails.length && !person.talentId) return null;
  return "Harper's other services have been in touch with them before; their Harper can see that history.";
}
