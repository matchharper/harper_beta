/** The message with someone's first recommendations, following Harper's first message after signup in chat (runStart.ts). */
export const CAREER_FIRST_RECOMMENDATIONS_TRIGGER = "career_first_recommendations";

export type CareerBackgroundInvocation = {
  runId: string;
  trigger?: string;
  scheduledWork?: boolean;
  /** Harper's default periodic run (scheduledModel.ts isCareerPeriodicRun); its searches score only their likeliest postings. */
  periodic?: boolean;
  /** Scheduled work that continues opportunity discovery (scheduledModel.ts). */
  discovery?: boolean;
  matchingIds?: string[];
  researchMatchingId?: string;
  replyChannel?: "chat";
  gmailConnectionGeneration?: string;
  sourceMessageCursor: number;
  meetingScheduleVersions?: Record<string, number>;
  /** Set when this run already sent the person a message (Harper `message`); its final text is then only the conclusion. */
  messageSent?: boolean;
};
export type CareerBackgroundRun = {
  id: string; talent_id: string; conversation_id: string | null; status: string;
  trigger: string; trigger_payload: Record<string, any>; coverage?: Record<string, any>;
  created_at: string; completed_at?: string | null;
};
