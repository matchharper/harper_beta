import type { CompanyContact } from "@/lib/career/companies/contacts";
import { getLocalizedRoleSummaryContent, getLocalizedRoleSummarySections, type RoleSummarySection } from "./companyRoles/summary";
import { executeSql } from "./externalRecommendationsV2/retrieval";
import { sqlLiteral } from "./sqlLiteral";
import {
  careerOpportunityIndexSql,
  historyCountsSql,
  historySelectionSql,
  INTERNAL_PROGRESS_STAGES,
} from "./career/opportunityHistorySql";
import { readRecommendationRankingScores } from "./career/matching/externalEvaluationResults";
import { upcomingMeetingFilter } from "./career/meetingDisplay";
import { formatLlmDateTime } from "./llm/promptDateTime";
import type { OpportunitySearchItem } from "@/lib/career/opportunitySearch";
import {
  getEstimatedAnnualSalary,
  type EstimatedSalaryFields,
  type EstimatedAnnualSalary,
} from "@/lib/career/estimatedSalary";
import type { Json } from "@/types/database.types";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import {
  getPostingRoleIdFromOpportunityId,
  isPostingRoleId,
  normalizePostingRoleId,
  toPostingOpportunityId,
} from "@/lib/career/postingLinks";
import { OpportunityType, isOpportunityType } from "@/lib/opportunityType";
import { resolveCompanyLogoUrl } from "@/lib/imageUrl";
import { decideTalentCompanyIntro } from "@/lib/org/server";

export { getLocalizedRoleSummaryContent } from "./companyRoles/summary";

type AdminClient = ReturnType<typeof getTalentSupabaseAdmin>;

type RawRecommendationRow = {
  list_position?: "current" | "previous";
  list_explanation?: string | null;
  updated_at?: string | null;
  clicked_at: string | null;
  created_at: string;
  feedback: string | null;
  feedback_at: string | null;
  feedback_reason: string | null;
  fit_summary: string | null;
  id: string;
  kind: string;
  opportunity_type: string | null;
  preference_fit: Json | null;
  fit_reasons: Json;
  rank: number | null;
  role_id: string | null;
  company_workspace_id?: string | null;
  saved_stage: string | null;
  score: number | null;
  evidence?: Json;
  tradeoffs: Json;
  viewed_at: string | null;
  /** The recommended company of a company opportunity (no Role). */
  target_company?: (RawHistoryWorkspace & { company_workspace_id: string; published_name?: string | null;
    company_db: (NonNullable<RawHistoryWorkspace["company_db"]> & { name?: string | null; website_url?: string | null;
      linkedin_url?: string | null; short_description?: string | null }) | null }) | null;
  company_role:
    | (EstimatedSalaryFields & {
        company_workspace: {
          company_description: string | null;
          company_db_id: number | null;
          company_db: {
            id: number | null;
            logo: string | null;
            founded_year?: number | null;
            location?: string | null;
            employee_count_range?: Json | null;
          } | null;
          company_name: string;
          homepage_url: string | null;
          linkedin_url: string | null;
          logo_url: string | null;
        } | null;
        description: string | null;
        description_summary: string | null;
        external_jd_url: string | null;
        expires_at: string | null;
        location_text: string | null;
        name: string;
        is_expired: boolean | null;
        posted_at: string | null;
        role_id: string;
        summary: Json | null;
        source_job_id: string | null;
        source_provider: string | null;
        source_type: string;
        status: string;
        hiring_post?: Json | null;
        type: string[];
        work_mode: string | null;
      })
    | null;
};

type RawHistoryWorkspace = NonNullable<NonNullable<RawRecommendationRow["company_role"]>["company_workspace"]>;

type RawRecentRecommendationPromptRow = {
  created_at: string;
  feedback: string | null;
  feedback_reason: string | null;
  fit_summary?: string | null;
  list_explanation?: string | null;
  id: string;
  role_id: string | null;
  company_workspace_id?: string | null;
  saved_stage: string | null;
  target_company?: { company_name: string; published_name?: string | null;
    company_db: { name?: string | null; employee_count_range?: Json | null } | null } | null;
  company_role: {
    location_text: string | null;
    name: string;
    source_type: string;
    type: string[] | null;
    work_mode: string | null;
    company_workspace: {
      company_name: string;
      company_db: {
        employee_count_range: Json | null;
      } | null;
    } | null;
  } | null;
};

type RawPostingRecommendationRow = {
  updated_at?: string | null;
  clicked_at: string | null;
  created_at: string | null;
  feedback: string | null;
  feedback_at: string | null;
  feedback_reason: string | null;
  fit_summary: string | null;
  id: string;
  kind: string;
  opportunity_type: string | null;
  preference_fit: Json | null;
  fit_reasons: Json;
  saved_stage: string | null;
  evidence?: Json;
  tradeoffs: Json;
  viewed_at: string | null;
};

type RawPostingRoleRow = EstimatedSalaryFields & {
  description: string | null;
  external_jd_url: string | null;
  expires_at: string | null;
  location_text: string | null;
  name: string;
  is_expired: boolean | null;
  posted_at: string | null;
  role_id: string;
  summary: Json | null;
  source_job_id: string | null;
  source_provider: string | null;
  source_type: string;
  status: string;
  hiring_post?: Json | null;
  talent_opportunity_recommendation: RawPostingRecommendationRow[] | null;
  type: string[] | null;
  work_mode: string | null;
  company_workspace: {
    company_description: string | null;
    company_db_id: number | null;
    company_db: {
      id: number | null;
      logo: string | null;
      founded_year?: number | null;
      location?: string | null;
      employee_count_range?: Json | null;
    } | null;
    company_name: string;
    homepage_url: string | null;
    linkedin_url: string | null;
    logo_url: string | null;
  } | null;
};

type RawTalentOpportunityTagRow = {
  opportunity_id: string | null;
  tag: string;
  updated_at: string | null;
};

type RawTalentProgressRow = {
  created_at: string;
  metadata: Json;
  role_id: string;
  text: string;
};

/** A company opportunity's workspace, as its card shows it. */
const TARGET_COMPANY_SELECT = `
    company_workspace_id,
    company_name,
    published_name,
    company_description,
    company_db_id,
    homepage_url,
    linkedin_url,
    logo_url,
    company_db:company_db (
      id,
      name,
      website_url,
      linkedin_url,
      short_description,
      logo,
      founded_year,
      location,
      employee_count_range
    )
`;

const TALENT_OPPORTUNITY_HISTORY_SELECT = `
  id,
  updated_at,
  kind,
  role_id,
  opportunity_type,
  preference_fit,
  rank,
  score,
  fit_summary,
  created_at,
  fit_reasons,
  evidence,
  tradeoffs,
  feedback,
  feedback_at,
  feedback_reason,
  saved_stage,
  viewed_at,
  clicked_at,
  company_workspace_id,
  target_company:company_workspace!talent_opportunity_recommendation_company_workspace_id_fkey (${TARGET_COMPANY_SELECT}),
  company_role:company_roles (
    salary_min,
    salary_max,
    salary_currency,
    salary_period,
    salary_is_predicted,
    role_id,
    name,
    description,
    description_summary,
    external_jd_url,
    expires_at,
    location_text,
    is_expired,
    posted_at,
    summary,
    type,
    work_mode,
    status,
    source_type,
    source_provider,
    source_job_id,
    hiring_post:information->hiringPost,
    company_workspace:company_workspace!inner (
      company_name,
      company_description,
      company_db_id,
      homepage_url,
      linkedin_url,
      logo_url,
      company_db:company_db (
        id,
        logo,
        founded_year,
        location,
        employee_count_range
      )
    )
  )
`;

const TALENT_RECENT_RECOMMENDATION_PROMPT_SELECT = `
  id,
  created_at,
  feedback,
  feedback_reason,
  role_id,
  company_workspace_id,
  saved_stage,
  fit_summary,
  list_explanation,
  target_company:company_workspace!talent_opportunity_recommendation_company_workspace_id_fkey (
    company_name,
    published_name,
    company_db:company_db (
      name,
      employee_count_range
    )
  ),
  company_role:company_roles (
    name,
    location_text,
    type,
    work_mode,
    source_type,
    company_workspace:company_workspace!inner (
      company_name,
      company_db:company_db (
        employee_count_range
      )
    )
  )
`;

const TALENT_POSTING_ROLE_SELECT = `
  salary_min,
  salary_max,
  salary_currency,
  salary_period,
  salary_is_predicted,
  role_id,
  name,
  description,
  external_jd_url,
  expires_at,
  location_text,
  is_expired,
  posted_at,
  summary,
  type,
  work_mode,
  status,
  source_type,
  source_provider,
  source_job_id,
  hiring_post:information->hiringPost,
  company_workspace:company_workspace!inner (
    company_name,
    company_description,
    company_db_id,
    homepage_url,
    linkedin_url,
    logo_url,
    company_db:company_db (
      id,
      logo,
      founded_year,
      location,
      employee_count_range
    )
  ),
  talent_opportunity_recommendation:talent_opportunity_recommendation!role_id (
    id,
    updated_at,
    kind,
    opportunity_type,
    preference_fit,
    fit_summary,
    created_at,
    fit_reasons,
    evidence,
    tradeoffs,
    feedback,
    feedback_at,
    feedback_reason,
    saved_stage,
    viewed_at,
    clicked_at,
    talent_id
  )
`;

export type TalentOpportunityFeedback = "positive" | "negative" | "keep";

export { OpportunityType as TalentOpportunityType };

export type TalentOpportunitySavedStage =
  | "saved"
  | "applied"
  | "connected"
  | "offer"
  | "closed"
  | "hidden";

export type TalentOpportunitySavedStageFilter =
  | TalentOpportunitySavedStage
  | "all";

export type TalentOpportunityHistoryTab = "new" | "saved" | "archived";

export type TalentOpportunitySavedStageHistoryPages = {
  counts: TalentOpportunityHistoryCounts | null;
  pages: Partial<
    Record<TalentOpportunitySavedStage, TalentOpportunityHistoryPage>
  >;
};

export type TalentInternalRecommendationProgressCode =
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

export type TalentInternalRecommendationProgressStage =
  | "accepted"
  | "archived"
  | "connected"
  | "custom"
  | "final_offer"
  | "hold"
  | "pending_connection"
  | "process_stopped"
  | "rejected";

export type TalentInternalRecommendationStopReason =
  | "candidate"
  | "company"
  | "internal";

/** Whether the company allowed Harper to tell the candidate about its closure.
 * `withheld`: the company chose no separate notice from Harper. */
export type TalentInternalClosureNotice = "allowed" | "withheld";

export type TalentInternalRecommendationProgressEvent = {
  createdAt: string;
  metadata: Json;
  text: string;
};

export type TalentInternalRecommendationProgress = {
  acceptedAt: string;
  candidateNotice: TalentInternalClosureNotice | null;
  code: TalentInternalRecommendationProgressCode;
  daysSinceAccepted: number | null;
  daysSinceStageChanged: number | null;
  message: string;
  stage: TalentInternalRecommendationProgressStage | null;
  stageChangedAt: string | null;
  stageTag: string | null;
  stopReason: TalentInternalRecommendationStopReason | null;
};

export type TalentOpportunityUpcomingMeeting = {
  calendarDate?: string | null;
  endAt: string | null;
  startAt: string;
  title: string | null;
};

export type TalentOpportunityMeeting = TalentOpportunityUpcomingMeeting & {
  endAt: string;
  confirmedAt: string | null;
  id: string;
};

export type TalentRoleActivityItem = {
  content: string | null;
  createdAt: string;
  id: string;
  kind: string;
  previousStage: TalentOpportunitySavedStage | null;
  savedStage: TalentOpportunitySavedStage | null;
};

