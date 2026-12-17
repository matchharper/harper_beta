/**
 * records/: what the server recorded, one file per item, newest first. Harper only reads them.
 * recommendations/ (recommendations and reactions), applications/ (stages and who changed them),
 * messages/<company>/ (messages exchanged with company agents) and activity/ (search receipts,
 * activity events and questions sent to the person).
 */
import type { TalentOpportunityHistoryItem, TalentRoleActivityItem } from "@/lib/talentOpportunity";
import { describeInternalProgress } from "@/lib/career/opportunityFacts";
import { careerOpportunityIndexSql } from "@/lib/career/opportunityHistorySql";
import { readPendingInternalProposals } from "@/lib/career/internalSelections";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { formatPromptText } from "@/lib/llm/promptText";
import { readTalentContactHistory } from "@/lib/career/talentContactHistory";
import { db, formatAgentMessages, workspaceDeps } from "../deps";
import { WorkspaceError, notFound, readOnly } from "../errors";
import { asFolder, formatDay, formatTime, id8, matchesId, parseRecordName, recordName, slugify, uuidPrefixRange } from "../paths";
import { fileTokens, locateMatches, LIST_PAGE, newestFirst, pageEntries, plural } from "../readContract";
import type { AgentContactRow, WorkspaceAdapter, WorkspaceHit, WorkspaceListing, WorkspaceScope } from "../types";

type Row = Record<string, any>;
type Item = TalentOpportunityHistoryItem;

const refuse = (path: string) => readOnly(path, "the server writes records");
const fileName = (date: string | null, label: string, id: string, timeZone: string) =>
  `${date ? `${formatDay(date, timeZone)}-` : ""}${slugify(label, 40)}--${id8(id)}.md`;

async function history(scope: WorkspaceScope) {
  return workspaceDeps(scope).opportunityHistory(scope.admin, { userId: scope.userId, locale: scope.locale });
}

const target = (item: Item) => item.targetKind === "company" ? `company ${item.roleId}` : `role ${item.roleId}`;
const kindText = (item: Item) => item.sourceType === "internal" ? "Harper-connected" : "direct application";

// recommendations/

export const recommendationPath = (item: Item, timeZone: string) =>
  `records/recommendations/${fileName(item.recommendedAt, `${item.companyName} ${item.title}`, item.id, timeZone)}`;

export function recommendationText(item: Item, timeZone: string) {
  const summary = item.recommendationSummary ?? item.roleSummary ?? null;
  return [
    `# ${item.title} at ${item.companyName}`,
    `Recommendation ${item.id} · ${kindText(item)} · ${item.opportunityType} · recommended ${formatTime(item.recommendedAt, timeZone)}`,
    `${target(item)}${item.externalJdUrl ? ` · posting ${item.externalJdUrl}` : ""}`,
    [item.location, item.workMode, ...(item.employmentTypes ?? [])].filter(Boolean).join(" · "),
    item.recommendationReasons?.length ? ["Why recommended:", ...item.recommendationReasons.map(reason => `- ${reason}`)].join("\n") : "",
    item.recommendationConcerns?.length ? ["Concerns:", ...item.recommendationConcerns.map(concern => `- ${concern}`)].join("\n") : "",
    item.recommendationNote ? `Note: ${item.recommendationNote}` : "",
    summary ? `Summary: ${summary}` : "",
    item.feedback
      ? `Reaction: ${item.feedback}${item.feedbackAt ? ` on ${formatTime(item.feedbackAt, timeZone)}` : ""}${item.feedbackReason ? ` — ${item.feedbackReason}` : ""}`
      : "Reaction: none yet",
    `Stage: ${item.savedStage ?? "none"} · status ${item.status}${item.isExpired ? " (expired)" : ""}`,
    item.talentMemo ? `Memo: ${item.talentMemo}` : "",
    item.internalProgress ? `Harper-connected progress: ${describeInternalProgress(item, value => formatTime(value, timeZone))}` : "",
  ].filter(Boolean).join("\n") + "\n";
}

const recommendationEntry = (item: Item, timeZone: string, depth: 1 | 2 = 1): WorkspaceListing => ({
  path: recommendationPath(item, timeZone),
  kind: "file",
  tokens: fileTokens(recommendationText(item, timeZone)),
  updatedAt: item.recommendedAt,
  description: [item.companyName, item.title, item.feedback ?? "no reaction", item.savedStage ?? ""].filter(Boolean).join(" · "),
  depth,
});

