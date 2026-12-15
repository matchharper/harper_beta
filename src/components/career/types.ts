import type { CareerTurnEvent } from "@/lib/career/turnDisplay";
import type { CareerTurnPlanItem } from "@/lib/career/turnPlan";
import type { EstimatedAnnualSalary } from "@/lib/career/estimatedSalary";
import type { ApplicationQuestionHistory } from "@/lib/career/simulation/questionHistory";
import type { ApplicationDraft } from "@/lib/career/simulation/preparation";
import type {ApplicationStartOffer} from "@/lib/career/simulation/startOffer";
import type { SimulationSession, SimulationCardRef } from "@/lib/career/simulation/session";
import type { ApplicationSimulation } from "@/lib/career/simulation/types";
import type { MockInterviewOffer } from "@/lib/career/mockInterviewOffers";
import { OpportunityType } from "@/lib/opportunityType";
import type {
  OpportunityDiscoveryAgentVariant,
  SerializedOpportunityRun,
} from "@/lib/opportunityDiscovery/types";
import type { OpportunityRunMarkerRelation } from "@/lib/opportunityDiscovery/messageMarker";
import type { CareerConversationStarterId } from "@/lib/career/prompts/conversationStarters";
import type { CareerMessageAttachment } from "@/lib/career/messageAttachments";
import type { CareerOpportunityMention } from "@/lib/career/opportunityMentionText";
import type { CareerCoachingActivity } from "@/lib/career/careerCoachingActivitySchema";
import type { CareerMessageReplyTo } from "@/lib/career/chatMessageContext";
export {
  CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER,
  CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER_VALUES,
  isCareerOpportunityFeedbackFollowUpTrigger,
} from "@/lib/career/prompts/types";
export type { CareerOpportunityFeedbackFollowUpTrigger } from "@/lib/career/prompts/types";

export { OpportunityType as CareerOpportunityType };

export type CareerStage = "profile" | "chat" | "completed";
export type MessageRole = "assistant" | "user";
export type CareerInputMode = "text" | "call";
export type CareerMockInterviewCallDisplay = {
  companyLogoUrl: string | null;
  companyName: string;
  roleTitle: string;
};
export type CareerCallStartRequest =
  | string
  | {
      conversationStarterId?: CareerConversationStarterId | null;
      careerCoachingActivityMessageId?: number | null;
      careerCoachingActivityRevision?: number | null;
      forceBeginOnboarding?: boolean;
      internalCallRequestId?: string | null;
      openingText?: string;
      resumeCallNoteId?: string | null;
      mockInterviewDisplay?: CareerMockInterviewCallDisplay | null;
      mockInterviewOpportunityId?: string | null;
    };
export type CallLiveTranscriptPlacement =
  | "beforeCurrentAssistant"
  | "afterCurrentAssistant";

export type CareerRecommendationSearchStatusState =
  | "running"
  | "completed"
  | "error"
  | "stopped";

export type CareerRecommendationSearchStatus =
  import("@/lib/talentOnboarding/recommendJobPostingStatus").RecommendJobPostingStatus;

export type CareerOpportunityAgentVariant = OpportunityDiscoveryAgentVariant;

export type CallTranscriptEntry = {
  role: "user" | "assistant";
  text: string;
  timestamp: string;
};

export type CareerTalentUser = {
  user_id: string;
  email?: string | null;
  phone_number?: string | null;
  name: string | null;
  profile_picture: string | null;
  headline: string | null;
  bio: string | null;
  location: string | null;
  current_location?: string | null;
};

export type CareerTalentExperience = {
  id: number;
  talent_id: string;
  role: string | null;
  description: string | null;
  employment_type: string | null;
  start_date: string | null;
  end_date: string | null;
  months: number | null;
  company_id: string | null;
  company_link: string | null;
  company_name: string | null;
  company_location: string | null;
  company_logo: string | null;
  memo: string | null;
};

export type CareerTalentEducation = {
  id: number;
  talent_id: string;
  school: string | null;
  degree: string | null;
  description: string | null;
  field: string | null;
  start_date: string | null;
  end_date: string | null;
  url: string | null;
  memo: string | null;
};

export type CareerTalentExtra = {
  title: string | null;
  description: string | null;
  date: string | null;
  memo: string | null;
};

export type CareerTalentDocument = {
  id: string;
  kind: string;
  fileName: string;
  storagePath: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  isPublic: boolean;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
  originType: string | null;
  originId: string | null;
  downloadUrl: string | null;
};

