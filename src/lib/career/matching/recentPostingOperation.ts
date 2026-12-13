/**
 * The operation of the search that opens a periodic run starts with this (background/recentPostings.ts). The run's
 * input says what that search found, so it is not one of the searches the lines about the latest, last completed
 * and unfinished search read (reengagementOpportunities.ts), nor one of the search history's
 * (workspace/candidates.ts).
 */
export const RECENT_POSTING_OPERATION = "periodic-recent:";
