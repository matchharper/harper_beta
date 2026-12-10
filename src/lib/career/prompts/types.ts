import type { CareerBlockPlacement } from "./promptCaching";
import type { PreparedForPosting } from "@/lib/officialJobs/preparedRoles";

export type CareerPromptProfile = {
  current_location?: string | null;
  resume_file_name?: string | null;
  resume_links?: string[] | null;
  resume_text?: string | null;
  location?: string | null;
};

export type CareerPromptPreferences = {
  /** Work arrangements chosen at sign-up or in settings (full_time, fractional, advisor). */
  engagementTypes?: string[] | null;
  getExternalRecommendation?: boolean | null;
  periodicIntervalDays?: number | null;
  preferredLocale?: string | null;
  profileVisibility?: string | null;
  recommendationBatchSize?: number | null;
  talentSettingStatus?: string | null;
};

export type CareerPromptOpportunityStatus = {
  activeRunCreatedAt?: string | null;
  activeRunStatus?: string | null;
  isInitialSearchRunning?: boolean;
  onboardingCompletedAt?: string | null;
};

export type CareerPostOnboardingContext = {
  entryOpportunity?: {
    companyName: string | null;
    roleTitle: string | null;
    verifiedActiveRoleId: string | null;
    /** Whether the posting is linked to a Harper internal Role. Undefined when the posting row is unavailable. */
    hasLinkedRole?: boolean;
    /**
     * The linked Role takes no new candidates: the company paused hiring, or it closed or expired (verifiedActiveRoleId
     * stays null). Undefined when the Role is open, or could not be read.
     */
    linkedRoleState?: "paused" | "closed";
    /** The /jobs posting they came from is no longer published. Undefined when the posting row is unavailable. */
    postingClosed?: boolean;
    postingPath?: string;
    postingDetails?: string;
    postingUpdatedAt?: string | null;
    /**
     * Entered from the job page's sign-up card (the one screen): its entry record, which says what the candidate did
     * there and what Harper saved to their opportunities. Since 12/10 nothing is sent from the card.
     */
    oneScreenRecord?: string;
    /**
     * For a posting with no open Harper Role behind it (none, or one paused or closed): the Harper-connected Roles close
     * to it and public postings like it, prepared once a day and still open (officialJobs/preparedRoles.ts).
     */
    preparedForPosting?: PreparedForPosting;
  } | null;
};

export type CareerPromptActivityPage = {
  items: CareerPromptActivitySummary[];
  activityCoverage: string;
  contactCoverage: string;
};

export type CareerPromptActivitySummary = {
  created_at: string;
  summary: string;
};

export type CareerTranscriptEntry = {
  role: "user" | "assistant";
  text: string;
};

export const CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER = {
  AllRecommendedOpportunitiesCleared: "all_recommended_opportunities_cleared",
  DelayedExternalFeedback: "delayed_external_feedback",
  ImmediateInternalFeedback: "immediate_internal_feedback",
} as const;

export type CareerOpportunityFeedbackFollowUpTrigger =
  (typeof CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER)[keyof typeof CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER];

export const CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER_VALUES =
  Object.values(CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER);

export function isCareerOpportunityFeedbackFollowUpTrigger(
  value: unknown
): value is CareerOpportunityFeedbackFollowUpTrigger {
  return (
    typeof value === "string" &&
    CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER_VALUES.includes(
      value as CareerOpportunityFeedbackFollowUpTrigger
    )
  );
}

export type CareerRealtimeRecentMessage = {
  content: string;
  createdAt?: string | null;
  role: string;
};

export type CareerPromptBlock = {
  cacheable?: boolean;
  key: string;
  /** Follows the conversation; see CAREER_AFTER_CONVERSATION and CAREER_TURN_START. */
  placement?: CareerBlockPlacement;
  text: string;
};

export type CareerPromptChannel = "chat" | "voice";
export type GmailCapability =
  | "available"
  | "connected_but_unavailable_this_turn"
  | "not_connected";
export type CareerConversationPromptMode =
  | "default"
  | "simulation"
  | "career_coaching"
  | "match_quality"
  | "career_check_in"
  | "internal_opportunity_call"
  | "mock_interview";
export type CareerToolPolicyChannel = CareerPromptChannel;

export type CareerPromptPlan = {
  enabledToolNames: string[];
  isOnboardingActive: boolean;
  promptBlocks: CareerPromptBlock[];
  toolPolicy: string;
};

export type OnboardingChecklistCoverage = Record<string, "covered">;
