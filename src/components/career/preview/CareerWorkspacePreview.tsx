// career-i18n-skip-file: Internal developer controls and synthetic preview copy.
import {
  CareerOpenFormsSnapshotContext,
  type CareerOpenFormsSnapshot,
} from "@/hooks/career/useCareerOpenForms";
import type { User } from "@supabase/supabase-js";
import { useRouter } from "next/router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import {
  CareerChatPanelProvider,
  type CareerChatPanelContextValue,
} from "@/components/career/CareerChatPanelContext";
import {
  CareerSidebarProvider,
  type CareerSidebarContextValue,
} from "@/components/career/CareerSidebarContext";
import CareerSettingsModal from "@/components/career/CareerSettingsModal";
import CareerWorkspaceScreen from "@/components/career/CareerWorkspaceScreen";
import {
  isCareerWorkspaceTab,
  type CareerWorkspaceTab,
} from "@/components/career/CareerWorkspaceNav";
import {
  CareerOpportunityType,
  type CareerHistoryOpportunity,
  type CareerMessage,
  type CareerTalentDocument,
  type CareerTalentInsights,
  type CareerTalentPreferences,
  type CareerTalentProfile,
} from "@/components/career/types";
import { getCareerDefaultSavedStageForOpportunity } from "@/components/career/opportunityTypeMeta";
import { deriveHistoryOpportunityCounts } from "@/hooks/career/careerSessionData";
import type { CareerEngagementType } from "@/hooks/career/useCareerTalentSettings";
import {
  DEFAULT_TALENT_GET_EXTERNAL_RECOMMENDATION,
  DEFAULT_TALENT_GET_INTERNAL_RECOMMENDATION,
  DEFAULT_TALENT_PERIODIC_INTERVAL_DAYS,
  DEFAULT_TALENT_RECOMMENDATION_BATCH_SIZE,
} from "@/lib/talentOnboarding/recommendationSettings";
import { cn } from "@/lib/utils";
import { useCareerT } from "@/i18n/useCareerT";
import type { CareerPendingAction } from "@/lib/career/pendingActions";
import {
  getCareerWaitingConnection,
  isCareerDecisionAction,
  type CareerTasksSnapshot,
} from "@/lib/career/taskItems";
import { ENABLE_NEW_OPPORTUNITY_COMPANY_ROLE_SWITCHER } from "@/components/career/history/NewOpportunityCompanyRoleSwitcher";
import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";

type CareerT = ReturnType<typeof useCareerT>;

const PREVIEW_NOW = Date.now();
const previewDate = (offsetMs = 0) =>
  new Date(PREVIEW_NOW + offsetMs).toISOString();
const previewDaysAgo = (days: number) =>
  previewDate(-days * 24 * 60 * 60 * 1000);
const previewHoursAgo = (hours: number) => previewDate(-hours * 60 * 60 * 1000);
const previewMinutesAfter = (minutes: number) =>
  previewDate(minutes * 60 * 1000);
const previewMinutesAgo = (minutes: number) => previewDate(-minutes * 60 * 1000);

// Delegated applications in three states so the progress panel above the composer shows here.
const PREVIEW_APPLICATIONS: CareerApplicationProgress[] = [
  {
    id: "preview-application-a",
    companyName: "A사",
    title: "백엔드 엔지니어",
    status: "submitted",
    steps: [
      { key: "fill", state: "done", at: previewMinutesAgo(25) },
      { key: "confirm", state: "skipped", at: previewMinutesAgo(25) },
      { key: "submit", state: "done", at: previewMinutesAgo(12) },
    ],
    updatedAt: previewMinutesAgo(12),
    submittedAt: previewMinutesAgo(12),
  },
  {
    id: "preview-application-b",
    companyName: "B사",
    title: "데이터 엔지니어",
    status: "needs_you",
    action: { kind: "answer_form", formId: 900002 },
    steps: [
      {
        key: "fill",
        state: "done",
        at: previewMinutesAgo(6),
        subSteps: [{ key: "login", state: "done", site: "원티드", at: previewMinutesAgo(18) }],
      },
      { key: "confirm", state: "current", at: previewMinutesAgo(6), questions: 2 },
      { key: "submit", state: "todo" },
    ],
    updatedAt: previewMinutesAgo(6),
  },
  {
    id: "preview-application-c",
    companyName: "C사",
    title: "ML 엔지니어",
    status: "running",
    steps: [
      { key: "fill", state: "current", at: previewMinutesAgo(1) },
      { key: "confirm", state: "todo" },
      { key: "submit", state: "todo" },
    ],
    updatedAt: previewMinutesAgo(1),
  },
];
const PREVIEW_OPEN_FORMS: CareerOpenFormsSnapshot = {
  completionCursor: null,
  forms: [],
  latestMessageId: null,
  pending: 0,
  activities: [],
  applications: PREVIEW_APPLICATIONS,
};

type CareerWorkspaceHistoryTarget = {
  historyTab: "new" | "saved" | "archived";
  roleId?: string;
  savedStage?:
    | "all"
    | "saved"
    | "applied"
    | "connected"
    | "offer"
    | "closed"
    | "hidden";
};

const mockUser = {
  id: "career-preview-user",
  email: "preview@harper.ai",
  aud: "authenticated",
  app_metadata: {},
  user_metadata: {
    name: "Preview Candidate",
    full_name: "Preview Candidate",
  },
  created_at: previewDate(),
} as User;

const initialTalentPreferences: CareerTalentPreferences = {
  engagementTypes: ["full_time", "fractional"],
  getExternalRecommendation: DEFAULT_TALENT_GET_EXTERNAL_RECOMMENDATION,
  getInternalRecommendation: DEFAULT_TALENT_GET_INTERNAL_RECOMMENDATION,
  isOnboardingDone: true,
  periodicIntervalDays: DEFAULT_TALENT_PERIODIC_INTERVAL_DAYS,
  recommendationBatchSize: DEFAULT_TALENT_RECOMMENDATION_BATCH_SIZE,
};

const getInitialTalentInsights = (t: CareerT): CareerTalentInsights => ({
  technical_strengths: t(
    "career.preview.career_workspace_preview.1c9yhl3",
    "LLM 제품을 실제 사용자와 맞닿은 환경에 배포하는 일을 주로 해왔고, 모델 품질과 제품 속도를 같이 관리하는 역할을 선호합니다."
  ),
  desired_teams: t(
    "career.preview.career_workspace_preview.0wa8f7a",
    "작은 팀이어도 제품 방향과 기술 의사결정이 빠른 곳을 선호합니다. 의미 없는 AI 포장보다는 실제 사용량이 있는 제품이면 좋겠습니다."
  ),
});

const getInitialTalentProfile = (t: CareerT): CareerTalentProfile => ({
  talentUser: {
    user_id: "career-preview-user",
    email: "preview@harper.ai",
    phone_number: "+82 10-1234-5678",
    name: "Preview Candidate",
    profile_picture: null,
    headline: "Applied AI Engineer focused on shipping agent products",
    bio: t(
      "career.preview.career_workspace_preview.1hcvc0e",
      "사용자와 맞닿은 AI 제품을 빠르게 배포하고, 모델 성능과 제품 UX 사이의 균형을 설계하는 역할을 주로 맡아왔습니다."
    ),
    location: "Seoul, South Korea",
  },
  talentExperiences: [
    {
      id: 1,
      talent_id: "career-preview-user",
      role: "Senior AI Engineer",
      description: t(
        "career.preview.career_workspace_preview.12a8e6s",
        "대화형 agent 제품을 설계하고, retrieval / evaluation / observability 파이프라인을 구축했습니다."
      ),
      employment_type: "Full-time",
      start_date: "2023-01-01",
      end_date: null,
      months: 28,
      company_id: null,
      company_link: null,
      company_name: "Applied AI Startup",
      company_location: "Seoul",
      company_logo: null,
      memo: t(
        "career.preview.career_workspace_preview.0ng3mak",
        "0 to 1 제품 론치 경험"
      ),
    },
    {
      id: 2,
      talent_id: "career-preview-user",
      role: "Software Engineer",
      description: t(
        "career.preview.career_workspace_preview.19rh5dl",
        "데이터 파이프라인과 internal tooling을 개발하며 제품팀과 협업했습니다."
      ),
      employment_type: "Full-time",
      start_date: "2020-02-01",
      end_date: "2022-12-01",
      months: 34,
      company_id: null,
      company_link: null,
      company_name: "Global SaaS Team",
      company_location: "Remote",
      company_logo: null,
      memo: null,
    },
  ],
  talentEducations: [
    {
      id: 1,
      talent_id: "career-preview-user",
      school: "KAIST",
      degree: "M.S.",
      description: "Machine Learning Systems",
      field: "Computer Science",
      start_date: "2018-03-01",
      end_date: "2020-02-01",
      url: null,
      memo: null,
    },
  ],
  talentExtras: [
    {
      title: "Open Source",
      description: t(
        "career.preview.career_workspace_preview.1tenwz4",
        "LLM eval 도구와 agent workflow 패키지 유지보수"
      ),
      date: null,
      memo: null,
    },
  ],
});

