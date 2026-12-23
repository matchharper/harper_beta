// LinkedIn, read fresh and kept. A profile Harper reads goes into its people data (`candid` and
// the tables beside it), the same rows the collector writes, so that whoever reads that person
// next, for any company, starts from the last reading. Someone not in the data yet joins it.
//
// A profile in the data that was read less than 30 days ago is not read again: the stored one is
// shown. Older than that, Harper decides whether it is worth reading again (a current job that
// matters, a history that may have moved on) and this reads it.
//
// Profiles come through treg (harvestapi, the same source the collector used, about $0.002 a
// profile), and people search on LinkedIn through the same provider (about $0.001 a page of 10).
import { randomUUID } from "node:crypto";
import { filesOn, handleOf, histories, linksOf, readPeopleData, writePeopleData } from "../data.js";

const PROFILE = "https://treg.to/call/harvestapi.linkedin.user.profile";
const SEARCH = "https://treg.to/call/harvestapi.linkedin.profile.search";
export const FRESH_DAYS = 30;
const TRIAL = Boolean(process.env.HEADHUNTER_WORKSPACE);
const DAY = 86_400_000;

const token = () => {
  const t = process.env.TREG_API_KEY?.trim() || process.env.TREG_TOKEN?.trim();
  return t && t !== "off" ? t : null;
};

async function treg(url: string): Promise<{ status: number; body: any; cost: number }> {
  const key = token();
  if (!key) throw new Error("the LinkedIn reader is not connected in this environment (TREG_API_KEY)");
  const response = await fetch(url, { headers: { "X-Treg-Token": key, "X-Treg-Route-Max-Cost": "0.05" }, signal: AbortSignal.timeout(120_000) });
  return { status: response.status, body: await response.json().catch(() => null), cost: Number(response.headers.get("x-treg-cost-micro") ?? 0) / 1e6 };
}

// --- dates as the collector stores them: the first of the month, "Present" none
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function day(value: any): string | null {
  if (!value) return null;
  const year = typeof value === "object" ? value.year : undefined;
  const text = String(typeof value === "object" ? (value.text ?? "") : value).trim();
  if (/present/i.test(text)) return null;
  const y = Number(year ?? text.match(/\b(19|20)\d{2}\b/)?.[0]);
  if (!y) return null;
  const m = (typeof value === "object" && typeof value.month === "string" ? MONTHS[value.month.slice(0, 3).toLowerCase()] : undefined) ?? MONTHS[text.match(/[A-Za-z]{3}/)?.[0]?.toLowerCase() ?? ""] ?? 1;
  return `${y}-${String(m).padStart(2, "0")}-01`;
}
const monthIndex = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
const nowDay = () => new Date().toISOString().slice(0, 7) + "-01";
function monthsOf(start: string | null, end: string | null) {
  return start ? Math.max(monthIndex(end ?? nowDay()) - monthIndex(start), 0) : 0;
}
function totalMonths(jobs: { start_date: string | null; end_date: string | null }[]) {
  const spans = jobs.filter((j) => j.start_date).map((j) => [monthIndex(j.start_date!), monthIndex(j.end_date ?? nowDay()) + 1] as [number, number]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const [a, b] of spans) {
    if (!merged.length || a > merged.at(-1)![1]) merged.push([a, b]);
    else merged.at(-1)![1] = Math.max(merged.at(-1)![1], b);
  }
  return Math.min(merged.reduce((n, [a, b]) => n + b - a, 0), 1200);
}