function findItem(items: Item[], path: string) {
  const { id } = parseRecordName(path.slice(path.lastIndexOf("/") + 1));
  if (!id) throw notFound(path);
  const found = items.filter(item => matchesId(item.id, id));
  if (found.length !== 1) throw found.length ? new WorkspaceError(`${id} starts more than one recommendation id.`) : notFound(path);
  return found[0];
}

export const recommendationsAdapter: WorkspaceAdapter = {
  prefix: "records/recommendations/",
  description: "Each recommendation: what, why, concerns, the person's reaction and reason, stage. Newest first.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "records/recommendations/") throw notFound(folder);
    return pageEntries((await history(scope)).map(item => recommendationEntry(item, scope.timeZone)), cursor);
  },
  async read(scope, path) {
    const item = findItem(await history(scope), path);
    return { path, text: recommendationText(item, scope.timeZone), revision: null, updatedAt: item.recommendedAt, writable: "none", dated: true };
  },
  async write(_scope, path) { throw refuse(path); },
  async edit(_scope, path) { throw refuse(path); },
  async search(scope, query) {
    const items = await history(scope);
    return items.flatMap(item => {
      if (query.companyWorkspaceId && item.roleId !== query.companyWorkspaceId && item.companyName !== query.companyName) return [];
      return locateMatches(recommendationText(item, scope.timeZone), query.query)
        .map(range => ({ path: recommendationPath(item, scope.timeZone), ...range, date: item.feedbackAt ?? item.recommendedAt, dated: true }));
    });
  },
};

// applications/

const APPLIED_STAGES = new Set(["applied", "connected", "offer", "closed"]);
const ACTOR_TEXT: Record<string, string> = {
  user: "by the person",
  harper: "recorded by Harper from the conversation",
  harper_submission: "Harper's confirmed submission",
};

const isApplication = (item: Item) => APPLIED_STAGES.has(item.savedStage ?? "") || Boolean(item.internalProgress?.acceptedAt);

export const applicationPath = (item: Item, timeZone: string) =>
  `records/applications/${fileName(null, `${item.companyName} ${item.title}`, item.id, timeZone)}`;

async function stageActors(scope: WorkspaceScope, roleIds: string[]) {
  const actors = new Map<string, string>();
  if (!roleIds.length) return actors;
  const { data, error } = await db(scope.admin, "talent_progress").select("id,metadata")
    .eq("talent_id", scope.userId).eq("kind", "saved_stage_changed").in("role_id", roleIds).limit(1000);
  if (error) return actors;
  for (const row of (data ?? []) as Row[]) if (typeof row.metadata?.actor === "string") actors.set(String(row.id), row.metadata.actor);
  return actors;
}

function timelineLine(activity: TalentRoleActivityItem, actors: Map<string, string>, timeZone: string) {
  const when = formatTime(activity.createdAt, timeZone);
  if (activity.kind === "saved_stage_changed") {
    const transition = [activity.previousStage, activity.savedStage].filter(Boolean).join("→");
    const actor = actors.get(activity.id);
    return transition ? `- ${when} · stage ${transition}${actor ? ` · ${ACTOR_TEXT[actor] ?? actor}` : ""}` : "";
  }
  return activity.content ? `- ${when} · ${activity.kind === "memo" ? "memo: " : ""}${activity.content.replace(/\s+/g, " ").trim()}` : "";
}

export function applicationText(item: Item, actors: Map<string, string>, timeZone: string, browser: readonly BrowserSession[] = []) {
  const timeline = newestFirst((item.talentRoleActivities ?? []).map(activity => ({ activity, updatedAt: activity.createdAt })))
    .map(({ activity }) => timelineLine(activity, actors, timeZone)).filter(Boolean);
  const progress = item.internalProgress;
  return [
    `# ${item.title} at ${item.companyName}`,
    `Stage: ${item.savedStage ?? "none"} · ${kindText(item)} · recommendation ${item.id} · ${target(item)}`,
    item.externalJdUrl ? `Posting: ${item.externalJdUrl}` : "",
    progress ? `Harper-connected progress: ${describeInternalProgress(item, value => formatTime(value, timeZone))}` : "",
    item.upcomingMeeting ? `Upcoming meeting: ${formatPromptText(item.upcomingMeeting)}` : "",
    browser.length ? ["Browser sessions for it, newest first (recorded states; browser read shows the live page):", ...browser.map(session => browserLine(session, timeZone))].join("\n") : "",
    timeline.length ? ["Timeline, newest first:", ...timeline].join("\n") : "No stage changes recorded.",
  ].filter(Boolean).join("\n") + "\n";
}