const getPreviewConversationTurns = (
  t: CareerT
): Array<Pick<CareerMessage, "role" | "content" | "messageType">> => [
  {
    role: "assistant",
    content: t(
      "career.preview.career_workspace_preview.022alch",
      "온보딩이 끝났어요. 지금은 어떤 기회를 가장 우선해서 보고 싶으세요?"
    ),
    messageType: "chat",
  },
  {
    role: "user",
    content: t(
      "career.preview.career_workspace_preview.1j2um38",
      "글로벌 AI 제품팀에서 지금보다 보상과 책임이 큰 역할을 먼저 보고 싶어요."
    ),
    messageType: "chat",
  },
  {
    role: "assistant",
    content: t(
      "career.preview.career_workspace_preview.0gdmtk0",
      "좋아요. 서울, Remote, SF까지 열어두고 applied AI와 agent product 중심으로 좁혀볼게요."
    ),
    messageType: "chat",
  },
  {
    role: "user",
    content: t(
      "career.preview.career_workspace_preview.19k8ud9",
      "정규직이 우선이고, 강한 fit이면 fractional advisory도 괜찮아요."
    ),
    messageType: "chat",
  },
  {
    role: "assistant",
    content: t(
      "career.preview.career_workspace_preview.0kof53s",
      "반영했어요. 연결 가능한 내부 기회와 공개 포지션을 함께 보고, fit이 강한 것부터 먼저 정리해둘게요."
    ),
    messageType: "chat",
  },
];

function buildPreviewConversationMessages({
  loopKey,
  typing,
  turns,
  visibleCount,
}: {
  loopKey: number;
  typing: boolean;
  turns: Array<Pick<CareerMessage, "role" | "content" | "messageType">>;
  visibleCount: number;
}): CareerMessage[] {
  return turns.slice(0, visibleCount).map((turn, index) => ({
    ...turn,
    id: `preview-loop-${loopKey}-${index}`,
    createdAt: previewMinutesAfter(index),
    typing: typing && index === visibleCount - 1 && turn.role === "assistant",
  }));
}

const getInitialHistoryOpportunities = (
  t: CareerT
): CareerHistoryOpportunity[] => [
  {
    id: "preview-history-1",
    roleId: "preview-role-1",
    title: "Applied AI Engineer",
    companyName: "Harper Portfolio Team",
    companyDescription: t(
      "career.preview.career_workspace_preview.1gp8ljf",
      "작은 제품팀에서 모델 품질과 사용자 경험을 같이 책임지는 팀입니다."
    ),
    companyHomepageUrl: "https://harper.ai",
    companyLinkedinUrl: null,
    companyLogoUrl: null,
    description: t(
      "career.preview.career_workspace_preview.1nzus3x",
      "프로덕트 팀과 바로 붙어 agent 기능을 제품에 배포하고 운영 지표까지 같이 보는 역할입니다."
    ),
    employmentTypes: ["full_time"],
    externalJdUrl: null,
    feedback: null,
    feedbackAt: null,
    feedbackReason: null,
    href: "https://harper.ai",
    clickedAt: null,
    isAccepted: true,
    isInternal: true,
    kind: "match",
    location: "Seoul",
    opportunityType: CareerOpportunityType.IntroRequest,
    postedAt: previewDaysAgo(4),
    recommendedAt: previewDaysAgo(2),
    recommendationReasons: [
      t(
        "career.preview.career_workspace_preview.0r259wt",
        "LLM 제품 론치 경험이 직접적으로 연결됩니다."
      ),
      t(
        "career.preview.career_workspace_preview.051gu06",
        "작은 팀에서 제품 방향과 기술 의사결정을 함께 가져갈 수 있습니다."
      ),
    ],
    sourceJobId: null,
    savedStage: null,
    sourceProvider: null,
    sourceType: "internal",
    status: "active",
    viewedAt: null,
    workMode: "hybrid",
  },
  {
    id: "preview-history-2",
    roleId: "preview-role-2",
    title: "Founding ML Engineer",
    companyName: "Global Remote SaaS",
    companyDescription: t(
      "career.preview.career_workspace_preview.01j68q1",
      "미국 기반 B2B SaaS 팀으로, 초기 AI 기능을 제품 핵심으로 전환하고 있습니다."
    ),
    companyHomepageUrl: "https://example.com/remote-saas",
    companyLinkedinUrl: "https://linkedin.com/company/remote-saas",
    companyLogoUrl: null,
    description: t(
      "career.preview.career_workspace_preview.18ymrj7",
      "LLM workflow와 evaluation 체계를 만들고, 엔지니어링 팀과 함께 고객 기능을 빠르게 실험하는 포지션입니다."
    ),
    employmentTypes: ["full_time", "contract"],
    externalJdUrl: "https://jobs.example.com/founding-ml",
    feedback: "positive",
    feedbackAt: previewDaysAgo(1),
    feedbackReason: null,
    href: "https://jobs.example.com/founding-ml",
    clickedAt: previewHoursAgo(23),
    isAccepted: false,
    isInternal: false,
    kind: "recommendation",
    location: "US",
    opportunityType: CareerOpportunityType.ExternalJd,
    postedAt: previewDaysAgo(7),
    recommendedAt: previewDaysAgo(3),
    recommendationReasons: [
      t(
        "career.preview.career_workspace_preview.19hvkft",
        "Remote 선호와 제품 중심 applied AI 경험이 잘 맞습니다."
      ),
      t(
        "career.preview.career_workspace_preview.05fo2rr",
        "초기 시스템 설계와 품질 기준 수립 경험을 바로 활용할 수 있습니다."
      ),
    ],
    sourceJobId: "remote-saas-ml-1",
    savedStage: "saved",
    sourceProvider: "greenhouse",
    sourceType: "external",
    status: "active",
    viewedAt: previewHoursAgo(25),
    workMode: "remote",
  },
  {
    id: "preview-history-3",
    roleId: "preview-role-3",
    title: "Research Engineer",
    companyDbId: 90210,
    companyName: "Frontier Robotics Lab",
    companyDescription: t(
      "career.preview.career_workspace_preview.10x4rht",
      "논문과 프로덕트 사이를 잇는 applied research 조직입니다."
    ),
    companyHomepageUrl: "https://example.com/robotics-lab",
    companyLinkedinUrl: null,
    companyLogoUrl: null,
    description: t(
      "career.preview.career_workspace_preview.045qelm",
      "멀티모달 모델 평가 파이프라인과 배포 시스템을 만드는 역할입니다."
    ),
    employmentTypes: ["full_time"],
    externalJdUrl: "https://jobs.example.com/research-engineer",
    feedback: null,
    feedbackAt: null,
    feedbackReason: null,
    href: "https://jobs.example.com/research-engineer",
    clickedAt: null,
    isAccepted: false,
    isInternal: false,
    kind: "recommendation",
    location: "Tokyo",
    opportunityType: CareerOpportunityType.ExternalJd,
    postedAt: previewDaysAgo(8),
    recommendedAt: previewDaysAgo(4),
    recommendationRank: 1,
    recommendationReasons: [
      t(
        "career.preview.career_workspace_preview.0hhw3xx",
        "논문 기반 평가 시스템 경험이 직접적으로 이어집니다."
      ),
      t(
        "career.preview.career_workspace_preview.1b3wco5",
        "research와 product의 중간 지점 역할을 선호하는지 확인이 필요한 기회입니다."
      ),
    ],
    recommendationScore: 0.94,
    sourceJobId: "robotics-lab-2",
    savedStage: null,
    sourceProvider: "lever",
    sourceType: "external",
    status: "active",
    viewedAt: null,
    workMode: "onsite",
  },
  {
    id: "preview-history-hiring-post",
    roleId: "preview-role-hiring-post",
    title: "Founding GTM Lead",
    companyDbId: null,
    companyName: "Preview Analytics",
    companyDescription: t(
      "career.preview.career_workspace_preview.10x4rht",
      "논문과 프로덕트 사이를 잇는 applied research 조직입니다."
    ),
    companyHomepageUrl: "https://example.com/robotics-lab",
    companyLinkedinUrl: null,
    companyLogoUrl: null,
    description: t(
      "career.preview.career_workspace_preview.045qelm",
      "멀티모달 모델 평가 파이프라인과 배포 시스템을 만드는 역할입니다."
    ),
    employmentTypes: ["full_time"],
    externalJdUrl: "https://www.linkedin.com/posts/quill-founder_hiring-gtm",
    feedback: null,
    feedbackAt: null,
    feedbackReason: null,
    href: "https://www.linkedin.com/posts/quill-founder_hiring-gtm",
    clickedAt: null,
    isAccepted: false,
    isInternal: false,
    kind: "recommendation",
    location: "Seoul",
    opportunityType: CareerOpportunityType.ExternalJd,
    postedAt: previewDaysAgo(8),
    recommendedAt: previewHoursAgo(3),
    recommendationRank: 2,
    recommendationReasons: [
      t(
        "career.preview.career_workspace_preview.0hhw3xx",
        "논문 기반 평가 시스템 경험이 직접적으로 이어집니다."
      ),
      t(
        "career.preview.career_workspace_preview.1b3wco5",
        "research와 product의 중간 지점 역할을 선호하는지 확인이 필요한 기회입니다."
      ),
    ],
    recommendationScore: 0.94,
    sourceJobId: "hiring-post-1",
    savedStage: null,
    sourceProvider: "user_submitted",
    hiringPost: {
      posterName: "Preview Poster",
      posterTitle: "Co-founder & CEO",
      posterProfileUrl: null,
      contactMethod: "message",
      contactEmail: null,
      applyUrl: null,
      postedAt: previewDaysAgo(2),
    },
    sourceType: "external",
    status: "active",
    viewedAt: null,
    workMode: "hybrid",
  },
  // EXPERIMENT(new-opportunity-company-role-switcher): local preview-only
  // sibling. Turning the experiment flag off removes this fixture as well as
  // the UI, so /career/preview returns to its previous opportunity set.
  ...(ENABLE_NEW_OPPORTUNITY_COMPANY_ROLE_SWITCHER
    ? [
        {
          id: "preview-history-3b",
          roleId: "preview-role-3b",
          title: "Applied AI Research Engineer",
          companyDbId: 90210,
          companyName: "Frontier Robotics Lab",
          companyDescription: t(
            "career.preview.career_workspace_preview.10x4rht",
            "논문과 프로덕트 사이를 잇는 applied research 조직입니다."
          ),
          companyHomepageUrl: "https://example.com/robotics-lab",
          companyLinkedinUrl: null,
          companyLogoUrl: null,
          description: t(
            "career.preview.career_workspace_preview.045qelm",
            "멀티모달 모델 평가 파이프라인과 배포 시스템을 만드는 역할입니다."
          ),
          employmentTypes: ["full_time"],
          externalJdUrl: "https://jobs.example.com/applied-ai-research",
          feedback: null,
          feedbackAt: null,
          feedbackReason: null,
          href: "https://jobs.example.com/applied-ai-research",
          clickedAt: null,
          isAccepted: false,
          isInternal: false,
          kind: "recommendation",
          location: "Seoul · Tokyo",
          opportunityType: CareerOpportunityType.ExternalJd,
          postedAt: previewDaysAgo(6),
          recommendedAt: previewDaysAgo(5),
          recommendationRank: 2,
          recommendationReasons: [
            t(
              "career.preview.career_workspace_preview.0hhw3xx",
              "논문 기반 평가 시스템 경험이 직접적으로 이어집니다."
            ),
          ],
          recommendationScore: 0.89,
          sourceJobId: "robotics-lab-3",
          savedStage: null,
          sourceProvider: "lever",
          sourceType: "external",
          status: "active",
          viewedAt: null,
          workMode: "hybrid",
        } satisfies CareerHistoryOpportunity,
        {
          id: "preview-history-3c",
          roleId: "preview-role-3c",
          title: "ML Systems Engineer",
          companyDbId: 90210,
          companyName: "Frontier Robotics Lab",
          companyDescription: t(
            "career.preview.career_workspace_preview.10x4rht",
            "논문과 프로덕트 사이를 잇는 applied research 조직입니다."
          ),
          companyHomepageUrl: "https://example.com/robotics-lab",
          companyLinkedinUrl: null,
          companyLogoUrl: null,
          description: t(
            "career.preview.career_workspace_preview.045qelm",
            "멀티모달 모델 평가 파이프라인과 배포 시스템을 만드는 역할입니다."
          ),
          employmentTypes: ["full_time"],
          externalJdUrl: "https://jobs.example.com/ml-systems-engineer",
          feedback: null,
          feedbackAt: null,
          feedbackReason: null,
          href: "https://jobs.example.com/ml-systems-engineer",
          clickedAt: null,
          isAccepted: false,
          isInternal: false,
          kind: "recommendation",
          location: "Seoul",
          opportunityType: CareerOpportunityType.ExternalJd,
          postedAt: previewDaysAgo(9),
          // Deliberately newer than the primary role: the experiment must use
          // fit score/rank, not recency, when choosing the representative.
          recommendedAt: previewDaysAgo(1),
          recommendationRank: 3,
          recommendationReasons: [
            t(
              "career.preview.career_workspace_preview.0hhw3xx",
              "논문 기반 평가 시스템 경험이 직접적으로 이어집니다."
            ),
          ],
          recommendationScore: 0.84,
          sourceJobId: "robotics-lab-4",
          savedStage: null,
          sourceProvider: "lever",
          sourceType: "external",
          status: "active",
          viewedAt: null,
          workMode: "hybrid",
        } satisfies CareerHistoryOpportunity,
      ]
    : []),
  {
    id: "preview-history-4",
    roleId: "preview-role-4",
    title: "Product ML Lead",
    companyName: "Stealth Commerce AI",
    companyDescription: t(
      "career.preview.career_workspace_preview.0kxr9jl",
      "커머스 검색과 개인화 모델을 제품 KPI에 직접 연결하는 팀입니다."
    ),
    companyHomepageUrl: null,
    companyLinkedinUrl: "https://linkedin.com/company/stealth-commerce-ai",
    companyLogoUrl: null,
    description: t(
      "career.preview.career_workspace_preview.05gbt68",
      "추천 모델과 conversational UX를 제품 조직과 함께 리드하는 포지션입니다."
    ),
    employmentTypes: ["full_time"],
    externalJdUrl: null,
    feedback: "negative",
    feedbackAt: previewHoursAgo(6),
    feedbackReason: null,
    href: "https://linkedin.com/company/stealth-commerce-ai",
    clickedAt: null,
    isAccepted: false,
    isInternal: true,
    kind: "recommendation",
    location: "Singapore",
    opportunityType: CareerOpportunityType.InternalRecommendation,
    postedAt: previewDaysAgo(10),
    recommendedAt: previewDaysAgo(5),
    recommendationReasons: [
      t(
        "career.preview.career_workspace_preview.0occyrr",
        "제품 오너십은 높지만 도메인 자체 선호가 갈릴 수 있습니다."
      ),
    ],
    sourceJobId: null,
    savedStage: null,
    sourceProvider: null,
    sourceType: "internal",
    status: "active",
    viewedAt: previewDaysAgo(5),
    workMode: "hybrid",
  },
];

