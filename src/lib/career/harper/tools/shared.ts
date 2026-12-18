import { formatToolResultText } from "@/lib/llm/promptText";
/**
 * Helpers for the fixed Harper tools: schema builders, the call into today's
 * executors, identifier parsing and server-side resolution of the strings the
 * model passes (README "도구 schema 규칙" 1·4).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { HarperChannel } from "@/lib/career/harper/types";
import type { HarperToolContext } from "./registry";

export const ALL_CHANNELS: HarperChannel[] = ["web_chat", "email", "voice", "background"];
export const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
/**
 * A Role ID as Harper writes it in its own input (candidate lists, periodic runs, links: `role:<id>`). Tools that take
 * a role read it the same way; refusing it failed 127 contact_company/get_role_context calls in 6 days (2026-12-10).
 */
export const roleRef = (value: string) => value.trim().replace(/^role:(?=[\da-f]{8}-)/i, "");
const ID8 = /(?:^|--)([\da-f]{8})(?:[^\da-f]|$)/i;

export type Row = Record<string, any>;
export const record = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
/** Results show option numbers and IDs in brackets ("[537]"); a reference copied that way names the same thing. */
const unbracket = (value: string) => value.replace(/^\[(\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\]$/i, "$1");
export const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? unbracket(value.trim()) : undefined;
/** A list argument, also accepting one value where a list is expected. */
export const strings = (value: unknown): string[] =>
  (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).flatMap(item =>
    typeof item === "number" && Number.isFinite(item) ? [String(item)] : typeof item === "string" && item.trim() ? [unbracket(item.trim())] : []);
export const isUrl = (value: string) => /^https?:\/\//i.test(value);
export const isOptionNumber = (value: string) => /^\d+$/.test(value);

/** A missing or unusable argument. The message names what is needed and goes to the model as is. */
export class HarperToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HarperToolInputError";
  }
}

