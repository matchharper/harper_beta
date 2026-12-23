/**
 * Which tool calls of one model response run at the same time (2026-12-02). A response's calls are independent: the
 * model wrote them without any of their results. So every call starts at once, except that a call waits for the earlier
 * calls of the same response that touch the same thing:
 * - a file: writes and edits of one path run in order, and a read of that path keeps its place around them;
 * - the same tool, for calls that change something (two publishes, two searches, two emails run in order). Saving a
 *   posting and publishing count as one tool, since both can import the same posting URL;
 * - a browser: preparation runs of use_browser (Harper's `browser`) fill an application form with the facts they are
 *   given but never upload, check consents, verify or submit, so two of them in different browsers for different roles
 *   run together. Any other browser call (an execute run, a saved-login run, a run with documents, a read of a session)
 *   waits for every browser call before it, and the same browser, the same role or an identical call waits too.
 * - a request for people (src/lib/connections): its folder is the request, and writing a file there makes or changes
 *   it. So a people tool that names a request waits for the earlier writes in that folder, and a later read or write
 *   there waits for the tool; two files of one folder still write at the same time (2026-12-22: REQUEST.md, SHARE.md
 *   and find_people written in one response ran together, and find_people found no request).
 * Reads that are not of a file (a search, a role, a company card, the web) wait for nothing.
 * Earlier rules (2026-11-30) ran only consecutive reads together and every write alone, so a GOAL.md edit and a publish
 * written together still ran one after the other.
 * A call with a preparation list (use_browser runs) is one preparation that holds every role in its list.
 */
import { browserRunSubmits } from "./submitFlag";

type ToolCall = { name: string; input: unknown };
type Preparation = { session?: string; roles: string[]; key: string };

function preparationRun(call: ToolCall): Preparation | null {
  // `browser` is use_browser's Harper name: session, roles and attachments for session_id, role_refs and documents.
  const harper = call.name === "browser";
  if ((call.name !== "use_browser" && !harper) || !call.input || typeof call.input !== "object" || Array.isArray(call.input)) return null;
  const input = call.input as Record<string, unknown>;
  if (input.action !== "run" || browserRunSubmits(input)) return null;
  if (input.save_login !== undefined && input.save_login !== false) return null;
  if (input[harper ? "attachments" : "documents"] !== undefined) return null;
  const session = input[harper ? "session" : "session_id"];
  if (session !== undefined && typeof session !== "string") return null;
  const rolesKey = harper ? "roles" : "role_refs";
  // A preparation list (runs) counts every role it prepares.
  const list = input.runs ?? [];
  if (!Array.isArray(list) || list.some((run) => !run || typeof run !== "object" || Array.isArray(run))) return null;
  const roles = [input[rolesKey] ?? [], ...list.map((run) => (run as Record<string, unknown>)[rolesKey] ?? [])];
  if (roles.some((group) => !Array.isArray(group) || group.some((role) => typeof role !== "string"))) return null;
  return { session: session as string | undefined, roles: (roles as string[][]).flat(), key: JSON.stringify(input) };
}

/**
 * Tools that only read. A read may fill a shared cache (a page Harper captured, a company's hiring signals), which
 * no other read in the reply depends on. read_matching is left out: it can start a goal for a search.
 */
const READ_TOOLS = new Set([
  // Harper
  "read", "search", "get_role_context", "read_companies", "web_search", "open_url",
  // The earlier runtime
  "read_document", "read_profile", "read_recommended_opportunities", "read_talent_context", "read_schedule",
  "read_talent_schedules", "read_talent_activity_events", "read_company_connections", "read_career_coaching_list",
  "search_connected_gmail", "get_internal_roles",
]);
/** Harper's file tools: what they touch is the path, without the revision a write or edit names. */
const FILE_WRITES = new Set(["write", "edit"]);
/** Calls under one name touch the same records. */
const SAME_RECORDS: Record<string, string> = { save_job_posting: "upsert_opportunities" };
/** A call that touches nothing another call of its response can see: it waits for nothing. */
const UNTOUCHED = new Set(["reply"]);