const getPreviewPendingActions = (t: CareerT): CareerPendingAction[] => [
  {
    callRequest: {
      companyLogoUrl: null,
      companyName: "Harper Portfolio Team",
      createdAt: previewHoursAgo(3),
      id: "preview-call-1",
      opportunityId: "preview-history-1",
      questions: [
        "최근 agent 제품을 실제 사용자에게 배포한 경험을 알려주세요.",
        "작은 팀에서 제품 의사결정까지 맡는 역할에 관심이 있나요?",
      ],
      reason: "회사 연결 전에 핵심 경험을 짧게 확인하는 통화예요.",
      resumePromptNeeded: false,
      roleId: "preview-role-1",
      roleTitle: "Applied AI Engineer",
      status: "pending",
      updatedAt: previewHoursAgo(2),
    },
    id: "preview-call-1",
    kind: "internal_opportunity_call",
  },
  {
    callRequest: {
      companyLogoUrl: null,
      companyName: "Stealth Commerce AI",
      createdAt: previewHoursAgo(5),
      id: "preview-call-2",
      opportunityId: "preview-history-4",
      questions: ["제품 ML 조직을 리드했던 범위와 팀 규모를 알려주세요."],
      reason: "리드 역할의 범위를 확인하는 짧은 통화예요.",
      resumePromptNeeded: true,
      roleId: "preview-role-4",
      roleTitle: "Product ML Lead",
      status: "pending",
      updatedAt: previewHoursAgo(4),
    },
    id: "preview-call-2",
    kind: "internal_opportunity_call",
  },
  {
    companyLogoUrl: "/images/logos/wonderful.jpg",
    companyName: "Nexus AI",
    expiresAt: previewDate(7 * 24 * 60 * 60 * 1000),
    id: "preview-company-question",
    kind: "company_request",
    prompt:
      "최근 1년 안에 프로덕션 환경에서 LLM evaluation 체계를 직접 설계하고 운영한 경험이 있다면, 맡았던 범위와 가장 중요하게 본 지표를 알려주세요.",
    requestMode: "question",
    resumeRequestToken: null,
    roleId: "preview-role-1",
    roleTitle: "Applied AI Engineer",
  },
  {
    companyLogoUrl: null,
    companyName: "Global Remote SaaS",
    expiresAt: previewDate(7 * 24 * 60 * 60 * 1000),
    id: "preview-company-resume",
    kind: "company_request",
    prompt: t(
      "ui.0pu9gbv",
      "{companyName}에서 {roleTitle} 검토를 위해 최신 이력서를 요청했어요. 업로드하거나, 최신본이 없거나 공유하지 않겠다고 답할 수 있어요.",
      { values: { companyName: "Global Remote SaaS", roleTitle: "Founding ML Engineer" } }
    ),
    requestMode: "resume",
    resumeRequestToken: "preview-resume-request-token",
    roleId: "preview-role-2",
    roleTitle: "Founding ML Engineer",
  },
  {
    id: "preview-fit-question",
    kind: "internal_fit_question",
    prompt:
      "이 역할은 미국 팀과 매일 영어로 제품·기술 의사결정을 진행합니다. 최근 업무에서 영어 회의를 주도하거나 비동기 문서로 복잡한 기술 결정을 이끌었던 경험이 있나요? 있다면 빈도와 맡았던 역할을 알려주세요.",
  },
  {
    companyLogoUrl: null,
    companyName: "Harper Portfolio Team",
    id: "preview-history-1",
    kind: "internal_opportunity",
    recommendationSummary:
      "작은 제품팀에서 agent 기능의 모델 품질과 사용자 경험을 함께 책임지는 역할입니다.",
    roleId: "preview-role-1",
    roleTitle: "Applied AI Engineer",
  },
];

type CareerWorkspacePreviewViewport = "desktop" | "mobile";
type CareerWorkspacePreviewViewportMode =
  | CareerWorkspacePreviewViewport
  | "auto";

type CareerWorkspacePreviewProps = {
  autoPlayConversation?: boolean;
  className?: string;
  disableInteractions?: boolean;
  embedded?: boolean;
  initialTab?: CareerWorkspaceTab | "chat";
  historyContent?: ReactNode;
  initialOpportunities?: CareerHistoryOpportunity[];
  initialOnboardingDone?: boolean;
  hideTaskDecisions?: boolean;
  initialProfileLinkCount?: 0 | 1 | 2;
  initialGmailConnected?: boolean;
  taskFeedbackExamples?: boolean;
  viewport?: CareerWorkspacePreviewViewportMode;
};

const PREVIEW_VIEWPORT_SIZE: Record<
  CareerWorkspacePreviewViewport,
  { width: number; height: number }
> = {
  desktop: { width: 1512, height: 827 },
  mobile: { width: 390, height: 844 },
};

const PREVIEW_MOBILE_MAX_WIDTH = 520;