// --- schema builders ---------------------------------------------------------
type Schema = Record<string, unknown>;
export const str = (description?: string): Schema => (description ? { type: "string", description } : { type: "string" });
export const bool = (description?: string): Schema => (description ? { type: "boolean", description } : { type: "boolean" });
export const int = (description?: string): Schema => (description ? { type: "integer", description } : { type: "integer" });
export const oneOf = (values: readonly (string | number)[], description?: string): Schema => ({
  type: typeof values[0] === "number" ? "integer" : "string", enum: [...values], ...(description ? { description } : {}),
});
export const list = (description?: string, items: Schema = { type: "string" }): Schema => ({
  type: "array", items, ...(description ? { description } : {}),
});
export function params(properties: Record<string, Schema>, required: string[] = []): Record<string, unknown> {
  return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
}
export function objectItems(properties: Record<string, Schema>, required: string[] = []): Schema {
  return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

// --- today's executors ---------------------------------------------------------
type LegacyExecutor = (name: string, input: Record<string, unknown>, context: HarperToolContext) => Promise<unknown>;
const defaultDeps = {
  /**
   * Today's executor with its search receipts, turn cancellation and result compaction, called as the chat turn
   * calls it: the turn logs the call itself, and an ops preview leaves no telemetry.
   */
  runLegacy: (async (name, input, context) => {
    const { executeTalentTool } = await import("@/lib/talentOnboarding/tools");
    return executeTalentTool({ name, input, context, logging: false, persistTelemetry: !context.preview });
  }) as LegacyExecutor,
  isTestAccount: async (userId: string) => (await import("@/lib/testAccounts")).isTestTalentAccount(userId),
  /** A test account's one allowed submission: test-only Roles that list it, on their own site (testAccounts.ts). */
  testAccountMaySubmit: async (userId: string, input: { roleRefs?: unknown; url?: unknown }) =>
    (await import("@/lib/testAccounts")).testAccountMaySubmitToRoles(userId, input),
  /**
   * Company names, official sites and LinkedIn company pages → company workspaces, as search's named route
   * resolves them: a site or LinkedIn page no shared company matches is added for this person only, a name never is.
   */
  resolveCompanies: async (context: HarperToolContext, refs: string[]) =>
    (await import("@/lib/career/matching/searchRoutes")).resolveNamed(owner(context).admin, refs, owner(context).userId),
  /** Whether the email being answered sits in a thread their account already wrote in (reads Gmail; authority.ts). */
  replyContinuesTheirThread: async (context: HarperToolContext, replyTo: { kind: "email_message"; id: string }) =>
    (await import("./authority")).replyContinuesTheirThread(context, replyTo),
  /** Profile sharing and blocked companies, as the account settings screen saves them. */
  saveSettings: async (context: HarperToolContext, next: { profileVisibility?: "open_to_matches" | "exceptional_only" | "dont_share"; blockedCompanies?: string[] }) => {
    const { upsertTalentSetting } = await import("@/lib/talentOnboarding/stateStore");
    const { insertTalentActivityEvent } = await import("@/lib/talentOnboarding/activityEvents");
    const { admin, userId } = owner(context);
    const { data: before } = await (admin as any).from("talent_setting").select("profile_visibility,blocked_companies").eq("user_id", userId).maybeSingle();
    const saved = await upsertTalentSetting({ admin, userId, ...next });
    const sharingChanged = Boolean(next.profileVisibility && before?.profile_visibility !== saved.profile_visibility);
    const changes = [
      sharingChanged ? `profile sharing from "${before?.profile_visibility ?? "unset"}" to "${saved.profile_visibility}"` : "",
      next.blockedCompanies && JSON.stringify(before?.blocked_companies ?? []) !== JSON.stringify(saved.blocked_companies ?? [])
        ? `blocked companies to ${(saved.blocked_companies ?? []).join(", ") || "none"}` : "",
    ].filter(Boolean);
    if (changes.length) await insertTalentActivityEvent({
      admin, userId, conversationId: context.conversationId, messageId: context.userMessageId,
      changedDomains: sharingChanged ? ["preferences", "profile_visibility"] : ["preferences"],
      eventType: sharingChanged ? "profile_visibility_changed" : "preferences_changed", impactLevel: "medium",
      source: "career_agent", summary: `Harper changed ${changes.join(" and ")}.`,
    });
    return { profileVisibility: String(saved.profile_visibility), blockedCompanies: (saved.blocked_companies ?? []) as string[] };
  },
};
export const harperToolDeps = { ...defaultDeps };
/** Tests replace the executors; no argument restores them. */
export function setHarperToolDeps(next?: Partial<typeof defaultDeps>) {
  Object.assign(harperToolDeps, defaultDeps, next ?? {});
}

/** Results are facts. Guidance attached by today's executors is dropped; the model text stays as written. */
export function facts(result: unknown): Row {
  const { assistantInstruction: _instruction, skipCommonAssistantInstruction: _skip, ...rest } = record(result);
  return Object.keys(rest).length || !result || typeof result !== "object" ? rest : {};
}

/** Today's executors name their own arguments and tools in errors; Harper's model knows these names instead. */
const LEGACY_WORDS: Array<[RegExp, string]> = [
  [/\beffect_key\b/g, "key"],
  [/\bevent_id and etag\b/g, "target (eventId@etag)"],
  [/\bapply_to_internal_role\b/g, "upsert_opportunities with a decision"],
  [/\bupsert_matching\b/g, "search_opportunities"],
  [/\bread_matching\b/g, "read"],
  [/\bdocument_name\b/g, "title"],
  [/\bdocument_id\b/g, "document"],
  [/\bexpected_revision\b/g, "@revision"],
  [/\bsource_document_ids\b/g, "built_from"],
  [/\buse_browser\b/g, "browser"],
  [/\bwrite_email\b/g, "send_as_user"],
  [/\bcontact_user\b/g, "message"],
];
function inHarperWords(message: string) {
  return LEGACY_WORDS.reduce((text, [pattern, word]) => text.replace(pattern, word), message);
}

export async function legacy(name: string, input: Record<string, unknown>, context: HarperToolContext) {
  try {
    return facts(await harperToolDeps.runLegacy(name, withoutUndefined(input), context));
  } catch (error) {
    if (error instanceof Error) error.message = inHarperWords(error.message);
    throw error;
  }
}

export function withoutUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

export function modelText(result: unknown) {
  const row = record(result);
  return typeof row.modelOutput === "string" ? row.modelOutput : "";
}

/** Several executor results as one result: each part keeps its receipt text, and the matching a step worked on stays visible. */
export function combine(parts: Array<{ label?: string; result: Row }>): Row {
  if (parts.length === 1 && !parts[0].label) return parts[0].result;
  const researchMatchingId = parts.find(part => typeof part.result.researchMatchingId === "string")?.result.researchMatchingId;
  return {
    ok: parts.every(part => part.result.ok !== false),
    results: parts.map(part => part.result),
    ...(researchMatchingId ? { researchMatchingId } : {}),
    modelOutput: parts.map(part => [part.label, modelText(part.result) || formatToolResultText(part.result)].filter(Boolean).join("\n")).join("\n\n"),
  };
}

export function owner(context: HarperToolContext | undefined) {
  if (!context?.admin || !context.userId) throw new Error("This tool needs an authenticated Career user.");
  return { admin: context.admin as TalentAdminClient, userId: context.userId };
}

// --- identifiers -------------------------------------------------------------
/** "id@revision" → id and revision. The revision is whatever follows the last "@". */
export function splitRevision(value: string): { id: string; revision?: string } {
  const at = value.lastIndexOf("@");
  if (at <= 0 || at === value.length - 1) return { id: value };
  return { id: value.slice(0, at), revision: value.slice(at + 1) };
}
export function integerRevision(value: string | undefined) {
  if (value === undefined) return undefined;
  const revision = Number(value.replace(/^r(?:evision)?\s*/i, ""));
  if (!Number.isSafeInteger(revision) || revision < 1) throw new HarperToolInputError(`"${value}" is not a revision number.`);
  return revision;
}

type Db = { from(table: string): any; rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }> };
const db = (admin: TalentAdminClient) => admin as unknown as Db;

