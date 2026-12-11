import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";

/**
 * Harper's own postings: its /jobs pages and the LinkedIn jobs it posts under its own company page. They advertise
 * Harper-connected roles, so they are never imported as external postings. Read as the role behind them, they reach the
 * agent the way Talk to Harper on a /jobs page does: as the role's company, title and roleId.
 */
type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const db = (admin: TalentAdminClient) => admin as unknown as { from: (table: string) => any; rpc: (fn: string, args: Row) => any };

/** LinkedIn's slug for Harper's company page (linkedin.com/company/matchharper). */
const HARPER_LINKEDIN_COMPANY = "matchharper";

function parse(url: string) {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  } catch {
    return null;
  }
}

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

function isHarperHost(host: string) {
  const own = bareHost(new URL(getConfiguredPublicSiteUrl()).hostname);
  const h = bareHost(host);
  return [own, "matchharper.com"].some(base => h === base || h.endsWith(`.${base}`));
}

/** The slug of a /jobs page on Harper's own site (an optional locale segment first), or null for any other page. */
export function harperJobsSlug(url: string) {
  const parsed = parse(url);
  if (!parsed || !isHarperHost(parsed.hostname)) return null;
  const match = parsed.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?jobs\/([^/]+)\/?$/i);
  return match ? decodeURIComponent(match[1]) : null;
}

/** A LinkedIn job view: its numeric job ID, and whether its slug already names Harper as the poster. */
function linkedinJob(url: string) {
  const parsed = parse(url);
  if (!parsed || !/(^|\.)linkedin\.com$/i.test(parsed.hostname)) return null;
  const current = parsed.searchParams.get("currentJobId");
  const segment = parsed.pathname.match(/^\/jobs\/view\/([^/]+)/i)?.[1] ?? "";
  const id = current && /^\d+$/.test(current) ? current : segment.match(/(\d{6,})$/)?.[1];
  return id ? { id, slugSaysHarper: /-at-harper-\d+$/i.test(segment) } : null;
}

/**
 * The posting's title when LinkedIn shows Harper's company page as its poster, else null (another poster, or
 * unreadable). LinkedIn's public job card answers 429 to about half of unsigned requests (12/10 local), so a refusal is
 * read again a few times before the job is treated as not Harper's.
 */
async function harperLinkedinTitle(jobId: string): Promise<string | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 600 * attempt));
    try {
      const response = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`, {
        headers: { "user-agent": "Mozilla/5.0", "accept-language": "en" },
        signal: AbortSignal.timeout(5000),
      });
      if (response.status === 429 || response.status >= 500) continue;
      if (!response.ok) return null;
      const html = await response.text();
      if (!html.includes(`linkedin.com/company/${HARPER_LINKEDIN_COMPANY}?trk=public_jobs_topcard-org-name`)) return null;
      const title = html.match(/<h2[^>]*topcard__title[^>]*>([^<]*)</i)?.[1] ?? "";
      return title.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    } catch {
      continue;
    }
  }
  return null;
}

type HarperJob = { slug: string; companyName: string; roleTitle: string; roleId?: string; notOpen?: boolean };

const jobLine = (job: HarperJob) => {
  const page = `${getConfiguredPublicSiteUrl().replace(/\/+$/, "")}/jobs/${job.slug}`;
  return `- ${job.companyName} · ${job.roleTitle} — ${page} (${job.roleId ? `roleId: ${job.roleId}` : job.notOpen ? "its Harper-connected role is not open to this person" : "no Harper-connected role"})`;
};

async function openToPerson(admin: TalentAdminClient, userId: string, roleId: string) {
  const { data, error } = await db(admin).rpc("career_resource_direct_available_v1", { p_user: userId, p_ref: { kind: "role", id: roleId } });
  return !error && data === true;
}

async function publishedJobs(admin: TalentAdminClient, filter: { slug?: string; onLinkedin?: boolean }) {
  let query = db(admin).from("official_jobs").select("slug,company_name,role_title,role_id").eq("is_published", true);
  if (filter.slug) query = query.eq("slug", filter.slug);
  if (filter.onLinkedin) query = query.eq("is_on_linkedin", true);
  const { data, error } = await query.order("display_order", { ascending: true, nullsFirst: false }).limit(100);
  if (error) throw new Error(error.message ?? "Could not read Harper's postings.");
  return ((data ?? []) as Row[]).map(row => ({
    slug: String(row.slug), companyName: text(row.company_name) ?? "", roleTitle: text(row.role_title) ?? "",
    roleId: text(row.role_id),
  }));
}

/** The Harper-connected role a Harper /jobs page advertises, when it is open to this person. */
export async function harperJobsRole(admin: TalentAdminClient, userId: string, url: string) {
  const slug = harperJobsSlug(url);
  if (!slug) return null;
  const [job] = await publishedJobs(admin, { slug });
  if (!job?.roleId || !(await openToPerson(admin, userId, job.roleId))) return { job: job ? { ...job, roleId: undefined } : undefined };
  return { job };
}

/**
 * What a Harper posting is, for the tool result that met it: the role behind a /jobs page, or for a LinkedIn job
 * Harper posted, Harper's LinkedIn-listed /jobs postings to find it among. null when the URL is not Harper's posting.
 * fetchLinkedin false skips reading LinkedIn, so only a job whose URL names Harper is recognised.
 */
export async function describeHarperPosting(admin: TalentAdminClient, userId: string, url: string, fetchLinkedin = true) {
  const jobs = await harperJobsRole(admin, userId, url);
  if (jobs) {
    if (!jobs.job) return `${url} is a Harper /jobs page that Harper no longer publishes. Nothing was imported.`;
    if (!jobs.job.roleId)
      return `${url} is Harper's own /jobs page for ${jobs.job.companyName} · ${jobs.job.roleTitle}, with no Harper-connected role open to this person behind it. Nothing was imported.`;
    return [`${url} is Harper's own /jobs page for a Harper-connected role, not an external posting. Nothing was imported.`,
      `- ${jobs.job.companyName} · ${jobs.job.roleTitle} (roleId: ${jobs.job.roleId})`].join("\n");
  }
  const job = linkedinJob(url);
  if (!job) return null;
  const title = job.slugSaysHarper ? "" : fetchLinkedin ? await harperLinkedinTitle(job.id) : null;
  if (title === null) return null;
  const listed = await publishedJobs(admin, { onLinkedin: true });
  const open = await Promise.all(listed.map(async item =>
    !item.roleId || (await openToPerson(admin, userId, item.roleId)) ? item : { ...item, roleId: undefined, notOpen: true }));
  return [`${url}${title ? ` ("${title}")` : ""} is a LinkedIn job Harper posted for one of its Harper-connected roles, not an external posting. Nothing was imported.`,
    "Harper's postings listed on LinkedIn:", ...open.map(jobLine)].join("\n");
}
