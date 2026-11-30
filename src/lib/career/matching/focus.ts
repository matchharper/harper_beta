import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const object = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {};

/** The matching ID when it belongs to this user; otherwise null. */
export async function readOwnedMatchingId(owner: { admin: TalentAdminClient; userId: string }, id: unknown): Promise<string | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { data, error } = await (owner.admin.from("talent_matchings" as never) as any)
    .select("id").eq("talent_id", owner.userId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/** The matching a successful tool call worked on, which becomes the matching this request works on. */
export function observedMatchingId(name: string, result: unknown): string | undefined {
  const row = object(result);
  // The executor reports the matching a linked search receipt belongs to.
  if (typeof row.researchMatchingId === "string") return row.researchMatchingId;
  if (["web_search", "open_url", "get_role_context", "read_companies", "search_connected_gmail"].includes(name)) return;
  if (name === "upsert_note" || name === "read_notes") return;
  if (!["read_matching", "upsert_matching", "search_opportunities", "upsert_opportunities"].includes(name)) return;
  const id = row.workNoteMatchingId ?? row.matching?.id ?? row.matchingId;
  return typeof id === "string" ? id : undefined;
}

/** What one tool call adds to the search work a request has done (workContext's search work tally). */
export type SearchWorkDelta = {
  evaluated?: number;
  freshPostings?: number;
  freshCompanies?: number;
  /** The search result carried no pool ledger, so its options cannot be counted once. */
  unpooled?: boolean;
  named?: string[];
  webQuery?: string;
  pages?: number;
  roleReads?: number;
  companyReads?: number;
};

const list = (value: unknown): Record<string, any>[] => (Array.isArray(value) ? value.map(object) : []);

/** The search work a tool call did. A reply's checkpoint keeps it per call, so a resumed attempt counts
 * what the earlier attempt already searched instead of starting from nothing. */
export function searchWorkOf(name: string, result: unknown, input: Record<string, unknown>): SearchWorkDelta | undefined {
  const data = object(result);
  if (name === "search_opportunities" && (input.action ?? "search") === "search" && typeof data.evaluationCount === "number") {
    const ledger = object(data.ledger);
    const pooled = typeof ledger.freshPostings === "number" && typeof ledger.freshCompanies === "number";
    const named = (Array.isArray(input.named) ? input.named : []).filter((company): company is string => typeof company === "string");
    return { evaluated: data.evaluationCount,
      ...(pooled ? { freshPostings: ledger.freshPostings, freshCompanies: ledger.freshCompanies } : { unpooled: true }),
      ...(named.length ? { named } : {}) };
  }
  if (name === "web_search" && data.ok !== false) {
    const query = typeof input.query === "string" ? input.query : Array.isArray(input.queries) ? input.queries.join("; ") : "";
    return query ? { webQuery: query } : undefined;
  }
  if (name === "open_url") {
    const pages = list(data.pages ?? [data]).filter(page => page.ok === true).length;
    return pages ? { pages } : undefined;
  }
  if (name === "get_role_context") {
    const roleReads = list(data.roles).filter(role => role.found === true).length;
    return roleReads ? { roleReads } : undefined;
  }
  if (name === "read_companies") return { companyReads: list(input.companies).length || 1 };
  return undefined;
}