/**
 * Browser sessions the server keeps for an application (talent_external_operations): what the next reply needs to
 * pick the work up, since a tool result does not carry over to it (harness 3.4) and nobody has to copy the IDs down.
 */
export type BrowserSession = {
  id: string; status: string; updatedAt: string; roleRefs: string[];
  run?: { id: string; status: string; mode: string | null; page: string | null };
};

const BROWSER_SESSIONS_READ = 100;

async function browserSessions(scope: WorkspaceScope): Promise<Map<string, BrowserSession[]>> {
  const byRole = new Map<string, BrowserSession[]>();
  const { data, error } = await db(scope.admin, "talent_external_operations").select("id,status,updated_at,request,provider_refs")
    .eq("user_id", scope.userId).eq("kind", "browser_session").order("updated_at", { ascending: false }).limit(BROWSER_SESSIONS_READ);
  if (error || !data?.length) return byRole;
  const sessions = (data as Row[]).map(row => ({
    row,
    roleRefs: Array.isArray(row.request?.role_refs) ? row.request.role_refs.map(String) : [],
    runId: typeof row.provider_refs?.current_execution_id === "string" ? row.provider_refs.current_execution_id : null,
  })).filter(session => session.roleRefs.length);
  const runIds = sessions.flatMap(session => session.runId ? [session.runId] : []);
  const runs = new Map<string, Row>();
  if (runIds.length) {
    const read = await db(scope.admin, "talent_external_operations").select("id,status,request,result")
      .eq("user_id", scope.userId).eq("kind", "browser_run").in("id", runIds);
    for (const run of (read.data ?? []) as Row[]) runs.set(String(run.id), run);
  }
  for (const { row, roleRefs, runId } of sessions) {
    const run = runId ? runs.get(runId) : undefined;
    const session: BrowserSession = {
      id: String(row.id), status: String(row.status ?? ""), updatedAt: String(row.updated_at ?? ""), roleRefs,
      ...(run ? { run: {
        id: String(run.id), status: String(run.status ?? ""),
        mode: typeof run.request?.mode === "string" ? run.request.mode : null,
        page: typeof run.result?.url === "string" ? run.result.url : typeof run.request?.url === "string" ? run.request.url : null,
      } } : {}),
    };
    for (const role of roleRefs) byRole.set(role, [...(byRole.get(role) ?? []), session]);
  }
  return byRole;
}

function browserLine(session: BrowserSession, timeZone: string) {
  const run = session.run;
  return [`- session ${session.id} · ${session.status} · updated ${formatTime(session.updatedAt, timeZone)}`,
    run ? `latest run ${run.id} · ${run.mode ? `${run.mode} · ` : ""}${run.status}${run.page ? ` · ${run.page}` : ""}` : ""].filter(Boolean).join(" · ");
}


async function applications(scope: WorkspaceScope) {
  const [all, browser] = await Promise.all([history(scope), browserSessions(scope).catch(() => new Map<string, BrowserSession[]>())]);
  const items = all.filter(item => isApplication(item) || browser.has(item.roleId));
  if (!items.length) return { items, actors: new Map<string, string>(), browser };
  const detailed = await workspaceDeps(scope).opportunityHistoryByIds(scope.admin, { userId: scope.userId, ids: items.map(item => item.id), locale: scope.locale });
  const byId = new Map(detailed.map(item => [item.id, item]));
  const merged = items.map(item => byId.get(item.id) ?? item);
  const actors = await stageActors(scope, [...new Set(merged.map(item => item.roleId))]);
  const lastChange = (item: Item) => newestFirst([
    ...(item.talentRoleActivities ?? []).map(activity => ({ updatedAt: activity.createdAt })),
    ...(browser.get(item.roleId) ?? []).map(session => ({ updatedAt: session.updatedAt })),
  ])[0]?.updatedAt ?? item.updatedAt ?? item.recommendedAt;
  return {
    items: newestFirst(merged.map(item => ({ item, updatedAt: lastChange(item) }))).map(entry => entry.item),
    actors,
    browser,
    lastChange,
  };
}