export type CareerCallNoteEntry = {
  role: "harper" | "user";
  text: string;
  timestamp: string | null;
};

export type CareerCallNoteV1 = {
  schema_version: 1;
  call_id: string;
  conversation_id: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  entries: CareerCallNoteEntry[];
};

export type CareerCallNoteV2 = Omit<CareerCallNoteV1, "schema_version"> & {
  schema_version: 2;
  title: string;
  key_points: string[];
};

export type CareerCallNoteSession = {
  call_id: string;
  conversation_id: string;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  entry_start: number;
  entry_count: number;
};

export type CareerCallNoteV3 = Omit<CareerCallNoteV2, "schema_version"> & {
  schema_version: 3;
  sessions: CareerCallNoteSession[];
};

export type CareerCallNote =
  | CareerCallNoteV1
  | CareerCallNoteV2
  | CareerCallNoteV3;

export type CareerCallNoteReadResult = {
  callNote: CareerCallNote;
  createdAt: string;
  updatedAt: string;
};

export type CareerTalentProfile = {
  documents?: CareerTalentDocument[];
  talentUser: CareerTalentUser | null;
  talentExperiences: CareerTalentExperience[];
  talentEducations: CareerTalentEducation[];
  talentExtras: CareerTalentExtra[];
};

export type CareerTalentPreferences = {
  engagementTypes: string[];
  getExternalRecommendation: boolean;
  getInternalRecommendation: boolean;
  isOnboardingDone: boolean;
  periodicIntervalDays: number;
  recommendationBatchSize: number;
};

export type CareerTalentInsights = Record<string, string>;

export type CareerTalentContextCollection = "brief" | "memory";

export type CareerTalentContext = {
  collection: CareerTalentContextCollection;
  content: string;
  createdAt: string;
  id: number;
  importance: 1 | 2 | 3 | null;
  key: string | null;
  label: string | null;
  ref: number;
  revision: number;
  updatedAt: string;
};

export type CareerTalentContextChange =
  | {
      collection: CareerTalentContextCollection;
      content: string;
      importance?: 1 | 2 | 3;
      label?: string;
      op: "add";
    }
  | {
      content?: string;
      expectedRevision: number;
      id: number;
      importance?: 1 | 2 | 3;
      label?: string;
      op: "update";
    }
  | {
      expectedRevision: number;
      id: number;
      op: "delete";
    };

export type CareerInterviewProgress = {
  canForceComplete: boolean;
  filledCount: number;
  percent: number;
  remainingCount: number;
  totalCount: number;
};

export type CareerOnboardingChecklistProgress = {
  additionalCoveredCount: number;
  completed: boolean;
  coveredCount: number;
  finalConfirmationCovered: boolean;
  minCoveredCount: number;
  percent: number;
  requiredQuestionsCovered: boolean;
  totalCount: number;
};

export type CareerOpportunitySavedStage =
  | "saved"
  | "applied"
  | "connected"
  | "offer"
  | "closed"
  | "hidden";

export type CareerOpportunitySavedStageFilter =
  | CareerOpportunitySavedStage
  | "all";

export type CareerHistoryTabId = "new" | "saved" | "archived";

export type CareerInternalRecommendationProgressCode =
  | "awaiting_company_response"
  | "closed_by_company"
  | "company_acknowledged_awaiting_response"
  | "company_next_process"
  | "no_company_response_closed"
  | "moved_to_another_role"
  | "rejected_by_talent"
  | "stopped_by_candidate"
  | "waiting_to_share"
  | "not_shared_with_company"
  | "agent_request_received"
  | "company_presentation_saved";

export type CareerInternalRecommendationProgressStage =
  | "accepted"
  | "archived"
  | "connected"
  | "custom"
  | "final_offer"
  | "hold"
  | "pending_connection"
  | "process_stopped"
  | "rejected";

export type CareerInternalRecommendationStopReason =
  | "candidate"
  | "company"
  | "internal";

export type CareerInternalRecommendationProgress = {
  acceptedAt: string;
  code: CareerInternalRecommendationProgressCode;
  daysSinceAccepted: number | null;
  daysSinceStageChanged: number | null;
  message: string;
  stage: CareerInternalRecommendationProgressStage | null;
  stageChangedAt: string | null;
  stageTag: string | null;
  stopReason?: CareerInternalRecommendationStopReason | null;
};