const ScaledPreviewViewport = ({
  children,
  viewport,
}: {
  children:
    | ReactNode
    | ((resolvedViewport: CareerWorkspacePreviewViewport) => ReactNode);
  viewport: CareerWorkspacePreviewViewportMode;
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [{ height, width }, setSize] = useState({ height: 0, width: 0 });
  const resolvedViewport =
    viewport === "auto"
      ? width > 0 && width <= PREVIEW_MOBILE_MAX_WIDTH
        ? "mobile"
        : "desktop"
      : viewport;
  const viewportSize = PREVIEW_VIEWPORT_SIZE[resolvedViewport];
  const scale =
    height > 0 && width > 0
      ? Math.min(width / viewportSize.width, height / viewportSize.height)
      : 1;
  const x = Math.max((width - viewportSize.width * scale) / 2, 0);
  const y = Math.max((height - viewportSize.height * scale) / 2, 0);
  const previewStyle = {
    height: viewportSize.height,
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    transformOrigin: "top left",
    width: viewportSize.width,
  } satisfies CSSProperties;

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;

    const updateSize = () => {
      const rect = element.getBoundingClientRect();
      setSize({
        height: rect.height,
        width: rect.width,
      });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    window.addEventListener("resize", updateSize);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden bg-bg-basement"
    >
      <div className="absolute left-0 top-0" style={previewStyle}>
        {typeof children === "function" ? children(resolvedViewport) : children}
      </div>
    </div>
  );
};


const PREVIEW_EXTRA_DOCUMENTS: CareerTalentDocument[] = [
  {
    id: "preview-call-note",
    kind: "call_note",
    fileName: "Harper call note",
    storagePath: null,
    contentType: "application/json",
    sizeBytes: null,
    isPublic: false,
    isPrimary: false,
    createdAt: previewDaysAgo(3),
    updatedAt: previewDaysAgo(3),
    originType: "call",
    originId: "preview-call",
    downloadUrl: null,
  },
  {
    id: "preview-portfolio",
    kind: "document",
    fileName: "agent_eval_case_study.pdf",
    storagePath: "talent/documents/agent_eval_case_study.pdf",
    contentType: "application/pdf",
    sizeBytes: 820000,
    isPublic: true,
    isPrimary: false,
    createdAt: previewDaysAgo(9),
    updatedAt: previewDaysAgo(9),
    originType: null,
    originId: null,
    downloadUrl: "#",
  },
  {
    id: "preview-old-resume",
    kind: "resume",
    fileName: "resume_2025_ko.docx",
    storagePath: "talent/resume/resume_2025_ko.docx",
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    sizeBytes: 64000,
    isPublic: false,
    isPrimary: false,
    createdAt: previewDaysAgo(400),
    updatedAt: previewDaysAgo(400),
    originType: null,
    originId: null,
    downloadUrl: "#",
  },
  {
    id: "preview-notes",
    kind: "document",
    fileName: "projects_notes.md",
    storagePath: "talent/documents/projects_notes.md",
    contentType: "text/markdown",
    sizeBytes: 9000,
    isPublic: false,
    isPrimary: false,
    createdAt: previewDaysAgo(20),
    updatedAt: previewDaysAgo(20),
    originType: null,
    originId: null,
    downloadUrl: "#",
  },
];

const CareerWorkspacePreview = ({
  autoPlayConversation = true,
  className,
  disableInteractions = false,
  embedded = false,
  initialTab = "chat",
  historyContent,
  initialOpportunities,
  initialOnboardingDone = true,
  hideTaskDecisions = false,
  initialProfileLinkCount,
  initialGmailConnected = false,
  taskFeedbackExamples = false,
  viewport = "auto",
}: CareerWorkspacePreviewProps) => {
  const router = useRouter();
  const [previewNow] = useState(Date.now);
  const t = useCareerT();
  const previewConversationTurns = useMemo(
    () => (initialOnboardingDone ? getPreviewConversationTurns(t) : []),
    [initialOnboardingDone, t]
  );
  const initialMessages = useMemo(
    () =>
      buildPreviewConversationMessages({
        loopKey: 0,
        turns: previewConversationTurns,
        typing: false,
        visibleCount: previewConversationTurns.length,
      }),
    [previewConversationTurns]
  );
  const initialHistoryOpportunities = useMemo(() => {
    if (initialOpportunities) return initialOpportunities;
    // ?opportunities=0: a person with nothing recommended yet.
    if (router.query.opportunities === "0") return [];
    const items = getInitialHistoryOpportunities(t);
    // ?opportunityFacts=1: summaries with their sections (conditions such as required years, place, pay) and
    // concerns, as recommendations written since 2026-12-01 carry them. Browser-only fixtures.
    if (router.query.opportunityFacts === "1") {
      const facts: Record<string, Partial<CareerHistoryOpportunity>> = {
        "preview-history-3": {
          expiresAt: previewDate(5 * 86_400_000),
          recommendationSummary:
            "평가 시스템을 처음부터 만든 경험이 이 팀의 지금 과제와 바로 겹쳐요. 연구와 제품 사이의 역할을 원하신 것과도 맞아요.",
          recommendationConcerns: [
            "도쿄 사무실 근무라 이주가 필요해요.",
          ],
          roleSummarySections: [
            { label: "회사", content: "로봇 파운데이션 모델을 연구하고 제품으로 옮기는 연구 조직이에요." },
            { label: "역할", content: "멀티모달 모델 평가 파이프라인과 배포 시스템을 만들고 운영해요." },
            { label: "지원 조건", content: "관련 경력 5년 이상. 일본 취업 비자를 지원하고, 일본어는 필수가 아니에요." },
            { label: "근무", content: "도쿄 사무실에서 주 5일 근무해요." },
            { label: "연봉", content: "연 1,200만~1,800만 엔" },
          ],
        },
        "preview-history-hiring-post": {
          recommendationSummary:
            "초기 팀에서 제품과 고객 사이를 직접 잇는 역할이에요. 작은 팀에서 결정 권한이 큰 자리를 원하신 것과 맞아요.",
          roleSummarySections: [
            { label: "회사", content: "B2B 분석 도구를 만드는 시드 단계 스타트업이에요." },
            { label: "역할", content: "첫 GTM 담당자로 영업과 고객 온보딩을 맡아요." },
            { label: "지원 조건", content: "경력 무관. 영어로 고객 미팅을 할 수 있어야 해요." },
            { label: "근무", content: "서울 사무실 주 3일, 나머지는 원격이에요." },
          ],
        },
      };
      return items.map((item) => (facts[item.id] ? { ...item, ...facts[item.id] } : item));
    }
    if (router.query.opportunityViews === "1") {
      const base = items.find((item) => item.sourceType === "external")!;
      const now = previewNow;
      const day = 86_400_000;
      // Local UI fixtures only. No roles or applications are written to a database.
      const examples = [
        ["Amazon", "Senior UI/UX Designer", "amazon.svg", "서울", "onsite"],
        ["Google", "Graphic Designer", "google.svg", "서울", "hybrid"],
        [
          "Microsoft",
          "Senior Motion Designer",
          "microsoft.svg",
          "부산",
          "remote",
        ],
        [
          "NVIDIA",
          "프로덕트 엔지니어 · AI 플랫폼",
          "nvidia.svg",
          "서울",
          "hybrid",
        ],
        [
          "Google",
          "Senior Backend Engineer, Developer Experience",
          "google.svg",
          "도쿄",
          "remote",
        ],
        [
          "Amazon",
          "Founding Product Engineer",
          "amazon.svg",
          "샌프란시스코",
          "onsite",
        ],
      ].map(([companyName, title, logo, location, workMode], index) => ({
        ...base,
        id: `preview-saved-view-${index}`,
        roleId: `10000000-0000-4000-8000-00000000000${index}`,
        companyName,
        title,
        location,
        workMode,
        companyLogoUrl: `/images/logos/${logo}`,
        employmentTypes: [index % 2 ? "full_time" : "contract"],
        feedback: "positive" as const,
        savedStage: "saved" as const,
        postedAt: new Date(now - (index + 2) * day).toISOString(),
        expiresAt: new Date(
          now +
            (index === 5 ? -1 : index === 0 ? 3 : index === 2 ? 9 : 25) * day
        ).toISOString(),
      }));
      return [
        ...examples,
        ...examples.slice(0, 3).map((item, index) => ({
          ...item,
          id: `preview-progress-view-${index}`,
          roleId: `20000000-0000-4000-8000-00000000000${index}`,
          savedStage:
            index === 2 ? ("applied" as const) : ("connected" as const),
          listPosition:
            index === 1 ? ("current" as const) : ("previous" as const),
          upcomingMeeting:
            index === 2
              ? null
              : {
                  title: index === 0 ? "팀 인터뷰" : "채용 담당자 미팅",
                  startAt: new Date(now + (index + 1) * day).toISOString(),
                  endAt: new Date(
                    now + (index + 1) * day + 3_600_000
                  ).toISOString(),
                },
          talentMemo:
            index === 0
              ? "최근 프로젝트에서 맡은 역할과 제품 개선 사례를 정리해 두기."
              : null,
        })),
      ];
    }
    if (taskFeedbackExamples) {
      const external = items.find(
        (item) => item.sourceType === "external" && item.feedback === null
      );
      if (external) {
        // Browser-only fixtures for the four-logo preview; no database writes.
        [
          ["Google", "/images/logos/google.svg"],
          ["NVIDIA", "/images/logos/nvidia.svg"],
          ["Microsoft", "/images/logos/microsoft.svg"],
          ["Amazon", "/images/logos/amazon.svg"],
        ].forEach(([companyName, companyLogoUrl], index) => {
          items.push({
            ...external,
            id: `preview-feedback-${index}`,
            roleId: `preview-feedback-role-${index}`,
            companyName,
            companyLogoUrl,
            recommendedAt: previewHoursAgo(index + 1),
          });
        });
      }
    }
    const internal = items.find((item) => item.sourceType === "internal");
    if (!internal) return items;
    // Local browser fixtures only; these never create database roles.
    return [
      ...items,
      ...(["accepted", "pending_connection"] as const).map((stage, index) => ({
        ...internal,
        id: `preview-waiting-${index}`,
        roleId: `preview-waiting-role-${index}`,
        companyName: index === 0 ? "Orbit Labs" : "Northstar AI",
        feedback: "positive" as const,
        feedbackAt: previewDaysAgo(30),
        savedStage: "connected" as const,
        internalProgress: {
          acceptedAt: previewDaysAgo(30),
          code: "waiting_to_share" as const,
          daysSinceAccepted: 30,
          daysSinceStageChanged: 1,
          message: "",
          stage,
          stageChangedAt: previewDaysAgo(1),
          stageTag: null,
        },
      })),
    ];
  }, [
    initialOpportunities,
    t,
    taskFeedbackExamples,
    router.query.opportunityViews,
    router.query.opportunities,
    router.query.opportunityFacts,
    previewNow,
  ]);
  const initialTalentInsights = useMemo(() => getInitialTalentInsights(t), [t]);
  const initialTalentProfile = useMemo(() => getInitialTalentProfile(t), [t]);
  const previewPendingActionSeeds = useMemo(
    () => getPreviewPendingActions(t),
    [t]
  );
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [activeTabState, setActiveTab] = useState<CareerWorkspaceTab | "chat">(
    initialTab
  );
  const requestedTab =
    typeof router.query.tab === "string" ? router.query.tab : null;
  const activeTab = isCareerWorkspaceTab(requestedTab)
    ? requestedTab === "profile" && router.query.profileSection === "brief"
      ? "brief"
      : requestedTab === "profile" &&
          (["links", "connections"].includes(
            String(router.query.profileSection ?? "")
          ) ||
            router.query.documentId ||
            router.query.callNoteId)
        ? "documents"
        : requestedTab
    : activeTabState;
  const workspaceActiveTab = activeTab;
  const [autoLoopEnabled, setAutoLoopEnabled] = useState(
    autoPlayConversation && initialOnboardingDone
  );
  const [previewInputMode, setPreviewInputMode] = useState<"text" | "call">(
    "text"
  );
  const [conversationLoopKey, setConversationLoopKey] = useState(0);
  const [visibleConversationCount, setVisibleConversationCount] = useState(
    autoPlayConversation ? 1 : previewConversationTurns.length
  );
  const [manualMessages, setManualMessages] = useState<CareerMessage[] | null>(
    autoPlayConversation ? null : initialMessages
  );
  const initialProfileLinks = [
    "https://linkedin.com/in/preview-candidate",
    "https://github.com/preview-candidate",
    "",
    "https://previewcandidate.dev",
    "https://x.com/previewcandidate",
  ].map((link, index) =>
    initialProfileLinkCount === undefined || index < initialProfileLinkCount
      ? link
      : ""
  );
  const [profileLinks, setProfileLinks] =
    useState<string[]>(initialProfileLinks);
  const [savedProfileLinks, setSavedProfileLinks] =
    useState<string[]>(initialProfileLinks);
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [savedResumeFileName, setSavedResumeFileName] =
    useState("preview_resume.pdf");
  const [talentPreferences, setTalentPreferences] = useState(() => ({
    ...initialTalentPreferences,
    isOnboardingDone: initialOnboardingDone,
  }));
  const [savedTalentPreferences, setSavedTalentPreferences] = useState(() => ({
    ...initialTalentPreferences,
    isOnboardingDone: initialOnboardingDone,
  }));
  const [talentPreferencesUpdatedAt, setTalentPreferencesUpdatedAt] =
    useState(previewDate());
  const [talentPreferencesSaveInfo, setTalentPreferencesSaveInfo] =
    useState("");
  const [talentInsights, setTalentInsights] = useState<CareerTalentInsights>(
    initialTalentInsights
  );
  const [savedTalentInsights, setSavedTalentInsights] =
    useState<CareerTalentInsights>(initialTalentInsights);
  const [talentProfile, setTalentProfile] =
    useState<CareerTalentProfile>(initialTalentProfile);
  const [talentInsightsUpdatedAt, setTalentInsightsUpdatedAt] =
    useState(previewDate());
  const [talentInsightsSaveInfo, setTalentInsightsSaveInfo] = useState("");
  const [profileSaveInfo, setProfileSaveInfo] = useState("");
  const [profileVisibility, setProfileVisibility] = useState<
    "open_to_matches" | "exceptional_only" | "dont_share"
  >("exceptional_only");
  const [savedProfileVisibility, setSavedProfileVisibility] = useState<
    "open_to_matches" | "exceptional_only" | "dont_share"
  >("exceptional_only");
  const [engagementTypes, setEngagementTypes] = useState<
    CareerEngagementType[]
  >(["full_time", "fractional"]);
  const [savedEngagementTypes, setSavedEngagementTypes] = useState<
    CareerEngagementType[]
  >(["full_time", "fractional"]);
  const [blockedCompanies, setBlockedCompanies] = useState<string[]>([
    "Stealth Robotics",
  ]);
  const [savedBlockedCompanies, setSavedBlockedCompanies] = useState<string[]>([
    "Stealth Robotics",
  ]);
  const [settingsUpdatedAt, setSettingsUpdatedAt] = useState(previewDate());
  const [historyOpportunities, setHistoryOpportunities] = useState(
    initialHistoryOpportunities
  );
  const previewPendingActions = useMemo(
    () =>
      previewPendingActionSeeds.filter((action) => {
        if (hideTaskDecisions && isCareerDecisionAction(action)) return false;
        if (action.kind !== "internal_opportunity") return true;
        return (
          historyOpportunities.find((item) => item.id === action.id)
            ?.feedback === null
        );
      }),
    [hideTaskDecisions, historyOpportunities, previewPendingActionSeeds]
  );
  const previewTasks = useMemo(
    (): CareerTasksSnapshot => ({
      actionItems: hideTaskDecisions
        ? []
        : [
            {
              id: "00000000-0000-4000-8000-000000000101",
              revision: 1,
              title: "지원서 3건이 준비됐어요",
              description:
                "작성한 내용과 첨부 이력서를 확인하면 지원을 이어갈 수 있어요.",
              buttonText: "지원서 확인하기",
              priority: 3,
              urgency: "normal",
              action: {
                type: "send_message",
                text: "준비된 지원서 3건을 보여줘. 검토한 뒤 제출 여부를 정할게.",
              },
            },
            {
              id: "00000000-0000-4000-8000-000000000102",
              revision: 1,
              title: "Orbit Labs에서 면접 일정을 물었어요",
              description:
                "이번 주 목요일이나 금요일 중 가능한 시간을 알려주세요.",
              buttonText: "가능한 시간 답하기",
              priority: 2,
              urgency: "soon",
              action: {
                type: "compose_reply",
                text: "Orbit Labs 면접 일정 요청에 대한 답변. 가능한 시간을 확인해 다음 단계를 진행한다.",
              },
            },
            {
              id: "00000000-0000-4000-8000-000000000103",
              revision: 1,
              title: "Cedar 과제 제출이 오늘 마감돼요",
              description:
                "오늘 18시까지 제출할 파일을 보내주세요. 내용을 확인한 뒤 제출을 이어갈게요.",
              buttonText: "과제 파일 첨부하기",
              priority: 1,
              urgency: "urgent",
              action: {
                type: "compose_reply",
                text: "Cedar 과제 제출에 사용할 파일. 첨부 내용을 확인하고 기존 제출 권한에 따라 다음 단계를 진행한다.",
              },
            },
            {
              id: "00000000-0000-4000-8000-000000000104",
              revision: 1,
              title: "당근·토스 새 공고를 매일 확인해 드릴까요?",
              description:
                "지난주 관심 표시한 두 회사예요. 새 공고가 올라오면 맞는지 보고 바로 알려 드릴게요.",
              buttonText: "매일 확인 맡기기",
              priority: 0,
              urgency: "normal",
              action: {
                type: "send_message",
                text: "당근, 토스에서 새로 올라오는 공고를 매일 확인하고 맞는 게 있으면 알려줘.",
              },
            },
          ],
      contentSuggestions: hideTaskDecisions
        ? []
        : [
            {
              id: "00000000-0000-4000-8000-000000000201",
              kind: "event",
              url: "https://lu.ma/preview-ai-gtm-forum",
              title: "AI GTM 리더 밋업",
              source: "Luma",
              reason: "B2B AI 영업 관심과 맞고, 초기 팀 리더들이 발표해요.",
              startsAt: new Date(PREVIEW_NOW + 6 * 86_400_000).toISOString(),
              endsAt: null,
              location: "서울 성수",
              publishedAt: null,
              expiresAt: new Date(PREVIEW_NOW + 7 * 86_400_000).toISOString(),
              deadline: null,
              status: "new",
              origin: "user_request",
              createdAt: new Date(PREVIEW_NOW - 3_600_000).toISOString(),
            },
            {
              id: "00000000-0000-4000-8000-000000000202",
              kind: "post",
              url: "https://www.linkedin.com/posts/preview-eval-playbook",
              title: "LLM 평가 체계를 처음 만들 때 정한 세 가지",
              source: "LinkedIn",
              reason: "평가 파이프라인 경험을 정리할 때 참고하기 좋아요.",
              startsAt: null,
              endsAt: null,
              location: null,
              publishedAt: new Date(PREVIEW_NOW - 2 * 86_400_000).toISOString(),
              expiresAt: new Date(PREVIEW_NOW + 28 * 86_400_000).toISOString(),
              deadline: null,
              status: "seen",
              origin: "harper_offer",
              createdAt: new Date(PREVIEW_NOW - 86_400_000).toISOString(),
            },
            {
              id: "00000000-0000-4000-8000-000000000203",
              kind: "signup",
              url: "https://www.linkedin.com/posts/preview-pm-coffee-chat",
              title: "AI 제품 PM 커피챗 신청",
              source: "LinkedIn",
              reason: "B2B AI 제품으로 옮길 때 궁금한 점을 현직 PM에게 물어볼 수 있어요.",
              startsAt: null,
              endsAt: null,
              location: null,
              publishedAt: new Date(PREVIEW_NOW - 86_400_000).toISOString(),
              expiresAt: new Date(PREVIEW_NOW + 9 * 86_400_000).toISOString(),
              deadline: new Date(PREVIEW_NOW + 9 * 86_400_000).toISOString(),
              status: "new",
              origin: "harper_offer",
              createdAt: new Date(PREVIEW_NOW - 7_200_000).toISOString(),
            },
          ],
      appointments: hideTaskDecisions
        ? []
        : [
            {
              id: "00000000-0000-4000-8000-000000000301",
              talent_id: "00000000-0000-4000-8000-000000000001",
              role_id: null,
              scheduling_source: "external",
              title: "PyTorch 서울 밋업",
              content: "[행사 페이지](https://lu.ma/preview-pytorch-seoul) · 서울 강남",
              timezone: "Asia/Seoul",
              confirmed_start_at: new Date(PREVIEW_NOW + 2 * 86_400_000).toISOString(),
              confirmed_end_at: new Date(PREVIEW_NOW + 2 * 86_400_000 + 7_200_000).toISOString(),
              status: "confirmed",
              version: 1,
              source_key: "content:00000000-0000-4000-8000-000000000204",
              source_refs: {},
            },
          ],
      actions: previewPendingActions,
      meetingSchedules: [],
      connections: historyOpportunities.flatMap((item) => {
        const connection = getCareerWaitingConnection(item);
        return connection ? [connection] : [];
      }),
      searchStatus: "active",
      externalFeedback: historyOpportunities
        .filter(
          (item) =>
            item.sourceType === "external" &&
            !item.isUserAdded &&
            item.feedback === null &&
            item.savedStage !== "hidden"
        )
        .sort(
          (left, right) =>
            Date.parse(right.recommendedAt) - Date.parse(left.recommendedAt) ||
            left.id.localeCompare(right.id)
        )
        .slice(0, 4)
        .map(({ id, roleId, companyName, companyLogoUrl, recommendedAt }) => ({
          id,
          roleId,
          companyName,
          companyLogoUrl: companyLogoUrl ?? null,
          recommendedAt,
        })),
      gmailConnected: initialGmailConnected,
      unavailableCategories: [],
    }),
    [
      historyOpportunities,
      initialGmailConnected,
      previewPendingActions,
      hideTaskDecisions,
    ]
  );

  useEffect(() => {
    setTalentInsights(initialTalentInsights);
    setSavedTalentInsights(initialTalentInsights);
    setTalentProfile(initialTalentProfile);
    setHistoryOpportunities(initialHistoryOpportunities);
    if (!autoPlayConversation) {
      setManualMessages(initialMessages);
    }
  }, [
    autoPlayConversation,
    initialHistoryOpportunities,
    initialMessages,
    initialTalentInsights,
    initialTalentProfile,
  ]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const blockPreviewInteraction = useCallback(
    (event: SyntheticEvent<HTMLElement>) => {
      if (!disableInteractions) return;
      event.preventDefault();
      event.stopPropagation();
    },
    [disableInteractions]
  );
  const blockPreviewKeyboardInteraction = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!disableInteractions) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
    },
    [disableInteractions]
  );
  const interactionGuardProps = disableInteractions
    ? {
        onClickCapture: blockPreviewInteraction,
        onDoubleClickCapture: blockPreviewInteraction,
        onSubmitCapture: blockPreviewInteraction,
        onKeyDownCapture: blockPreviewKeyboardInteraction,
      }
    : {};
  const messages = useMemo(
    () =>
      autoLoopEnabled
        ? buildPreviewConversationMessages({
            loopKey: conversationLoopKey,
            turns: previewConversationTurns,
            typing: true,
            visibleCount: visibleConversationCount,
          })
        : (manualMessages ?? initialMessages),
    [
      autoLoopEnabled,
      conversationLoopKey,
      initialMessages,
      manualMessages,
      previewConversationTurns,
      visibleConversationCount,
    ]
  );

  useEffect(() => {
    if (!autoLoopEnabled) return;

    const delay =
      visibleConversationCount >= previewConversationTurns.length
        ? 2800
        : visibleConversationCount === 1
          ? 1200
          : 1550;

    const timeoutId = window.setTimeout(() => {
      if (visibleConversationCount >= previewConversationTurns.length) {
        setConversationLoopKey((current) => current + 1);
        setVisibleConversationCount(1);
        return;
      }
      setVisibleConversationCount((current) => current + 1);
    }, delay);

    return () => window.clearTimeout(timeoutId);
  }, [
    autoLoopEnabled,
    previewConversationTurns.length,
    visibleConversationCount,
  ]);
  const handleWorkspaceTabChange = useCallback(
    (
      nextTab: CareerWorkspaceTab,
      options?: {
        historyTarget?: CareerWorkspaceHistoryTarget;
      }
    ) => {
      if (disableInteractions) return Promise.resolve(false);
      setActiveTab(nextTab);

      if (!router.isReady) return;

      const historyTarget =
        nextTab === "history" ? options?.historyTarget : undefined;

      const query: Record<string, string | string[] | undefined> = {
        ...router.query,
        tab: nextTab,
      };
      delete query.profileSection;
      delete query.callNoteId;
      delete query.documentId;

      if (historyTarget) {
        query.historyTab = historyTarget.historyTab;
      } else if (nextTab !== "history") {
        delete query.historyTab;
      }

      if (historyTarget?.savedStage) {
        query.savedStage = historyTarget.savedStage;
      } else {
        delete query.savedStage;
      }

      if (historyTarget?.roleId) {
        query.id = historyTarget.roleId;
      } else {
        delete query.id;
      }

      return router.push(
        {
          pathname: "/career/preview",
          query,
        },
        undefined,
        { shallow: true, scroll: false }
      );
    },
    [disableInteractions, router]
  );

  const sidebarContextValue: CareerSidebarContextValue = useMemo(
    () => ({
      user: mockUser,
      conversationId: "preview-conversation",
      stage: talentPreferences.isOnboardingDone ? "completed" : "chat",
      isOnboardingDone: talentPreferences.isOnboardingDone,
      workspaceDataLoading: false,
      onStartCallMode: async () => {
        setAutoLoopEnabled(false);
        setPreviewInputMode("call");
        return true;
      },
      onStartConversationStarter: async ({ mode }) => {
        setAutoLoopEnabled(false);
        if (mode === "call") setPreviewInputMode("call");
        return true;
      },
      userChatCount: 2,
      answeredCount: talentPreferences.isOnboardingDone ? 8 : 6,
      targetQuestions: 8,
      progressPercent: talentPreferences.isOnboardingDone ? 100 : 75,
      onOpenSettings: () => setIsSettingsOpen(true),
      onLogout: () => undefined,
      activeCompanyRoleCount: 1284,
      opportunityRun: null,
      opportunityRunTriggerPending: router.query.searching === "1",
      onboardingCompletionTestPending: false,
      sessionReengagementTestPending: false,
      currentDataJobPostingRecommendationTestPending: false,
      onRunOnboardingCompletionTest: () => true,
      onRunCurrentDataJobPostingRecommendationTest: () => undefined,
      onRunSessionReengagementTest: () => undefined,
      onRunPeriodicOpportunityDiscoveryTest: () => undefined,
      onRunOpportunityDiscoveryTest: () => undefined,
      historyOpportunityCounts:
        deriveHistoryOpportunityCounts(historyOpportunities),
      historyOpportunities,
      historyLoading: false,
      historyLoadingMore: false,
      hasMoreHistoryOpportunities: false,
      historyUpdatingOpportunityIds: [],
      historyUpdateError: "",
      onLoadMoreHistoryOpportunities: () => undefined,
      isHistoryOpportunityPageFilterLoading: () => false,
      getHistoryOpportunityPageFilterState: () => ({
        loading: false,
        nextOffset: null,
      }),
      onLoadSavedStageHistoryOpportunityPages: () => undefined,
      onLoadHistoryOpportunityByRoleId: (roleId) =>
        historyOpportunities.find((item) => item.roleId === roleId) ?? null,
      onLoadHistoryOpportunityTimeline: (opportunity) =>
        setHistoryOpportunities((current) =>
          current.map((item) =>
            item.id === opportunity.id
              ? { ...item, activityTimelineLoaded: true }
              : item
          )
        ),
      onRefreshHistoryOpportunities: () => undefined,
      onChangeInternalHistoryOpportunityDecision: (opportunityId, action) => {
        setHistoryOpportunities((current) =>
          current.map((item) =>
            item.id !== opportunityId
              ? item
              : action === "revert"
                ? {
                    ...item,
                    feedback: null,
                    feedbackAt: null,
                    feedbackReason: null,
                    internalProgress: null,
                    savedStage: null,
                  }
                : {
                    ...item,
                    internalProgress: item.internalProgress
                      ? {
                          ...item.internalProgress,
                          stage: "process_stopped",
                        }
                      : item.internalProgress,
                    savedStage: "closed",
                  }
          )
        );
        return true;
      },
      onUpdateHistoryOpportunityFeedback: (
        opportunityId,
        feedback,
        options
      ) => {
        const now = new Date().toISOString();
        setHistoryOpportunities((current) =>
          current.map((item) =>
            item.id === opportunityId
              ? {
                  ...item,
                  feedback,
                  feedbackAt: feedback === null ? null : now,
                  feedbackReason: options?.feedbackReason ?? null,
                  savedStage:
                    feedback === "keep"
                      ? "saved"
                      : options?.savedStage !== undefined
                        ? options.savedStage
                        : feedback === "positive"
                          ? getCareerDefaultSavedStageForOpportunity(item)
                          : null,
                }
              : item
          )
        );
      },
      onUpdateHistoryOpportunitySavedStage: (opportunityId, savedStage) => {
        setHistoryOpportunities((current) =>
          current.map((item) =>
            item.id === opportunityId
              ? {
                  ...item,
                  feedback:
                    savedStage === "hidden" ? item.feedback : "positive",
                  savedStage,
                }
              : item
          )
        );
      },
      onUpdateHistoryOpportunityTalentMemo: (opportunityId, talentMemo) => {
        setHistoryOpportunities((current) =>
          current.map((item) =>
            item.id === opportunityId
              ? {
                  ...item,
                  talentMemo: String(talentMemo ?? "").trim() || null,
                }
              : item
          )
        );
      },
      onMarkHistoryOpportunityViewed: (opportunityId) => {
        const now = new Date().toISOString();
        setHistoryOpportunities((current) =>
          current.map((item) =>
            item.id === opportunityId && !item.viewedAt
              ? { ...item, viewedAt: now }
              : item
          )
        );
      },
      onMarkHistoryOpportunityClicked: (opportunityId) => {
        const now = new Date().toISOString();
        setHistoryOpportunities((current) =>
          current.map((item) =>
            item.id === opportunityId && !item.clickedAt
              ? { ...item, clickedAt: now }
              : item
          )
        );
      },
      onUpdateCompanyFollow: async () => null,
      resumeFile,
      savedResumeFileName:
        router.query.documents === "none" ? null : savedResumeFileName,
      savedResumeStoragePath:
        router.query.documents === "none"
          ? null
          : "talent/resume/preview_resume.pdf",
      savedResumeDownloadUrl: "#",
      // ?documents=none shows a person with no files yet, ?documents=many one with every kind.
      talentDocuments:
        router.query.documents === "none"
          ? []
          : [
              {
                id: "preview-resume",
                kind: "resume",
                fileName: savedResumeFileName,
                storagePath: "talent/resume/preview_resume.pdf",
                contentType: "application/pdf",
                sizeBytes: null,
                isPublic: true,
                isPrimary: true,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                originType: null,
                originId: null,
                downloadUrl: "#",
              },
              ...(router.query.documents === "many"
                ? PREVIEW_EXTRA_DOCUMENTS
                : []),
            ],
      profileLinks,
      savedProfileLinks,
      profileSavePending: false,
      profileSaveError: "",
      profileSaveInfo,
      onResumeFileChange: setResumeFile,
      onProfileLinkChange: (index, value) => {
        setProfileSaveInfo("");
        setProfileLinks((current) =>
          current.map((item, itemIndex) => (itemIndex === index ? value : item))
        );
      },
      onAddProfileLink: () => {
        setProfileSaveInfo("");
        setProfileLinks((current) => [...current, ""]);
      },
      onRemoveProfileLink: (index) => {
        setProfileSaveInfo("");
        setProfileLinks((current) =>
          current.filter((_, itemIndex) => itemIndex !== index)
        );
      },
      onSaveTalentProfile: (args) => {
        setSavedProfileLinks(profileLinks);
        const nextResumeFile = args?.resumeFile ?? resumeFile;
        if (nextResumeFile) {
          setSavedResumeFileName(nextResumeFile.name);
          setResumeFile(null);
        }
        if (args?.structuredProfile) {
          setTalentProfile(args.structuredProfile);
          setProfileSaveInfo(
            t(
              "career.preview.career_workspace_preview.1truxm7",
              "프로필을 저장했습니다."
            )
          );
          return true;
        }
        setProfileSaveInfo(
          t(
            "career.preview.career_workspace_preview.05bnk2r",
            "이력서와 링크를 저장했습니다."
          )
        );
        return true;
      },
      onUploadTalentDocument: () => null,
      onUpdateTalentDocument: () => true,
      onDeleteTalentDocument: () => true,
      onReadTalentCallNote: async () => {
        throw new Error("Call notes are unavailable in preview mode");
      },
      onUpdateAccountProfile: (profile) => {
        setTalentProfile((current) => ({
          ...current,
          talentUser: current.talentUser
            ? {
                ...current.talentUser,
                email: profile.email,
                name: profile.name,
                user_id: profile.user_id,
              }
            : {
                user_id: profile.user_id,
                email: profile.email,
                name: profile.name,
                profile_picture: null,
                headline: null,
                bio: null,
                location: null,
              },
        }));
      },
      onRefreshTalentProfileSources: () => {
        setProfileSaveInfo(
          t(
            "career.preview.career_workspace_preview.1bdgvh5",
            "저장된 이력서/링크에서 정보를 다시 가져왔습니다."
          )
        );
        return true;
      },
      talentProfile,
      talentPreferences,
      talentInsights,
      talentPreferencesUpdatedAt,
      talentInsightsUpdatedAt,
      talentPreferencesSavePending: false,
      talentPreferencesSaveError: "",
      talentPreferencesSaveInfo,
      hasUnsavedTalentPreferencesChanges:
        JSON.stringify(talentPreferences) !==
        JSON.stringify(savedTalentPreferences),
      talentInsightsSavePending: false,
      talentInsightsSaveError: "",
      talentInsightsSaveInfo,
      hasUnsavedTalentInsightsChanges:
        JSON.stringify(talentInsights) !== JSON.stringify(savedTalentInsights),
      onTalentPreferencesChange: (next) => {
        setTalentPreferencesSaveInfo("");
        setTalentPreferences((current) =>
          typeof next === "function"
            ? (next(current) ?? current)
            : (next ?? current)
        );
      },
      onSaveTalentPreferences: () => {
        setSavedTalentPreferences(talentPreferences);
        setTalentPreferencesUpdatedAt(new Date().toISOString());
        setTalentPreferencesSaveInfo(
          t(
            "career.preview.career_workspace_preview.0o0xl6w",
            "프로필 설정을 저장했습니다."
          )
        );
        return true;
      },
      onResetTalentPreferences: () => {
        setTalentPreferencesSaveInfo("");
        setTalentPreferences(savedTalentPreferences);
      },
      onTalentInsightsChange: (next) => {
        setTalentInsightsSaveInfo("");
        setTalentInsights((current) =>
          typeof next === "function"
            ? (next(current) ?? current)
            : (next ?? current)
        );
      },
      onSaveTalentInsights: () => {
        setSavedTalentInsights(talentInsights);
        setTalentInsightsUpdatedAt(new Date().toISOString());
        setTalentInsightsSaveInfo(
          t(
            "career.preview.career_workspace_preview.1ashy8n",
            "Harper insight를 저장했습니다."
          )
        );
        return true;
      },
      onResetTalentInsights: () => {
        setTalentInsightsSaveInfo("");
        setTalentInsights(savedTalentInsights);
      },
      settingsLoading: false,
      settingsSaving: false,
      settingsError: "",
      settingsUpdatedAt,
      preferredLocale: "ko",
      profileVisibility,
      engagementTypes,
      blockedCompanies,
      hasUnsavedTalentSettingsChanges:
        profileVisibility !== savedProfileVisibility ||
        JSON.stringify(engagementTypes) !==
          JSON.stringify(savedEngagementTypes) ||
        JSON.stringify(blockedCompanies) !==
          JSON.stringify(savedBlockedCompanies),
      onProfileVisibilityChange: (value) => {
        setProfileVisibility(value);
        setSavedProfileVisibility(value);
        setSettingsUpdatedAt(new Date().toISOString());
        return true;
      },
      onEngagementTypesChange: (values) => {
        setEngagementTypes(values);
        setSavedEngagementTypes(values);
        setSettingsUpdatedAt(new Date().toISOString());
        return true;
      },
      onAddBlockedCompany: (name) => {
        const nextBlockedCompanies = blockedCompanies.includes(name)
          ? blockedCompanies
          : [...blockedCompanies, name];
        setBlockedCompanies(nextBlockedCompanies);
        setSavedBlockedCompanies(nextBlockedCompanies);
        setSettingsUpdatedAt(new Date().toISOString());
        return true;
      },
      onRemoveBlockedCompany: (name) => {
        const nextBlockedCompanies = blockedCompanies.filter(
          (item) => item !== name
        );
        setBlockedCompanies(nextBlockedCompanies);
        setSavedBlockedCompanies(nextBlockedCompanies);
        setSettingsUpdatedAt(new Date().toISOString());
        return true;
      },
      onSaveTalentSettings: () => {
        setSavedProfileVisibility(profileVisibility);
        setSavedEngagementTypes(engagementTypes);
        setSavedBlockedCompanies(blockedCompanies);
        setSettingsUpdatedAt(new Date().toISOString());
        return true;
      },
      onResetTalentSettings: () => {
        setProfileVisibility(savedProfileVisibility);
        setEngagementTypes(savedEngagementTypes);
        setBlockedCompanies(savedBlockedCompanies);
      },
      onAccountSubscriptionsUpdated: ({
        harperEnabled,
        preferences,
        preferencesUpdatedAt,
      }) => {
        const nextProfileVisibility = harperEnabled
          ? profileVisibility === "dont_share"
            ? "exceptional_only"
            : profileVisibility
          : "dont_share";
        setProfileVisibility(nextProfileVisibility);
        setSavedProfileVisibility(nextProfileVisibility);
        setTalentPreferences(preferences);
        setSavedTalentPreferences(preferences);
        setTalentPreferencesUpdatedAt(
          preferencesUpdatedAt ?? new Date().toISOString()
        );
        setSettingsUpdatedAt(new Date().toISOString());
      },
      onReloadTalentSettings: () => undefined,
    }),
    [
      blockedCompanies,
      engagementTypes,
      profileLinks,
      profileSaveInfo,
      router.query.documents,
      router.query.searching,
      profileVisibility,
      resumeFile,
      savedBlockedCompanies,
      savedEngagementTypes,
      savedProfileLinks,
      savedProfileVisibility,
      savedResumeFileName,
      savedTalentPreferences,
      settingsUpdatedAt,
      talentPreferences,
      talentInsights,
      talentInsightsSaveInfo,
      talentInsightsUpdatedAt,
      talentProfile,
      talentPreferencesUpdatedAt,
      talentPreferencesSaveInfo,
      savedTalentInsights,
      historyOpportunities,
      t,
    ]
  );

  const chatContextValue: CareerChatPanelContextValue = useMemo(
    () => ({
      user: mockUser,
      conversationId: "preview-conversation",
      stage: talentPreferences.isOnboardingDone ? "completed" : "chat",
      messages,
      scrollRef,
      hasOlderMessages: false,
      loadingOlderMessages: false,
      authLoading: false,
      authPending: false,
      authError: "",
      authInfo: "",
      sessionPending: false,
      sessionError: "",
      isOnboardingDone: talentPreferences.isOnboardingDone,
      resumeFile,
      profileLinks,
      profilePending: false,
      profileError: "",
      chatError: "",
      assistantTyping: false,
      toolStatusMessage: "",
      activeThinkingLogs: [],
      activeRecommendationSearchStatus: null,
      onboardingWrapupPending: false,
      thinkingLogsByMessageId: {},
      chatPending: false,
      sessionReengagementPending: false,
      sessionReengagementThinkingLogs: [],
      sessionReengagementRecommendationStatus: null,
      opportunityRun: null,
      opportunitySearchLocked: false,
      historyUpdatingOpportunityIds: [],
      pendingActionsOverride: previewPendingActions,
      tasksOverride: previewTasks,
      onboardingBeginPending: false,
      forceCompletePending: false,
      interviewProgress: {
        canForceComplete: !talentPreferences.isOnboardingDone,
        filledCount: talentPreferences.isOnboardingDone ? 8 : 6,
        percent: talentPreferences.isOnboardingDone ? 100 : 75,
        remainingCount: talentPreferences.isOnboardingDone ? 0 : 2,
        totalCount: 8,
      },
      onboardingPausePending: false,
      onGoogleLogin: () => undefined,
      onEmailAuth: async () => true,
      onResumeFileChange: setResumeFile,
      onProfileLinkChange: (index, value) =>
        setProfileLinks((current) =>
          current.map((item, itemIndex) => (itemIndex === index ? value : item))
        ),
      onRemoveProfileLink: (index) =>
        setProfileLinks((current) =>
          current.filter((_, itemIndex) => itemIndex !== index)
        ),
      onAddProfileLink: () => setProfileLinks((current) => [...current, ""]),
      onProfileSubmit: () => undefined,
      onSendChatMessage: async ({
        opportunityMentions,
        pendingAction,
        text,
      }) => {
        setAutoLoopEnabled(false);
        const nextUserMessage: CareerMessage = {
          id: Date.now(),
          role: "user",
          content: text,
          opportunityMentions,
          messageType: "chat",
          createdAt: new Date().toISOString(),
        };
        const nextAssistantMessage: CareerMessage = {
          id: Date.now() + 1,
          role: "assistant",
          content: pendingAction
            ? `미리보기 응답입니다. ${pendingAction.kind} (${pendingAction.id})에 대한 답변으로 전달됐어요.`
            : opportunityMentions?.length
              ? `미리보기 응답입니다. ${opportunityMentions.map((item) => item.label).join(", ")} 기회를 선택한 대화로 전달됐어요.`
              : t(
                  "career.preview.career_workspace_preview.1dkij5s",
                  "미리보기 화면입니다. 실제 연동에서는 이 입력이 서버 대화와 이어집니다."
                ),
          messageType: "chat",
          createdAt: new Date().toISOString(),
        };
        setManualMessages((current) => [
          ...(current ?? messages),
          nextUserMessage,
          nextAssistantMessage,
        ]);
      },
      onChangeInternalHistoryOpportunityDecision: async () => true,
      onUpdateHistoryOpportunityFeedback: async () => undefined,
      onLoadOlderMessages: async () => undefined,
      onForceCompleteOnboarding: async () => {
        setAutoLoopEnabled(false);
        setTalentPreferences((current) => ({
          ...current,
          isOnboardingDone: true,
        }));
        setSavedTalentPreferences((current) => ({
          ...current,
          isOnboardingDone: true,
        }));
        const now = Date.now();
        const nextAssistantMessage: CareerMessage = {
          id: now,
          role: "assistant",
          content: t(
            "career.preview.career_workspace_preview.04a6xnr",
            "미리보기 화면입니다. 실제 연동에서는 인터뷰를 종료하고 대화 요약 카드만 여기에 렌더링합니다."
          ),
          messageType: "onboarding_completion_wrapup",
          createdAt: new Date().toISOString(),
        };
        const nextStepsMessage: CareerMessage = {
          id: now + 1,
          role: "assistant",
          content: t(
            "career.preview.career_workspace_preview.1rsjscm",
            "말씀해주신 조건들을 Harper의 검색 기준에 반영했어요. 결과는 포지션 탭과 이메일로 준비되는 대로 보내드릴 거예요. 최대 1시간 정도 걸릴 수 있어요. 확인하신 뒤에는 좋아요/싫어요를 눌러주시고, 마음에 드는 회사는 track 해두시면 관련 소식이나 채용 업데이트를 챙겨드릴게요. 한 가지만 여쭤볼게요. 선호하실 만한 기회라면 제가 연결 가능한 기회가 아닌 외부 포지션이라도 주기적으로 알려드리면 좋을까요? 아니면 내부 연결처럼 특히 핏이 강한 기회가 있을 때만 연락드리는 쪽이 편하실까요?"
          ),
          messageType: "onboarding_completion_next_steps",
          createdAt: new Date().toISOString(),
        };
        setManualMessages((current) => [
          ...(current ?? messages),
          nextAssistantMessage,
          nextStepsMessage,
        ]);
        return true;
      },
      showVoiceStartPrompt: false,
      onUseChatOnly: () => undefined,
      onPauseOnboarding: async () => undefined,
      onSubmitOnboardingInterest: async () => true,
      onContinueOnboardingConversation: async () => undefined,
      inputMode: previewInputMode,
      voiceTranscript: "",
      voiceMuted: false,
      onToggleVoiceMute: () => undefined,
      onStartCallMode: async () => {
        setAutoLoopEnabled(false);
        setPreviewInputMode("call");
        return true;
      },
      onEndCallMode: () => setPreviewInputMode("text"),
      callTranscriptEntries: [
        {
          role: "assistant",
          text: "미리보기 Talent call입니다. 실제 통화 연결 없이 화면 동작만 확인할 수 있어요.",
          timestamp: previewDate(),
        },
      ],
      callConnectionStatus:
        previewInputMode === "call" ? "connected" : "disconnected",
      isAssistantSpeaking: false,
      isVoiceToolExecuting: false,
      onOpenHistoryOpportunity: (roleId) =>
        handleWorkspaceTabChange("history", {
          historyTarget: { historyTab: "new", roleId },
        }),
    }),
    [
      handleWorkspaceTabChange,
      messages,
      previewInputMode,
      previewPendingActions,
      previewTasks,
      profileLinks,
      resumeFile,
      t,
      talentPreferences.isOnboardingDone,
    ]
  );

  const renderPreviewContent = (
    resolvedViewport?: CareerWorkspacePreviewViewport
  ) => (
    <CareerOpenFormsSnapshotContext.Provider value={PREVIEW_OPEN_FORMS}>
      <CareerChatPanelProvider value={chatContextValue}>
        <CareerSidebarProvider value={sidebarContextValue}>
          <CareerWorkspaceScreen
            activeTab={workspaceActiveTab}
            historyContent={historyContent}
            fillParent={embedded}
            forcedViewport={embedded ? resolvedViewport : undefined}
            initialMobileChatOpen={
              activeTab === "chat" &&
              !(embedded && resolvedViewport === "mobile")
            }
            onChangeTab={handleWorkspaceTabChange}
          />
          <CareerSettingsModal
            initialTab={
              router.query.settingsTab === "profile" ? "profile" : null
            }
            open={isSettingsOpen || router.query.panel === "settings"}
            onClose={() => {
              setIsSettingsOpen(false);
              if (router.query.panel !== "settings") return;
              const query = { ...router.query };
              delete query.panel;
              delete query.settingsTab;
              void router.replace(
                { pathname: router.pathname, query },
                undefined,
                {
                  shallow: true,
                  scroll: false,
                }
              );
            }}
          />
        </CareerSidebarProvider>
      </CareerChatPanelProvider>
    </CareerOpenFormsSnapshotContext.Provider>
  );

  if (embedded) {
    return (
      <div
        {...interactionGuardProps}
        className={cn("h-full w-full", className)}
      >
        <ScaledPreviewViewport viewport={viewport}>
          {(resolvedViewport) => renderPreviewContent(resolvedViewport)}
        </ScaledPreviewViewport>
      </div>
    );
  }

  return (
    <div {...interactionGuardProps} className={className}>
      {renderPreviewContent()}
    </div>
  );
};

export default CareerWorkspacePreview;