export const applicationsAdapter: WorkspaceAdapter = {
  prefix: "records/applications/",
  description: "Each application or introduction, and each opportunity a browser was started for: its stage and who changed it, its browser sessions and their latest run, and the timeline. Newest change first.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "records/applications/") throw notFound(folder);
    const { items, actors, browser, lastChange } = await applications(scope);
    return pageEntries(items.map((item): WorkspaceListing => ({
      path: applicationPath(item, scope.timeZone),
      kind: "file",
      tokens: fileTokens(applicationText(item, actors, scope.timeZone, browser.get(item.roleId))),
      updatedAt: lastChange ? lastChange(item) : item.recommendedAt,
      description: `${item.companyName} · ${item.title} · ${item.savedStage ?? "in progress"}${!isApplication(item) && browser.has(item.roleId) ? " · started in a browser" : ""}`,
    })), cursor);
  },
  async read(scope, path) {
    const { items, actors, browser, lastChange } = await applications(scope);
    const item = findItem(items, path);
    return { path, text: applicationText(item, actors, scope.timeZone, browser.get(item.roleId)), revision: null, updatedAt: lastChange?.(item) ?? null, writable: "none", dated: true };
  },
  async write(_scope, path) { throw refuse(path); },
  async edit(_scope, path) { throw refuse(path); },
  async search(scope, query) {
    const { items, actors, browser, lastChange } = await applications(scope);
    return items.filter(item => !query.companyWorkspaceId || item.roleId === query.companyWorkspaceId || item.companyName === query.companyName)
      .flatMap(item => locateMatches(applicationText(item, actors, scope.timeZone, browser.get(item.roleId)), query.query)
      .map(range => ({ path: applicationPath(item, scope.timeZone), ...range, date: lastChange?.(item) ?? null, dated: true })));
  },
};

// messages/<company>/

async function companyNames(scope: WorkspaceScope, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const { data } = await db(scope.admin, "company_workspace").select("company_workspace_id,company_name").in("company_workspace_id", ids);
  return new Map<string, string>(((data ?? []) as Row[]).map(row => [String(row.company_workspace_id), String(row.company_name ?? "")]));
}

async function agentMessages(scope: WorkspaceScope, args: { workspaceId?: string; offset?: number; limit?: number; messageId?: string }) {
  return workspaceDeps(scope).readAgentContacts({
    talentId: scope.userId,
    conversationId: scope.conversationId ?? "",
    ...args,
  });
}

const CONNECTIONS_PATH = "records/messages/connections.md";
const companyFolder = (id: string, name: string) => `records/messages/${recordName(name || "company", id)}/`;
const messagePath = (folder: string, message: AgentContactRow, timeZone: string) =>
  `${folder}${formatDay(message.created_at, timeZone)}--${id8(message.id)}.md`;
const messageDescription = (message: AgentContactRow) =>
  `${message.direction === "to_company" ? "from the person's agent" : "from the company's agent"} · ${String(message.body ?? "").replace(/\s+/g, " ").slice(0, 80)}`;

async function resolveCompanyFolder(scope: WorkspaceScope, segment: string) {
  const { id } = parseRecordName(segment);
  if (!id) return null;
  const recent = await agentMessages(scope, { limit: 200 });
  const ids = [...new Set(recent.messages.map(message => message.company_workspace_id))].filter(candidate => matchesId(candidate, id));
  if (ids.length === 1) return ids[0];
  if (ids.length > 1) throw new WorkspaceError(`${id} starts more than one company id.`);
  const [low, high] = uuidPrefixRange(id);
  const { data } = await db(scope.admin, "company_workspace").select("company_workspace_id")
    .gte("company_workspace_id", low).lte("company_workspace_id", high).limit(2);
  return (data ?? []).length === 1 ? String(data[0].company_workspace_id) : null;
}

