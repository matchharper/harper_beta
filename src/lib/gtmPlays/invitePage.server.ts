import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { storedEvents, upcomingEvents } from "./agent/events";
import { shownAsMailed, type MailShownNames } from "./agent/postingFrame";
import type { AgentOfferEvent } from "./agent/types";
import type { GtmPostingSnapshot } from "./mailSend.server";
import { gtmMailWentOut } from "./shared";

/**
 * Read by a Pages Router page's getServerSideProps (/jobs/invite/[mailId]), so it imports only the database
 * client and no "server-only" marker (the Pages Router refuses both that and the company-side agent code the
 * mail sender pulls in). Never import it from client code: it uses the service-role client.
 */

/** How long a candidate mail's link keeps working (its page and putting its posting in the inbox). */
export const GTM_INVITE_VALID_MS = 90 * 86_400_000;

/** One of the postings a #5 agent mail proposes (gtm_mails.postings), as its page shows it. */
/** summary/fit: the reason in the 후보자 링크 frame (company need → their experience → fit), when the mail has it. */
export type GtmInvitePosting = {
  companyName: string; title: string; location: string | null; url: string | null; why: string; summary: string | null; fit: string[];
  /** A customer's own Role (its page in Harper, no outside link) or an outside posting. */
  kind: "customer" | "external";
};

/**
 * One of a #5 mail's postings opened on its page (/jobs/invite/<id>?item=<n>, 12/9): read in Harper before the
 * original. `description`: the posting's full text as Harper keeps it (company_roles), null when it could not be read.
 */
export type GtmInviteDetail = { item: number; description: string | null };

export type GtmInvitePage = {
  mailId: string;
  language: "ko" | "en";
  senderName: string | null;
  /** The mail's main posting; null for an agent's general mail that proposed events only. */
  posting: GtmPostingSnapshot | null;
  /** #5 agent mails: the 2-3 postings the mail proposed (null for a #4 mail about one posting). */
  postings: GtmInvitePosting[] | null;
  /** An agent's general mail: its events still to come (agent/events.ts), shown under its postings; [] otherwise. */
  events: AgentOfferEvent[];
  /** utm_campaign of the continue link: gtm_outreach (#4) or gtm_agent (#5). */
  campaign: "gtm_outreach" | "gtm_agent";
  /**
   * Signing up or in from the page puts the posting in the inbox: an outside posting link was kept, or the mail
   * carries its Role (a customer's Role or a 'Harper GTM' Role, added as an internal opportunity).
   */
  importable: boolean;
  /** The posting opened from the list (?item=<n>, 1 = the first), when the page was asked for one it has. */
  detail: GtmInviteDetail | null;
};

/** A posting's full text as Harper keeps it (company_roles.description, the text its mails were written from). */
async function postingDescription(roleId: string | null | undefined): Promise<string | null> {
  if (!roleId || !UUID.test(roleId)) return null;
  const { data, error } = await (getSupabaseAdmin() as unknown as { from: (name: string) => any }).from("company_roles")
    .select("description").eq("role_id", roleId).maybeSingle();
  if (error) {
    console.error("[jobs/invite] could not read the posting", roleId, error);
    return null;
  }
  const text = typeof data?.description === "string" ? data.description.trim() : "";
  return text || null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS = "id,campaign,audience,status,provider_message_id,created_at,language,from_name,posting,postings,posting_url,role_id";

/**
 * The page a candidate mail's button opens (/jobs/invite/<id>): the posting the mail was about, readable
 * before sign-up. Only sent candidate mails within the link's validity that carry a posting or (an agent's
 * general mail) events still to come; a coaching mail carries neither and goes straight to Harper.
 */
export async function readGtmInvitePage(mailId: string, opts: { item?: number | null } = {}): Promise<GtmInvitePage | null> {
  if (!UUID.test(mailId)) return null;
  // gtm_mails is new and not in the generated Database types yet.
  const mails = () => (getSupabaseAdmin() as unknown as { from: (name: string) => any }).from("gtm_mails");
  let { data, error } = await mails().select(`${COLUMNS},events`).eq("id", mailId).maybeSingle();
  // Before the 11/23 migration gtm_mails has no events column: the page reads the mail without it.
  if (error?.code === "42703") ({ data, error } = await mails().select(COLUMNS).eq("id", mailId).maybeSingle());
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205" || error.code === "42703") return null;
    throw error;
  }
  const row = data as { id: string; campaign: string; audience: string; status: string; provider_message_id: string | null; created_at: string;
    language: string | null; from_name: string | null; posting: GtmPostingSnapshot | null;
    postings: Array<Partial<Omit<GtmInvitePosting, "kind">> & MailShownNames & { roleId?: string | null; kind?: string | null }> | null;
    posting_url: string | null; role_id: string | null; events?: unknown } | null;
  if (!row || row.audience !== "candidate" || !gtmMailWentOut(row)) return null;
  if (Date.now() - Date.parse(row.created_at) > GTM_INVITE_VALID_MS) return null;
  const events = row.campaign === "agent" ? upcomingEvents(storedEvents(row.events), new Date()) : [];
  if (!row.posting?.title && !events.length) return null;
  const language = row.language === "en" ? "en" : "ko";
  const stored = row.campaign === "agent" && Array.isArray(row.postings) ? row.postings : [];
  // An English agent mail's page shows each posting as the mail did (the main one is among the stored postings).
  const snapshotNames = row.posting ? stored.find((item) => item.companyName === row.posting?.companyName && item.title === row.posting?.title) : null;
  // Each shown posting with its Role (kept here: only the opened one's text is read, on the server).
  const shown = stored.flatMap((raw) => {
    const item = shownAsMailed(raw, raw, language);
    if (!item.title || !item.companyName) return [];
    const posting: GtmInvitePosting = {
      companyName: item.companyName, title: item.title, location: item.location ?? null, url: item.url ?? null,
      why: item.why ?? "",
      summary: typeof item.summary === "string" && item.summary.trim() ? item.summary.trim() : null,
      fit: Array.isArray(item.fit) ? item.fit.filter((line): line is string => typeof line === "string" && Boolean(line.trim())).slice(0, 3) : [],
      kind: raw.kind === "customer" ? "customer" : "external",
    };
    return [{ posting, roleId: typeof raw.roleId === "string" ? raw.roleId : null }];
  });
  const opened = opts.item && shown.length > 1 ? shown[opts.item - 1] ?? null : null;
  return {
    mailId: row.id,
    language,
    senderName: row.from_name,
    posting: row.posting?.title ? shownAsMailed(row.posting, snapshotNames, language) : null,
    postings: shown.length ? shown.map((item) => item.posting) : null,
    detail: opened && opts.item ? { item: opts.item, description: await postingDescription(opened.roleId) } : null,
    events,
    campaign: row.campaign === "agent" ? "gtm_agent" : "gtm_outreach",
    // The mail keeps an outside posting link only when the job-link import can read it; without one, its Role goes in.
    importable: Boolean(row.role_id)
      || (Boolean(row.posting_url) && !/^https?:\/\/(www\.)?matchharper\.com\//i.test(row.posting_url ?? "")),
  };
}
