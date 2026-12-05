import type { CareerTextTurnAdapter } from "../chatTurn";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { workRpc, type WorkScope } from "./store";
import { isHarperRuntime } from "../harper/runtimeSwitch";

/** Browser sessions of this work that the person is operating now. */
async function readHandedOverBrowsers(scope: WorkScope, workId: string): Promise<string[]> {
  const { data, error } = await (scope.admin.from as any)("talent_external_operations").select("id")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "browser_session")
    .eq("request->>work_id", workId).eq("status", "human");
  if (error) throw error;
  return ((data ?? []) as { id: string }[]).map(row => row.id);
}

/** Delegates return private results; only the originating conversation addresses the user. */
export function createDelegatedTurnAdapter(
  scope: WorkScope, invocationId: string, source: TalentMessageRow, flush: () => Promise<unknown>, claim: () => string | undefined,
  work?: { id: string; revision: number },
): CareerTextTurnAdapter {
  return {
    sourceMessage: source,
    artifactsVisible: true,
    adaptPromptBlocks: blocks => blocks,
    // The legacy list drops its contact tools. Harper's fixed list keeps `message`, which refuses in a
    // delegated run (harper/tools/registry.ts), so the list and its cache stay the same for every step.
    adaptTools: selection => ({ ...selection,
      tools: selection.tools.filter(tool => !["contact_user", "suggest_form"].includes(tool.function.name)),
      toolNames: selection.toolNames.filter(name => !["contact_user", "suggest_form"].includes(name)),
    }),
    executeTool: ({ executeDefault }) => executeDefault(),
    async persistAssistant(output) {
      await flush();
      const { error } = await (scope.admin.rpc as any)("save_career_delegated_output", {
        p_user_id: scope.userId, p_conversation_id: scope.conversationId,
        p_invocation_id: invocationId, p_claim_id: claim(), p_output: { content: output.content, agentTurn: output.agentTurn },
      });
      if (error) throw error;
      // Harper runtime: a delegated run reports by finishing; its final text is the outcome the
      // conversation that delegated it reads. A work changed since this run started stays open
      // (its next invocation is already queued), so a revision conflict is not an error here.
      // A browser it left with the person (to sign in, say) comes back to this work when they press Done
      // (return_career_browser_control), so the work waits for it instead: finished, it refused that return and
      // nothing went on (#155, 2026-12-04~05). The report reaches the conversation either way (delegated_result).
      if (work && isHarperRuntime()) {
        const handedOver = await readHandedOverBrowsers(scope, work.id).catch(error => {
          console.warn("[career-work] Browsers left with the person unread", { workId: work.id, error: String(error) });
          return [];
        });
        await workRpc(scope, handedOver.length ? "wait" : "finish", {
          work_id: work.id, expected_revision: work.revision, caller_work_id: work.id,
          note: output.content.slice(0, 20_000), refs: [],
          ...(handedOver.length ? { waiting_on: { kind: "browser_control", operation_ids: handedOver } } : {}),
        }).catch(finishError => console.warn("[career-work] Delegated work left open", { workId: work.id, error: String(finishError) }));
      }
      // Adapter receipts are internal to the turn. No assistant chat row is inserted.
      return { ...source, role: "assistant", content: output.content,
        payload: { agentTurn: output.agentTurn } } as TalentMessageRow;
    },
  };
}