export type TalentCompanyRequestIntroProgressFacts = {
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

export type TalentOpportunityHistoryItem = {
  acceptanceMaterial?: {
    materialId: string | null;
    assignmentRevision: number;
    selectionRef?: string;
    profileTitle?: string;
    documentNames?: string[];
  };
  listPosition?: "current" | "previous";
  estimatedAnnualSalary?: EstimatedAnnualSalary | null;
  updatedAt?: string | null;
  activityTimelineLoaded?: boolean;
  clickedAt: string | null;
  companyDescription: string | null;
  companyDbId: number | null;
  companyFoundedYear?: number | null;
  companyHqLocation?: string | null;
  companyEmployeeCountRange?: Json | null;
  companyHomepageUrl: string | null;
  companyLinkedinUrl: string | null;
  companyLogoUrl: string | null;
  companyName: string;
  companyRequestIntroProgress: TalentCompanyRequestIntroProgressFacts | null;
  /** A company opportunity whose CEO or CTO Harper found with a mailbox that takes mail (company_contacts): its button reads 연락하기, else 지원하기. */
  companyContactReady?: boolean;
  confirmedMeetings?: TalentOpportunityMeeting[];
  description: string | null;
  employmentTypes: string[];
  externalJdUrl: string | null;
  expiresAt: string | null;
  feedback: TalentOpportunityFeedback | null;
  feedbackAt: string | null;
  feedbackReason: string | null;
  href: string | null;
  id: string;
  isExpired: boolean;
  isAccepted: boolean;
  isInternal: boolean;
  isUserAdded: boolean;
  /** Put in 내 기회 by a #4 candidate mail (evidence source gtm_mail): the person came in from that mail. */
  fromGtmMail?: boolean;
  /** Set when the card came from a social post in which the company says it is hiring. */
  hiringPost?: TalentOpportunityHiringPost | null;
  internalProgress: TalentInternalRecommendationProgress | null;
  kind: "match" | "recommendation";
  location: string | null;
  opportunityType: OpportunityType;
  postedAt: string | null;
  preferenceFit: TalentOpportunityPreferenceFitItem[];
  recommendationRank: number | null;
  recommendedAt: string;
  recommendationNote?: string | null;
  recommendationConcerns: string[];
  recommendationReasons: string[];
  recommendationScore: number | null;
  externalRankingScore?: number | null;
  recommendationSummary: string | null;
  roleSummary?: string | null;
  /** The role summary's labeled sections, when it has them (getLocalizedRoleSummarySections). */
  roleSummarySections?: RoleSummarySection[] | null;
  /** Opportunity target ID: the Role, or the company workspace when targetKind is company. */
  roleId: string;
  targetKind?: "role" | "company";
  savedStage: TalentOpportunitySavedStage | null;
  sourceJobId: string | null;
  sourceProvider: string | null;
  sourceType: "internal" | "external";
  status: string;
  talentRoleActivities?: TalentRoleActivityItem[];
  talentMemo: string | null;
  title: string;
  upcomingMeeting?: TalentOpportunityUpcomingMeeting | null;
  viewedAt: string | null;
  workMode: string | null;
};

export type TalentRecentRecommendationPromptItem = {
  companyName: string;
  companySize: string | null;
  employmentTypes: string[];
  feedback: TalentOpportunityFeedback | null;
  feedbackReason: string | null;
  location: string | null;
  recommendedAt: string;
  recommendationId: string;
  roleId: string | null;
  /** Set for a company opportunity, which has no Role. */
  companyWorkspaceId?: string | null;
  /** Why Harper put it forward, so a reaction can be weighed against that judgment. */
  recommendationReason?: string | null;
  savedStage: TalentOpportunitySavedStage | null;
  sourceType: "internal" | "external";
  title: string;
  upcomingMeetingAt: string | null;
  workMode: string | null;
};

export type TalentOpportunityPreferenceFitStatus =
  | "Satisfied"
  | "Neutral"
  | "Dissatisfied";

export type TalentOpportunityPreferenceFitKey =
  | "next_scope"
  | "location"
  | "compensation"
  | "deal_breakers"
  | "must_haves";

export type TalentOpportunityPreferenceFitItem = {
  key: TalentOpportunityPreferenceFitKey;
  label: string;
  note: string;
  status: TalentOpportunityPreferenceFitStatus;
};

export type TalentOpportunityHistoryPage = {
  counts: TalentOpportunityHistoryCounts | null;
  items: TalentOpportunityHistoryItem[];
  limit: number;
  nextOffset: number | null;
  offset: number;
};

export type TalentOpportunityHistoryCounts = {
  archived: number;
  /** Archived and disliked: 싫어요 under the trash icon. */
  disliked: number;
  new: number;
  newInternal: number;
  newExternalUnread: number;
  saved: number;
  savedStages: Record<TalentOpportunitySavedStage, number>;
  total: number;
};

type TalentOpportunitySourceType = "internal" | "external";

export type TalentOpportunityHiringPost = {
  posterName: string | null;
  posterTitle: string | null;
  posterProfileUrl: string | null;
  contactMethod: "email" | "message" | "apply_link" | "comment" | "unknown";
  contactEmail: string | null;
  applyUrl: string | null;
  postedAt: string | null;
};

const HIRING_POST_CONTACT_METHODS = new Set(["email", "message", "apply_link", "comment"]);

export function normalizeHiringPost(value: unknown): TalentOpportunityHiringPost | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const text = (key: string, max = 500) => {
    const raw = record[key];
    return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, max) : null;
  };
  const method = text("contactMethod", 20) ?? "unknown";
  const url = (key: string) => {
    const raw = text(key, 2048);
    return raw && /^https?:\/\//i.test(raw) ? raw : null;
  };
  return {
    posterName: text("posterName", 120),
    posterTitle: text("posterTitle", 160),
    posterProfileUrl: url("posterProfileUrl"),
    contactMethod: (HIRING_POST_CONTACT_METHODS.has(method) ? method : "unknown") as TalentOpportunityHiringPost["contactMethod"],
    contactEmail: text("contactEmail", 254),
    applyUrl: url("applyUrl"),
    postedAt: text("postedAt", 40),
  };
}

function coerceJsonArray<T>(value: unknown) {
  return Array.isArray(value) ? (value as T[]) : [];
}

function getRecommendationKindForOpportunityType(
  opportunityType: OpportunityType
): "match" | "recommendation" {
  return opportunityType === OpportunityType.IntroRequest
    ? "match"
    : "recommendation";
}

function normalizeOpportunityType(args: {
  sourceType: "internal" | "external";
  value: unknown;
}): OpportunityType {
  if (isOpportunityType(args.value)) return args.value;
  if (args.sourceType === "internal") {
    return OpportunityType.InternalRecommendation;
  }
  return OpportunityType.ExternalJd;
}

function normalizeSavedStage(
  value: unknown
): TalentOpportunitySavedStage | null {
  if (
    value === "saved" ||
    value === "applied" ||
    value === "connected" ||
    value === "offer" ||
    value === "closed" ||
    value === "hidden"
  ) {
    return value;
  }
  return null;
}

function normalizeSourceType(value: unknown): "internal" | "external" {
  return value === "external" ? "external" : "internal";
}

function normalizeFeedback(value: unknown): TalentOpportunityFeedback | null {
  if (value === "like") return "positive";
  if (value === "dislike") return "negative";
  if (value === "keep") return "keep";
  return null;
}

const INTERNAL_RECOMMENDATION_PROGRESS_STAGE_BY_TAG = INTERNAL_PROGRESS_STAGES;

const CUSTOM_INTERNAL_RECOMMENDATION_PROGRESS_TAG_PREFIX = "내부단계:";
const INTERNAL_RECOMMENDATION_PROGRESS_DAY_MS = 24 * 60 * 60 * 1000;
const INTERNAL_RECOMMENDATION_PROGRESS_ONE_WEEK_DAYS = 7;
const INTERNAL_RECOMMENDATION_PROGRESS_THREE_WEEKS_DAYS = 21;
const INTERNAL_RECOMMENDATION_TERMINAL_STAGE_GRACE_DAYS = 3;
const INTERNAL_PROGRESS_EVENT_MATCH_WINDOW_MS = 5 * 60 * 1000;

const INTERNAL_RECOMMENDATION_PROGRESS_MESSAGES: Record<
  TalentInternalRecommendationProgressCode,
  string
> = {
  agent_request_received: "회사의 에이전트에게 소개와 연결을 요청했습니다.",
  company_presentation_saved: "회사의 에이전트가 회사의 후보 목록에 소개를 등록했습니다. 회사의 진행 결정은 아직 없습니다.",
  awaiting_company_response: "회사에게 전달되었고, 회신을 기다리고 있습니다.",
  closed_by_company:
    "회사 측에서 이번 포지션에서는 더 이상 진행하지 않기로 했습니다.",
  company_acknowledged_awaiting_response:
    "회사에게 전달되었고, 회신을 기다리고 있습니다. 회사에서 후보자님을 인지한 상태이니 조금만 기다려주세요. 일반적으로 채용에는 시간이 소요되며, 꼭 긍정/부정 응답을 받으실 수 있도록 하겠습니다.",
  company_next_process:
    "회사에서 다음 프로세스를 진행하겠다고 알렸습니다. 혹시 아직 다른 연락을 받지 못하셨나요?",
  no_company_response_closed:
    "회사에게서 응답이 없습니다. 더 이상 프로세스를 진행할 의사가 없는 것으로 판단됩니다. 프로세스를 종료하고 더이상 트래킹 하지 않겠습니다. 불편을 드려 죄송합니다.",
  moved_to_another_role:
    "회사 요청에 따라 진행 포지션이 다른 역할로 변경되었습니다. 안내받은 내용과 다르다면 Harper에 알려 주세요.",
  rejected_by_talent:
    "현재 기록에는 회원님이 이 연결 제안을 거절한 것으로 표시되어 있습니다. 수락하신 것이 맞다면 기록이 서로 일치하지 않아 확인이 필요합니다.",
  stopped_by_candidate: "요청하신 대로 이 포지션의 진행을 종료했습니다.",
  waiting_to_share:
    "Harper가 회원님의 프로필과 관련 경험을 회사에 공유하고 연결을 돕기 위해 진행 중입니다.",
  not_shared_with_company:
    "수락은 기록되어 있지만, 이 포지션의 소개는 아직 회사에 전달되지 않았습니다. 원하시면 지금 회사에 소개를 요청할 수 있습니다.",
};

const INTERNAL_ENDED_ROLE_PROGRESS_MESSAGE_AFTER_ACCEPTANCE =
  "회사가 이 역할의 채용을 종료했습니다.";
const INTERNAL_ENDED_ROLE_PROGRESS_MESSAGE_AT_ACCEPTANCE =
  "회사에 전달했지만, 회사의 다음 진행 없이 이 역할의 채용이 종료되었습니다.";

function normalizeInternalProgressTagKey(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function isCustomInternalProgressTag(value: unknown) {
  return normalizeInternalProgressTagKey(value).startsWith(
    normalizeInternalProgressTagKey(
      CUSTOM_INTERNAL_RECOMMENDATION_PROGRESS_TAG_PREFIX
    )
  );
}

function resolveInternalProgressStageFromTags(
  tags: RawTalentOpportunityTagRow[]
): {
  stage: TalentInternalRecommendationProgressStage | null;
  stageChangedAt: string | null;
  stageTag: string | null;
} {
  for (const row of tags) {
    const tagKey = normalizeInternalProgressTagKey(row.tag);
    const stage =
      INTERNAL_RECOMMENDATION_PROGRESS_STAGE_BY_TAG[
        row.tag.trim() as keyof typeof INTERNAL_RECOMMENDATION_PROGRESS_STAGE_BY_TAG
      ] ??
      INTERNAL_RECOMMENDATION_PROGRESS_STAGE_BY_TAG[
        tagKey as keyof typeof INTERNAL_RECOMMENDATION_PROGRESS_STAGE_BY_TAG
      ];
    if (stage) {
      return {
        stage,
        stageChangedAt: row.updated_at ?? null,
        stageTag: row.tag,
      };
    }
    if (isCustomInternalProgressTag(row.tag)) {
      return {
        stage: "custom",
        stageChangedAt: row.updated_at ?? null,
        stageTag: row.tag,
      };
    }
  }
  return { stage: null, stageChangedAt: null, stageTag: null };
}

function getDaysSinceInternalProgressDate(value: string | null | undefined) {
  if (!value) return null;
  const valueMs = Date.parse(value);
  if (!Number.isFinite(valueMs)) return null;
  return Math.max(
    0,
    Math.floor((Date.now() - valueMs) / INTERNAL_RECOMMENDATION_PROGRESS_DAY_MS)
  );
}

function getJsonRecord(value: Json | null | undefined) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, Json | undefined>;
}

function normalizeInternalStopReason(value: unknown) {
  return value === "candidate" || value === "company" || value === "internal"
    ? value
    : null;
}

function isProcessStoppedProgressEvent(
  event: TalentInternalRecommendationProgressEvent
) {
  const metadata = getJsonRecord(event.metadata);
  const stage = String(metadata?.stage ?? "")
    .trim()
    .toLowerCase();
  const tag = String(metadata?.tag ?? "").trim();
  const text = String(event.text ?? "");
  return (
    stage === "process_stopped" ||
    tag === "내부:프로세스중단" ||
    text.includes("프로세스 중단") ||
    text.includes("진행을 중단")
  );
}

function isArchivedProgressEvent(
  event: TalentInternalRecommendationProgressEvent
) {
  const stage = String(getJsonRecord(event.metadata)?.stage ?? "")
    .trim()
    .toLowerCase();
  return stage === "archived";
}

function findInternalStopEvent(args: {
  events: TalentInternalRecommendationProgressEvent[];
  matches?: (event: TalentInternalRecommendationProgressEvent) => boolean;
  stageChangedAt: string | null;
}) {
  const stageChangedAtMs = Date.parse(args.stageChangedAt ?? "");
  const matches = args.matches ?? isProcessStoppedProgressEvent;

  for (const event of args.events) {
    if (!matches(event)) continue;

    const eventCreatedAtMs = Date.parse(event.createdAt);
    if (
      Number.isFinite(stageChangedAtMs) &&
      Number.isFinite(eventCreatedAtMs) &&
      Math.abs(eventCreatedAtMs - stageChangedAtMs) >
        INTERNAL_PROGRESS_EVENT_MATCH_WINDOW_MS
    ) {
      continue;
    }

    return event;
  }
  return null;
}

/** The company's notice choice on the stage change that ended this process.
 * Records without the choice keep the dialog default (notice allowed). */
function resolveInternalClosureNotice(args: {
  events: TalentInternalRecommendationProgressEvent[];
  stage: "archived" | "process_stopped";
  stageChangedAt: string | null;
}): TalentInternalClosureNotice {
  const event = findInternalStopEvent({
    events: args.events,
    matches:
      args.stage === "archived"
        ? isArchivedProgressEvent
        : isProcessStoppedProgressEvent,
    stageChangedAt: args.stageChangedAt,
  });
  const notify = event
    ? getJsonRecord(event.metadata)?.notifyCandidateOnClosure
    : undefined;
  return notify === false || notify === "false" ? "withheld" : "allowed";
}

function resolveInternalStopReason(args: {
  events: TalentInternalRecommendationProgressEvent[];
  stageChangedAt: string | null;
}): TalentInternalRecommendationStopReason {
  const event = findInternalStopEvent(args);
  if (event) {
    const metadata = getJsonRecord(event.metadata);
    return normalizeInternalStopReason(metadata?.stopReason) ?? "internal";
  }

  // Legacy Ops changes only stored the shared process_stopped tag. Candidate
  // self-stop did not exist before stopReason events were introduced, so an
  // un-attributed legacy stop must retain the existing internal/company
  // closure semantics instead of being presented as a candidate request.
  return "internal";
}

/** Same delivery facts as `accepted_role_pair_is_available_v1`: an
 * introduction that was sent, or is being sent, to the company. */
function hasCompanyIntroductionDelivery(
  events: TalentInternalRecommendationProgressEvent[]
) {
  return events.some((event) => {
    const metadata = getJsonRecord(event.metadata);
    return (
      metadata?.slackSent === true ||
      metadata?.slackSent === "true" ||
      metadata?.deliveryStatus === "pending" ||
      metadata?.deliveryStatus === "sent"
    );
  });
}

