// Facts about a recommendation for Harper's inputs. Kept apart from talentOpportunity.ts, which pulls in
// server modules, so every reader (records, periodic input, role context, events) can share one wording.
import type {
  TalentInternalRecommendationProgressCode,
  TalentOpportunityFeedback,
  TalentOpportunityHistoryItem,
} from "@/lib/talentOpportunity";

/** The stored reaction (like/dislike/keep) in the words every Harper input uses. */
export function normalizeFeedback(value: unknown): TalentOpportunityFeedback | null {
  if (value === "like") return "positive";
  if (value === "dislike") return "negative";
  if (value === "keep") return "keep";
  return null;
}

export function formatWithheldClosureNoticeFact(
  item: Pick<TalentOpportunityHistoryItem, "internalProgress" | "savedStage">
) {
  if (
    item.internalProgress?.code !== "closed_by_company" ||
    item.internalProgress.candidateNotice !== "withheld"
  ) {
    return null;
  }
  const screen =
    item.savedStage === "closed"
      ? "shows this opportunity as ended"
      : `shows this opportunity's saved stage as ${item.savedStage ?? "none"}, not as ended`;
  return `Company's choice: no separate closing notice from Harper to the candidate. The candidate's Career screen ${screen}.`;
}

/** What happened to a Harper-connected introduction, as facts for Harper. `message` is the person's
 * Career screen copy, written to them; Harper's inputs carry this instead. */
const INTERNAL_PROGRESS_FACTS: Record<TalentInternalRecommendationProgressCode, string> = {
  not_shared_with_company: "they accepted the introduction, and nothing has been sent to the company yet",
  waiting_to_share: "their introduction went to the company less than a week ago",
  agent_request_received: "Harper asked the company's agent to introduce them; the company has not decided",
  company_presentation_saved: "the company's agent put them on the company's candidate list; the company has not decided",
  awaiting_company_response: "their introduction went to the company, which has not replied",
  company_acknowledged_awaiting_response: "the company has seen them and has not decided",
  company_next_process: "the company moved them to its next step",
  closed_by_company: "the company ended this process",
  no_company_response_closed: "the company never replied in three weeks, so the process counts as ended",
  moved_to_another_role: "the company moved them to another of its roles",
  rejected_by_talent: "recorded as declined by them",
  stopped_by_candidate: "stopped at their request",
};

export function describeInternalProgress(
  item: Pick<TalentOpportunityHistoryItem, "internalProgress" | "savedStage" | "status">,
  formatDate: (value: string) => string = (value) => value
) {
  const progress = item.internalProgress;
  if (!progress) return null;
  const ended = progress.code === "closed_by_company" && ["ended", "deleted"].includes(item.status.trim().toLowerCase());
  const fact = ended ? "the company closed this role" : INTERNAL_PROGRESS_FACTS[progress.code];
  const stage = progress.code === "company_next_process" && progress.stageTag ? ` (${progress.stageTag})` : "";
  const since = progress.stageChangedAt ? `, since ${formatDate(progress.stageChangedAt)}` : "";
  return [`${fact[0].toUpperCase()}${fact.slice(1)}${stage}${since}.`, formatWithheldClosureNoticeFact(item)].filter(Boolean).join(" ");
}