export const messagesAdapter: WorkspaceAdapter = {
  prefix: "records/messages/",
  description: "Messages exchanged with each company's agent, one folder per company, newest first.",
  async list(scope, folder, cursor) {
    const parts = asFolder(folder).split("/").filter(Boolean);
    if (parts.length === 2) {
      const recent = await agentMessages(scope, { limit: 200 });
      const ids = [...new Set(recent.messages.map(message => message.company_workspace_id))];
      const names = await companyNames(scope, ids);
      const entries = ids.flatMap(id => {
        const messages = recent.messages.filter(message => message.company_workspace_id === id);
        const base = companyFolder(id, names.get(id) ?? "");
        return [
          { path: base, kind: "folder" as const, tokens: 0, updatedAt: messages[0]?.created_at ?? null, description: names.get(id) || id, count: messages.length, depth: 1 as const },
          ...messages.map(message => ({
            path: messagePath(base, message, scope.timeZone), kind: "file" as const, tokens: -1,
            updatedAt: message.created_at, description: messageDescription(message), depth: 2 as const,
          })),
        ];
      });
      const connections: WorkspaceListing = { path: CONNECTIONS_PATH, kind: "file", tokens: -1, updatedAt: null, description: "companies and roles connected with this person through Harper, with their latest contacts", depth: 1 };
      return pageEntries([connections, ...entries], cursor);
    }
    if (parts.length === 3) {
      const workspaceId = await resolveCompanyFolder(scope, parts[2]);
      if (!workspaceId) throw notFound(folder);
      const offset = Math.max(0, Number.parseInt(cursor ?? "0", 10) || 0);
      const page = await agentMessages(scope, { workspaceId, offset, limit: LIST_PAGE });
      const base = asFolder(folder);
      const entries = await Promise.all(page.messages.map(async message => ({
        path: messagePath(base, message, scope.timeZone), kind: "file" as const,
        tokens: fileTokens(await formatAgentMessages(scope, [message])), updatedAt: message.created_at, description: messageDescription(message),
      })));
      return { entries, total: offset + entries.length + (page.nextOffset !== null ? 1 : 0), nextCursor: page.nextOffset !== null ? String(page.nextOffset) : null };
    }
    throw notFound(folder);
  },
  async read(scope, path) {
    if (path === CONNECTIONS_PATH) {
      const text = await workspaceDeps(scope).companyConnections(scope.admin, { userId: scope.userId });
      return { path, text: `${text.trim()}\n`, revision: null, updatedAt: null, writable: "none" };
    }
    const parts = path.split("/");
    if (parts.length !== 4) throw notFound(path);
    const workspaceId = await resolveCompanyFolder(scope, parts[2]);
    const { id } = parseRecordName(parts[3]);
    if (!workspaceId || !id) throw notFound(path);
    const page = await agentMessages(scope, { workspaceId, limit: 200 });
    const message = page.messages.find(candidate => matchesId(candidate.id, id));
    if (!message) throw notFound(path);
    return { path, text: `${await formatAgentMessages(scope, [message])}\n`, revision: null, updatedAt: message.created_at, writable: "none", dated: true };
  },
  async write(_scope, path) { throw refuse(path); },
  async edit(_scope, path) { throw refuse(path); },
  async search(scope, query) {
    const recent = await agentMessages(scope, { limit: 200, workspaceId: query.companyWorkspaceId });
    const names = await companyNames(scope, [...new Set(recent.messages.map(message => message.company_workspace_id))]);
    const hits: WorkspaceHit[] = [];
    for (const message of recent.messages) {
      const text = await formatAgentMessages(scope, [message]);
      for (const range of locateMatches(text, query.query))
        hits.push({ path: messagePath(companyFolder(message.company_workspace_id, names.get(message.company_workspace_id) ?? ""), message, scope.timeZone), ...range, date: message.created_at, dated: true });
    }
    return hits;
  },
};

// activity/

type Activity = { kind: "search" | "event" | "question"; id: string; at: string; title: string; text: string };

function searchActivity(row: Row, timeZone: string): Activity {
  const request = row.request ?? {};
  const result = row.result ?? {};
  const { purpose, note, revisitWhen, ...scopeFields } = request.scope ?? {};
  const reason = request.purpose ?? note ?? purpose;
  return {
    kind: "search",
    id: String(row.id),
    at: String(row.created_at),
    title: `${request.source ?? "search"} search`,
    text: [
      `# ${request.source ?? "Search"} search · ${formatTime(row.created_at, timeZone)}`,
      `${row.status} · returned ${result.count ?? "unknown"}`,
      `Checked scope: ${formatPromptText(scopeFields)}`,
      result.coverage ? formatPromptText(result.coverage) : "",
      result.failure ? `Failure: ${result.failure}` : "",
      result.status ? `Source status: ${result.status}` : "",
      result.nextCursor ? `More results existed at that time; next cursor ${result.nextCursor}` : "",
      reason ? `Reason for the search: ${reason}` : "",
      revisitWhen ? `Revisit when: ${revisitWhen}` : "",
      request.sourceMessageId ? `Original message: message:${request.sourceMessageId}` : "",
      `Execution reference: operation:${row.id}`,
    ].filter(Boolean).join("\n") + "\n",
  };
}