export function buildInternalRecommendationProgress(args: {
  agentIntroductionRootId?: string | null;
  events?: TalentInternalRecommendationProgressEvent[];
  item: TalentOpportunityHistoryItem;
  tags: RawTalentOpportunityTagRow[];
}): TalentInternalRecommendationProgress | null {
  if (
    !args.item.isInternal ||
    args.item.feedback !== "positive" ||
    args.item.opportunityType === OpportunityType.IntroRequest
  ) {
    return null;
  }

  const acceptedAt = args.item.feedbackAt ?? args.item.recommendedAt;
  const daysSinceAccepted = getDaysSinceInternalProgressDate(acceptedAt);
  const { stage, stageChangedAt, stageTag } =
    resolveInternalProgressStageFromTags(args.tags);
  const stopReason =
    stage === "process_stopped"
      ? resolveInternalStopReason({
          events: args.events ?? [],
          stageChangedAt,
        })
      : null;
  const daysSinceStageChanged =
    getDaysSinceInternalProgressDate(stageChangedAt);
  const effectiveStage = stage ?? "accepted";
  const isClosedRole = ["ended", "deleted"].includes(
    args.item.status.trim().toLowerCase()
  );
  const shouldCloseRole = isClosedRole && effectiveStage !== "final_offer";
  let code: TalentInternalRecommendationProgressCode;
  const isWithinInitialAcceptanceGrace =
    daysSinceAccepted !== null &&
    daysSinceAccepted < INTERNAL_RECOMMENDATION_PROGRESS_ONE_WEEK_DAYS;
  const isWithinTerminalStageGrace =
    daysSinceStageChanged !== null &&
    daysSinceStageChanged < INTERNAL_RECOMMENDATION_TERMINAL_STAGE_GRACE_DAYS;
  const roleMoveOutEvent = (args.events ?? []).find((event) => {
    const metadata = getJsonRecord(event.metadata);
    return (
      String(metadata?.eventType ?? "") === "candidate_role_moved" &&
      String(metadata?.direction ?? "") === "out"
    );
  });

  if (effectiveStage === "process_stopped" && stopReason === "candidate") {
    code = "stopped_by_candidate";
  } else if (effectiveStage === "rejected") {
    code = "rejected_by_talent";
  } else if (effectiveStage === "archived" && roleMoveOutEvent) {
    code = "moved_to_another_role";
  } else if (shouldCloseRole) {
    code = "closed_by_company";
  } else if (effectiveStage === "pending_connection") {
    code = args.agentIntroductionRootId ? "company_presentation_saved" : "company_acknowledged_awaiting_response";
  } else if (effectiveStage === "process_stopped") {
    code = "closed_by_company";
  } else if (effectiveStage === "archived") {
    code =
      isWithinInitialAcceptanceGrace || isWithinTerminalStageGrace
        ? "awaiting_company_response"
        : "closed_by_company";
  } else if (effectiveStage !== "accepted") {
    code = "company_next_process";
  } else if (args.agentIntroductionRootId) {
    code = "agent_request_received";
  } else if (!hasCompanyIntroductionDelivery(args.events ?? [])) {
    // Until early November an acceptance only recorded consent; the company
    // heard of the candidate only if a later review chose them. With no
    // introduction, delivery or company stage on record, elapsed time does
    // not mean anything was shared.
    code = "not_shared_with_company";
  } else if (
    daysSinceAccepted !== null &&
    daysSinceAccepted >= INTERNAL_RECOMMENDATION_PROGRESS_THREE_WEEKS_DAYS
  ) {
    code = "no_company_response_closed";
  } else if (
    daysSinceAccepted !== null &&
    daysSinceAccepted >= INTERNAL_RECOMMENDATION_PROGRESS_ONE_WEEK_DAYS
  ) {
    code = "awaiting_company_response";
  } else {
    code = "waiting_to_share";
  }

  return {
    acceptedAt,
    candidateNotice:
      code !== "closed_by_company"
        ? null
        : effectiveStage === "process_stopped" || effectiveStage === "archived"
          ? resolveInternalClosureNotice({
              events: args.events ?? [],
              stage: effectiveStage,
              stageChangedAt,
            })
          : "allowed",
    code,
    daysSinceAccepted,
    daysSinceStageChanged,
    message:
      shouldCloseRole && code === "closed_by_company"
        ? effectiveStage === "accepted"
          ? INTERNAL_ENDED_ROLE_PROGRESS_MESSAGE_AT_ACCEPTANCE
          : INTERNAL_ENDED_ROLE_PROGRESS_MESSAGE_AFTER_ACCEPTANCE
        : code === "moved_to_another_role" && roleMoveOutEvent
          ? `진행 포지션이 ${String(getJsonRecord(roleMoveOutEvent.metadata)?.targetRoleName ?? "다른 역할")}로 변경되었습니다. 안내받은 내용과 다르다면 Harper에 알려 주세요.`
          : INTERNAL_RECOMMENDATION_PROGRESS_MESSAGES[code],
    stage,
    stageChangedAt,
    stageTag,
    stopReason,
  };
}

/** Model-facing facts for a company closure whose separate notice the company
 * declined: its choice and what the candidate's Career screen shows. */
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

/** Harper may tell the candidate about this company closure (chat closure notice). */
export function canAnnounceInternalCompanyClosure(
  progress: Pick<TalentInternalRecommendationProgress, "code" | "candidateNotice"> | null | undefined
) {
  return progress?.code === "closed_by_company" && progress.candidateNotice !== "withheld";
}

/** Candidate browser copy: the company's closing-notice choice stays on the server for Harper. */
export function toCandidateOpportunityResponse<
  T extends { internalProgress?: TalentInternalRecommendationProgress | null },
>(item: T): T {
  return item.internalProgress?.candidateNotice
    ? { ...item, internalProgress: { ...item.internalProgress, candidateNotice: null } }
    : item;
}

export function toDatabaseFeedback(
  value: TalentOpportunityFeedback | null | undefined
): "like" | "dislike" | "keep" | null {
  if (value === "positive") return "like";
  if (value === "negative") return "dislike";
  if (value === "keep") return "keep";
  return null;
}

function normalizeOpportunityPromptText(value: unknown, fallback: string) {
  const text =
    typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text || fallback;
}

/** A recommendation a #4 candidate mail put in (ensure_gtm_mail_opportunity_v1 writes [{source: "gtm_mail"}]). */
export function isGtmMailEvidence(evidence: Json | null | undefined) {
  return Array.isArray(evidence) && evidence.some((item) =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item) && (item as Record<string, Json>).source === "gtm_mail");
}

export function getOpportunityCompanyName(args: {
  workspace: { company_name: string };
}) {
  return normalizeOpportunityPromptText(
    args.workspace.company_name,
    "Unknown company"
  );
}

function normalizePromptTextOrNull(value: unknown) {
  const text =
    typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text || null;
}

function normalizePromptTextList(value: unknown, limit = 4) {
  return (Array.isArray(value) ? value : [])
    .map((item) => normalizePromptTextOrNull(item))
    .filter((item): item is string => Boolean(item))
    .slice(0, limit);
}

function compactEmployeeCountRangeForPrompt(value: Json | null | undefined) {
  if (!value) return null;

  if (typeof value === "string") {
    return normalizePromptTextOrNull(value);
  }

  if (Array.isArray(value)) {
    return normalizePromptTextOrNull(value.slice(0, 2).join("-"));
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const start = record.start ?? record.min ?? record.from ?? record.lower;
    const end = record.end ?? record.max ?? record.to ?? record.upper;
    if (start && end) return `${start}-${end} employees`;
    if (start) return `${start}+ employees`;
    if (end) return `up to ${end} employees`;
  }

  return null;
}

function mapRecentRecommendationPromptRow(
  row: RawRecentRecommendationPromptRow,
  upcomingMeetingAt: string | null = null
): TalentRecentRecommendationPromptItem | null {
  const role = row.company_role;
  const workspace = role?.company_workspace;
  const recommendationId = String(row.id ?? "").trim();
  if (!row.role_id && row.target_company && row.company_workspace_id && recommendationId)
    return {
      companyName: normalizeOpportunityPromptText(companyDisplayName(row.target_company), "Unknown company"),
      companySize: compactEmployeeCountRangeForPrompt(row.target_company.company_db?.employee_count_range ?? null),
      companyWorkspaceId: row.company_workspace_id,
      employmentTypes: [],
      feedback: normalizeFeedback(row.feedback),
      feedbackReason: normalizePromptTextOrNull(row.feedback_reason),
      recommendationReason: normalizePromptTextOrNull(row.list_explanation ?? row.fit_summary ?? null),
      location: null,
      recommendedAt: row.created_at,
      recommendationId,
      roleId: null,
      savedStage: normalizeSavedStage(row.saved_stage),
      sourceType: "external",
      title: "Company opportunity (the company itself)",
      upcomingMeetingAt,
      workMode: null,
    };
  if (!role || !workspace || !recommendationId) return null;
  const sourceType = normalizeSourceType(role.source_type);

  return {
    companyName: getOpportunityCompanyName({ workspace }),
    companySize: compactEmployeeCountRangeForPrompt(
      workspace.company_db?.employee_count_range ?? null
    ),
    employmentTypes: normalizePromptTextList(role.type, 4),
    feedback: normalizeFeedback(row.feedback),
    feedbackReason: normalizePromptTextOrNull(row.feedback_reason),
    recommendationReason: normalizePromptTextOrNull(row.list_explanation ?? row.fit_summary ?? null),
    location: normalizePromptTextOrNull(role.location_text),
    recommendedAt: row.created_at,
    recommendationId,
    roleId: normalizePromptTextOrNull(row.role_id),
    savedStage: normalizeSavedStage(row.saved_stage),
    sourceType,
    title: normalizeOpportunityPromptText(role.name, "Unknown role"),
    upcomingMeetingAt,
    workMode: normalizePromptTextOrNull(role.work_mode),
  };
}

const promptKstDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
  minute: "2-digit",
  month: "short",
  timeZone: "Asia/Seoul",
  year: "numeric",
});
const promptMonthNumberByShortName: Record<string, string> = {
  Apr: "04",
  Aug: "08",
  Dec: "12",
  Feb: "02",
  Jan: "01",
  Jul: "07",
  Jun: "06",
  Mar: "03",
  May: "05",
  Nov: "11",
  Oct: "10",
  Sep: "09",
};

function getPromptKstDateTimeParts(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = promptKstDateTimeFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  const minute = get("minute");
  return year && month && day && hour && minute
    ? { day: Number(day), hour, minute, month, year }
    : null;
}

export function formatUpcomingHarperMeetingForPrompt(
  value: string | TalentOpportunityUpcomingMeeting | null | undefined,
  now = new Date()
) {
  if (value && typeof value === "object") {
    return value.calendarDate
      ? `Upcoming appointment: ${formatLlmDateTime(value.calendarDate)}; time not specified.`
      : `Upcoming appointment: ${formatLlmDateTime(value.startAt)} KST`;
  }
  const parts = getPromptKstDateTimeParts(value);
  if (!parts) return "";
  const currentYear = getPromptKstDateTimeParts(now.toISOString())?.year;
  const date = `${parts.month} ${parts.day}${
    currentYear && parts.year !== currentYear ? `, ${parts.year}` : ""
  }, ${parts.hour}:${parts.minute} KST`;
  return `Upcoming Harper-connected meeting: ${date}`;
}

export function formatRecommendationTimeForPrompt(
  value: string | null | undefined
) {
  const parts = getPromptKstDateTimeParts(value);
  if (!parts) return "";
  return `Recommended at: ${parts.month} ${parts.day}, ${parts.year} at ${parts.hour}:${parts.minute} KST`;
}