/** The people tools and the input that names what they act on: a request's folder, or the file of a request that reached this person. */
const REQUEST_TOOLS: Record<string, string> = {
  find_people: "request", ask_people: "request", answer_person: "request", set_request: "request", pass_note: "about", answer_ask: "ask",
};

type Claim = { key: string; shared?: boolean };

function filePath(input: unknown, field = "path") {
  const path = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>)[field] : undefined;
  return typeof path === "string" && path.trim() ? path.trim().replace(/@[^/]*$/, "").replace(/^\.?\//, "") : undefined;
}

/** requests/<name> or rooms/<room>/requests/<name>, for a path in or of that folder. */
function requestFolder(path: string | undefined) {
  return path?.match(/^((?:rooms\/[^/]+\/)?requests\/[^/]+)(?:\/|$)/)?.[1];
}

/**
 * The category files a call names (search_opportunities `goal`, upsert_opportunities `items[].category`). A category
 * exists once its file is written, so such a call waits for a write of that file in the same response: run at the same
 * time, the search answered "they have none" about the category its own response had just made (a world run, 2026-12-23).
 */
function categoryFiles(input: unknown): string[] {
  const record = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const items = Array.isArray(record.items) ? record.items : [];
  const named = [filePath(record, "goal"), ...items.map(item => filePath(item, "category"))];
  return [...new Set(named.flatMap(path => path?.startsWith("categories/") ? [path] : []))];
}

function claimsOf(call: ToolCall): Claim[] {
  if (UNTOUCHED.has(call.name)) return [];
  if (READ_TOOLS.has(call.name)) {
    const path = call.name === "read" ? filePath(call.input) : undefined;
    const folder = requestFolder(path);
    return path ? [{ key: `file:${path}`, shared: true }, ...(folder ? [{ key: `request:${folder}`, shared: true }] : [])] : [];
  }
  if (FILE_WRITES.has(call.name)) {
    const path = filePath(call.input);
    const folder = requestFolder(path);
    return [{ key: path ? `file:${path}` : `tool:${call.name}` }, ...(folder ? [{ key: `request:${folder}`, shared: true }] : [])];
  }
  if (call.name in REQUEST_TOOLS) {
    const named = filePath(call.input, REQUEST_TOOLS[call.name]);
    const folder = requestFolder(named);
    return [{ key: `tool:${call.name}` }, ...(folder ? [{ key: `request:${folder}` }] : named ? [{ key: `file:${named}` }] : [])];
  }
  if (call.name === "use_browser" || call.name === "browser") {
    const run = preparationRun(call);
    if (!run) return [{ key: "browser" }];
    return [{ key: "browser", shared: true }, { key: `browser-call:${run.key}` },
      ...(run.session ? [{ key: `browser-session:${run.session}` }] : []), ...run.roles.map(role => ({ key: `browser-role:${role}` }))];
  }
  return [{ key: `tool:${SAME_RECORDS[call.name] ?? call.name}` }, ...categoryFiles(call.input).map(path => ({ key: `file:${path}`, shared: true }))];
}

const conflicts = (a: Claim[], b: Claim[]) => a.some(x => b.some(y => x.key === y.key && !(x.shared && y.shared)));

/**
 * Index groups to run one after another; the calls of a group run at the same time. A call goes in the group after the
 * latest earlier call it waits for, so the first group holds every call that waits for nothing.
 */
export function careerToolCallGroups(calls: readonly ToolCall[]): number[][] {
  const claims = calls.map(claimsOf);
  const wave: number[] = [];
  calls.forEach((_, index) => {
    wave[index] = 0;
    for (let earlier = 0; earlier < index; earlier++)
      if (conflicts(claims[index], claims[earlier])) wave[index] = Math.max(wave[index], wave[earlier] + 1);
  });
  const groups: number[][] = [];
  wave.forEach((at, index) => (groups[at] ??= []).push(index));
  return groups;
}