export type CareerCompanyRequestIntroProgress = {
  canRelayToCompany: boolean;
  connectedAt: string | null;
  connectionId: string;
  latestCandidateRelayAt: string | null;
  latestCandidateRelayStatus: "cancelled" | "failed" | "queued" | "sent" | null;
  latestCompanyContactAt: string | null;
  origin: "company_request_intro";
  requestedAt: string | null;
  status: string;
  talentAcceptedAt: string | null;
};

export type CareerOpportunityUpcomingMeeting = {
  calendarDate?: string | null;
  endAt: string | null;
  startAt: string;
  title: string | null;
};

export type CareerOpportunityMeeting = CareerOpportunityUpcomingMeeting & {
  endAt: string;
  confirmedAt: string | null;
  id: string;
};

export type CareerTalentRoleActivity = {
  content: string | null;
  createdAt: string;
  id: string;
  kind: string;
  previousStage: CareerOpportunitySavedStage | null;
  savedStage: CareerOpportunitySavedStage | null;
};

export type CareerHistoryOpportunityPageFilter = {
  historyTab: CareerHistoryTabId;
  savedStage?: CareerOpportunitySavedStageFilter;
  /** Narrows the archived list to dislikes (싫어요 under the trash icon). */
  feedback?: "dislike";
};

export type CareerHistoryOpportunityPageState = {
  loading: boolean;
  nextOffset: number | null;
};

export type CareerHistoryOpportunityCounts = {
  archived: number;
  /** Archived and disliked: 싫어요 under the trash icon. */
  disliked: number;
  new: number;
  newInternal: number;
  newExternalUnread: number;
  saved: number;
  savedStages: Record<CareerOpportunitySavedStage, number>;
  total: number;
};

export type CareerHistoryOpportunityFeedback = "positive" | "negative" | "keep";

export type CareerPreferenceFitStatus =
  | "Satisfied"
  | "Neutral"
  | "Dissatisfied";

export type CareerPreferenceFitKey =
  | "next_scope"
  | "location"
  | "compensation"
  | "deal_breakers"
  | "must_haves";

export type CareerPreferenceFitItem = {
  key: CareerPreferenceFitKey;
  label: string;
  note: string;
  status: CareerPreferenceFitStatus;
};

export type CareerHistoryOpportunity = {
  acceptanceMaterial?: { materialId: string | null; assignmentRevision: number; selectionRef?: string; profileTitle?: string; documentNames?: string[] };
  listPosition?: "current" | "previous";
  estimatedAnnualSalary?: EstimatedAnnualSalary | null;
  updatedAt?: string | null;
  activityTimelineLoaded?: boolean;
  clickedAt: string | null;
  companyDescription: string | null;
  companyDbId?: number | null;
  companyFoundedYear?: number | null;
  companyHqLocation?: string | null;
  companyEmployeeCountRange?: unknown;
  companyHomepageUrl: string | null;
  companyLinkedinUrl: string | null;
  companyLogoUrl: string | null;
  companyName: string;
  companyRequestIntroProgress?: CareerCompanyRequestIntroProgress | null;
  /** A company opportunity whose CEO or CTO Harper found with a mailbox that takes mail: its button reads 연락하기, else 지원하기. */
  companyContactReady?: boolean;
  confirmedMeetings?: CareerOpportunityMeeting[];
  description: string | null;
  employmentTypes: string[];
  externalJdUrl: string | null;
  expiresAt?: string | null;
  feedback: CareerHistoryOpportunityFeedback | null;
  feedbackAt: string | null;
  feedbackReason: string | null;
  href: string | null;
  id: string;
  isExpired?: boolean;
  isAccepted: boolean;
  isInternal: boolean;
  isUserAdded?: boolean;
  /** Put in 내 기회 by a #4 candidate mail: the person came in from that mail. */
  fromGtmMail?: boolean;
  /** A social post in which the hiring company says it is hiring ('채용 글'). */
  hiringPost?: import("@/lib/talentOpportunity").TalentOpportunityHiringPost | null;
  internalProgress?: CareerInternalRecommendationProgress | null;
  kind: "match" | "recommendation";
  location: string | null;
  opportunityType: OpportunityType;
  postedAt: string | null;
  preferenceFit?: CareerPreferenceFitItem[];
  recommendationRank?: number | null;
  recommendedAt: string;
  recommendationNote?: string | null;
  recommendationConcerns?: string[];
  recommendationReasons: string[];
  recommendationScore?: number | null;
  externalRankingScore?: number | null;
  recommendationSummary?: string | null;
  roleSummary?: string | null;
  /** The role summary's labeled sections, when it has them; roleSummary is the same summary as text. */
  roleSummarySections?: { label: string; content: string }[] | null;
  /** Opportunity target ID: the Role, or the company workspace when targetKind is company. */
  roleId: string;
  targetKind?: "role" | "company";
  savedStage: CareerOpportunitySavedStage | null;
  sourceJobId: string | null;
  sourceProvider: string | null;
  sourceType: "internal" | "external";
  status: string;
  talentRoleActivities?: CareerTalentRoleActivity[];
  talentMemo?: string | null;
  title: string;
  upcomingMeeting?: CareerOpportunityUpcomingMeeting | null;
  viewedAt: string | null;
  workMode: string | null;
};