function eventActivity(row: Row, timeZone: string): Activity {
  return {
    kind: "event",
    id: String(row.id),
    at: String(row.created_at),
    title: String(row.event_type ?? "activity"),
    text: [
      `# ${row.event_type ?? "Activity"} · ${formatTime(row.created_at, timeZone)}`,
      `${row.source ?? ""}${row.impact_level ? ` · impact ${row.impact_level}` : ""}`,
      String(row.summary ?? ""),
    ].filter(Boolean).join("\n") + "\n",
  };
}

function questionActivity(item: { ref: string; sentAt: string; question: string; roleIds: string[] | null; channel: string }, timeZone: string): Activity {
  return {
    kind: "question",
    id: item.ref,
    at: item.sentAt,
    title: "question sent",
    text: [
      `# Question sent [${item.ref}] · ${formatTime(item.sentAt, timeZone)}`,
      `${item.channel}${item.roleIds?.length ? ` · roles ${item.roleIds.join(", ")}` : ""}`,
      item.question,
      "A question sent is not an answer.",
    ].filter(Boolean).join("\n") + "\n",
  };
}

const activityPath = (activity: Activity, timeZone: string) =>
  `records/activity/${formatDay(activity.at, timeZone)}--${activity.kind}--${activity.kind === "question" ? slugify(activity.id, 24) : id8(activity.id)}.md`;

async function readActivities(scope: WorkspaceScope, count: number, options: { searches?: boolean } = {}) {
  const [searches, events, questions] = await Promise.all([
    options.searches === false ? Promise.resolve([] as Row[]) :
    (scope.admin.rpc as any)("career_search_history_v1", { p_user: scope.userId, p_query: "", p_since: null, p_offset: 0, p_limit: count })
      .then((result: { data: Row[] | null; error: unknown }) => (result.error ? [] : result.data ?? []) as Row[]) as Promise<Row[]>,
    // The reader behind read_talent_activity_events; it leaves out settings the person never sees.
    import("@/lib/talentOnboarding/activityEvents")
      .then(module => module.fetchTalentActivityEvents({ admin: scope.admin, userId: scope.userId, limit: Math.min(count, 50) }))
      .then(rows => rows as unknown as Row[]).catch(() => [] as Row[]),
    readTalentContactHistory({ admin: scope.admin, userId: scope.userId, limit: count }).then(page => page.items).catch(() => []),
  ]);
  const all = [
    ...searches.map((row: Row) => searchActivity(row, scope.timeZone)),
    ...events.map(row => eventActivity(row, scope.timeZone)),
    ...questions.map(item => questionActivity(item, scope.timeZone)),
  ];
  return newestFirst(all.map(activity => ({ activity, updatedAt: activity.at }))).map(entry => entry.activity);
}

export const activityAdapter: WorkspaceAdapter = {
  prefix: "records/activity/",
  description: "Search receipts, activity events (follows, profile and preference changes) and questions sent to the person, newest first.",
  async list(scope, folder, cursor) {
    if (asFolder(folder) !== "records/activity/") throw notFound(folder);
    const offset = Math.max(0, Number.parseInt(cursor ?? "0", 10) || 0);
    const activities = await readActivities(scope, Math.min(offset + LIST_PAGE + 1, 500));
    return pageEntries(activities.map((activity): WorkspaceListing => ({
      path: activityPath(activity, scope.timeZone), kind: "file", tokens: fileTokens(activity.text), updatedAt: activity.at,
      description: activity.text.split("\n")[1] ? `${activity.title} · ${activity.text.split("\n")[1]}` : activity.title,
    })), cursor);
  },
  async read(scope, path) {
    const match = /--(search|event|question)--([^/]+)\.md$/.exec(path);
    if (!match) throw notFound(path);
    const [, kind, key] = match;
    let activity: Activity | null = null;
    if (kind === "search" || kind === "event") {
      const [low, high] = uuidPrefixRange(key);
      const query = kind === "search"
        ? db(scope.admin, "talent_external_operations").select("id,created_at,status,request,result").eq("user_id", scope.userId).eq("kind", "resource_search")
        : db(scope.admin, "talent_activity_events").select("id,source,event_type,summary,impact_level,created_at").eq("talent_id", scope.userId);
      const { data, error } = await query.gte("id", low).lte("id", high).limit(2);
      if (error) throw new Error(error.message);
      if ((data ?? []).length === 1) activity = kind === "search" ? searchActivity(data[0], scope.timeZone) : eventActivity(data[0], scope.timeZone);
    } else {
      const page = await readTalentContactHistory({ admin: scope.admin, userId: scope.userId, refs: [key], limit: 3 }).catch(() => null);
      const item = page?.items.find(entry => slugify(entry.ref, 24) === key || entry.ref === key);
      if (item) activity = questionActivity(item, scope.timeZone);
    }
    if (!activity) throw notFound(path);
    return { path, text: activity.text, revision: null, updatedAt: activity.at, writable: "none", dated: true };
  },
  async write(_scope, path) { throw refuse(path); },
  async edit(_scope, path) { throw refuse(path); },
  async search(scope, query) {
    const activities = await readActivities(scope, 200);
    return activities.flatMap(activity => locateMatches(activity.text, query.query)
      .map(range => ({ path: activityPath(activity, scope.timeZone), ...range, date: activity.at, dated: true })));
  },
};

