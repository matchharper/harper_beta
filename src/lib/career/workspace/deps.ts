/**
 * The existing readers and executors behind the workspace. Each is imported when first used:
 * several of them create API clients when their module loads.
 */
import type { TalentToolExecutionContext } from "@/lib/talentOnboarding/tools";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { AgentContactRow, WorkspaceDeps, WorkspaceScope } from "./types";

async function registryTool(name: string) {
  const { getEnabledTalentTools } = await import("@/lib/talentOnboarding/tools");
  const tool = getEnabledTalentTools("chat").find(entry => entry.name === name);
  if (!tool?.execute) throw new Error(`The ${name} executor is unavailable.`);
  return tool.execute;
}

const defaults: WorkspaceDeps = {
  now: () => new Date(),
  async writeTalentContext(input, context) {
    return (await registryTool("write_talent_context"))(input, context);
  },
  async manageContentSuggestions(input, context) {
    const { CAREER_CONTENT_SUGGESTION_TOOLS } = await import("@/lib/career/contentSuggestionsTool");
    return CAREER_CONTENT_SUGGESTION_TOOLS.manage_content_suggestions.execute!(input, context);
  },
  async manageActionItems(input, context) {
    const { CAREER_ACTION_ITEM_TOOLS } = await import("@/lib/career/actionItemsTool");
    return CAREER_ACTION_ITEM_TOOLS.manage_action_items.execute!(input, context);
  },
  async upsertTalentSchedules(input, context) {
    const { TALENT_MEETING_TOOLS } = await import("@/lib/career/meetings/tools");
    return TALENT_MEETING_TOOLS.upsert_talent_schedules.execute!(input, context);
  },
  async renderCompanyCards(admin, ids, options) {
    const { renderCompanyCards } = await import("@/lib/career/companies/card");
    return renderCompanyCards(admin, ids, options);
  },
  async poolOptionDetails(admin, args) {
    const { formatPoolOptions } = await import("@/lib/career/matching/candidatePool");
    const options = args.options.flatMap(option => option.ref ? [option.ref] : []);
    // A company's facts follow its first option; its later options point back to it.
    const lines = await formatPoolOptions(admin, {
      userId: args.userId, locale: args.locale, companyOnce: true,
      options: options.map(ref => ({ key: { roleId: ref.roleId, companyWorkspaceId: ref.companyWorkspaceId }, number: ref.number, score: ref.score, angles: ref.angles })),
    });
    // The search line's first line names the option, which the reader's own line already does.
    const details = new Map(options.map((ref, index) => [ref, lines[index].split("\n").slice(1).map(line => line.trim()).filter(Boolean)]));
    return args.options.map(option => option.ref ? details.get(option.ref) ?? [] : []);
  },
  async embed(text) {
    const [{ client }, { TALENT_CONTEXT_EMBEDDING_MODEL, normalizeTalentContextEmbeddingInput }] = await Promise.all([
      import("@/lib/llm/llm"),
      import("@/lib/talentOnboarding/talentContexts"),
    ]);
    const input = normalizeTalentContextEmbeddingInput(text);
    if (!input) return null;
    const response = await client.embeddings.create({ input: [input], model: TALENT_CONTEXT_EMBEDDING_MODEL });
    return response.data[0]?.embedding ?? null;
  },
  async gmailSearch(args) {
    const { executeConnectedGmailSearch } = await import("@/lib/integrations/gmail");
    return executeConnectedGmailSearch(args);
  },
  async recordMailReceipt(input, result, context) {
    const { recordSearchExecution } = await import("@/lib/career/resources/searchHistory");
    await recordSearchExecution("search_connected_gmail", input, context, { result });
  },
  async readCalendar(input, context) {
    const { executeReadCalendar } = await import("@/lib/career/calendar/tools");
    return executeReadCalendar(input, context);
  },
  async readAgentContacts(args) {
    const { readAgentContacts } = await import("@/lib/agentContacts/store");
    const page = await readAgentContacts({
      source: { kind: "career", talentId: args.talentId, conversationId: args.conversationId },
      workspaceId: args.workspaceId,
      messageId: args.messageId,
      newestFirst: true,
      offset: args.offset,
      limit: args.limit,
    });
    return { messages: page.messages as unknown as AgentContactRow[], nextOffset: page.nextOffset };
  },
  formatAgentContacts: () => {
    throw new Error("formatAgentContacts is loaded with the agent contact reader.");
  },
  async companyConnections(admin, args) {
    const { fetchRelayableCompanyTalentConnections, formatRelayableCompanyTalentConnections } = await import("@/lib/companyTalentRequests/server");
    const connections = await fetchRelayableCompanyTalentConnections({ admin: admin as never, talentId: args.userId, limit: 30 });
    return formatRelayableCompanyTalentConnections(connections);
  },
  async explorationSummary(admin, args) {
    const { readExplorationSummary } = await import("@/lib/career/notes/exploration");
    return readExplorationSummary(admin, args);
  },
  async opportunityHistory(admin, args) {
    const { fetchTalentOpportunityHistory } = await import("@/lib/talentOpportunity");
    return fetchTalentOpportunityHistory({ admin: admin as never, userId: args.userId, locale: args.locale ?? null });
  },
  async opportunityHistoryByIds(admin, args) {
    const { fetchTalentOpportunityHistoryByIds } = await import("@/lib/talentOpportunity");
    return fetchTalentOpportunityHistoryByIds({ admin: admin as never, userId: args.userId, ids: args.ids, includeActivityTimeline: true, locale: args.locale ?? null });
  },
  async poolOptions(admin, args) {
    const { readCandidatePool } = await import("./candidates");
    return readCandidatePool(admin, args);
  },
  async searchHistory(admin, args) {
    const { readSearchHistory } = await import("./candidates");
    return readSearchHistory(admin, args);
  },
  async poolSearch(admin, args) {
    const { searchCandidatePools } = await import("./candidates");
    return searchCandidatePools(admin, args);
  },
  async poolCounts(admin, args) {
    const { readPoolCounts } = await import("./candidates");
    return readPoolCounts(admin, args);
  },
};

/** The agent message formatter lives beside the reader; load it the same way. */
async function formatAgentContactsDefault(rows: AgentContactRow[]) {
  const { formatAgentContacts } = await import("@/lib/agentContacts/contracts");
  return formatAgentContacts(rows as never, null);
}

export function workspaceDeps(scope: Pick<WorkspaceScope, "deps">): WorkspaceDeps {
  return { ...defaults, ...(scope.deps ?? {}) } as WorkspaceDeps;
}

export async function formatAgentMessages(scope: Pick<WorkspaceScope, "deps">, rows: AgentContactRow[]) {
  return scope.deps?.formatAgentContacts ? scope.deps.formatAgentContacts(rows) : formatAgentContactsDefault(rows);
}

/**
 * The executor context of a workspace write: the reply's tool context, or the scope's owner.
 * The call id keys the executors' idempotency, so a retried call is not applied twice.
 */
export function executorContext(scope: WorkspaceScope, toolContext?: TalentToolExecutionContext, callId?: string): TalentToolExecutionContext {
  return {
    ...(toolContext ?? {}),
    admin: toolContext?.admin ?? scope.admin,
    userId: toolContext?.userId ?? scope.userId,
    conversationId: toolContext?.conversationId ?? scope.conversationId,
    toolCallId: toolContext?.toolCallId ?? callId ?? null,
  };
}

export const db = (admin: TalentAdminClient, table: string) => admin.from(table as never) as any;
