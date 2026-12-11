/** What the Stop button did: it ended Harper's reply to this one request, nothing else. */
export const CAREER_TURN_STOP_FACT = "[The person pressed Stop while Harper was answering this request, which ended that reply.]";

export function isCareerTurnStopped(payload: unknown): boolean {
  return !!payload && typeof payload === "object" &&
    (payload as Record<string, unknown>).careerTurnStopped === true;
}

/** The reply to this request ended after repeated execution failures. */
export const CAREER_TURN_FAILED_FACT = "[Harper could not produce a reply to this request: execution failed repeatedly and was stopped. The person may send it again.]";

export function isCareerTurnFailed(payload: unknown): boolean {
  return !!payload && typeof payload === "object" &&
    (payload as Record<string, unknown>).careerTurnFailed === true;
}

/**
 * What a reply had already done when it ended unfinished (Stop, or repeated failure), kept on the
 * request it answered by keep_career_unfinished_work (migration 20261126230000). Without it the next
 * reply saw only the Stop fact and searched and saved the same things again.
 */
type UnfinishedTool = {
  name?: string; successful?: boolean; status?: string;
  research?: { text?: string };
  execution?: { input?: string; output?: string };
};
type UnfinishedWork = { reason?: string; toolResults?: UnfinishedTool[] };

function unfinishedWork(payload: unknown): UnfinishedWork[] {
  const list = payload && typeof payload === "object" ? (payload as Record<string, unknown>).careerUnfinishedWork : null;
  return Array.isArray(list) ? list.filter((item): item is UnfinishedWork => Boolean(item) && typeof item === "object") : [];
}

const firstLine = (text: string | undefined) => (text ?? "").split("\n").find(line => line.trim())?.trim() ?? "";

/** One line per tool call: the query or page for web research, else the tool, its outcome and the gist of its input. */
function toolLine(tool: UnfinishedTool) {
  const research = tool.research?.text;
  if (research) {
    const outcome = research.split("\n").find(line => /^(Results returned|Search failed|Read succeeded|Read failed)/.test(line));
    return `- ${firstLine(research)}${outcome ? ` (${outcome.replace(/\.$/, "")})` : ""}`;
  }
  const outcome = tool.successful === false ? "did not succeed" : tool.status;
  // The gist is an index entry into the full record, kept short so later replies don't carry the input again.
  const gist = firstLine(tool.execution?.input);
  // A search's options are also kept, shorter and with where each stands now, in its goal's candidates.md.
  const kept = tool.name === "search_opportunities" && tool.successful !== false ? "; its options are in that goal's candidates.md" : "";
  return `- ${tool.name ?? "tool"}${outcome ? ` (${outcome})` : ""}${gist ? `: ${gist.length > 160 ? `${gist.slice(0, 159)}…` : gist}` : ""}${kept}`;
}

function toolDetail(tool: UnfinishedTool) {
  if (tool.research?.text) return tool.research.text;
  return [`${tool.name ?? "tool"}${tool.successful === false ? " (did not succeed)" : ""}`,
    tool.execution?.input ? `Input:\n${tool.execution.input}` : "",
    tool.execution?.output ? `Observed result:\n${tool.execution.output}` : ""].filter(Boolean).join("\n");
}

/**
 * The work of an unfinished reply to this request. "summary" is for the conversation history: one line per
 * call and where the full results are. "full" is for the day's conversation record, which holds them whole.
 */
export function formatCareerUnfinishedWork(payload: unknown, detail: "summary" | "full" = "summary"): string {
  const tools = unfinishedWork(payload).flatMap(work => work.toolResults ?? []);
  if (!tools.length) return "";
  const heading = `[Before your reply to this request ended, it had already run these tools. Their effects stand and their results are still good; build on them instead of repeating them.${detail === "summary" ? " The full results are kept with this request in the day's conversation record (records/conversation/)." : ""}]`;
  return [heading, ...(detail === "summary" ? tools.map(toolLine) : tools.map(toolDetail))].join(detail === "summary" ? "\n" : "\n\n");
}
