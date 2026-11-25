/**
 * records/conversation/: the person's conversation with Harper, one file per day in their time zone
 * (harness 4.6). The starting input carries a rolling summary and the messages after it; this is
 * where the original words are when an earlier request, agreement or correction matters.
 */
import { dayBounds, listConversationDays, readConversationMessages, renderConversationDay } from "@/lib/career/conversationDays";
import { notFound, readOnly } from "../errors";
import { asFolder, formatDay } from "../paths";
import { ilikeAny, locateMatches, pageEntries, plural } from "../readContract";
import type { WorkspaceAdapter, WorkspaceHit } from "../types";

const PREFIX = "records/conversation/";
const dayPath = (day: string) => `${PREFIX}${day}.md`;

function dayOf(path: string) {
  const match = /^records\/conversation\/(\d{4}-\d{2}-\d{2})\.md$/.exec(path);
  return match ? match[1] : null;
}

const refuse = (path: string) => readOnly(path, "it is the conversation as it happened");

/** How many days a search opens to place its matches. */
const SEARCH_DAYS = 10;

export const conversationAdapter: WorkspaceAdapter = {
  prefix: PREFIX,
  description: "Your conversation with the person as it happened, one file per day: chat, email and call records with message ids.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== PREFIX) throw notFound(folder);
    const { days } = await listConversationDays(scope.admin, { userId: scope.userId, timeZone: scope.timeZone });
    const entries = days.map(day => ({
      path: dayPath(day.day), kind: "file" as const, tokens: -1, updatedAt: day.latest, description: plural(day.count, "message"),
    }));
    return pageEntries(entries, cursor);
  },
  async read(scope, path) {
    const day = dayOf(path);
    if (!day) throw notFound(path);
    const bounds = dayBounds(day, scope.timeZone);
    if (!bounds) throw notFound(path);
    const messages = await readConversationMessages(scope.admin, { userId: scope.userId, ...bounds });
    const text = renderConversationDay(day, messages, scope.timeZone);
    return { path, text, revision: null, updatedAt: messages.at(-1)?.created_at ?? null, writable: "none", dated: true };
  },
  async write(_scope, path) { throw refuse(path); },
  async edit(_scope, path) { throw refuse(path); },
  async search(scope, query) {
    const filter = ilikeAny(["content"], query.query);
    if (!filter) return [];
    let request = (scope.admin as any).from("talent_messages").select("id,created_at").eq("user_id", scope.userId).or(filter);
    if (query.since) request = request.gte("created_at", query.since);
    const { data, error } = await request.order("created_at", { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    const days = [...new Set(((data ?? []) as Array<{ created_at: string }>).map(row => formatDay(row.created_at, scope.timeZone)))].slice(0, SEARCH_DAYS);
    const hits = await Promise.all(days.map(async (day): Promise<WorkspaceHit[]> => {
      const file = await conversationAdapter.read(scope, dayPath(day));
      return locateMatches(file.text, query.query).map(range => ({ path: file.path, ...range, date: file.updatedAt, dated: true }));
    }));
    return hits.flat();
  },
};