function compactTalentRoleActivityContent(
  value: string | null | undefined,
  maxLength = 240
) {
  const text = normalizePromptTextOrNull(value);
  if (!text || text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function formatTalentRoleActivitiesForPrompt(
  items: readonly TalentRoleActivityItem[] | null | undefined,
  maxItems = 10
) {
  const limit =
    typeof maxItems === "number" && Number.isFinite(maxItems)
      ? Math.max(0, Math.min(Math.floor(maxItems), 10))
      : 10;

  return [...(items ?? [])]
    .sort(
      (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
    )
    .slice(0, limit)
    .map((item) => {
      const parts = getPromptKstDateTimeParts(item.createdAt);
      if (!parts) return "";
      const month = promptMonthNumberByShortName[parts.month];
      if (!month) return "";
      const timestamp = `${parts.year}-${month}-${String(parts.day).padStart(
        2,
        "0"
      )} ${parts.hour}:${parts.minute} KST`;
      const content = compactTalentRoleActivityContent(
        item.content,
        item.kind === "application_preparation_summary" ? 2400 : 240
      );
      if (item.kind === "memo") {
        return content ? `${timestamp} memo: ${content}` : "";
      }
      if (item.kind === "saved_stage_changed") {
        const transition = [item.previousStage, item.savedStage]
          .filter((stage): stage is TalentOpportunitySavedStage =>
            Boolean(stage)
          )
          .join("→");
        return transition ? `${timestamp} stage: ${transition}` : "";
      }
      return content ? `${timestamp} ${content}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

export function formatRecentRecommendedOpportunitiesForPrompt(
  input: readonly TalentRecentRecommendationPromptItem[] | { items: TalentRecentRecommendationPromptItem[]; total: number | null } | null | undefined,
  maxItems = 10
) {
  const page = input && "items" in input ? input : null;
  const items = page ? page.items : input as readonly TalentRecentRecommendationPromptItem[] | null | undefined;
  const limit =
    typeof maxItems === "number" && Number.isFinite(maxItems)
      ? Math.max(0, Math.min(Math.floor(maxItems), 10))
      : 10;

  const baseItems = (items ?? []).slice(0, limit);
  const includedRecommendationIds = new Set(
    baseItems.map((item) => item.recommendationId)
  );
  const upcomingMeetingItems = (items ?? []).filter(
    (item) =>
      item.upcomingMeetingAt &&
      !includedRecommendationIds.has(item.recommendationId)
  );

  const displayed = [...baseItems, ...upcomingMeetingItems];
  const text = displayed
    .map((item) => {
      const sourceType =
        item.sourceType === "external" ? "external" : "internal";
      const feedback = item.feedback ?? "none";
      const roleIdPrefix = item.roleId ? `roleId: ${item.roleId}, `
        : item.companyWorkspaceId ? `companyWorkspaceId: ${item.companyWorkspaceId}, ` : "";
      const savedStage = item.savedStage ?? "none";
      const details =
        item.feedback === null
          ? []
          : [
              item.location ? `location: ${item.location}` : "",
              item.workMode ? `work mode: ${item.workMode}` : "",
              item.employmentTypes.length > 0
                ? `types: ${item.employmentTypes.join("/")}`
                : "",
              item.companySize ? `company size: ${item.companySize}` : "",
              item.recommendationReason
                ? `why it was recommended: ${item.recommendationReason}`
                : "",
              item.feedbackReason
                ? `feedback reason: ${item.feedbackReason}`
                : "",
            ].filter(Boolean);
      const upcomingMeeting = formatUpcomingHarperMeetingForPrompt(
        item.upcomingMeetingAt
      );
      const recommendedAt = formatRecommendationTimeForPrompt(
        item.recommendedAt
      );

      return [
        `(${sourceType}) ${item.title} at ${item.companyName} - ${roleIdPrefix}User feedback: ${feedback}, saved stage: ${savedStage}`,
        recommendedAt,
        ...details,
        upcomingMeeting,
      ]
        .filter(Boolean)
        .join(", \n");
    })
    .filter((line) => line.trim().length > 0)
    .join("\n");
  const coverage = page?.total != null ? `${displayed.length}/${page.total}` : `${displayed.length} shown; total unknown`;
  return `${coverage}${text ? `\n${text}` : ""}`;
}

function normalizeTextList(value: Json, limit = 8): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item ?? "").trim())
      .filter(Boolean)
      .slice(0, limit);
  }

  if (value && typeof value === "object") {
    return Object.values(value)
      .map((item) => String(item ?? "").trim())
      .filter(Boolean)
      .slice(0, limit);
  }

  return [];
}

const PREFERENCE_FIT_LABELS: Record<TalentOpportunityPreferenceFitKey, string> =
  {
    next_scope: "다음 역할",
    location: "근무 지역",
    compensation: "보상",
    deal_breakers: "회피 조건",
    must_haves: "필수 조건",
  };

const PREFERENCE_FIT_KEYS = Object.keys(
  PREFERENCE_FIT_LABELS
) as TalentOpportunityPreferenceFitKey[];

function normalizePreferenceFitStatus(
  value: unknown
): TalentOpportunityPreferenceFitStatus | null {
  if (
    value === "Satisfied" ||
    value === "Neutral" ||
    value === "Dissatisfied"
  ) {
    return value;
  }
  return null;
}

function normalizePreferenceFit(
  value: Json | null
): TalentOpportunityPreferenceFitItem[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;

  return PREFERENCE_FIT_KEYS.map((key) => {
    const rawItem = record[key];
    if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      return null;
    }
    const item = rawItem as Record<string, unknown>;
    const status = normalizePreferenceFitStatus(item.status);
    const note = String(item.note ?? "").trim();
    if (!status || !note) return null;
    return {
      key,
      label: PREFERENCE_FIT_LABELS[key],
      note,
      status,
    } satisfies TalentOpportunityPreferenceFitItem;
  }).filter(
    (item): item is TalentOpportunityPreferenceFitItem => item !== null
  );
}

const INACTIVE_ROLE_STATUSES = new Set([
  "archived",
  "closed",
  "deleted",
  "ended",
  "expired",
  "inactive",
]);

export function isExpiredOpportunityRole(args: {
  expiresAt?: string | null;
  isExpired?: boolean | null;
  status?: string | null;
}) {
  if (args.isExpired === true) return true;

  const normalizedStatus = String(args.status ?? "")
    .trim()
    .toLowerCase();
  if (INACTIVE_ROLE_STATUSES.has(normalizedStatus)) return true;

  if (!args.expiresAt) return false;
  const expiresAtMs = Date.parse(args.expiresAt);
  return Number.isFinite(expiresAtMs) && expiresAtMs < Date.now();
}

/**
 * Expired external postings are no longer actionable. Keep the recommendation
 * row for delivery de-duplication and the hidden archive, but do not turn its
 * removal into a positive or negative preference signal.
 */
export async function hideExpiredUnansweredExternalOpportunities(args: {
  admin: AdminClient;
  userId: string;
}) {
  const { data, error } = await ((
    args.admin.from("talent_opportunity_recommendation" as any) as any
  )
    .select(
      `
        id,
        company_role:company_roles!inner (
          expires_at,
          is_expired,
          source_type,
          status
        )
      `
    )
    .eq("talent_id", args.userId)
    .eq("company_role.source_type", "external")
    .is("feedback", null)
    .is("saved_stage", null) as any);

  if (error) {
    throw new Error(
      error.message ?? "Failed to find expired external opportunities"
    );
  }

  const recommendationIds = coerceJsonArray<{
    company_role: {
      expires_at: string | null;
      is_expired: boolean | null;
      source_type: string | null;
      status: string | null;
    } | null;
    id: string | null;
  }>(data)
    .filter((row) => {
      const role = Array.isArray(row.company_role)
        ? row.company_role[0]
        : row.company_role;
      return Boolean(
        role &&
          role.source_type === "external" &&
          isExpiredOpportunityRole({
            expiresAt: role.expires_at,
            isExpired: role.is_expired,
            status: role.status,
          })
      );
    })
    .map((row) => String(row.id ?? "").trim())
    .filter(Boolean);

  if (recommendationIds.length === 0) return 0;

  const { data: updatedRows, error: updateError } = await ((
    args.admin.from("talent_opportunity_recommendation" as any) as any
  )
    .update({
      saved_stage: "hidden",
      updated_at: new Date().toISOString(),
    })
    .eq("talent_id", args.userId)
    .in("id", recommendationIds)
    .is("feedback", null)
    .is("saved_stage", null)
    .select("id") as any);

  if (updateError) {
    throw new Error(
      updateError.message ?? "Failed to hide expired external opportunities"
    );
  }

  return coerceJsonArray<{ id: string }>(updatedRows).length;
}

export async function fetchRecentRecommendedOpportunitiesForPrompt(args: {
  admin: AdminClient;
  limit?: number;
  userId: string;
}) {
  const limit =
    typeof args.limit === "number" && Number.isFinite(args.limit)
      ? Math.max(1, Math.min(Math.floor(args.limit), 10))
      : 10;

  const [recommendationResponse, meetingResponse] = await Promise.all([
    (args.admin.from("talent_effective_opportunity_recommendations_v1" as any) as any)
      .select(TALENT_RECENT_RECOMMENDATION_PROMPT_SELECT, { count: "exact" })
      .eq("talent_id", args.userId)
      .or("feedback.not.is.null,saved_stage.is.null,saved_stage.neq.hidden")
      .order("created_at", { ascending: false })
      .limit(limit) as any,
    (args.admin.from("meeting_schedules" as any) as any)
      .select("recommendation_id,confirmed_start_at")
      .eq("talent_id", args.userId)
      .eq("status", "confirmed")
      .or(upcomingMeetingFilter())
      .order("confirmed_start_at", { ascending: true }) as any,
  ]);

  if (recommendationResponse.error) {
    throw new Error(
      recommendationResponse.error.message ??
        "Failed to load recent recommended opportunities"
    );
  }
  if (meetingResponse.error) {
    throw new Error(
      meetingResponse.error.message ??
        "Failed to load upcoming recommended opportunity meetings"
    );
  }

  const upcomingMeetingAtByRecommendationId = new Map<string, string>();
  for (const row of coerceJsonArray<{
    confirmed_start_at: string | null;
    recommendation_id: string | null;
  }>(meetingResponse.data)) {
    const recommendationId = String(row.recommendation_id ?? "").trim();
    const startAt = String(row.confirmed_start_at ?? "").trim();
    if (
      recommendationId &&
      startAt &&
      !upcomingMeetingAtByRecommendationId.has(recommendationId)
    ) {
      upcomingMeetingAtByRecommendationId.set(recommendationId, startAt);
    }
  }

  const recentRows = coerceJsonArray<RawRecentRecommendationPromptRow>(
    recommendationResponse.data
  );
  const recentRecommendationIds = new Set(
    recentRows.map((row) => String(row.id ?? "").trim()).filter(Boolean)
  );
  const extraMeetingRecommendationIds = Array.from(
    upcomingMeetingAtByRecommendationId.keys()
  ).filter(
    (recommendationId) => !recentRecommendationIds.has(recommendationId)
  );

  let extraRows: RawRecentRecommendationPromptRow[] = [];
  if (extraMeetingRecommendationIds.length > 0) {
    const { data: extraData, error: extraError } = await ((
      args.admin.from("talent_effective_opportunity_recommendations_v1" as any) as any
    )
      .select(TALENT_RECENT_RECOMMENDATION_PROMPT_SELECT)
      .eq("talent_id", args.userId)
      .or("feedback.not.is.null,saved_stage.is.null,saved_stage.neq.hidden")
      .in("id", extraMeetingRecommendationIds) as any);
    if (extraError) {
      throw new Error(
        extraError.message ??
          "Failed to load recommended opportunities with upcoming meetings"
      );
    }
    const extraRowById = new Map(
      coerceJsonArray<RawRecentRecommendationPromptRow>(extraData).map(
        (row) => [String(row.id ?? "").trim(), row] as const
      )
    );
    extraRows = extraMeetingRecommendationIds
      .map((recommendationId) => extraRowById.get(recommendationId))
      .filter(
        (row): row is RawRecentRecommendationPromptRow => row !== undefined
      );
  }

  const items = [...recentRows, ...extraRows]
    .map((row) =>
      mapRecentRecommendationPromptRow(
        row,
        upcomingMeetingAtByRecommendationId.get(String(row.id ?? "").trim()) ??
          null
      )
    )
    .filter(
      (item): item is TalentRecentRecommendationPromptItem => item !== null
    );
  return { items, total: recommendationResponse.count ?? null };
}

export async function fetchTalentOpportunityHistoryCounts(args: {
  admin: AdminClient;
  userId: string;
}): Promise<TalentOpportunityHistoryCounts> {
  const [row] = await executeSql<{ counts: TalentOpportunityHistoryCounts }>(
    args.admin,
    `${careerOpportunityIndexSql(args.userId)} ${historyCountsSql}`,
    1
  );
  if (!row?.counts) throw new Error("Opportunity counts unavailable");
  return row.counts;
}

async function fetchTalentOpportunityHistoryCountsFallback(args: {
  admin: AdminClient;
  userId: string;
}) {
  try {
    return await fetchTalentOpportunityHistoryCounts(args);
  } catch (error) {
    console.warn("[TalentOpportunity] failed to load history counts", {
      error: String(error),
      userId: args.userId,
    });
    return null; // Unknown is not an empty collection; callers retain the last successful summary.
  }
}

function externalRecommendationNote(
  row: { evidence?: Json; tradeoffs?: Json } | null | undefined
) {
  const evidence = row?.evidence as Record<string, any> | undefined;
  return evidence?.externalVersion === "v2" ||
    evidence?.candidate?.externalVersion === "v2"
    ? (normalizeTextList(row?.tradeoffs ?? [], 1)[0] ?? null)
    : null;
}

function workspaceFacts(workspace: RawHistoryWorkspace) {
  return {
    companyFoundedYear: workspace.company_db?.founded_year ?? null,
    companyHqLocation: workspace.company_db?.location ?? null,
    companyEmployeeCountRange: workspace.company_db?.employee_count_range ?? null,
    companyDescription: workspace.company_description ?? null,
    companyDbId:
      typeof workspace.company_db_id === "number"
        ? workspace.company_db_id
        : typeof workspace.company_db?.id === "number"
          ? workspace.company_db.id
          : null,
    companyHomepageUrl: workspace.homepage_url ?? null,
    companyLinkedinUrl: workspace.linkedin_url ?? null,
    companyLogoUrl: resolveCompanyLogoUrl({
      companyDbLogoUrl: workspace.company_db?.logo,
      workspaceLogoUrl: workspace.logo_url,
    }),
  };
}

const nonBlank = (...values: (string | null | undefined)[]) =>
  values.map(value => value?.trim()).find(Boolean) ?? null;

/**
 * The company's real name: a signed-up candidate sees it (11/18), while published_name is the alias that postings
 * may carry outside Harper. A company workspace may lack a name that its directory entry has.
 */
function companyDisplayName(workspace: { company_name?: string | null; published_name?: string | null;
  company_db?: { name?: string | null } | null }) {
  return nonBlank(workspace.company_name, workspace.published_name, workspace.company_db?.name);
}

/** A company opportunity has no Role: the company workspace is its target. */
function mapCompanyRecommendationRow(
  row: RawRecommendationRow,
  workspace: NonNullable<RawRecommendationRow["target_company"]>
): TalentOpportunityHistoryItem {
  const facts = workspaceFacts(workspace);
  const name = companyDisplayName(workspace) ?? "";
  const homepage = nonBlank(facts.companyHomepageUrl, workspace.company_db?.website_url);
  const linkedin = nonBlank(facts.companyLinkedinUrl, workspace.company_db?.linkedin_url);
  return {
    ...facts,
    companyDescription: nonBlank(facts.companyDescription, workspace.company_db?.short_description),
    companyHomepageUrl: homepage,
    companyLinkedinUrl: linkedin,
    listPosition: row.list_position,
    clickedAt: row.clicked_at ?? null,
    companyName: name,
    description: null,
    estimatedAnnualSalary: null,
    employmentTypes: [],
    externalJdUrl: null,
    expiresAt: null,
    feedback: normalizeFeedback(row.feedback),
    feedbackAt: row.feedback_at ?? null,
    feedbackReason: row.feedback_reason ?? null,
    href: homepage || linkedin,
    id: String(row.id ?? ""),
    isExpired: false,
    isAccepted: false,
    isInternal: false,
    isUserAdded: false,
    hiringPost: null,
    companyRequestIntroProgress: null,
    internalProgress: null,
    kind: getRecommendationKindForOpportunityType(OpportunityType.Company),
    location: facts.companyHqLocation,
    opportunityType: OpportunityType.Company,
    postedAt: null,
    preferenceFit: normalizePreferenceFit(row.preference_fit ?? null),
    recommendationRank:
      typeof row.rank === "number" && Number.isFinite(row.rank) ? row.rank : null,
    recommendedAt: row.created_at,
    recommendationNote: null,
    recommendationConcerns: normalizeTextList(row.tradeoffs, 3),
    updatedAt: row.updated_at ?? null,
    recommendationReasons: normalizeTextList(row.fit_reasons),
    recommendationScore:
      typeof row.score === "number" && Number.isFinite(row.score) ? row.score : null,
    roleSummary: null,
    recommendationSummary: row.list_explanation || row.fit_summary || null,
    roleId: workspace.company_workspace_id,
    savedStage: normalizeSavedStage(row.saved_stage),
    sourceJobId: null,
    sourceProvider: null,
    sourceType: "external",
    status: "active",
    talentMemo: null,
    targetKind: "company",
    title: name,
    viewedAt: row.viewed_at ?? null,
    workMode: null,
  };
}

function mapRecommendationRow(
  row: RawRecommendationRow,
  locale?: string | null
): TalentOpportunityHistoryItem | null {
  if (!row.role_id && row.target_company)
    return mapCompanyRecommendationRow(row, row.target_company);
  const role = row.company_role;
  const workspace = role?.company_workspace;
  if (!role || !workspace) return null;

  const sourceType = normalizeSourceType(role.source_type);
  const externalJdUrl = role.external_jd_url ?? null;
  const homepageUrl = workspace.homepage_url ?? null;
  const linkedinUrl = workspace.linkedin_url ?? null;
  const href = externalJdUrl || homepageUrl || linkedinUrl || null;
  const opportunityType = normalizeOpportunityType({
    sourceType,
    value: row.opportunity_type,
  });
  const kind = getRecommendationKindForOpportunityType(opportunityType);

  return {
    listPosition: row.list_position,
    clickedAt: row.clicked_at ?? null,
    companyFoundedYear: workspace.company_db?.founded_year ?? null,
    companyHqLocation: workspace.company_db?.location ?? null,
    companyEmployeeCountRange: workspace.company_db?.employee_count_range ?? null,
    companyDescription: workspace.company_description ?? null,
    companyDbId:
      typeof workspace.company_db_id === "number"
        ? workspace.company_db_id
        : typeof workspace.company_db?.id === "number"
          ? workspace.company_db.id
          : null,
    companyHomepageUrl: homepageUrl,
    companyLinkedinUrl: linkedinUrl,
    companyLogoUrl: resolveCompanyLogoUrl({
      companyDbLogoUrl: workspace.company_db?.logo,
      workspaceLogoUrl: workspace.logo_url,
    }),
    companyName: getOpportunityCompanyName({ workspace }),
    description: role.description ?? null,
    estimatedAnnualSalary: getEstimatedAnnualSalary(role),
    employmentTypes: Array.isArray(role.type) ? role.type : [],
    externalJdUrl,
    expiresAt: role.expires_at ?? null,
    feedback: normalizeFeedback(row.feedback),
    feedbackAt: row.feedback_at ?? null,
    feedbackReason: row.feedback_reason ?? null,
    href,
    id: String(row.id ?? ""),
    isExpired: isExpiredOpportunityRole({
      expiresAt: role.expires_at,
      isExpired: role.is_expired,
      status: role.status,
    }),
    isAccepted: kind === "match",
    isInternal: sourceType === "internal",
    isUserAdded: row.kind === "user_link_import",
    fromGtmMail: isGtmMailEvidence(row.evidence),
    hiringPost: normalizeHiringPost(role.hiring_post),
    companyRequestIntroProgress: null,
    internalProgress: null,
    kind,
    location: role.location_text ?? null,
    opportunityType,
    postedAt: role.posted_at ?? null,
    preferenceFit: normalizePreferenceFit(row.preference_fit ?? null),
    recommendationRank:
      typeof row.rank === "number" && Number.isFinite(row.rank)
        ? row.rank
        : null,
    recommendedAt: row.created_at,
    recommendationNote: externalRecommendationNote(row),
    recommendationConcerns: externalRecommendationNote(row) ? [] : normalizeTextList(row.tradeoffs, 3),
    updatedAt: row.updated_at ?? null,
    recommendationReasons: normalizeTextList(row.fit_reasons),
    recommendationScore:
      typeof row.score === "number" && Number.isFinite(row.score)
        ? row.score
        : null,
    roleSummary: getLocalizedRoleSummaryContent(role.summary, locale),
    roleSummarySections: getLocalizedRoleSummarySections(role.summary, locale),
    recommendationSummary:
      row.list_explanation || row.fit_summary || null,
    roleId: String(row.role_id ?? ""),
    savedStage: normalizeSavedStage(row.saved_stage),
    sourceJobId: role.source_job_id ?? null,
    sourceProvider: role.source_provider ?? null,
    sourceType,
    status: String(role.status ?? "active"),
    talentMemo: null,
    title: String(role.name ?? ""),
    viewedAt: row.viewed_at ?? null,
    workMode: role.work_mode ?? null,
  };
}

function pickLatestPostingRecommendation(
  recommendations: RawPostingRecommendationRow[] | null | undefined
) {
  const rows = Array.isArray(recommendations) ? recommendations : [];
  if (rows.length === 0) return null;

  return [...rows].sort((left, right) => {
    const leftTime = Date.parse(left.created_at ?? "");
    const rightTime = Date.parse(right.created_at ?? "");
    const safeLeft = Number.isFinite(leftTime) ? leftTime : 0;
    const safeRight = Number.isFinite(rightTime) ? rightTime : 0;
    return safeRight - safeLeft;
  })[0];
}

export function shouldHydrateTalentPostingCard(args: {
  hasFormalRecommendation: boolean;
  sourceType: "internal" | "external";
}) {
  return args.sourceType !== "internal" || args.hasFormalRecommendation;
}

function mapPostingRoleRow(
  row: RawPostingRoleRow,
  fallbackRecommendedAt: string,
  locale?: string | null
): TalentOpportunityHistoryItem | null {
  const workspace = row.company_workspace;
  if (!workspace) return null;

  const sourceType = normalizeSourceType(row.source_type);
  const existingRecommendation = pickLatestPostingRecommendation(
    row.talent_opportunity_recommendation
  );
  if (
    !shouldHydrateTalentPostingCard({
      hasFormalRecommendation: Boolean(existingRecommendation),
      sourceType,
    })
  ) {
    return null;
  }
  const opportunityType = normalizeOpportunityType({
    sourceType,
    value: existingRecommendation?.opportunity_type,
  });
  const kind = getRecommendationKindForOpportunityType(opportunityType);
  const externalJdUrl = row.external_jd_url ?? null;
  const homepageUrl = workspace.homepage_url ?? null;
  const linkedinUrl = workspace.linkedin_url ?? null;
  const href = externalJdUrl || homepageUrl || linkedinUrl || null;
  const roleId = String(row.role_id ?? "");

  return {
    clickedAt: existingRecommendation?.clicked_at ?? null,
    companyFoundedYear: workspace.company_db?.founded_year ?? null,
    companyHqLocation: workspace.company_db?.location ?? null,
    companyEmployeeCountRange: workspace.company_db?.employee_count_range ?? null,
    companyDescription: workspace.company_description ?? null,
    companyDbId:
      typeof workspace.company_db_id === "number"
        ? workspace.company_db_id
        : typeof workspace.company_db?.id === "number"
          ? workspace.company_db.id
          : null,
    companyHomepageUrl: homepageUrl,
    companyLinkedinUrl: linkedinUrl,
    companyLogoUrl: resolveCompanyLogoUrl({
      companyDbLogoUrl: workspace.company_db?.logo,
      workspaceLogoUrl: workspace.logo_url,
    }),
    companyName: getOpportunityCompanyName({ workspace }),
    description: row.description ?? null,
    estimatedAnnualSalary: getEstimatedAnnualSalary(row),
    employmentTypes: Array.isArray(row.type) ? row.type : [],
    externalJdUrl,
    expiresAt: row.expires_at ?? null,
    feedback: normalizeFeedback(existingRecommendation?.feedback),
    feedbackAt: existingRecommendation?.feedback_at ?? null,
    feedbackReason: existingRecommendation?.feedback_reason ?? null,
    href,
    id: existingRecommendation?.id
      ? String(existingRecommendation.id)
      : toPostingOpportunityId(roleId),
    isExpired: isExpiredOpportunityRole({
      expiresAt: row.expires_at,
      isExpired: row.is_expired,
      status: row.status,
    }),
    isAccepted: kind === "match",
    isInternal: sourceType === "internal",
    isUserAdded: existingRecommendation?.kind === "user_link_import",
    hiringPost: normalizeHiringPost(row.hiring_post),
    companyRequestIntroProgress: null,
    internalProgress: null,
    kind,
    location: row.location_text ?? null,
    opportunityType,
    postedAt: row.posted_at ?? null,
    preferenceFit: normalizePreferenceFit(
      existingRecommendation?.preference_fit ?? null
    ),
    recommendationRank: null,
    recommendedAt:
      existingRecommendation?.created_at ??
      row.posted_at ??
      fallbackRecommendedAt,
    updatedAt: existingRecommendation?.updated_at ?? null,
    recommendationNote: externalRecommendationNote(existingRecommendation),
    recommendationConcerns: externalRecommendationNote(existingRecommendation) ? [] : normalizeTextList(
      existingRecommendation?.tradeoffs ?? [],
      3
    ),
    recommendationReasons: normalizeTextList(
      existingRecommendation?.fit_reasons ?? []
    ),
    recommendationScore: null,
    roleSummary: getLocalizedRoleSummaryContent(row.summary, locale),
    roleSummarySections: getLocalizedRoleSummarySections(row.summary, locale),
    recommendationSummary:
      existingRecommendation?.fit_summary ?? null,
    roleId,
    savedStage: normalizeSavedStage(existingRecommendation?.saved_stage),
    sourceJobId: row.source_job_id ?? null,
    sourceProvider: row.source_provider ?? null,
    sourceType,
    status: String(row.status ?? "active"),
    talentMemo: null,
    title: String(row.name ?? ""),
    viewedAt: existingRecommendation?.viewed_at ?? null,
    workMode: row.work_mode ?? null,
  };
}

async function fetchInternalProgressTagsForHistoryItems(args: {
  admin: AdminClient;
  items: Pick<TalentOpportunityHistoryItem, "isInternal" | "feedback" | "roleId">[];
  userId: string;
}) {
  const roleIds = Array.from(
    new Set(
      args.items
        .filter((item) => item.isInternal && item.feedback === "positive")
        .map((item) => item.roleId)
        .filter(Boolean)
    )
  );
  if (roleIds.length === 0) {
    return new Map<string, RawTalentOpportunityTagRow[]>();
  }

  const { data, error } = await ((
    args.admin.from("talent_opportunity_tag" as any) as any
  )
    .select("opportunity_id, tag, updated_at")
    .eq("talent_id", args.userId)
    .in("opportunity_id", roleIds)
    .order("updated_at", { ascending: false }) as any);

  if (error) {
    console.warn("[TalentOpportunity] failed to load internal progress tags", {
      error: error.message ?? "Unknown error",
      userId: args.userId,
    });
    return new Map<string, RawTalentOpportunityTagRow[]>();
  }

  const tagsByRoleId = new Map<string, RawTalentOpportunityTagRow[]>();
  for (const row of coerceJsonArray<RawTalentOpportunityTagRow>(data)) {
    const roleId = String(row.opportunity_id ?? "").trim();
    const tag = String(row.tag ?? "").trim();
    if (!roleId || !tag) continue;
    const rows = tagsByRoleId.get(roleId) ?? [];
    rows.push({ ...row, tag });
    tagsByRoleId.set(roleId, rows);
  }
  return tagsByRoleId;
}

async function fetchInternalProgressEventsForHistoryItems(args: {
  admin: AdminClient;
  items: TalentOpportunityHistoryItem[];
  userId: string;
}) {
  const roleIds = Array.from(
    new Set(
      args.items
        .filter((item) => item.isInternal && item.feedback === "positive")
        .map((item) => item.roleId)
        .filter(Boolean)
    )
  );
  if (roleIds.length === 0) {
    return new Map<string, TalentInternalRecommendationProgressEvent[]>();
  }

  const { data, error } = await ((
    args.admin.from("talent_progress" as any) as any
  )
    .select("role_id, metadata, text, created_at")
    .eq("talent_id", args.userId)
    .in("role_id", roleIds)
    .not("kind", "in", "(memo,saved_stage_changed)")
    .order("created_at", { ascending: false }) as any);

  if (error) {
    console.warn(
      "[TalentOpportunity] failed to load internal progress events",
      {
        error: error.message ?? "Unknown error",
        userId: args.userId,
      }
    );
    return new Map<string, TalentInternalRecommendationProgressEvent[]>();
  }

  const eventsByRoleId = new Map<
    string,
    TalentInternalRecommendationProgressEvent[]
  >();
  for (const row of coerceJsonArray<RawTalentProgressRow>(data)) {
    const roleId = String(row.role_id ?? "").trim();
    if (!roleId) continue;
    const events = eventsByRoleId.get(roleId) ?? [];
    events.push({
      createdAt: row.created_at,
      metadata: row.metadata,
      text: row.text,
    });
    eventsByRoleId.set(roleId, events);
  }
  return eventsByRoleId;
}

async function fetchUpcomingMeetingsForHistoryItems(args: {
  admin: AdminClient;
  items: TalentOpportunityHistoryItem[];
  userId: string;
}) {
  const roleIds = [
    ...new Set(args.items.map((item) => item.roleId).filter(Boolean)),
  ];
  const result = new Map<string, TalentOpportunityUpcomingMeeting>();
  if (!roleIds.length) return result;
  const { data, error } = await (
    args.admin.from("meeting_schedules" as any) as any
  )
    .select("role_id,title,confirmed_start_at,confirmed_end_at,source_refs")
    .eq("talent_id", args.userId)
    .eq("status", "confirmed")
    .in("role_id", roleIds)
    .or(upcomingMeetingFilter())
    .order("confirmed_start_at", { ascending: true });
  if (error) {
    console.warn("[TalentOpportunity] failed to load upcoming meetings", {
      error: error.message,
      userId: args.userId,
    });
    return result;
  }
  const byRole = new Map<string, TalentOpportunityUpcomingMeeting>();
  for (const row of data ?? [])
    if (row.role_id && row.confirmed_start_at && !byRole.has(row.role_id)) {
      byRole.set(row.role_id, {
        startAt: row.confirmed_start_at,
        endAt: row.confirmed_end_at,
        title: row.title,
        calendarDate: typeof row.source_refs?.calendarDate === "string" ? row.source_refs.calendarDate : null,
      });
    }
  for (const item of args.items) {
    const meeting = byRole.get(item.roleId);
    if (meeting) result.set(item.id, meeting);
  }
  return result;
}

async function fetchConfirmedMeetingsForHistoryItems(args: {
  admin: AdminClient;
  items: Pick<TalentOpportunityHistoryItem, "id">[];
  userId: string;
}) {
  const recommendationIds = Array.from(
    new Set(args.items.map((item) => item.id).filter(Boolean))
  );
  const meetingsByRecommendationId = new Map<
    string,
    TalentOpportunityMeeting[]
  >();
  if (recommendationIds.length === 0) return meetingsByRecommendationId;

  const { data, error } = await ((
    args.admin.from("meeting_schedules" as any) as any
  )
    .select(
      "id,recommendation_id,title,active_round_id,confirmed_start_at,confirmed_end_at,updated_at"
    )
    .eq("talent_id", args.userId)
    .eq("status", "confirmed")
    .in("recommendation_id", recommendationIds)
    .order("confirmed_start_at", { ascending: false }) as any);

  if (error) {
    console.warn("[TalentOpportunity] failed to load confirmed meetings", {
      error: error.message ?? "Unknown error",
      userId: args.userId,
    });
    return meetingsByRecommendationId;
  }

  const meetingRows = coerceJsonArray<{
    active_round_id: string | null;
    confirmed_end_at: string | null;
    confirmed_start_at: string | null;
    id: string | null;
    recommendation_id: string | null;
    title: string | null;
    updated_at: string | null;
  }>(data);
  const activeRoundIds = Array.from(
    new Set(
      meetingRows
        .map((row) => String(row.active_round_id ?? "").trim())
        .filter(Boolean)
    )
  );
  const confirmedAtByRoundId = new Map<string, string>();
  if (activeRoundIds.length > 0) {
    const { data: roundData, error: roundError } = await ((
      args.admin.from("meeting_schedule_rounds" as any) as any
    )
      .select("id,submitted_at")
      .in("id", activeRoundIds) as any);

    if (roundError) {
      console.warn(
        "[TalentOpportunity] failed to load meeting confirmation times",
        {
          error: roundError.message ?? "Unknown error",
          userId: args.userId,
        }
      );
    } else {
      for (const row of coerceJsonArray<{
        id: string | null;
        submitted_at: string | null;
      }>(roundData)) {
        const roundId = String(row.id ?? "").trim();
        const submittedAt = String(row.submitted_at ?? "").trim();
        if (roundId && submittedAt) {
          confirmedAtByRoundId.set(roundId, submittedAt);
        }
      }
    }
  }

  for (const row of meetingRows) {
    const id = String(row.id ?? "").trim();
    const recommendationId = String(row.recommendation_id ?? "").trim();
    const startAt = String(row.confirmed_start_at ?? "").trim();
    const endAt = String(row.confirmed_end_at ?? "").trim();
    const activeRoundId = String(row.active_round_id ?? "").trim();
    if (!id || !recommendationId || !startAt || !endAt) continue;

    const meetings = meetingsByRecommendationId.get(recommendationId) ?? [];
    meetings.push({
      confirmedAt:
        confirmedAtByRoundId.get(activeRoundId) ??
        (String(row.updated_at ?? "").trim() || null),
      endAt,
      id,
      startAt,
      title: String(row.title ?? "").trim() || null,
    });
    meetingsByRecommendationId.set(recommendationId, meetings);
  }

  return meetingsByRecommendationId;
}

function normalizeTalentOpportunitySavedStageValue(value: unknown) {
  return value === "saved" ||
    value === "applied" ||
    value === "connected" ||
    value === "offer" ||
    value === "closed" ||
    value === "hidden"
    ? value
    : null;
}

async function fetchTalentRoleActivitiesForHistoryItems(args: {
  admin: AdminClient;
  items: Pick<TalentOpportunityHistoryItem, "roleId">[];
  userId: string;
}) {
  const roleIds = Array.from(
    new Set(args.items.map((item) => item.roleId).filter(Boolean))
  );
  const activitiesByRoleId = new Map<
    string,
    TalentRoleActivityItem[]
  >();
  if (roleIds.length === 0) return activitiesByRoleId;

  type PublicProgress = {
    created_at: string | null;
    id: string | null;
    kind: string | null;
    metadata: Json | null;
    role_id: string | null;
    text: string | null;
  };
  const rows: PublicProgress[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await ((
      args.admin.from("talent_progress" as any) as any
    )
      .select("id,role_id,kind,text,metadata,created_at")
      .eq("talent_id", args.userId)
      .eq("open_to_talent", true)
      .in("role_id", roleIds)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + 499) as any);
    if (error) throw new Error(error.message ?? "Failed to load role activity");
    const page = coerceJsonArray<PublicProgress>(data);
    rows.push(...page);
    if (page.length < 500) break;
  }

  for (const row of rows) {
    const id = String(row.id ?? "").trim();
    const roleId = String(row.role_id ?? "").trim();
    const kind = String(row.kind ?? "").trim();
    const createdAt = String(row.created_at ?? "").trim();
    if (!id || !roleId || !kind || !createdAt) continue;
    const metadata =
      row.metadata &&
      typeof row.metadata === "object" &&
      !Array.isArray(row.metadata)
        ? row.metadata
        : {};
    const activities = activitiesByRoleId.get(roleId) ?? [];
    activities.push({
      content: String(row.text ?? "").trim() || null,
      createdAt,
      id,
      kind,
      previousStage: normalizeTalentOpportunitySavedStageValue(
        metadata.previousStage
      ),
      savedStage: normalizeTalentOpportunitySavedStageValue(
        metadata.savedStage
      ),
    });
    activitiesByRoleId.set(roleId, activities);
  }

  return activitiesByRoleId;
}

async function fetchLatestTalentRoleMemos(args: {
  admin: AdminClient;
  items: TalentOpportunityHistoryItem[];
  userId: string;
}) {
  const roleIds = Array.from(new Set(args.items.map((item) => item.roleId)));
  const result = new Map<string, string>();
  if (!roleIds.length) return result;
  for (let offset = 0; result.size < roleIds.length; offset += 500) {
    const { data, error } = await ((args.admin.from("talent_progress" as any) as any)
      .select("id,role_id,text")
      .eq("talent_id", args.userId)
      .eq("kind", "memo")
      .eq("open_to_talent", true)
      .in("role_id", roleIds)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + 499) as any);
    if (error) throw new Error(error.message ?? "Failed to load role memos");
    const page = coerceJsonArray<{ role_id: string; text: string }>(data);
    for (const row of page) {
      if (!result.has(row.role_id)) result.set(row.role_id, row.text);
    }
    if (page.length < 500) break;
  }
  return result;
}

function normalizeCompanyRequestIntroRelayStatus(value: unknown) {
  const status = String(value ?? "").trim();
  return ["cancelled", "failed", "queued", "sent"].includes(status)
    ? (status as TalentCompanyRequestIntroProgressFacts["latestCandidateRelayStatus"])
    : null;
}

async function fetchCompanyRequestIntroProgressForHistoryItems(args: {
  admin: AdminClient;
  items: TalentOpportunityHistoryItem[];
  userId: string;
}) {
  const recommendationIds = args.items
    .filter(
      (item) =>
        item.opportunityType === OpportunityType.IntroRequest &&
        item.feedback === "positive"
    )
    .map((item) => item.id);
  const progressByRecommendationId = new Map<
    string,
    TalentCompanyRequestIntroProgressFacts
  >();
  if (recommendationIds.length === 0) return progressByRecommendationId;

  const [introResult, requestResult, relayResult] = await Promise.all([
    (args.admin.from("company_intro_candidates" as any) as any)
      .select(
        "recommendation_id,status,requested_at,talent_decision_at,connected_at,updated_at"
      )
      .eq("talent_id", args.userId)
      .in("recommendation_id", recommendationIds),
    (args.admin.from("company_talent_requests" as any) as any)
      .select(
        "recommendation_id,created_at,deliveries:contact_queue(type,status,sent_at,updated_at)"
      )
      .eq("talent_id", args.userId)
      .in("recommendation_id", recommendationIds)
      .order("created_at", { ascending: false }),
    (args.admin.from("company_talent_relays" as any) as any)
      .select(
        "recommendation_id,created_at,deliveries:contact_queue(type,status,sent_at,updated_at)"
      )
      .in("recommendation_id", recommendationIds)
      .order("created_at", { ascending: false }),
  ]);
  if (introResult.error) {
    console.warn("[TalentOpportunity] failed to load Request Intro facts", {
      error: introResult.error.message ?? "Unknown error",
      userId: args.userId,
    });
    return progressByRecommendationId;
  }
  if (requestResult.error) {
    console.warn("[TalentOpportunity] failed to load company contact facts", {
      error: requestResult.error.message ?? "Unknown error",
      userId: args.userId,
    });
  }
  if (relayResult.error) {
    console.warn("[TalentOpportunity] failed to load candidate relay facts", {
      error: relayResult.error.message ?? "Unknown error",
      userId: args.userId,
    });
  }

  const latestCompanyContactByRecommendationId = new Map<string, string>();
  for (const row of coerceJsonArray<any>(requestResult.data)) {
    const recommendationId = String(row.recommendation_id ?? "").trim();
    if (!recommendationId) continue;
    const sentAt = (Array.isArray(row.deliveries) ? row.deliveries : [])
      .filter(
        (delivery: any) =>
          delivery?.type === "company_request_candidate_delivery" &&
          delivery?.status === "sent" &&
          delivery?.sent_at
      )
      .map((delivery: any) => String(delivery.sent_at))
      .sort((left: string, right: string) => right.localeCompare(left))[0];
    if (
      sentAt &&
      !latestCompanyContactByRecommendationId.has(recommendationId)
    ) {
      latestCompanyContactByRecommendationId.set(recommendationId, sentAt);
    }
  }

  const latestRelayByRecommendationId = new Map<
    string,
    {
      createdAt: string | null;
      status: TalentCompanyRequestIntroProgressFacts["latestCandidateRelayStatus"];
    }
  >();
  for (const row of coerceJsonArray<any>(relayResult.data)) {
    const recommendationId = String(row.recommendation_id ?? "").trim();
    if (
      !recommendationId ||
      latestRelayByRecommendationId.has(recommendationId)
    ) {
      continue;
    }
    const delivery = (Array.isArray(row.deliveries) ? row.deliveries : [])
      .filter((item: any) => item?.type === "company_contact_company_delivery")
      .sort((left: any, right: any) =>
        String(right?.updated_at ?? "").localeCompare(
          String(left?.updated_at ?? "")
        )
      )[0];
    latestRelayByRecommendationId.set(recommendationId, {
      createdAt: String(row.created_at ?? "").trim() || null,
      status: normalizeCompanyRequestIntroRelayStatus(delivery?.status),
    });
  }

  for (const row of coerceJsonArray<any>(introResult.data)) {
    const recommendationId = String(row.recommendation_id ?? "").trim();
    if (!recommendationId) continue;
    const status = String(row.status ?? "").trim();
    const latestRelay = latestRelayByRecommendationId.get(recommendationId);
    progressByRecommendationId.set(recommendationId, {
      canRelayToCompany: ["connecting", "connected"].includes(status),
      connectedAt: String(row.connected_at ?? "").trim() || null,
      connectionId: `recommendation:${recommendationId}`,
      latestCandidateRelayAt: latestRelay?.createdAt ?? null,
      latestCandidateRelayStatus: latestRelay?.status ?? null,
      latestCompanyContactAt:
        latestCompanyContactByRecommendationId.get(recommendationId) ?? null,
      origin: "company_request_intro",
      requestedAt: String(row.requested_at ?? "").trim() || null,
      status,
      talentAcceptedAt: String(row.talent_decision_at ?? "").trim() || null,
    });
  }
  return progressByRecommendationId;
}

export function resolveHistorySavedStage(
  item: Pick<TalentOpportunityHistoryItem, "savedStage" | "isInternal" | "feedback" | "status">,
  tags: RawTalentOpportunityTagRow[]
): TalentOpportunitySavedStage | null {
  if (item.isInternal && item.feedback === null && item.status.trim().toLowerCase() === "ended") {
    return "hidden";
  }
  // Personal progress is editable. Company tags only fill legacy rows without
  // a saved stage; they must not replace the user's persisted selection.
  if (!item.isInternal || item.feedback !== "positive" || item.savedStage !== null) {
    return item.savedStage;
  }
  const { stage } = resolveInternalProgressStageFromTags(tags);
  if (stage === "process_stopped" || stage === "archived" || stage === "rejected" ||
      (["ended", "deleted"].includes(item.status.toLowerCase()) && stage !== "final_offer")) {
    return "closed";
  }
  return item.savedStage;
}

/** Company opportunities with someone found to write to whose mailbox takes mail; a failed read shows 지원하기 everywhere. */
async function readContactReadyCompanies(args: { admin: AdminClient; items: TalentOpportunityHistoryItem[] }) {
  const ids = [...new Set(args.items.filter((item) => item.targetKind === "company").map((item) => item.roleId))];
  if (!ids.length) return new Set<string>();
  const { contactEmailUsable, readCompanyContacts } = await import("@/lib/career/companies/contacts");
  const contacts = await readCompanyContacts(args.admin as any, ids).catch((error) => {
    console.warn("[career/history] company contacts unavailable", error instanceof Error ? error.message : String(error));
    return new Map<string, CompanyContact[]>();
  });
  return new Set(ids.filter((id) => (contacts.get(id) ?? []).some(contactEmailUsable)));
}

async function enrichTalentOpportunityHistoryItems(args: {
  admin: AdminClient;
  includeActivityTimeline?: boolean;
  items: TalentOpportunityHistoryItem[];
  userId: string;
}) {
  if (args.items.length === 0) return args.items;

  const internalRoleIds = [
    ...new Set(
      args.items
        .filter((item) => item.sourceType === "internal")
        .map((item) => item.roleId)
    ),
  ];
  const { readAcceptanceSelections } =
    await import("@/lib/agentContacts/materialSelection");
  const materials = await readAcceptanceSelections(
    args.admin,
    args.userId,
    internalRoleIds
  );
  const rootRead = internalRoleIds.length
    ? await (args.admin.from as any)("talent_opportunity_recommendation")
        .select("id,agent_introduction_root_id")
        .eq("talent_id", args.userId)
        .in(
          "id",
          args.items
            .filter((item) => item.sourceType === "internal")
            .map((item) => item.id)
        )
    : { data: [], error: null };
  if (rootRead.error) throw rootRead.error;
  const introductionRoots = new Map<string, string>(
    (rootRead.data ?? [])
      .filter((r: any) => r.agent_introduction_root_id)
      .map((r: any) => [r.id, r.agent_introduction_root_id])
  );

  const [
    tagsByRoleId,
    eventsByRoleId,
    meetingsByRecommendationId,
    confirmedMeetingsByRecommendationId,
    activitiesByRoleId,
    latestMemoByRoleId,
    companyRequestIntroProgressByRecommendationId,
  ] = await Promise.all([
    fetchInternalProgressTagsForHistoryItems(args),
    fetchInternalProgressEventsForHistoryItems(args),
    fetchUpcomingMeetingsForHistoryItems(args),
    args.includeActivityTimeline
      ? fetchConfirmedMeetingsForHistoryItems(args)
      : Promise.resolve(new Map<string, TalentOpportunityMeeting[]>()),
    args.includeActivityTimeline
      ? fetchTalentRoleActivitiesForHistoryItems(args)
      : Promise.resolve(new Map<string, TalentRoleActivityItem[]>()),
    fetchLatestTalentRoleMemos(args),
    fetchCompanyRequestIntroProgressForHistoryItems(args),
  ]);
  const contactReadyCompanies = await readContactReadyCompanies(args);

  return args.items.map((item) => ({
    ...item,
    ...(item.sourceType === "internal"
      ? { acceptanceMaterial: materials.get(item.roleId) }
      : {}),
    savedStage: resolveHistorySavedStage(
      item,
      tagsByRoleId.get(item.roleId) ?? []
    ),
    activityTimelineLoaded: Boolean(args.includeActivityTimeline),
    confirmedMeetings: confirmedMeetingsByRecommendationId.get(item.id) ?? [],
    companyRequestIntroProgress:
      companyRequestIntroProgressByRecommendationId.get(item.id) ?? null,
    ...(item.targetKind === "company"
      ? { companyContactReady: contactReadyCompanies.has(item.roleId) }
      : {}),
    internalProgress:
      item.opportunityType === OpportunityType.IntroRequest
        ? null
        : buildInternalRecommendationProgress({
            agentIntroductionRootId: introductionRoots.get(item.id),
            events: eventsByRoleId.get(item.roleId) ?? [],
            item,
            tags: tagsByRoleId.get(item.roleId) ?? [],
          }),
    talentRoleActivities: activitiesByRoleId.get(item.roleId) ?? [],
    talentMemo: latestMemoByRoleId.get(item.roleId) ?? null,
    upcomingMeeting: meetingsByRecommendationId.get(item.id) ?? null,
  }));
}

/** Read the complete owned collection, beyond the Data API's per-request row limit.
 * Search does not hydrate action details or change recommendation state.
 */
export async function fetchTalentOpportunitySearchItems(args: {
  admin: AdminClient;
  locale?: string | null;
  scope?: "new" | "mine";
  userId: string;
}): Promise<OpportunitySearchItem[]> {
  const items: OpportunitySearchItem[] = [];
  const selection = await selectHistory({
    ...args,
    ...(args.scope === "new" ? { historyTab: "new" } : { search: true }),
  });
  for (let offset = 0; offset < selection.length; offset += 100) {
    const page = await readHistoryItems(args, selection.slice(offset, offset + 100));
    const [memos, tags] = await Promise.all([
      fetchLatestTalentRoleMemos({ ...args, items: page }),
      fetchInternalProgressTagsForHistoryItems({ ...args, items: page }),
    ]);
    for (const item of page) {
      const {
        id,
        roleId,
        companyName,
        companyLogoUrl,
        title,
        location,
        description,
        feedback,
        listPosition,
        sourceType,
        opportunityType,
      } = item;
      items.push({
        id,
        roleId,
        companyName,
        companyLogoUrl,
        title,
        location,
        description,
        feedback,
        listPosition,
        sourceType,
        opportunityType,
        savedStage: resolveHistorySavedStage(item, tags.get(roleId) ?? []),
        talentMemo: memos.get(roleId) ?? null,
      });
    }
  }
  return items;
}

type HistorySelection = {
  id: string;
  role_id: string;
  list_position: "current" | "previous";
  list_explanation: string | null;
  saved_stage: TalentOpportunitySavedStage | null;
};

async function selectHistory(
  args: { admin: AdminClient; userId: string } & Parameters<
    typeof historySelectionSql
  >[0]
) {
  const [row] = await executeSql<{ items: HistorySelection[] }>(
    args.admin,
    `${careerOpportunityIndexSql(args.userId, args.roleIds)} SELECT coalesce(jsonb_agg(page),'[]'::jsonb) AS items FROM (${historySelectionSql(args)}) page`,
    1
  );
  if (!row || !Array.isArray(row.items))
    throw new Error("Opportunity history unavailable");
  return row.items;
}

async function readHistoryItems(
  args: {
    admin: AdminClient;
    userId: string;
    locale?: string | null;
    includeActivityTimeline?: boolean;
  },
  selection: HistorySelection[]
) {
  if (!selection.length) return [];
  const rows = new Map<string, RawRecommendationRow>();
  // Match the history API page size, avoiding both long ID URLs and Data API truncation.
  for (let offset = 0; offset < selection.length; offset += 100) {
    const { data, error } = await (args.admin.from("talent_opportunity_recommendation") as any)
      .select(TALENT_OPPORTUNITY_HISTORY_SELECT)
      .eq("talent_id", args.userId).in("id", selection.slice(offset, offset + 100).map(row => row.id));
    if (error) throw new Error(error.message);
    for (const row of coerceJsonArray<RawRecommendationRow>(data)) rows.set(row.id, row);
  }
  const items = selection.flatMap((selected) => {
    const row = rows.get(selected.id);
    const item = row
      // The index selects a page. Personal progress comes from the newer row
      // read, never from that earlier selection; display stages are derived below.
      ? mapRecommendationRow({ ...row, list_position: selected.list_position, list_explanation: selected.list_explanation }, args.locale)
      : null;
    return item ? [item] : [];
  });
  if (process.env.NODE_ENV === "development") {
    const scores = await readRecommendationRankingScores({
      admin: args.admin,
      userId: args.userId,
      recommendations: items
        .filter((item) => item.sourceType === "external")
        .map(({ id, roleId }) => ({
          id,
          roleId,
          evaluationId: getJsonRecord(rows.get(id)?.evidence)?.evaluationId,
        })),
    }).catch((error) => {
      console.warn("[career/history] Unable to read external ranking scores", error);
      return new Map<string, number | null>();
    });
    return items.map((item) =>
      scores.has(item.id)
        ? { ...item, externalRankingScore: scores.get(item.id) }
        : item
    );
  }
  return items;
}

async function hydrateHistory(args: Parameters<typeof readHistoryItems>[0], selection: HistorySelection[]) {
  const items = await readHistoryItems(args, selection);
  return enrichTalentOpportunityHistoryItems({ ...args, items });
}

export async function fetchTalentOpportunityHistory(args: {
  admin: AdminClient;
  feedback?: "like" | "dislike" | null;
  historyTab?: TalentOpportunityHistoryTab;
  limit?: number;
  locale?: string | null;
  offset?: number;
  sourceType?: TalentOpportunitySourceType;
  userId: string;
}) {
  const selection = await selectHistory({ ...args, latestFirst: true });
  return hydrateHistory(args, selection);
}

export async function fetchTalentOpportunitySavedStageHistoryPages(args: {
  admin: AdminClient;
  limit?: number;
  locale?: string | null;
  offset?: number;
  savedStages: TalentOpportunitySavedStage[];
  userId: string;
  includeCounts?: boolean;
}): Promise<TalentOpportunitySavedStageHistoryPages> {
  const stages = [...new Set(args.savedStages)];
  const { limit, offset } = historyPageBounds(args);
  const selections = stages.map(
    (savedStage) => `${sqlLiteral(savedStage)},(
    SELECT coalesce(jsonb_agg(page),'[]'::jsonb) FROM (${historySelectionSql({
      historyTab: "saved",
      savedStage,
      limit: limit ? limit + 1 : 0,
      offset,
    })}) page)`
  );
  const [rows, counts] = await Promise.all([
    stages.length
      ? executeSql<{ pages: Record<string, HistorySelection[]> }>(
          args.admin,
          `${careerOpportunityIndexSql(args.userId)} SELECT jsonb_build_object(${selections.join(",")}) AS pages`,
          1
        )
      : Promise.resolve<{ pages: Record<string, HistorySelection[]> }[]>([
          { pages: {} },
        ]),
    args.includeCounts === false
      ? Promise.resolve(null)
      : fetchTalentOpportunityHistoryCountsFallback(args),
  ]);
  const selected = rows[0]?.pages;
  if (!selected) throw new Error("Opportunity history unavailable");
  const selection = stages.flatMap((stage) => selected[stage].slice(0, limit));
  const items = new Map(
    (await hydrateHistory(args, selection)).map((item) => [item.id, item])
  );
  const pages = Object.fromEntries(
    stages.map((stage) => [
      stage,
      {
        counts: null,
        limit,
        offset,
        items: selected[stage]
          .slice(0, limit)
          .flatMap((row) => (items.has(row.id) ? [items.get(row.id)!] : [])),
        nextOffset: selected[stage].length > limit ? offset + limit : null,
      },
    ])
  );
  return { counts, pages };
}

function historyPageBounds(args: { limit?: number; offset?: number }) {
  return {
    limit:
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.max(0, Math.min(Math.floor(args.limit), 100))
        : 10,
    offset:
      typeof args.offset === "number" && Number.isFinite(args.offset)
        ? Math.max(0, Math.floor(args.offset))
        : 0,
  };
}

export async function fetchTalentOpportunityHistoryPage(args: {
  admin: AdminClient;
  feedback?: "dislike";
  historyTab?: TalentOpportunityHistoryTab;
  latestFirst?: boolean;
  limit?: number;
  locale?: string | null;
  offset?: number;
  savedStage?: TalentOpportunitySavedStageFilter;
  userId: string;
  includeCounts?: boolean;
}): Promise<TalentOpportunityHistoryPage> {
  const { limit, offset } = historyPageBounds(args);
  const [selection, counts] = await Promise.all([
    limit
      ? selectHistory({ ...args, limit: limit + 1, offset })
      : Promise.resolve([]),
    args.includeCounts === false
      ? Promise.resolve(null)
      : fetchTalentOpportunityHistoryCountsFallback(args),
  ]);
  const items = await hydrateHistory(args, selection.slice(0, limit));
  return {
    items,
    counts,
    limit,
    offset,
    nextOffset: selection.length > limit ? offset + limit : null,
  };
}

export async function fetchTalentOpportunityHistoryByIds(args: {
  admin: AdminClient;
  ids: string[];
  includeActivityTimeline?: boolean;
  locale?: string | null;
  userId: string;
}) {
  if (!args.ids.length) return [];
  return hydrateHistory(args, await selectHistory(args));
}

export async function fetchTalentOpportunityHistoryByRoleIds(args: {
  admin: AdminClient;
  includeActivityTimeline?: boolean;
  locale?: string | null;
  roleIds: string[];
  userId: string;
}) {
  if (!args.roleIds.length) return [];
  const items = await hydrateHistory(args, await selectHistory(args));
  const byRoleId = new Map<string, TalentOpportunityHistoryItem>();
  for (const item of items)
    if (!byRoleId.has(item.roleId)) byRoleId.set(item.roleId, item);
  return [...new Set(args.roleIds)].flatMap((id) =>
    byRoleId.has(id) ? [byRoleId.get(id)!] : []
  );
}

/** The detail timeline of an opportunity the browser already has: the user's own
 * open activity on the role and confirmed meetings of the recommendation. */
export async function fetchTalentOpportunityActivityTimeline(args: {
  admin: AdminClient;
  recommendationId: string;
  roleId: string;
  userId: string;
}) {
  const items = [{ id: args.recommendationId, roleId: args.roleId }];
  const [meetings, activities] = await Promise.all([
    fetchConfirmedMeetingsForHistoryItems({ ...args, items }),
    fetchTalentRoleActivitiesForHistoryItems({ ...args, items }),
  ]);
  return {
    confirmedMeetings: meetings.get(args.recommendationId) ?? [],
    talentRoleActivities: activities.get(args.roleId) ?? [],
  };
}

/** Cards for companies that are not yet this person's opportunities, in the order given. */
export async function fetchTalentCompanyCardsByWorkspaceIds(args: {
  admin: AdminClient;
  companyWorkspaceIds: string[];
}) {
  const ids = Array.from(new Set(args.companyWorkspaceIds.filter(Boolean)));
  if (ids.length === 0) return [];
  const { data, error } = await ((
    args.admin.from("company_workspace" as any) as any
  )
    .select(TARGET_COMPANY_SELECT)
    .in("company_workspace_id", ids) as any);
  if (error) throw new Error(error.message ?? "Failed to load company cards");

  const recommendedAt = new Date().toISOString();
  const byId = new Map(
    coerceJsonArray<NonNullable<RawRecommendationRow["target_company"]>>(data).map((workspace) => [
      workspace.company_workspace_id,
      mapCompanyRecommendationRow(
        {
          clicked_at: null,
          created_at: recommendedAt,
          feedback: null,
          feedback_at: null,
          feedback_reason: null,
          fit_reasons: [],
          fit_summary: null,
          id: "",
          kind: "",
          opportunity_type: OpportunityType.Company,
          preference_fit: null,
          rank: null,
          role_id: null,
          saved_stage: null,
          score: null,
          tradeoffs: [],
          viewed_at: null,
          company_role: null,
        },
        workspace
      ),
    ])
  );
  return ids
    .map((id) => byId.get(id))
    .filter((item): item is TalentOpportunityHistoryItem => item !== undefined);
}

export async function fetchTalentPostingCardsByRoleIds(args: {
  admin: AdminClient;
  locale?: string | null;
  roleIds: string[];
  userId: string;
}) {
  const roleIds = Array.from(
    new Set(
      args.roleIds
        .map((id) => normalizePostingRoleId(id))
        .filter((id) => id && isPostingRoleId(id))
    )
  );
  if (roleIds.length === 0) return [];

  const { data, error } = await ((
    args.admin.from("company_roles" as any) as any
  )
    .select(TALENT_POSTING_ROLE_SELECT)
    .in("role_id", roleIds)
    .eq("talent_opportunity_recommendation.talent_id", args.userId) as any);

  if (error) {
    throw new Error(error.message ?? "Failed to load posting cards");
  }

  const fallbackRecommendedAt = new Date().toISOString();
  const byRoleId = new Map(
    coerceJsonArray<RawPostingRoleRow>(data)
      .map((row) => mapPostingRoleRow(row, fallbackRecommendedAt, args.locale))
      .filter((item): item is TalentOpportunityHistoryItem => item !== null)
      .map((item) => [item.roleId, item])
  );

  return roleIds
    .map((roleId) => byRoleId.get(roleId))
    .filter((item): item is TalentOpportunityHistoryItem => item !== undefined);
}

async function ensureTalentOpportunityRecommendationForPostingRole(args: {
  admin: AdminClient;
  allowInternalRecommendationCreation?: boolean;
  roleId: string;
  userId: string;
}) {
  const roleId = String(args.roleId ?? "").trim();
  if (!roleId) {
    throw new Error("roleId is required");
  }

  const { data: existing, error: existingError } = await ((
    args.admin.from("talent_opportunity_recommendation" as any) as any
  )
    .select("id")
    .eq("talent_id", args.userId)
    .eq("role_id", roleId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle() as any);

  if (existingError) {
    throw new Error(
      existingError.message ?? "Failed to load existing recommendation"
    );
  }

  const existingId = String(existing?.id ?? "").trim();
  if (existingId) return existingId;

  const { data: role, error: roleError } = await ((
    args.admin.from("company_roles" as any) as any
  )
    .select("role_id, source_type")
    .eq("role_id", roleId)
    .maybeSingle() as any);

  if (roleError) {
    throw new Error(roleError.message ?? "Failed to load posting role");
  }
  if (!role) {
    throw new Error("Posting role not found");
  }

  const sourceType = normalizeSourceType(role.source_type);
  if (
    sourceType === "internal" &&
    args.allowInternalRecommendationCreation !== true
  ) {
    throw new Error("internal_role_review_required");
  }
  const opportunityType =
    sourceType === "internal"
      ? OpportunityType.InternalRecommendation
      : OpportunityType.ExternalJd;
  const { data: inserted, error: insertError } = await ((
    args.admin.from("talent_opportunity_recommendation" as any) as any
  )
    .insert({
      evidence: [],
      fit_reasons: [],
      opportunity_type: opportunityType,
      preference_fit: {},
      role_id: roleId,
      talent_id: args.userId,
      tradeoffs: [],
    })
    .select("id")
    .single() as any);

  if (insertError) {
    throw new Error(
      insertError.message ?? "Failed to create posting recommendation"
    );
  }

  const insertedId = String(inserted?.id ?? "").trim();
  if (!insertedId) {
    throw new Error("Created posting recommendation is missing id");
  }
  return insertedId;
}

async function resolvePositiveFeedbackSavedStage(args: {
  admin: AdminClient;
  opportunityId: string;
  requestedSavedStage?: TalentOpportunitySavedStage | null;
  userId: string;
}) {
  if (args.requestedSavedStage !== undefined) {
    return args.requestedSavedStage;
  }

  const { data, error } = await ((
    args.admin.from("talent_opportunity_recommendation" as any) as any
  )
    .select("company_role:company_roles!inner(source_type)")
    .eq("talent_id", args.userId)
    .eq("id", args.opportunityId)
    .maybeSingle() as any);

  if (error) {
    throw new Error(
      error.message ?? "Failed to resolve opportunity source type"
    );
  }

  const relation = Array.isArray(data?.company_role)
    ? data.company_role[0]
    : data?.company_role;
  return relation?.source_type === "internal" ? "connected" : null;
}

export class InternalRoleAcceptanceError extends Error {
  reason: string;

  currentRecommendationId: string | null;

  constructor(reason: string, currentRecommendationId: string | null = null) {
    super(`Internal role recommendation acceptance was not applied: ${reason}`);
    this.currentRecommendationId = currentRecommendationId;
    this.name = "InternalRoleAcceptanceError";
    this.reason = reason;
  }
}

export async function assertCurrentTalentRecommendation(args: {
  admin: AdminClient;
  userId: string;
  recommendationId: string;
}) {
  const { data: currentId, error } = await args.admin.rpc(
    "current_talent_recommendation_for_talent_v1",
    { p_talent_id: args.userId, p_recommendation_id: args.recommendationId }
  );
  if (error) throw error;
  if (currentId && currentId !== args.recommendationId) {
    throw new InternalRoleAcceptanceError("internal_recommendation_superseded", currentId);
  }
}

export type TalentOpportunityStageActor = "user" | "harper" | "harper_submission";

export async function updateTalentOpportunityHistoryItem(args: {
  acceptanceMaterial?: {
    materialId: string | null;
    assignmentRevision: number;
    selectionRef?: string;
    profileTitle?: string;
    documentNames?: string[];
  };
  action: "feedback" | "saved_stage" | "view" | "click" | "memo";
  admin: AdminClient;
  clearEmailAcceptanceConfirmation?: boolean;
  emailAcceptanceConfirmation?: Json | null;
  feedback?: TalentOpportunityFeedback | null;
  feedbackReason?: string | null;
  opportunityId: string;
  recordTalentRoleActivity?: boolean;
  savedStage?: TalentOpportunitySavedStage | null;
  /** Who moved the stage: the candidate on the page, Harper from the conversation, or a confirmed submission run. */
  stageActor?: TalentOpportunityStageActor;
  talentMemo?: string | null;
  userId: string;
}) {
  const rawOpportunityId = String(args.opportunityId ?? "").trim();
  const postingRoleId = getPostingRoleIdFromOpportunityId(rawOpportunityId);
  if (postingRoleId && args.action === "feedback" && args.feedback === "keep") {
    throw new Error("keep_requires_internal_recommendation");
  }
  const opportunityId = postingRoleId
    ? await ensureTalentOpportunityRecommendationForPostingRole({
        admin: args.admin,
        allowInternalRecommendationCreation: !(
          args.action === "feedback" &&
          (args.feedback === "positive" || args.feedback === "keep")
        ),
        roleId: postingRoleId,
        userId: args.userId,
      })
    : rawOpportunityId;
  if (!opportunityId) {
    throw new Error("opportunityId is required");
  }

  const now = new Date().toISOString();

  // Read alongside the check below: both are round trips and neither needs the other.
  const recommendationTypeRead =
    args.action === "feedback" &&
    (args.feedback === "positive" || args.feedback === "negative")
      ? Promise.resolve(
          (args.admin.from("talent_opportunity_recommendation" as any) as any)
            .select(
              "opportunity_type, company_role:company_roles!inner(source_type)"
            )
            .eq("id", opportunityId)
            .eq("talent_id", args.userId)
            .maybeSingle()
        )
      : null;

  if (args.action === "feedback" || args.action === "saved_stage") {
    await assertCurrentTalentRecommendation({
      ...args,
      recommendationId: opportunityId,
    });
  }

  if (args.action === "memo") {
    const content = String(args.talentMemo ?? "").trim();
    if (!content) throw new Error("Memo content is required");
    const { error } = await (args.admin.rpc as any)(
      "append_talent_role_memo_activity_v1",
      {
        p_content: content,
        p_recommendation_id: opportunityId,
        p_talent_id: args.userId,
      }
    );
    if (error) {
      throw new Error(error.message ?? "Failed to add talent role memo");
    }
    return { ok: true, opportunityId, updatedAt: now };
  }

  if (args.action === "saved_stage") {
    if (!args.savedStage) throw new Error("savedStage is required");
    const { error } = await (args.admin.rpc as any)(
      "move_talent_role_saved_stage_v2",
      {
        p_actor: args.stageActor ?? null,
        p_record_activity: args.recordTalentRoleActivity !== false,
        p_recommendation_id: opportunityId,
        p_saved_stage: args.savedStage,
        p_talent_id: args.userId,
      }
    );
    if (error) {
      if (error.message === "internal_recommendation_superseded") {
        await assertCurrentTalentRecommendation({
          ...args,
          recommendationId: opportunityId,
        });
      }
      throw new Error(error.message ?? "Failed to move talent role stage");
    }
    return { ok: true, opportunityId, updatedAt: now };
  }

  if (args.action === "feedback") {
    let isInternalRecommendation = false;
    if (recommendationTypeRead) {
      const { data: recommendationType, error: recommendationTypeError } =
        await recommendationTypeRead;
      if (recommendationTypeError) throw recommendationTypeError;
      const companyRole = Array.isArray(recommendationType?.company_role)
        ? recommendationType.company_role[0]
        : recommendationType?.company_role;
      isInternalRecommendation = companyRole?.source_type === "internal";
      // An internal introduction (a Harper card or a company Intro request) is
      // accepted only with its agent letter: contact_company acceptIntroduction
      // (agentContacts/store.ts), reached from the button, chat and email paths.
      if (args.feedback === "positive" && isInternalRecommendation) {
        throw new InternalRoleAcceptanceError("introduction_requires_agent_contact");
      }
      if (
        recommendationType?.opportunity_type === OpportunityType.IntroRequest
      ) {
        const decision = await decideTalentCompanyIntro({
          acceptanceMaterial: args.acceptanceMaterial,
          decision: args.feedback === "positive" ? "accept" : "decline",
          emailAcceptanceConfirmation: args.emailAcceptanceConfirmation ?? null,
          feedbackReason: args.feedbackReason ?? null,
          recommendationId: opportunityId,
          talentId: args.userId,
        });
        return {
          ok: true,
          opportunityId,
          updatedAt: decision.updatedAt,
        };
      }
    }
    const savedStage =
      args.feedback === "keep"
        ? "saved"
        : args.feedback === "positive"
          ? await resolvePositiveFeedbackSavedStage({
              admin: args.admin,
              opportunityId,
              requestedSavedStage: args.savedStage,
              userId: args.userId,
            })
          : null;
    const { error } = await (args.admin.rpc as any)(
      "update_talent_role_feedback_v2",
      {
        p_feedback: toDatabaseFeedback(args.feedback),
        p_source: "career",
        p_feedback_at: args.feedback ? now : null,
        p_feedback_reason: args.feedback
          ? String(args.feedbackReason ?? "").trim() || null
          : null,
        p_recommendation_id: opportunityId,
        p_saved_stage: savedStage,
        p_talent_id: args.userId,
      }
    );
    if (error) {
      if (error.message === "internal_recommendation_superseded") {
        await assertCurrentTalentRecommendation({
          ...args,
          recommendationId: opportunityId,
        });
      }
      throw new Error(error.message ?? "Failed to update opportunity feedback");
    }

    if (
      args.feedback !== "keep" &&
      (args.emailAcceptanceConfirmation !== undefined ||
        args.clearEmailAcceptanceConfirmation)
    ) {
      const { error: confirmationError } = await ((
        args.admin.from("talent_opportunity_recommendation" as any) as any
      )
        .update({
          email_acceptance_confirmation: args.emailAcceptanceConfirmation ?? {},
        })
        .eq("talent_id", args.userId)
        .eq("id", opportunityId) as any);
      if (confirmationError) {
        console.warn(
          "[TalentOpportunity] failed to clear email acceptance confirmation",
          {
            error:
              confirmationError.message ??
              "Failed to clear email acceptance confirmation",
            opportunityId,
            userId: args.userId,
          }
        );
      }
    }

    return { ok: true, opportunityId, updatedAt: now };
  }

  const payload: Record<string, unknown> = {};

  if (args.action === "view") {
    payload.viewed_at = now;
  } else {
    payload.clicked_at = now;
  }

  const { error } = await ((
    args.admin.from("talent_opportunity_recommendation" as any) as any
  )
    .update(payload)
    .eq("talent_id", args.userId)
    .eq("id", opportunityId)
    // Preserve first interaction for fixed-window recommendation measurement.
    .is(args.action === "view" ? "viewed_at" : "clicked_at", null) as any);

  if (error) {
    throw new Error(error.message ?? "Failed to update opportunity state");
  }

  return { ok: true, opportunityId, updatedAt: now };
}