/** The latest reactions shown in the index: what they liked and turned down steers the next search. */
const RECENT_REACTIONS = 8;
/** Recommendations still without a reaction, newest first: what they were last shown and haven't answered. */
const RECENT_UNANSWERED = 8;
/** Selected Harper-connected roles named in the index; a person rarely has more waiting at once. */
const SELECTED_SHOWN = 8;
/** Applications and introductions named in the index; most people have fewer, so the folder rarely needs a read to know them. */
const LISTED_APPLICATIONS = 20;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** One line per records folder for the starting input. */
export async function recordIndexLines(scope: WorkspaceScope) {
  const lines: string[] = [];
  // Folder headings need dates, reactions and stages, not the cards' detail readers.
  const itemsRead = scope.deps?.opportunityHistory ? history(scope).then(items => items.map(item => ({
    roleId: item.roleId, recommendedAt: item.recommendedAt, feedbackAt: item.feedbackAt, feedback: item.feedback,
    feedbackReason: item.feedbackReason, title: item.title, companyName: item.companyName,
    savedStage: item.savedStage, progressStage: item.internalProgress?.stage ?? null, applied: isApplication(item),
  }))) : executeSql<{ items: Array<Pick<Item, "roleId" | "recommendedAt" | "feedbackAt" | "feedback" | "feedbackReason" | "title" | "companyName" | "savedStage"> & { applied: boolean; progressStage: string | null }> }>(
    scope.admin,
    `${careerOpportunityIndexSql(scope.userId)}
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'roleId', e.role_id, 'recommendedAt', e.created_at, 'feedbackAt', e.feedback_at,
        'feedback', CASE e.feedback WHEN 'like' THEN 'positive' WHEN 'dislike' THEN 'negative' WHEN 'keep' THEN 'keep' END,
        'feedbackReason', r.feedback_reason, 'title', coalesce(c.name, w.company_name), 'companyName', w.company_name,
        'savedStage', e.saved_stage, 'progressStage', e.progress_stage,
        'applied', coalesce(e.saved_stage IN ('applied','connected','offer','closed'), false)
          OR coalesce(e.source_type='internal' AND e.opportunity_type<>'intro_request' AND e.feedback='like', false)
      ) ORDER BY e.created_at DESC,e.id), '[]') AS items
      FROM effective e JOIN public.talent_opportunity_recommendation r ON r.id=e.id
      LEFT JOIN public.company_roles c ON c.role_id=r.role_id
      JOIN public.company_workspace w ON w.company_workspace_id=coalesce(c.company_workspace_id,r.company_workspace_id)`, 1,
  ).then(rows => rows[0]?.items ?? []);
  const [items, selected, browser, messages, activity] = await Promise.all([
    itemsRead.catch(() => null),
    readPendingInternalProposals({ admin: scope.admin, userId: scope.userId, limit: SELECTED_SHOWN }).catch(() => null),
    browserSessions(scope).catch(() => new Map<string, BrowserSession[]>()),
    agentMessages(scope, { limit: 1 }).catch(() => null),
    readActivities(scope, 1, { searches: false }).catch(() => null),
  ]);
  if (items) {
    const reacted = items.filter(item => item.feedback)
      .sort((a, b) => String(b.feedbackAt ?? b.recommendedAt).localeCompare(String(a.feedbackAt ?? a.recommendedAt)));
    // Searches already leave these out, and their latest reactions are listed here, so finding new
    // options needs no read of this folder first.
    lines.push(`records/recommendations/ · ${plural(items.length, "recommendation")}${items[0] ? `, latest ${formatDay(items[0].recommendedAt, scope.timeZone)}` : ""} · ${reacted.length} with a reaction${items.length ? " · opportunity searches leave these out" : ""}`);
    const name = (item: { companyName?: string | null; title?: string | null }) => [item.companyName, item.title].filter(Boolean).join(" · ");
    for (const item of reacted.slice(0, RECENT_REACTIONS)) {
      lines.push(`  ${name(item)}: ${item.feedback}${item.feedbackAt ? ` ${formatDay(item.feedbackAt, scope.timeZone)}` : ""}${item.feedbackReason ? ` — ${clip(item.feedbackReason, 160)}` : ""}`);
    }
    if (reacted.length > RECENT_REACTIONS) lines.push(`  ${reacted.length - RECENT_REACTIONS} earlier reactions in the folder`);
    const unanswered = items.filter(item => !item.feedback && !item.applied && item.savedStage !== "hidden");
    for (const item of unanswered.slice(0, RECENT_UNANSWERED)) {
      lines.push(`  ${name(item)}: no reaction yet, recommended ${formatDay(item.recommendedAt, scope.timeZone)}`);
    }
    if (unanswered.length > RECENT_UNANSWERED) lines.push(`  ${unanswered.length - RECENT_UNANSWERED} earlier recommendations without a reaction in the folder`);
    // Chosen for them on the company side and not yet recommended: with those already recommended, all the
    // Harper-connected roles Harper can offer them. They are in no folder until recommended.
    lines.push(!selected ? "  Harper-connected roles selected for them but not yet shown could not be read; whether there are any is unknown."
      : !selected.proposals.length ? "  Harper-connected roles selected for them but not yet shown: none."
      : [`  Harper-connected roles selected for them but not yet shown: ${selected.total ?? selected.proposals.length}${selected.nextOffset !== null ? `, the ${selected.proposals.length} latest` : ""} (get_role_context reads one):`,
        ...selected.proposals.map(p => `  - ${p.company} · ${p.title}; role ${p.roleId}; selected ${p.selectedAt}`)].join("\n"));
    const applied = items.filter(item => item.applied);
    // Not a stage: the server only knows a browser was started for these and nothing was submitted through it yet.
    const started = items.filter(item => !item.applied && browser.has(item.roleId));
    lines.push(`records/applications/ · ${plural(applied.length, "application or introduction", "applications or introductions")}${applied.length && applied.length <= LISTED_APPLICATIONS ? ", all listed" : ""}${started.length ? ` · ${started.length} more started in a browser` : ""}`);
    for (const item of applied.slice(0, LISTED_APPLICATIONS)) lines.push(`  ${name(item)}: ${item.savedStage ?? "in progress"}${item.progressStage ? ` · Harper-connected stage ${item.progressStage}` : ""}`);
    if (applied.length > LISTED_APPLICATIONS) lines.push(`  ${applied.length - LISTED_APPLICATIONS} earlier ones in the folder`);
    for (const item of started) lines.push(`  ${name(item)}: started in a browser, nothing submitted yet`);
  } else {
    lines.push("records/recommendations/ and records/applications/ could not be read for this input.");
  }
  if (messages) {
    const latest = messages.messages[0];
    const name = latest ? (await companyNames(scope, [latest.company_workspace_id])).get(latest.company_workspace_id) : null;
    lines.push(latest ? `records/messages/ · latest ${formatTime(latest.created_at, scope.timeZone)} with ${name || latest.company_workspace_id}` : "records/messages/ · no messages with companies");
  }
  // Harper's own search and read receipts land here on every tool call, so the line names the person's
  // latest event or question instead; otherwise it would change mid-reply and between replies.
  if (activity) lines.push(activity[0]
    ? `records/activity/ · search receipts, events and questions · latest event or question ${formatTime(activity[0].at, scope.timeZone)}: ${activity[0].title}`
    : "records/activity/ · search receipts, events and questions · no events or questions yet");
  return lines;
}

