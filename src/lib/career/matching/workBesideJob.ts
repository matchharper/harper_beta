/**
 * What the scorer is told when a search asks only for contract, part-time or internship postings. Its questions are
 * about moving to a new job, so work taken on beside a job would score as a step down for nearly everyone. One text
 * for all such searches: a person's posting is then scored once, whichever of their categories finds it.
 */
import "@/lib/llm/registerMarkdownText";
import WORK_BESIDE_A_JOB_MARKDOWN from "../prompts/connections/work-beside-a-job.md";

/** Whether a retrieval plan leaves full-time postings out. */
export const besideJob = (plan: { includeFulltime?: boolean } | null | undefined) => plan?.includeFulltime === false;

/** The scope the scorer reads: the search's own, under what the kind of work changes. */
export const scoringScope = (plan: { includeFulltime?: boolean } | null | undefined, scope: string | null) =>
  besideJob(plan) ? [WORK_BESIDE_A_JOB_MARKDOWN.trim(), scope?.trim()].filter(Boolean).join("\n\n") : scope;