export type CareerOpportunityRun = Omit<
  SerializedOpportunityRun,
  | "active"
  | "candidateCount"
  | "completionKind"
  | "deliveryRetryPending"
  | "failureKind"
  | "purposeText"
  | "recommendationCount"
  | "requestedMaxResults"
  | "searchTerminal"
  | "sourceKind"
> & {
  active?: boolean;
  candidateCount?: number | null;
  completionKind?: string | null;
  deliveryRetryPending?: boolean;
  failureKind?: string | null;
  purposeText?: string | null;
  recommendationCount?: number | null;
  requestedMaxResults?: number | null;
  searchTerminal?: boolean;
  sourceKind?: SerializedOpportunityRun["sourceKind"];
};

export type CareerHistoryItem = {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  type:
    | "network_submission"
    | "career_workspace_created"
    | "career_conversation_started"
    | "profile_updated";
};

export type CareerMessage = {
  artifactReplyId?: string;
  workArtifacts?: CareerMessage[];
  careerForm?: import("@/lib/career/forms/schema").CareerForm;
  formResponse?: import("@/lib/career/forms/schema").CareerFormResponse;
  formResponses?: import("@/lib/career/forms/schema").CareerFormResponse[];
  browserSession?: { sessionId: string };
  applicationActivity?: {activityId:string; revision:number; runId?:string; view:string};
  applicationQuestions?: ApplicationQuestionHistory;
  applicationDraft?: ApplicationDraft;
  simulationSession?: SimulationSession;
  simulationAction?: SimulationCardRef;
  applicationStartOffer?:ApplicationStartOffer;
  suppressRolePreviews?:boolean;
  applicationReviewMessageId?: number;
  simulation?: ApplicationSimulation;
  attachments?: CareerMessageAttachment[];
  coachingActivity?: CareerCoachingActivity;
  id: string | number;
  role: MessageRole;
  content: string;
  messageType: string;
  createdAt: string;
  mockInterviewOffers?: MockInterviewOffer[];
  opportunityPreview?: CareerHistoryOpportunity[];
  opportunityMentions?: CareerOpportunityMention[];
  recommendationSearchRelation?: OpportunityRunMarkerRelation | null;
  recommendationSearchRun?: CareerOpportunityRun | null;
  recommendationStatusAfterCharCount?: number | null;
  workEvents?: CareerTurnEvent[];
  workPlan?: CareerTurnPlanItem[];
  workApplicationCheck?: boolean;
  /** An empty final reply to a turn that read no message from the person. */
  workUnprompted?: boolean;
  workFinalEvent?: CareerTurnEvent;
  workReplyId?: string;
  /** A chat bubble holding what this reply said before its work started; shown above that reply's activity. */
  prefaceReplyId?: string;
  workSegmentId?: string;
  workStartedAt?: string;
  workCompletedAt?: string;
  workPending?: boolean;
  thinkingLogs?: string[];
  workBackgroundLogs?: string[];
  turnStopped?: boolean;
  turnFailed?: boolean;
  turnPending?: boolean;
  clientRequestId?: string;
  /** The emoji the person left on this message; null once they removed it on this screen. */
  reaction?: string | null;
  /** The earlier message this one was sent as a reply to. */
  replyTo?: CareerMessageReplyTo;
  typing?: boolean;
  /** UI projection: waiting for an existing turn to consume this input. */
  inputPending?: boolean;
  typingMode?: "stream" | "word";
};