const str = (v: any) => (typeof v === "string" ? v.replace(/\u0000/g, "").trim() : v == null ? "" : String(v).trim());
const urlsIn = (text: string) => [...text.matchAll(/https?:\/\/[^\s)\]"'<>]+/g)].map((m) => m[0].replace(/[.,;]+$/, ""));

// The plain text the search over whole profiles reads (`candid.summary`, and `fts` from it),
// written the way the collector writes it.
function summaryOf(p: { name: string; headline: string; location: string; bio: string }, jobs: any[], schools: any[], papers: any[]) {
  const lines: string[] = [p.name ? `name: ${p.name}` : "", p.headline ? `headline: ${p.headline}` : "", p.location ? `location: ${p.location}` : "", "", "Experience"].filter((l, i) => l || i >= 3);
  for (const j of jobs) lines.push([j.company, j.role, [j.start_date?.slice(0, 7), j.end_date?.slice(0, 7) ?? "present"].join(" ~ "), j.description?.replace(/\s+/g, " ")].filter(Boolean).join(" | "));
  lines.push("", "Education");
  for (const s of schools) lines.push([s.school, s.degree, s.field, [s.start_date?.slice(0, 4), s.end_date?.slice(0, 4)].filter(Boolean).join(" ~ ")].filter(Boolean).join(" | "));
  if (papers.length) lines.push("", "Publications", ...papers.slice(0, 20).map((x) => [x.title, x.published_at].filter(Boolean).join(" | ")));
  if (p.bio) lines.push(`bio: ${p.bio.replace(/\s+/g, " ")}`);
  return lines.join("\n").trim();
}

type Q = (text: string, params?: unknown[]) => Promise<any[]>;

// The companies these jobs were at, as the collector finds or makes them: by LinkedIn's company id,
// then by its page, else a new row; one without a LinkedIn page by its bare name. All at once: the
// database is far away, and a job at a time made a long career take half a minute.
const pageKey = (url: string) => url.match(/^https?:\/\/([^/?#@\s]+)(\/[^?#\s]*)?/i)?.slice(1).map((s, i) => (i ? (s ?? "").replace(/\/+$/, "") : s.toLowerCase())).join("") ?? "";
async function companies(q: Q, jobs: any[]): Promise<(number | null)[]> {
  const want = jobs.map((j) => ({ name: str(j.companyName), page: str(j.companyLinkedinUrl), linkedin: /^\d+$/.test(str(j.companyId)) ? Number(j.companyId) : null, logo: str(j.companyLogo?.url), location: str(j.location) }));
  const find = async () => {
    const rows = await q(
      `select id, name, linkedin_company_id, public.career_company_url_key_v1(linkedin_url) as page, founded_year is null and description is null as bare from public.company_db
        where linkedin_company_id = any($1::bigint[]) or public.career_company_url_key_v1(linkedin_url) = any($2::text[]) or lower(btrim(name)) = any($3::text[]) order by id`,
      [want.flatMap((w) => w.linkedin ?? []), want.flatMap((w) => (w.linkedin && pageKey(w.page)) || []), want.flatMap((w) => (w.linkedin || !w.name ? [] : w.name.toLowerCase()))],
    );
    return want.map((w) => {
      if (!w.linkedin) return rows.find((r) => w.name && r.name === w.name && r.bare);
      const byPage = pageKey(w.page) ? rows.filter((r) => r.page === pageKey(w.page)) : [];
      return rows.find((r) => Number(r.linkedin_company_id) === w.linkedin) ?? (byPage.length === 1 ? byPage[0] : undefined);
    });
  };
  const open = (found: any[]) => want.filter((w, i) => !found[i] && (w.linkedin || w.name));
  let found = await find();
  if (open(found).length) {
    // Two readings at once may both miss the same company.
    await q("select pg_advisory_xact_lock(hashtext('headhunter_new_companies'))", []);
    found = await find();
    const missing = new Map(open(found).map((w) => [w.linkedin ?? w.name, w]));
    if (missing.size) {
      await q(
        `insert into public.company_db (name, linkedin_url, linkedin_company_id, logo, location)
         select nullif(name, ''), nullif(page, ''), linkedin, nullif(logo, ''), nullif(location, '')
           from jsonb_to_recordset($1::jsonb) as x(name text, page text, linkedin bigint, logo text, location text)
         on conflict (linkedin_company_id) where linkedin_company_id is not null do nothing`,
        [JSON.stringify([...missing.values()].map((w) => (w.linkedin ? w : { ...w, page: "", logo: "" })))],
      );
      found = await find();
    }
  }
  for (const [i, w] of want.entries()) if (w.linkedin && found[i] && found[i].linkedin_company_id == null) await q("update public.company_db set linkedin_company_id = $1 where id = $2 and linkedin_company_id is null", [w.linkedin, found[i].id]);
  return found.map((r) => (r ? Number(r.id) : null));
}

// One person's rows in the people data, theirs first. The collector stored some people several
// times: the row to use is the one not set aside that was read last.
const rowsOf = (q: Q, ids: string[], links: string[]) =>
  q(
    `select id, linkedin_url, links, email, last_updated_at from public.candid where id = any($1::uuid[]) or linkedin_url = any($2::text[])
      order by coalesce(is_duplicated_old, false), last_updated_at desc nulls last, id`,
    [ids, links],
  );
const isFresh = (at: unknown, now: Date) => Boolean(at) && now.getTime() - new Date(at as string).getTime() < FRESH_DAYS * DAY;
const noMail = (email: unknown) => !email || /^\s*(\[\s*\])?\s*$/.test(String(email));

// Puts one profile into the people data, over what was there for that person. Their contact
// details, picture and anything gathered from elsewhere (Scholar papers, other links) stay.
// The person is looked for by the link that was asked for and by the one LinkedIn gives now, since
// people change it, so that nobody comes in twice.
async function keep(p: any, asked: { id?: string; handle: string }, now: Date): Promise<string | { text: string }> {
  const link = `https://www.linkedin.com/in/${handleOf(`linkedin.com/in/${str(p.publicIdentifier)}`)}`;
  const name = [str(p.lastName), str(p.firstName)].filter(Boolean).join(" ") || str(p.fullName);
  const headline = str(p.headline);
  const location = str(p.location?.linkedinText ?? p.location);
  const bio = str(p.about);
  const jobs = (p.experience ?? []).map((j: any) => ({ role: str(j.position ?? j.title), description: str(j.description), start_date: day(j.startDate), end_date: day(j.endDate), company: str(j.companyName) }));
  const schools = (p.education ?? []).map((e: any) => ({ school: str(e.schoolName), degree: str(e.degree), field: str(e.fieldOfStudy), url: str(e.schoolLinkedinUrl) || null, description: [str(e.description), str(e.insights)].filter(Boolean).join(" ") || null, start_date: day(e.startDate), end_date: day(e.endDate) }));
  const extras = [
    ...(p.honorsAndAwards ?? []).map((x: any) => ({ type: "award", title: str(x.title), description: str(x.description), issued_by: str(x.issuedBy), issued_at: day(x.issuedAt) })),
    ...(p.certifications ?? []).map((x: any) => ({ type: "certification", title: str(x.title ?? x.name), description: str(x.description), issued_by: str(x.issuedBy ?? x.authority ?? x.companyName), issued_at: day(x.issuedAt ?? x.issuedOn ?? x.startDate) })),
    ...(p.patents ?? []).map((x: any) => ({ type: "patent", title: str(x.title), description: str(x.description), issued_by: str(x.issuer ?? x.number), issued_at: day(x.issuedAt ?? x.issuedOn) })),
    ...(p.projects ?? []).map((x: any) => ({ type: "project", title: str(x.title ?? x.name), description: str(x.description), issued_by: "", issued_at: day(x.startDate) })),
  ].filter((x) => x.title);
  const papers = (p.publications ?? []).map((x: any) => ({ title: str(x.title), link: str(x.link) || null, published_at: str(x.publishedAt) || null })).filter((x: any) => x.title);

  // A trial reads real people and leaves their data as it is.
  if (TRIAL) return { text: summaryOf({ name, headline, location, bio }, jobs, schools, papers) };
  return writePeopleData(async (q) => {
    const handles = [...new Set([asked.handle, handleOf(link)!].map((h) => h.toLowerCase()))];
    await q("select pg_advisory_xact_lock(hashtext('linkedin:' || h)) from (select h from unnest($1::text[]) h order by h) x", [handles]);
    const [mine, ...same] = await rowsOf(q, asked.id ? [asked.id] : [], [...linksOf(link), ...linksOf(`linkedin.com/in/${asked.handle}`)]);
    // Read by another session while this one was reading.
    if (mine && isFresh(mine.last_updated_at, now)) return mine.id;
    const id: string = mine?.id ?? randomUUID();
    const had: string[] = mine?.links ?? [];
    const links = [...new Set([...had, ...(had.some((l) => linksOf(link).includes(l)) ? [] : [link]), ...urlsIn(bio)])];
    const at = await companies(q, p.experience ?? []);
    const summary = summaryOf({ name, headline, location, bio }, jobs, schools, papers);
    if (mine) {
      await q(
        `update public.candid set name = $2, headline = $3, location = $4, bio = $5, links = $6, total_exp_months = $7, summary = $8, linkedin_url = $9,
           email = coalesce($10, email), last_updated_at = now(), is_linkedin_deprecated = false, is_duplicated_old = false where id = $1`,
        [id, name, headline, location, bio, links, totalMonths(jobs), summary, linksOf(link).includes(mine.linkedin_url) ? mine.linkedin_url : link, noMail(mine.email) ? (same.find((s) => !noMail(s.email))?.email ?? null) : null],
      );
      // The other rows of the same person are set aside, not deleted: other records point at them.
      if (same.length) await q("update public.candid set is_duplicated_old = true where id = any($1::uuid[])", [same.map((s) => s.id)]);
    } else {
      const korean = /korea|seoul|한국|대한민국|서울|경기|부산|대전|판교|성남/i.test(location) || /[가-힣]/.test(name);
      await q(
        `insert into public.candid (id, name, headline, location, bio, linkedin_url, links, total_exp_months, summary, is_korean, last_updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())`,
        [id, name, headline, location, bio, link, links, totalMonths(jobs), summary, korean],
      );
    }
    // In one statement, where every part still sees the rows as they were before it: a school's
    // description written earlier stays when this reading has none.
    await q(
      `with gone_jobs as (delete from public.experience_user where candid_id = $1::uuid),
            gone_schools as (delete from public.edu_user where candid_id = $1::uuid),
            gone_extras as (delete from public.extra_experience where candid_id = $1::uuid and type in ('award', 'certification', 'patent', 'project')),
            jobs as (
              insert into public.experience_user (candid_id, company_id, role, description, months, start_date, end_date)
              select $1::uuid, company_id, nullif(role, ''), nullif(description, ''), months, start_date, end_date
                from jsonb_to_recordset($2::jsonb) as x(company_id bigint, role text, description text, months smallint, start_date date, end_date date)),
            schools as (
              insert into public.edu_user (candid_id, school, degree, field, url, description, start_date, end_date)
              select $1::uuid, nullif(x.school, ''), nullif(x.degree, ''), nullif(x.field, ''), x.url,
                     coalesce(x.description, (select b.description from public.edu_user b where b.candid_id = $1::uuid and b.description is not null and b.school = x.school and coalesce(b.degree, '') = x.degree limit 1)),
                     x.start_date, x.end_date
                from jsonb_to_recordset($3::jsonb) as x(school text, degree text, field text, url text, description text, start_date date, end_date date)),
            extras as (
              insert into public.extra_experience (candid_id, type, title, description, issued_by, issued_at)
              select $1::uuid, type, title, nullif(description, ''), nullif(issued_by, ''), issued_at
                from jsonb_to_recordset($4::jsonb) as x(type text, title text, description text, issued_by text, issued_at date)),
            papers as (
              insert into public.publications (candid_id, title, link, published_at, citation_num)
              select distinct on (lower(x.title)) $1::uuid, x.title, x.link, x.published_at, -1
                from jsonb_to_recordset($5::jsonb) as x(title text, link text, published_at text)
               where not exists (select 1 from public.publications b where b.candid_id = $1::uuid and lower(b.title) = lower(x.title)))
       insert into public.candid_links_index (candid_id, linkedin_links, github_links, scholar_links) values ($1::uuid, $6, $7, $8)
       on conflict (candid_id) do update set linkedin_links = excluded.linkedin_links, github_links = coalesce(excluded.github_links, candid_links_index.github_links),
         scholar_links = coalesce(excluded.scholar_links, candid_links_index.scholar_links), updated_at = now()`,
      [
        id,
        JSON.stringify(jobs.map((j: any, i: number) => ({ ...j, company_id: at[i], months: Math.min(monthsOf(j.start_date, j.end_date), 32767) }))),
        JSON.stringify(schools),
        JSON.stringify(extras),
        JSON.stringify(papers),
        link.replace("www.", ""),
        links.find((l) => /github\.com\/[^/]+\/?$/i.test(l)) ?? null,
        links.find((l) => /scholar\.google\./i.test(l)) ?? null,
      ],
    );
    return id;
  });
}

// Profile links, `candid:<id>` or bare handles in, every person's history out: read fresh where
// that is due, from the data where it was read lately.
export async function readLinkedIn(given: string[], now = new Date()): Promise<string> {
  const wanted = [...new Set(given.map((g) => g.trim()).filter(Boolean))];
  const ids = wanted.flatMap((g) => g.match(/^candid:([0-9a-f-]{36})$/i)?.[1] ?? []);
  const asLink = (g: string) => (/linkedin\.com/i.test(g) ? g : `linkedin.com/in/${g}`);
  const known = await readPeopleData((q) => rowsOf(q, ids, wanted.flatMap((g) => linksOf(asLink(g)))));
  const notes: string[] = [];
  const shown: string[] = [];
  const fresh: string[] = [];
  let spent = 0;
  const seen = new Set<string>();
  const todo = wanted.flatMap((ref) => {
    const id = ref.match(/^candid:([0-9a-f-]{36})$/i)?.[1]?.toLowerCase();
    const row = id ? known.find((k) => k.id === id) : known.find((k) => linksOf(asLink(ref)).includes(k.linkedin_url));
    const handle = handleOf(row?.linkedin_url ?? "") ?? (id ? null : handleOf(asLink(ref)));
    // The same person asked for twice, by a link and by an id, is read once.
    const who = handle?.toLowerCase() ?? ref;
    return seen.has(who) ? [] : (seen.add(who), [{ ref, row, handle }]);
  });
  const due = todo.filter(({ row, handle, ref }) => {
    if (!handle) {
      notes.push(`- ${ref}: no LinkedIn profile to read.`);
      if (row) shown.push(`candid:${row.id}`);
      return false;
    }
    if (isFresh(row?.last_updated_at, now)) {
      const again = new Date(new Date(row.last_updated_at).getTime() + FRESH_DAYS * DAY).toISOString().slice(0, 10);
      notes.push(`- ${ref}: read ${new Date(row.last_updated_at).toISOString().slice(0, 10)}, so the stored profile is shown. It can be read again from ${again}.`);
      shown.push(`candid:${row.id}`);
      return false;
    }
    return true;
  });
  // A few at a time: each reading takes several seconds.
  for (let i = 0; i < due.length; i += 6) {
    await Promise.all(
      due.slice(i, i + 6).map(async ({ ref, row, handle }) => {
        try {
          const got = await treg(`${PROFILE}?url=${encodeURIComponent(`https://www.linkedin.com/in/${handle}`)}`);
          spent += got.cost;
          const p = got.body?.element;
          if (got.status >= 400 || !p?.publicIdentifier) {
            const why = String(got.body?.error ?? got.body?.detail?.message ?? got.body?.detail?.error ?? got.status);
            const gone = got.status < 500 && /not found|404|doesn.t exist|unavailable/i.test(why);
            if (gone && row && !TRIAL) await writePeopleData((q) => q("update public.candid set is_linkedin_deprecated = true, last_updated_at = now() where id = $1", [row.id]));
            notes.push(`- ${ref}: ${gone ? "LinkedIn has no such profile now" : `could not be read (${why.slice(0, 160)})`}.${row ? " The stored profile is shown." : ""}`);
            if (row) shown.push(`candid:${row.id}`);
            return;
          }
          const id = await keep(p, { id: row?.id, handle: handle! }, now);
          if (typeof id !== "string") {
            notes.push(`- ${ref}: read now, and not kept, since this is a trial.`);
            fresh.push(`${ref}\n${id.text}`);
            return;
          }
          notes.push(`- ${ref}: read now and kept${row ? `, over the reading of ${row.last_updated_at ? new Date(row.last_updated_at).toISOString().slice(0, 10) : "an unknown day"}` : ", new to Harper's data"} (candid:${id}).`);
          shown.push(`candid:${id}`);
        } catch (error) {
          notes.push(`- ${ref}: could not be read (${(error as Error).message.slice(0, 160)}).${row ? " The stored profile is shown." : ""}`);
          if (row) shown.push(`candid:${row.id}`);
        }
      }),
    );
  }
  const read = notes.filter((n) => n.includes("read now")).length;
  const head = `${wanted.length} asked: ${read} read from LinkedIn now${spent ? ` ($${spent.toFixed(4)})` : ""}, the rest as below.\n${notes.join("\n")}`;
  return [head, ...fresh, ...(shown.length ? [await histories(shown)] : [])].join("\n\n");
}

// People on LinkedIn by where they work or worked, studied, what their title says, where they
// are, or by name: the way to people Harper's data doesn't have yet. Ten a page.
export type LinkedInSearch = { company?: string; pastCompany?: string; school?: string; title?: string; location?: string; name?: string; companyWords?: string; schoolWords?: string; page?: number };
export async function searchLinkedIn(s: LinkedInSearch): Promise<string> {
  const params = new URLSearchParams();
  const put = (k: string, v?: string | number) => v !== undefined && String(v).trim() && params.set(k, String(v).trim());
  put("currentCompany", s.company);
  put("pastCompany", s.pastCompany);
  put("school", s.school);
  put("title", s.title);
  put("location", s.location);
  put("search", s.name);
  put("keywordsCompany", s.companyWords);
  put("keywordsSchool", s.schoolWords);
  put("page", s.page ?? 1);
  if ([...params.keys()].length < 2) return "Give at least one of --company, --past-company, --school, --title, --location, --name, --company-words, --school-words.";
  const got = await treg(`${SEARCH}?${params}`);
  const body = got.body ?? {};
  if (got.status >= 400 || body.error) return `LinkedIn search failed: ${String(body.error ?? body.detail?.message ?? got.status).slice(0, 300)}`;
  const found = (body.elements ?? []) as any[];
  const links = found.map((e) => str(e.linkedinUrl) || (e.publicIdentifier ? `https://www.linkedin.com/in/${e.publicIdentifier}` : ""));
  const { known, files } = await readPeopleData(async (q) => ({
    known: await q("select linkedin_url, left(last_updated_at::text, 10) at from public.candid where linkedin_url = any($1::text[]) order by last_updated_at desc nulls last", [links.flatMap(linksOf)]),
    files: await filesOn(q, links),
  }));
  const pages = body.pagination ?? {};
  const rows = found.map((e, i) => {
    const k = links[i] ? known.find((r) => linksOf(links[i]).includes(r.linkedin_url)) : undefined;
    return `- ${[str(e.name) || "(name hidden)", str(e.position), str(e.location?.linkedinText ?? e.location), links[i] || "(no link)", k ? `in Harper's data, read ${k.at}` : "not in Harper's data", ...files(links[i])].filter(Boolean).join(" | ")}`;
  });
  return [`${pages.totalResultCount ?? found.length} found; page ${pages.pageNumber ?? s.page ?? 1} of ${pages.totalPages ?? 1} ($${got.cost.toFixed(4)}).`, ...rows].join("\n");
}