async function rows(query: PromiseLike<{ data: unknown; error: { message?: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(error.message ?? "Database read failed.");
  return (Array.isArray(data) ? data : data ? [data] : []) as Row[];
}

/** The owned row whose ID equals the value or starts with its 8-character prefix (paths end in `--<id8>`). */
async function ownedByPrefix(args: { admin: TalentAdminClient; table: string; ownerColumn: string; userId: string; value: string; filter?: (query: any) => any; label: string }) {
  if (UUID.test(args.value)) return args.value;
  const prefix = ID8.exec(args.value)?.[1]?.toLowerCase();
  if (!prefix) return undefined;
  let query = db(args.admin).from(args.table).select("id").eq(args.ownerColumn, args.userId);
  if (args.filter) query = args.filter(query);
  const found = (await rows(query.limit(500))).map(row => String(row.id)).filter(id => id.toLowerCase().startsWith(prefix));
  if (found.length > 1) throw new HarperToolInputError(`"${args.value}" matches several ${args.label}s; give its full ID.`);
  return found[0];
}

/** A document ID from an ID, "ID@revision", or a documents/ path. */
export async function resolveDocument(context: HarperToolContext, value: string) {
  const { id, revision } = splitRevision(value.trim());
  const { admin, userId } = owner(context);
  const documentId = await ownedByPrefix({ admin, table: "talent_documents", ownerColumn: "talent_id", userId, value: id,
    filter: query => query.eq("is_deleted", false), label: "document" });
  if (!documentId) throw new HarperToolInputError(`No saved document matches "${value}".`);
  return { documentId, revision: integerRevision(revision) };
}

/** A profile from an ID, "ID@revision", a profiles/ path, or profile.md (the default profile: no ID). */
export async function resolveProfile(context: HarperToolContext, value: string) {
  const { id, revision } = splitRevision(value.trim());
  if (/^profile\.md$/i.test(id)) return { profileId: undefined, revision: integerRevision(revision) };
  const { admin, userId } = owner(context);
  const profileId = await ownedByPrefix({ admin, table: "talent_profiles", ownerColumn: "talent_id", userId, value: id, label: "profile" });
  if (!profileId) throw new HarperToolInputError(`No profile matches "${value}". Profile IDs are on profile.md and in profiles/; without profile the default profile changes.`);
  return { profileId, revision: integerRevision(revision) };
}

/**
 * The matching behind a goal: a goals/ or searches/ path, a goal (think note) or matching ID, or a title.
 * A goal with no search yet resolves to nothing.
 */
/**
 * A reference written the way results print it ("role:<id>", "company:<id>", "recommendation:<id>"; search candidates
 * and the periodic run's stalled steps print them so) → its kind and ID. The model copies these into tool inputs.
 */
export function printedRef(value: string): { kind: string; id: string } | null {
  const match = /^(role|company|company_workspace|recommendation|opportunity)\s*:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(value.trim());
  return match ? { kind: match[1].toLowerCase(), id: match[2].toLowerCase() } : null;
}

/** A role ID, or a role written the way results print it ("role:<id>"), as the ID that code compares and looks up (#170). */
export function roleRefId(value: string) {
  const ref = printedRef(value);
  return ref?.kind === "role" ? ref.id : value;
}

export async function resolveGoalMatching(context: HarperToolContext, value: string | undefined) {
  return (await resolveGoal(context, value)).matchingId;
}

/** The same, keeping which goal was named: a goal's first search becomes that goal's search. */
export async function resolveGoal(context: HarperToolContext, value: string | undefined): Promise<{ matchingId?: string; goalId?: string }> {
  const target = value?.trim().replace(/\/(GOAL|search|candidates)\.md$/i, "").replace(/\/+$/, "");
  if (!target) return {};
  const { admin, userId } = owner(context);
  const matching = (id: string) => rows(db(admin).from("talent_matchings").select("id").eq("talent_id", userId).eq("id", id).limit(1));
  const noteMatching = (id: string) => rows(db(admin).from("talent_notes").select("id,matching_id").eq("talent_id", userId).eq("id", id).limit(1));
  const ofGoal = (note: Row) => ({ goalId: String(note.id), ...(note.matching_id ? { matchingId: String(note.matching_id) } : {}) });
  if (UUID.test(target)) {
    if ((await matching(target)).length) return { matchingId: target };
    const [note] = await noteMatching(target);
    if (note) return ofGoal(note);
    throw new HarperToolInputError(`No goal or search matches "${value}". goal takes a goals/ path or ID (searches/ for a search without a goal); without it the current goal is used.`);
  }
  if (/^searches\//i.test(target)) {
    const id = await ownedByPrefix({ admin, table: "talent_matchings", ownerColumn: "talent_id", userId, value: target, label: "search" });
    if (id) return { matchingId: id };
  } else if (ID8.test(target)) {
    const id = await ownedByPrefix({ admin, table: "talent_notes", ownerColumn: "talent_id", userId, value: target,
      filter: query => query.eq("kind", "think"), label: "goal" });
    if (id) return ofGoal((await noteMatching(id))[0] ?? { id });
  }
  const title = target.replace(/^(goals|searches)\//i, "").replace(/--[\da-f]{8}$/i, "").replace(/-/g, " ").trim();
  // A search titled so wins over a goal titled so; both are read at once.
  const [[byTitle], [goal]] = await Promise.all([
    rows(db(admin).from("talent_matchings").select("id").eq("talent_id", userId).ilike("title", title).limit(1)),
    rows(db(admin).from("talent_notes").select("id,matching_id").eq("talent_id", userId).eq("kind", "think").ilike("title", title).limit(1)),
  ]);
  if (byTitle) return { matchingId: String(byTitle.id) };
  if (goal) return ofGoal(goal);
  throw new HarperToolInputError(`No goal or search matches "${value}". goal takes a goals/ path or ID (searches/ for a search without a goal); without it the current goal is used.`);
}

/** Role IDs saved for a posting URL that this person may read (career_resource_direct_available_v1 decides,
 * as it does when the read is recorded): another person's private posting or a test role is not theirs. */
export async function rolesForPostingUrl(context: HarperToolContext, url: string) {
  const { admin, userId } = owner(context);
  // A Harper /jobs page names its Harper-connected role, as Talk to Harper on that page does.
  const { harperJobsRole } = await import("@/lib/career/harperPostings");
  const harperJobs = await harperJobsRole(admin, userId, url);
  if (harperJobs) return harperJobs.job?.roleId ? [harperJobs.job.roleId] : [];
  const { normalizeOpenUrl, getUrlCacheVariants } = await import("@/lib/tools/documentCache");
  const variants = getUrlCacheVariants(url, normalizeOpenUrl(url));
  const ids = [...new Set((await rows(db(admin).from("company_roles").select("role_id").in("external_jd_url", variants).limit(5)))
    .map(row => String(row.role_id)))];
  const readable = await Promise.all(ids.map(async id => {
    const { data, error } = await db(admin).rpc("career_resource_direct_available_v1", { p_user: userId, p_ref: { kind: "role", id } });
    return !error && data === true;
  }));
  return ids.filter((_, index) => readable[index]);
}

/** What a UUID names among the person's opportunities, roles and companies. */
export async function classifyOpportunityId(context: HarperToolContext, id: string): Promise<"recommendation" | "role" | "company" | undefined> {
  const { admin, userId } = owner(context);
  const [recommendation, role, company] = await Promise.all([
    rows(db(admin).from("talent_opportunity_recommendation").select("id").eq("talent_id", userId).eq("id", id).limit(1)),
    rows(db(admin).from("company_roles").select("role_id").eq("role_id", id).limit(1)),
    rows(db(admin).from("company_workspace").select("company_workspace_id").eq("company_workspace_id", id).limit(1)),
  ]);
  return recommendation.length ? "recommendation" : role.length ? "role" : company.length ? "company" : undefined;
}

export async function readRows(query: PromiseLike<{ data: unknown; error: { message?: string } | null }>) {
  return rows(query);
}
export const table = (context: HarperToolContext, name: string) => db(owner(context).admin).from(name);