export type CareerMessagePayload = {
  artifactReplyId?: string;
  careerForm?: import("@/lib/career/forms/schema").CareerForm;
  formResponse?: import("@/lib/career/forms/schema").CareerFormResponse;
  formResponses?: import("@/lib/career/forms/schema").CareerFormResponse[];
  browserSession?: { sessionId: string };
  applicationActivity?: {activityId:string; revision:number; runId?:string; view:string};
  applicationQuestions?: ApplicationQuestionHistory;
  applicationDraft?: ApplicationDraft;
  simulationSession?: SimulationSession;
  simulationAction?: SimulationCardRef;
  applicationStartOffer?:ApplicationStartOffer;
  suppressRolePreviews?:boolean;
  applicationReviewMessageId?: number;
  simulation?: ApplicationSimulation;
  attachments?: CareerMessageAttachment[];
  coachingActivity?: CareerCoachingActivity;
  id: number;
  role: MessageRole;
  content: string;
  messageType: string;
  createdAt: string;
  mockInterviewOffers?: MockInterviewOffer[];
  opportunityPreview?: CareerHistoryOpportunity[];
  opportunityMentions?: CareerOpportunityMention[];
  recommendationSearchRelation?: OpportunityRunMarkerRelation | null;
  recommendationSearchRun?: CareerOpportunityRun | null;
  recommendationStatusAfterCharCount?: number | null;
  workEvents?: CareerTurnEvent[];
  workPlan?: CareerTurnPlanItem[];
  workApplicationCheck?: boolean;
  /** An empty final reply to a turn that read no message from the person. */
  workUnprompted?: boolean;
  workFinalEvent?: CareerTurnEvent;
  workReplyId?: string;
  prefaceReplyId?: string;
  workSegmentId?: string;
  workStartedAt?: string;
  workCompletedAt?: string;
  workPending?: boolean;
  thinkingLogs?: string[];
  workBackgroundLogs?: string[];
  turnStopped?: boolean;
  turnFailed?: boolean;
  turnPending?: boolean;
  clientRequestId?: string;
  reaction?: string | null;
  replyTo?: CareerMessageReplyTo;
};

/**
 * What the next message is about, quoted in theme B's composer: an earlier message (답장하기), an opportunity or a
 * saved document (질문하기), or their criteria (수정 on 원하는 조건). One at a time; choosing another replaces it. A
 * document goes with the message as the document it was written about (viewedDocumentId); the criteria as
 * aboutBrief.
 */
export type CareerComposerReplyTarget =
  | { kind: "message"; messageId: number; role: MessageRole; excerpt: string }
  | { kind: "opportunity"; mention: CareerOpportunityMention }
  | { kind: "document"; documentId: string; title: string }
  | { kind: "brief"; title: string };

export type CareerInternalOpportunityCallRequest = {
  companyLogoUrl: string | null;
  companyName: string;
  createdAt: string;
  id: string;
  opportunityId: string;
  questions: string[];
  questionAnswers?: Record<string, string>;
  reason: string | null;
  resumePromptNeeded: boolean;
  roleId: string;
  roleTitle: string;
  status: string;
  updatedAt: string;
};

export type CareerProfileSettingsMeta = {
  talentPreferencesUpdatedAt: string | null;
  talentInsightsUpdatedAt: string | null;
  talentContextsUpdatedAt?: string | null;
  talentSettingsUpdatedAt: string | null;
  latestUpdatedAt: string | null;
};

export type SessionResponse = {
  activeCompanyRoleCount?: number;
  conversation: {
    id: string;
    stage: CareerStage;
    resumeFileName: string | null;
    resumeStoragePath?: string | null;
    resumeDownloadUrl?: string | null;
    resumeLinks: string[];
    documents?: CareerTalentDocument[];
    reliefNudgeSent: boolean;
  };
  historyItems?: CareerHistoryItem[];
  historyOpportunitiesIncluded?: boolean;
  historyOpportunityCounts?: CareerHistoryOpportunityCounts | null;
  historyOpportunities?: CareerHistoryOpportunity[];
  talentPreferences?: CareerTalentPreferences | null;
  talentInsights?: CareerTalentInsights | null;
  talentBrief?: CareerTalentContext[];
  talentMemories?: CareerTalentContext[];
  onboardingChecklistProgress?: CareerOnboardingChecklistProgress | null;
  profileSettingsMeta?: CareerProfileSettingsMeta;
  talentProfile?: CareerTalentProfile;
  opportunityRun?: CareerOpportunityRun | null;
  unlinkedOpportunityRuns?: CareerOpportunityRun[];
  pendingInternalOpportunityCallRequest?: CareerInternalOpportunityCallRequest | null;
  pendingInternalOpportunityCallRequests?: CareerInternalOpportunityCallRequest[];
  messages: CareerMessagePayload[];
  nextBeforeMessageId: number | null;
  nextOpportunityOffset?: number | null;
  preferredLocale?: string | null;
};
