/** Test doubles for the fixed Harper tools: a table-backed admin client, a recording executor and a tool context. */
import { OffloadStore } from "@/lib/career/workspace/offloads";
import type { HarperChannel } from "@/lib/career/harper/types";
import type { HarperToolContext } from "./registry";
import { setHarperToolDeps } from "./shared";

type Row = Record<string, any>;

/** Enough of the Supabase query builder for the lookups the wrappers make. */
export function fakeAdmin(tables: Record<string, Row[]>) {
  const rpcCalls: Array<{ name: string; args: Row }> = [];
  return {
    rpcCalls,
    /** SQL functions are recorded; a note write answers with the note it changed. */
    rpc(name: string, args: Row) {
      rpcCalls.push({ name, args });
      // Every role in these tables is one the person may read.
      if (name === "career_resource_direct_available_v1") return Promise.resolve({ data: true, error: null });
      // A captured public source answers with its page and version.
      if (name === "career_capture_public_source_v1") return Promise.resolve({ data: { documentId: 501, observationId: `observation:${args.p_url}` }, error: null });
      return Promise.resolve({ data: { id: args.p_note ?? "note", kind: args.p_kind ?? "think", title: args.p_title ?? "", content: "", revision: 2,
        matching_id: args.p_matching ?? null, company_workspace_id: null, created_at: "2026-11-25T00:00:00Z", updated_at: "2026-11-25T00:00:00Z" }, error: null });
    },
    from(name: string) {
      let rows = [...(tables[name] ?? [])];
      const builder: any = {
        select: () => builder,
        eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return builder; },
        in: (column: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[column])); return builder; },
        is: (column: string, value: unknown) => { rows = rows.filter(row => (row[column] ?? null) === value); return builder; },
        gte: (column: string, value: string) => { rows = rows.filter(row => String(row[column]) >= value); return builder; },
        lte: (column: string, value: string) => { rows = rows.filter(row => String(row[column]) <= value); return builder; },
        // Postgres ilike: % is any run of characters, _ one character.
        ilike: (column: string, value: string) => {
          const pattern = new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`, "i");
          rows = rows.filter(row => pattern.test(String(row[column] ?? "")));
          return builder;
        },
        order: () => builder,
        limit: (count: number) => { rows = rows.slice(0, count); return builder; },
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        single: () => Promise.resolve(rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: "not found" } }),
        then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(resolve, reject),
      };
      return builder;
    },
  };
}

export type LegacyCall = { name: string; input: Record<string, any> };

/** Records every call into today's executors; a response function per tool name shapes its result. */
type CompanyResolution = { ids: string[]; registered: string[]; notes: string[] };

export function recordLegacyCalls(responses: Record<string, (input: Record<string, any>) => unknown> = {}, options: {
  testAccount?: boolean;
  /** Whether the test account's submission targets an allowlisted test-only Role; by default it does not. */
  testRoleSubmission?: (input: { roleRefs?: unknown; url?: unknown }) => boolean;
  /** Names, sites and LinkedIn pages → companies; by default no company is known. */
  resolveCompanies?: (refs: string[]) => CompanyResolution;
} = {}) {
  const calls: LegacyCall[] = [];
  const cadence: number[] = [];
  setHarperToolDeps({
    runLegacy: async (name, input) => {
      calls.push({ name, input: input as Record<string, any> });
      return responses[name]?.(input as Record<string, any>) ?? { ok: true, modelOutput: `${name} done` };
    },
    isTestAccount: async () => options.testAccount === true,
    testAccountMaySubmit: async (_userId, input) => options.testRoleSubmission?.(input) ?? false,
    resolveCompanies: async (_context, refs) => options.resolveCompanies?.(refs)
      ?? { ids: [], registered: [], notes: refs.map(ref => `${ref}: not in Harper's company directory; name its official website or LinkedIn page to add it`) },
    saveCadence: async (context, days) => { cadence.push(days); return { settingDays: Math.min(7, Math.round(days)), settingKept: !(Number(context.userMessageId) > 0), schedule: `Schedule run; every ${days} days` }; },
  });
  return { calls, cadence };
}

export const USER = "11111111-1111-4111-8111-111111111111";

export function toolContext(args: { tables?: Record<string, Row[]>; channel?: HarperChannel; delegated?: boolean; background?: boolean; researchMatchingId?: string } = {}) {
  return {
    admin: fakeAdmin(args.tables ?? {}),
    userId: USER,
    conversationId: "22222222-2222-4222-8222-222222222222",
    userMessageId: 41,
    toolCallId: "call_1",
    researchMatchingId: args.researchMatchingId,
    ...(args.background ? { backgroundInvocation: { runId: "33333333-3333-4333-8333-333333333333", trigger: "career_schedule_due", sourceMessageCursor: 0 } } : {}),
    harperChannel: args.channel ?? (args.background ? "background" : "web_chat"),
    delegated: args.delegated ?? false,
    offloads: new OffloadStore("reply_1"),
    // The pages and mail a run read; facts written afterwards carry these sources.
    workspace: { externalReads: [] as unknown[], markExternalRead(source: unknown) { this.externalReads.push(source); } },
  } as unknown as HarperToolContext;
}
