import {
  CareerOnboardingGuideHeader,
  CareerOnboardingGuideBody,
  getCareerOnboardingGuideDefinition,
} from "@/components/career/CareerOnboardingGuide";
import { ResumeTextRecovery } from "@/components/career/ResumeTextRecovery";
import {
  OnboardingFrame,
  OnboardingFooter,
  OnboardingStepHeader,
  OnboardingFieldLabel,
  OnboardingReadyBody,
  OnboardingConversationPreview,
  OnboardingTransition,
  type OnboardingStepDefinition,
} from "@/components/common/onboarding/Onboarding";
import { useQueryClient } from "@tanstack/react-query";
import Head from "next/head";
import { useRouter } from "next/router";
import {
  BriefcaseBusiness,
  Clock3,
  Check,
  FileText,
  Globe2,
  Handshake,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { showToast } from "@/components/toast/toast";
import { Badge } from "@/components/ui/badge";
import { AnimatedButton, BareButton } from "@/components/ui/button";
import { FaceLoading } from "@/components/ui/face-loading";
import { useBreakpointUp } from "@/hooks/useMediaQuery";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import Face from "@/components/common/Face";
import ResumeDropzone, {
  type ResumeFileSelectSource,
} from "@/components/career/ResumeDropzone";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerAuth } from "@/hooks/career/useCareerAuth";
import {
  isLinkedinLink,
  isLinkedinProfileLink,
} from "@/hooks/career/careerHelpers";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { talentOnboardingStatusQueryKey } from "@/hooks/career/useTalentOnboardingStatus";
import { useHtmlClass } from "@/hooks/useHtmlClass";
import { useOnboarding } from "@/hooks/useOnboarding";
import {
  TALENT_NETWORK_ENGAGEMENT_OPTIONS,
  getTalentNetworkProfileInputOptions,
  type TalentNetworkEngagementOptionId,
  type TalentNetworkProfileInputType,
} from "@/lib/talentNetworkOptions";
import { cn } from "@/lib/cn";
import { CAREER_EMAIL_ONBOARDING_TOKEN_PARAM } from "@/lib/careerEmailOnboarding/constants";
import { getCareerSignupAttributionPayload } from "@/lib/career/signupAttribution";
import {
  getCareerOnboardingStepOrder,
  type CareerOnboardingStepKind,
} from "@/lib/career/onboardingStepOrderExperiment";
import { trackSignUp } from "@/lib/ga";
import { isTalentOnboardingSubmissionCommitted } from "@/lib/talentOnboarding/submissionRecovery";
import {
  TalentDocumentUploadError,
  uploadTalentDocument,
} from "@/lib/talentOnboarding/documentUploadClient";
import {
  OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM,
  OFFICIAL_JOBS_ONBOARDING_JOB_PARAM,
  OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM,
  OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM,
  OFFICIAL_JOBS_ROLE_TITLE_MAX_LENGTH,
} from "@/lib/officialJobs";
import { OFFICIAL_JOBS_LANDING_SOURCE } from "@/lib/officialJobs/landingLogs";
import { EMAIL_CHOICE_DRAFT_PARAM, EMAIL_CHOICE_SIGNATURE_PARAM } from "@/lib/career/emailChoiceDraft";
import OnboardingLoadingState from "../../components/career/OnboardingLoadingState";
import GtmInvitePostingNote from "@/components/career/GtmInvitePostingNote";
import {
  gtmInviteNextLabel,
  useGtmInviteFirstScreen,
  useGtmInviteLanding,
  useGtmInviteLinkedinPrefill,
  useGtmShortOnboarding,
} from "@/components/career/GtmInviteFirstScreen";
import { readPendingGtmInviteSignup } from "@/hooks/career/useGtmInviteClaim";
import { useCareerT } from "@/i18n/useCareerT";
import {
  getInitialClientLocalePreference,
  useMessages,
  type Locale,
} from "@/i18n/useMessage";

type CareerT = ReturnType<typeof useCareerT>;

const headerClassName =
  "flex h-full flex-col font-normal justify-start pt-2 text-left pb-1";

const titleClassName =
  "text-[20px] md:text-[24px] font-normal leading-[1.5] text-neutral-primary";
const descriptionClassName =
  "mt-2 text-[13px] md:text-[15px] text-neutral-soft";

const getBasicInfoDescription = (
  t: CareerT,
  officialJobTitle?: string | null,
  officialJobHasHarperRole = true
): string[] => {
  const normalizedOfficialJobTitle = officialJobTitle?.trim() || "";
  const description = [
    t(
      "career.onboarding.onboarding.1o4hblb",
      "시작은 이름과 이메일만 있으면 충분해요."
    ),
  ];

  if (normalizedOfficialJobTitle) {
    description.push(
      officialJobHasHarperRole
        ? t(
            "career.onboarding.onboarding.official_job_progress_help",
            "{job} 진행 도와드릴게요.",
            { values: { job: normalizedOfficialJobTitle } }
          )
        : t(
            "career.onboarding.onboarding.official_job_similar_help",
            "{job} 같은 기회를 찾아 드릴게요.",
            { values: { job: normalizedOfficialJobTitle } }
          )
    );
  }

  return description;
};

const getOnboardingSteps = (
  t: CareerT,
  officialJobTitle?: string | null,
  name?: string | null,
  officialJobHasHarperRole = true
): OnboardingStepDefinition[] => {
  const normalizedOfficialJobTitle = officialJobTitle?.trim() || "";
  const candidateName =
    name?.trim() ||
    t("career.onboarding.onboarding.default_candidate_name", "회원");
  const engagementDescription = normalizedOfficialJobTitle
    ? [
        officialJobHasHarperRole
          ? t(
              "career.onboarding.onboarding.official_job_engagement_description",
              "Harper는 확인하신 {jobs} 이외에도 좋은 기회가 보이면 먼저 추천도 드려요. 현재 열려있는 기회를 선택해주세요.",
              { values: { jobs: normalizedOfficialJobTitle } }
            )
          : t(
              "career.onboarding.onboarding.official_job_similar_engagement_description",
              "Harper가 확인하신 {jobs} 같은 기회를 찾아서 추천해 드려요. 현재 열려있는 기회를 선택해주세요.",
              { values: { jobs: normalizedOfficialJobTitle } }
            ),
      ]
    : [
        t(
          "career.onboarding.onboarding.0ghhb4f",
          "Harper가 맞춰서 제안할게요."
        ),
      ];
  const visibilityDescription = normalizedOfficialJobTitle
    ? [
        officialJobHasHarperRole
          ? t(
              "career.onboarding.onboarding.official_job_visibility_description",
              "{job} 이외의 기회에 대해서도, {name}님을 추천할 수 있어요. 회사에 먼저 소개해도 괜찮다면 먼저 제안을 받아보실 수 있어요.",
              {
                values: {
                  job: normalizedOfficialJobTitle,
                  name: candidateName,
                },
              }
            )
          : t(
              "career.onboarding.onboarding.official_job_similar_visibility_description",
              "{job} 같은 기회가 보이면 {name}님을 회사에 추천할 수 있어요. 먼저 소개해도 괜찮다면 먼저 제안을 받아보실 수 있어요.",
              {
                values: {
                  job: normalizedOfficialJobTitle,
                  name: candidateName,
                },
              }
            ),
      ]
    : [
        t(
          "career.onboarding.onboarding.1n6ukfv",
          "프로필은 선택한 방식대로만 공유돼요."
        ),
        t(
          "career.onboarding.onboarding.183d95f",
          "대화 내용은 회사에 공개되지 않아요."
        ),
      ];

  return [
    {
      label: t("career.onboarding.onboarding.0yf8432", "기본 정보"),
      title: [
        t(
          "career.onboarding.onboarding.0czo5rp",
          "커리어에도<br />에이전트가 필요합니다."
        ),
      ],
      description: getBasicInfoDescription(
        t,
        officialJobTitle,
        officialJobHasHarperRole
      ),
      headerClassName,
      titleClassName,
      descriptionClassName,
      bodyClassName: "grid w-full gap-5 text-left",
    },
    {
      label: t("career.onboarding.onboarding.1x0fjwc", "기회 유형"),
      title: [
        t(
          "career.onboarding.onboarding.1t9c061",
          "어떤 기회를<br />알아보고 있나요?"
        ),
      ],
      description: engagementDescription,
      headerClassName,
      titleClassName,
      descriptionClassName,
      bodyClassName: "flex flex-col gap-2 w-full",
    },
    {
      label: t("career.onboarding.onboarding.0zapw5l", "프로필 연결"),
      title: [
        t("career.onboarding.onboarding.0j4a2qn", "Harper가 먼저 이해할게요."),
      ],
      description: [
        t(
          "career.onboarding.onboarding.17aqzmx",
          "이력서나 링크를 연결하거나, 자료 없이 대화로 시작하세요."
        ),
      ],
      headerClassName,
      titleClassName,
      descriptionClassName,
      bodyClassName: "grid w-full grid-cols-3 gap-2",
      secondaryBodyClassName: "mt-5 flex w-full flex-col gap-4 text-left",
    },
    {
      label: t("career.onboarding.onboarding.0zg5btj", "공개 설정"),
      title: [
        t(
          "career.onboarding.onboarding.0t0s7bt",
          "회사에 프로필을 언제 공유할까요?"
        ),
      ],
      description: visibilityDescription,
      headerClassName,
      titleClassName,
      descriptionClassName,
      bodyClassName: "grid w-full gap-3 text-left",
      footnoteClassName: "mt-3 text-[13px] leading-5 text-neutral-muted",
    },
    getCareerOnboardingGuideDefinition(t),
  ];
};

const getDoneStepDefinition = (t: CareerT): OnboardingStepDefinition => ({
  label: t("career.onboarding.onboarding.1jkvik4", "대화 시작"),
  title: [t("career.onboarding.onboarding.1sjsl9m", "정보를 확인했습니다")],
  description: [
    t(
      "career.onboarding.onboarding.0zc98l7",
      "이제 Harper와 몇 가지 기준만 정하면 돼요."
    ),
  ],
  headerClassName,
  titleClassName,
  descriptionClassName,
  bodyClassName: "",
});

const TOTAL_STEPS = getCareerOnboardingStepOrder().length;
const ONBOARDING_STEP_DEFINITION_INDEX: Record<
  CareerOnboardingStepKind,
  number
> = {
  basic: 0,
  engagement: 1,
  profile: 2,
  visibility: 3,
  guide: 4,
};

const normalizeLink = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
};

const isValidEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const getErrorMessage = (payload: unknown, fallback: string) => {
  if (
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    typeof (payload as { error?: unknown }).error === "string"
  ) {
    return (payload as { error: string }).error;
  }
  return fallback;
};

const getSingleQueryParam = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const normalizeOnboardingJobTitle = (value: string | string[] | undefined) => {
  const trimmed = (getSingleQueryParam(value) ?? "").trim();
  if (!trimmed) return "";
  return trimmed.slice(0, OFFICIAL_JOBS_ROLE_TITLE_MAX_LENGTH);
};

const careerOnboardingSessionKey = (
  userId: string | null,
  locale?: string | null,
  inviteToken?: string | null,
  mail?: string | null,
  emailOnboardingToken?: string | null
) =>
  [
    "career-onboarding-session",
    userId,
    locale?.trim() || null,
    inviteToken?.trim() || null,
    mail?.trim() || null,
    emailOnboardingToken?.trim() || null,
  ] as const;

type OnboardingSessionPayload = {
  /** Where they stopped and what they chose, saved as they moved on (Shaun 12/01). */
  onboardingProgress?: {
    step?: string | null;
    engagementTypes?: string[];
    profileVisibility?: string | null;
  } | null;
  conversation?: {
    id?: string | number | null;
    resumeLinks?: string[];
    profileIngestionError?: string | null;
    profileIngestionStatus?: string | null;
    profileIngestionUpdatedAt?: string | null;
    stage?: string | null;
  } | null;
  error?: string;
  hasFirstSubmission?: boolean;
  needsOnboarding?: boolean;
};

type OnboardingStartMessagePayload = {
  content?: string | null;
};

type OnboardingStartPayload = {
  assistantMessages?: OnboardingStartMessagePayload[];
  error?: string;
  kickoff?: {
    acknowledgement?: string | null;
    insight?: string | null;
  } | null;
  profileSubmitMessage?: string | null;
  profileIngestion?: {
    queued?: boolean;
    status?: string | null;
  } | null;
  userMessage?: OnboardingStartMessagePayload | null;
};

type OnboardingProfileIngestionStatusPayload = {
  conversationId?: string | null;
  profileIngestion?: {
    error?: string | null;
    status?: string | null;
    updatedAt?: string | null;
  } | null;
};

const ONBOARDING_PROFILE_INGESTION_POLL_MS = 1_500;
const ONBOARDING_PROFILE_INGESTION_TIMEOUT_MS = 820_000;

const getDefaultDoneUserMessage = (t: CareerT) =>
  t(
    "career.onboarding.onboarding_done.default_user_message_short",
    "제 프로필을 보내드렸어요."
  );

const getDefaultDoneKickoffText = (t: CareerT) =>
  [
    t(
      "career.onboarding.onboarding_done.default_kickoff_thanks",
      "안녕하세요, 정보를 공유해 주셔서 감사합니다."
    ),
    t(
      "career.onboarding.onboarding_done.default_kickoff_profile",
      "이제 제가 맞을 만한 기회들을 찾아보고, 인재 연결을 요청한 회사 중 괜찮은 곳이 있으면 소개 및 연결까지 해드릴게요."
    ),
  ].join("\n\n");

const getDoneAgentIntroBase = (t: CareerT) =>
  t(
    "career.onboarding.onboarding_done.default_agent_intro",
    "더 좋은 연결을 도와드리기 위해 지금 어떤 상황이신지, 어떤 기회를 원하시는지 몇 가지만 더 여쭤보고 싶어요. 보통 5분 정도면 충분합니다."
  );

const getDoneEngagementCopy = (
  id: TalentNetworkEngagementOptionId,
  t: CareerT
) => {
  if (id === "advisor") {
    return t(
      "career.onboarding.onboarding.1gsa1bx",
      "부담 없이 이야기 나눠볼 수 있는 어드바이저 기회"
    );
  }
  if (id === "fractional") {
    return t(
      "career.onboarding.onboarding.1das976",
      "지금 하시는 일과 병행하기 좋은 파트타임/프로젝트 기회"
    );
  }
  if (id === "full_time") {
    return t(
      "career.onboarding.onboarding.13259px",
      "바로 검토해볼 만한 풀타임 포지션"
    );
  }
  return "";
};

const getOnboardingEngagementCopy = (
  t: CareerT
): Record<
  TalentNetworkEngagementOptionId,
  { label: string; description: string }
> => ({
  advisor: {
    label: t("career.onboarding.onboarding.1bulcyv", "어드바이저"),
    description: t(
      "career.onboarding.onboarding.1a74y8o",
      "초기 팀을 돕거나 전략적으로 기여하고 싶어요"
    ),
  },
  fractional: {
    label: t("career.onboarding.onboarding.1k0o8vf", "파트타임·프로젝트"),
    description: t(
      "career.onboarding.onboarding.06ilxsj",
      "지금 자리는 유지하면서, 병행할 수 있는 일을 찾아요"
    ),
  },
  full_time: {
    label: t("career.onboarding.onboarding.166o9pn", "풀타임"),
    description: t(
      "career.onboarding.onboarding.15izros",
      "제대로 된 기회라면 이직도 열어두고 있어요"
    ),
  },
});

const buildDoneAgentIntro = (
  selectedEngagements: TalentNetworkEngagementOptionId[],
  t: CareerT
) => {
  const selectedCopies = selectedEngagements
    .map((id) => getDoneEngagementCopy(id, t))
    .filter(Boolean);
  if (selectedCopies.length === 0) return getDoneAgentIntroBase(t);

  return t(
    "career.onboarding.onboarding_done.selected_agent_intro",
    "대화가 끝나면 {targetCopy}부터 찾아보고, 소개와 연결도 도와드릴게요.",
    {
      values: {
        targetCopy: selectedCopies.join(", "),
      },
    }
  );
};

const getOfficialJobDoneAgentIntro = (
  officialJobTitle: string,
  locale: Locale,
  officialJobHasHarperRole: boolean
) => {
  if (!officialJobHasHarperRole) {
    return locale === "en"
      ? `I'm your career agent, so I can keep looking across a range of opportunities that may fit you over time. Since you came in through ${officialJobTitle}, I'll start by finding opportunities like it after a quick five-minute conversation.`
      : `저는 한 가지 포지션만 처리하는 지원 폼이 아니라, 회원님에게 맞을 수 있는 다양한 기회를 함께 찾아보는 커리어 에이전트예요. ${officialJobTitle} 공고를 보고 오셨으니, 5분 커리어 커피챗 이후 그런 기회부터 찾아 드릴게요.`;
  }
  if (locale === "en") {
    return `I'm your career agent, so I can keep looking across a range of opportunities that may fit you over time. Since you came in through ${officialJobTitle}, I'll start with this role first, and guide the next step. A quick five-minute conversation is enough.`;
  }

  return `저는 한 가지 포지션만 처리하는 지원 폼이 아니라, 회원님에게 맞을 수 있는 다양한 기회를 함께 찾아보는 커리어 에이전트예요. 이번에는 ${officialJobTitle}로 들어오셨으니 5분 커리어 커피챗 이후 우선적으로 검토되실 수 있게 하겠습니다.`;
};

const getOfficialJobDoneReadyCopy = (
  officialJobTitle: string,
  locale: Locale,
  officialJobHasHarperRole: boolean
) => {
  if (!officialJobHasHarperRole) {
    return {
      description:
        locale === "en"
          ? `Since you came in through ${officialJobTitle}, I'll look for opportunities like it after a short conversation.\nFive minutes is enough.`
          : `${officialJobTitle} 공고를 보고 오셨으니, 가벼운 대화 이후 비슷한 기회를 찾아 드릴게요. 5분 정도면 충분해요.`,
    };
  }
  if (locale === "en") {
    return {
      description: `Since you came in through ${officialJobTitle}, I'll start with that role and next steps.\nFive minutes is enough.`,
    };
  }

  return {
    description: `${officialJobTitle}로 들어오셨으니 가벼운 대화 이후 핏이 맞다고 판단되면 연결 제안을 드릴 예정이에요. 5분 정도면 충분해요.`,
  };
};

const getOnboardingKickoffText = (
  payload: OnboardingStartPayload,
  t: CareerT
) => {
  const acknowledgement = payload.kickoff?.acknowledgement?.trim();
  const insight = payload.kickoff?.insight?.trim();
  const structuredText = [acknowledgement, insight]
    .filter(Boolean)
    .join("\n\n");

  if (structuredText) return structuredText;

  const assistantText = payload.assistantMessages
    ?.map((message) => message.content?.trim())
    .find(Boolean);

  return assistantText || getDefaultDoneKickoffText(t);
};

const LinkInput = ({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) => (
  <div className="flex w-full flex-col gap-2 md:flex-row md:items-center">
    <Text
      as="div"
      variant="body"
      tone="neutral"
      className="w-full text-[14px] font-normal md:w-1/4"
    >
      {label}
    </Text>
    <Input
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      className="font-light"
    />
  </div>
);

const ProfileInputToggle = ({
  active,
  id,
  invalid = false,
  label,
  onClick,
  requiredBadge,
}: {
  active: boolean;
  id: TalentNetworkProfileInputType;
  invalid?: boolean;
  label: string;
  onClick: () => void;
  requiredBadge?: string;
}) => (
  <BareButton
    type="button"
    onClick={onClick}
    aria-pressed={active}
    data-selected={active}
    aria-invalid={invalid || undefined}
    className={cn(
      "career-onboarding-option career-glass flex relative h-[104px] w-full shrink-0 flex-col items-center justify-center gap-2 rounded-md border px-3 py-3 text-center text-[13px] font-medium leading-4 transition",
      active
        ? "border-neutral-800 bg-bg-weak"
        : "border-neutral-1000-a05 bg-bg-floating text-neutral-primary hover:border-neutral-800 hover:bg-bg-weak",
      invalid && "border-critical/30 hover:border-critical/50"
    )}
  >
    <div className="absolute top-1.5 right-1.5">
      <span
        aria-hidden="true"
        className={cn(
          "flex size-4 items-center justify-center rounded-[5px] border border-stroke",
          active && "border-primary bg-primary text-on-inverse"
        )}
      >
        {active ? <Check className="size-3" strokeWidth={2.5} /> : null}
      </span>
    </div>
    <span
      className={cn(
        "flex h-12 w-12 items-center justify-center text-neutral-muted"
      )}
    >
      <ProfileInputIcon id={id} />
    </span>
    <span className="flex flex-row gap-0.5">
      <span className="line-clamp-2">{label}</span>
      {requiredBadge && <span className="text-critical">{requiredBadge}</span>}
    </span>
  </BareButton>
);

const ProfileInputIcon = ({ id }: { id: TalentNetworkProfileInputType }) => {
  if (id === "linkedin") {
    return (
      <ProfileIconMask src="/images/logos/linkedin.svg" sizeClass="h-7 w-7" />
    );
  }

  if (id === "github") {
    return (
      <span className="flex items-center gap-0.5">
        <ProfileIconMask src="/svgs/github.svg" sizeClass="h-6 w-6" />
      </span>
    );
  }

  if (id === "scholar") {
    return (
      <ProfileIconMask src="/svgs/scholar.svg" sizeClass="h-[24px] w-[24px]" />
    );
  }

  if (id === "website") {
    return <Globe2 className="h-6 w-6" />;
  }

  return <FileText className="h-6 w-6" />;
};

const ProfileIconMask = ({
  sizeClass,
  src,
}: {
  sizeClass: string;
  src: string;
}) => (
  <span
    aria-hidden="true"
    className={cn("block bg-neutral-1000/80", sizeClass)}
    style={{
      WebkitMaskImage: `url(${src})`,
      WebkitMaskPosition: "center",
      WebkitMaskRepeat: "no-repeat",
      WebkitMaskSize: "contain",
      maskImage: `url(${src})`,
      maskPosition: "center",
      maskRepeat: "no-repeat",
      maskSize: "contain",
    }}
  />
);

const EngagementOptionIcon = ({
  id,
}: {
  id: TalentNetworkEngagementOptionId;
}) => {
  const className = cn("h-6 w-6 transition-colors text-neutral-primary");

  if (id === "full_time") {
    return <BriefcaseBusiness className={className} strokeWidth={1.5} />;
  }

  if (id === "fractional") {
    return <Clock3 className={className} strokeWidth={1.5} />;
  }

  return <Handshake className={className} strokeWidth={1.5} />;
};

const EngagementCardButton = ({
  active,
  description,
  Icon,
  id,
  label,
  onClick,
}: {
  active: boolean;
  description?: string;
  Icon?: LucideIcon;
  id?: TalentNetworkEngagementOptionId;
  label: string;
  onClick: () => void;
}) => (
  <BareButton
    type="button"
    onClick={onClick}
    aria-pressed={active}
    data-selected={active}
    className={cn(
      "career-onboarding-option career-glass flex w-full flex-row gap-4 text-neutral-primary items-center justify-center rounded-md border px-4 py-5 text-center transition duration-300",
      active
        ? "border-neutral-800 bg-bg-weak"
        : "border-neutral-1000-a05 bg-bg-floating text-neutral-primary hover:border-neutral-800 hover:bg-bg-weak"
    )}
  >
    <div className="flex w-full items-center gap-3">
      <span
        className={cn(
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-bg-weak"
        )}
        aria-hidden="true"
      >
        {Icon ? (
          <Icon className="h-6 w-6 text-neutral-primary" strokeWidth={1.5} />
        ) : id ? (
          <EngagementOptionIcon id={id} />
        ) : null}
      </span>

      <div className="min-w-0 flex-1 flex flex-col items-start justify-start gap-1">
        <span className="text-[15px] leading-6">{label}</span>
        {description && (
          <span
            className="text-[13px] leading-5 text-neutral-muted text-left"
            dangerouslySetInnerHTML={{ __html: description }}
          />
        )}
      </div>

      <div className="flex h-6 w-6 shrink-0 items-center justify-center">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-4 items-center justify-center rounded-[5px] border border-stroke",
            active && "border-primary bg-primary text-on-inverse"
          )}
        >
          {active ? <Check className="size-3" strokeWidth={2.5} /> : null}
        </span>
      </div>
    </div>
  </BareButton>
);

type OnboardingProfileVisibility = "open_to_matches" | "exceptional_only";

const DEFAULT_ONBOARDING_PROFILE_VISIBILITY: OnboardingProfileVisibility =
  "open_to_matches";

const getOnboardingProfileVisibilityOptions = (
  t: CareerT
): Array<{
  id: OnboardingProfileVisibility;
  label: string;
  description: string;
  sub: string;
  Icon: LucideIcon;
}> => [
  {
    id: "open_to_matches",
    label: t("career.onboarding.onboarding.0lliiks", "Harper가 먼저 공유해요"),
    description: t(
      "career.onboarding.onboarding.1at9nca",
      "잘 맞는 기회라고 판단되면 Harper가 먼저 회사에 프로필을 공유해요. 관심이 오면 바로 알려드려요."
    ),
    sub: t(
      "career.onboarding.onboarding.03b3ba6",
      "매칭에 필요한 프로필 정보만 공유돼요. 공개하지 않을 회사를 설정할 수 있어요."
    ),
    Icon: ShieldCheck,
  },
  {
    id: "exceptional_only",
    label: t("career.onboarding.onboarding.0wcgte0", "내가 먼저 확인해요"),
    description: t(
      "career.onboarding.onboarding.0nzlxqj",
      "Harper가 먼저 기회를 가져오고, 내가 확인한 뒤에만 프로필이 공유돼요."
    ),
    sub: t(
      "career.onboarding.onboarding.03b3ba6",
      "매칭에 필요한 프로필 정보만 공유돼요. 공개하지 않을 회사를 설정할 수 있어요."
    ),
    Icon: ShieldAlert,
  },
];

const ResumeUploadInput = ({
  fileName,
  onFileSelect,
}: {
  fileName: string;
  onFileSelect: (file: File | null, source: ResumeFileSelectSource) => void;
}) => {
  const t = useCareerT();

  return (
    <ResumeDropzone
      inputId="career-onboarding-resume-upload"
      accept=".pdf,.docx,.txt,.md"
      fileName={fileName}
      onFileSelect={onFileSelect}
      onFileReject={(_file, _source, reason) => {
        showToast({
          message:
            reason === "file-size"
              ? t(
                  "career.resume_dropzone.file_too_large",
                  "이력서 파일은 최대 20MB까지 업로드할 수 있습니다."
                )
              : t(
                  "career.resume_dropzone.unsupported_file",
                  "지원하는 이력서 파일 형식만 업로드해 주세요."
                ),
          variant: "white",
        });
      }}
      title={t("career.onboarding.onboarding.13vjc2d", "이력서/CV 업로드")}
      description={t(
        "career.onboarding.onboarding.1xpgwgk",
        "PDF, DOCX, 텍스트 파일을 올려주세요. 최대 20MB까지 가능합니다."
      )}
      dragTitle={t(
        "career.resume_dropzone.drag_title",
        "여기에 놓으면 업로드됩니다"
      )}
      dragDescription={t(
        "career.resume_dropzone.drag_description",
        "파일을 놓아 이력서를 선택하세요."
      )}
      selectedDescription={t(
        "career.resume_dropzone.selected_description",
        "다른 파일로 바꾸려면 클릭하거나 다시 드롭하세요."
      )}
    />
  );
};

const OnboardingFooterControls = ({
  nextLabel,
  onNext,
  onPrev,
  step,
}: {
  /** Overrides the button's words (the short onboarding after a GTM mail). */
  nextLabel?: string;
  onNext: () => void;
  onPrev?: () => void;
  step: number;
}) => {
  const t = useCareerT();

  return (
    <OnboardingFooter
      onNext={onNext}
      onPrev={step > 0 ? onPrev : undefined}
      previousLabel={t("career.onboarding.onboarding.0wrohr9", "이전")}
      nextLabel={
        nextLabel ??
        (step === 0
          ? t("career.onboarding.onboarding.1gr43li", "Harper 시작하기")
          : t("career.onboarding.onboarding.0wbopf1", "다음"))
      }
      hint={
        <span>
          press <Badge>Enter</Badge>
        </span>
      }
    />
  );
};

const DoneState = ({
  kickoffText,
  name,
  officialJobHasHarperRole,
  officialJobTitle,
  onStartCall,
  onStartChat,
  selectedEngagements,
  userMessage,
}: {
  kickoffText: string;
  name: string;
  officialJobHasHarperRole: boolean;
  officialJobTitle?: string | null;
  onStartCall: () => void;
  onStartChat: () => void;
  selectedEngagements: TalentNetworkEngagementOptionId[];
  userMessage: string;
}) => {
  const t = useCareerT();
  const { locale } = useMessages();
  const normalizedOfficialJobTitle = officialJobTitle?.trim() || "";

  const doneAgentIntro = useMemo(
    () =>
      normalizedOfficialJobTitle
        ? getOfficialJobDoneAgentIntro(
            normalizedOfficialJobTitle,
            locale,
            officialJobHasHarperRole
          )
        : buildDoneAgentIntro(selectedEngagements, t),
    [
      locale,
      normalizedOfficialJobTitle,
      officialJobHasHarperRole,
      selectedEngagements,
      t,
    ]
  );
  const fullHarperText = useMemo(
    () => [kickoffText.trim(), doneAgentIntro].filter(Boolean).join("\n\n"),
    [doneAgentIntro, kickoffText]
  );
  const displayName =
    name.trim() || t("career.onboarding.onboarding_done.default_name", "회원");

  return (
    <OnboardingFrame
      aside={
        <DoneConversationPreview
          assistantText={fullHarperText}
          userMessage={userMessage}
        />
      }
      progressStep={TOTAL_STEPS}
      showProgress={false}
      title={null}
      footer={
        <div className="min-h-[112px] bg-gradient-to-b from-transparent to-bg-basement">
          <div className="grid grid-cols-[0.8fr_1.2fr] gap-3">
            <AnimatedButton
              type="button"
              size="lg"
              variant="secondary"
              onClick={onStartChat}
              className="w-full px-3 font-normal"
            >
              {t("career.onboarding.onboarding_done.chat_cta", "채팅으로 하기")}
            </AnimatedButton>
            <AnimatedButton
              type="button"
              size="lg"
              variant="primary"
              onClick={onStartCall}
              className="w-full px-3 font-normal bg-surface-inverse"
            >
              {t("career.onboarding.onboarding_done.call_cta", "5분 통화하기")}
            </AnimatedButton>
          </div>
          <div className="mt-4 flex items-start justify-between gap-3 text-[12px] leading-5 text-neutral-soft">
            <Text as="p" variant="caption" tone="subtle" className="min-w-0">
              {t(
                "career.onboarding.onboarding_done.privacy_note",
                "대화 내용은 안전하게 보호되며, 오직 {name}님의 더 나은 커리어 기회를 찾는 데에만 활용돼요.",
                { values: { name: displayName } }
              )}
            </Text>
            <Badge
              variant="solid"
              size="lg"
              radius="md"
              className="h-8 shrink-0 px-3 text-[13px] hidden md:flex items-center"
            >
              Enter
            </Badge>
          </div>
        </div>
      }
    >
      <DoneReadyBody
        officialJobHasHarperRole={officialJobHasHarperRole}
        officialJobTitle={normalizedOfficialJobTitle}
      />
    </OnboardingFrame>
  );
};

const DoneReadyBody = ({
  officialJobHasHarperRole,
  officialJobTitle,
}: {
  officialJobHasHarperRole: boolean;
  officialJobTitle?: string | null;
}) => {
  const t = useCareerT();
  const { locale } = useMessages();
  const normalizedOfficialJobTitle = officialJobTitle?.trim() || "";
  const officialJobCopy = useMemo(
    () =>
      normalizedOfficialJobTitle
        ? getOfficialJobDoneReadyCopy(
            normalizedOfficialJobTitle,
            locale,
            officialJobHasHarperRole
          )
        : null,
    [locale, normalizedOfficialJobTitle, officialJobHasHarperRole]
  );
  const title = t(
    "career.onboarding.onboarding_done.title",
    "잠깐 커피챗 가능할까요?"
  );
  const description =
    officialJobCopy?.description ??
    t(
      "career.onboarding.onboarding_done.description",
      "더 좋은 매칭을 위해 현재 상황과 희망하시는 기회에 대해 몇 가지 여쭤보고 싶어요. 솔직하게 답변을 주면 더 좋은 매칭을 해드릴 수 있어요.\n5분 정도면 충분해요."
    );

  return (
    <OnboardingReadyBody
      title={title}
      description={description}
      badge={t(
        "career.onboarding.onboarding_done.ready_badge",
        "대화 준비 완료"
      )}
    />
  );
};

const DoneConversationPreview = ({
  assistantText,
  userMessage,
}: {
  assistantText: string;
  userMessage: string;
}) => {
  const t = useCareerT();
  return (
    <OnboardingConversationPreview
      assistantText={assistantText}
      userMessage={
        userMessage?.trim() ||
        t(
          "career.onboarding.onboarding_done.default_user_message",
          "제 프로필을 보내드렸어요."
        )
      }
    />
  );
};

const OnboardingLoadingBody = () => {
  const t = useCareerT();

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-full flex-col items-center justify-center text-center"
    >
      <Face
        status="closing"
        size={160}
        flipped
        expressionOffset={{ x: -4, y: 3 }}
        aria-label="Harper"
        priority
      />

      <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-neutral-1000-a05 bg-bg-floating px-3 py-1.5 text-[13px] font-medium leading-none text-neutral-muted shadow-(--shadow-sm)">
        <span className="h-2 w-2 rounded-full bg-primary" />
        {t(
          "career.onboarding.onboarding_loading_state.analyzing_badge",
          "Harper가 분석 중이에요"
        )}
      </div>

      <Text
        as="h1"
        variant="head2"
        tone="primary"
        className="mt-6 md:mt-14 text-[18px] md:text-[22px] font-medium leading-8 tracking-normal"
      >
        {t(
          "career.onboarding.onboarding_loading_state.19pgngy",
          "프로필을 읽고 있어요"
        )}
      </Text>
      <Text
        as="p"
        variant="body"
        tone="subtle"
        className="mt-2 text-[13px] md:text-[15px] leading-6"
      >
        {t(
          "career.onboarding.onboarding_loading_state.0ouyje6",
          "제공해주신 자료에서 배경과 경험을 확인하고 있습니다."
        )}
      </Text>
    </div>
  );
};

const OnboardingLoadingFooter = () => {
  const t = useCareerT();

  return (
    <div className="min-h-[112px] bg-gradient-to-b from-transparent to-bg-basement">
      <div className="grid grid-cols-[0.8fr_1.2fr] gap-3">
        <AnimatedButton
          type="button"
          variant="secondary"
          size="lg"
          disabled
          className="w-full font-normal disabled:opacity-100"
        >
          {t("career.onboarding.onboarding.0wrohr9", "이전")}
        </AnimatedButton>
        <AnimatedButton
          type="button"
          variant="primary"
          size="lg"
          disabled
          className="w-full font-normal bg-surface-inverse"
        >
          {t("career.onboarding.onboarding.0wbopf1", "다음")}
        </AnimatedButton>
      </div>
      <Text
        as="p"
        variant="caption"
        tone="subtle"
        className="mt-3 text-[12px] leading-5"
      >
        {t(
          "career.onboarding.onboarding_loading_state.footer_note",
          "분석까지 약 1분 걸려요. 하퍼가 좋은 추천을 할 수 있도록 조금만 기다려주세요."
        )}
      </Text>
    </div>
  );
};

const CareerNetworkOnboardingContent = () => {
  const t = useCareerT();
  const { locale } = useMessages();

  useHtmlClass("noneoverscroll");
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, authLoading, handleLogout } = useCareerAuth();
  const userId = user?.id ?? null;
  // Came from a Harper GTM mail: the short onboarding (Shaun 11/17): 프로필 연결 only (LinkedIn, filled from the mail
  // when known, or a resume), then straight to 내 기회 with the mail's postings; the 5-minute conversation waits there
  // as an option. Everyone else: the regular steps.
  const gtmShort = Boolean(useGtmShortOnboarding());
  // A coaching mail ends in Harper's chat instead (상담 먼저, Shaun 11/23); undefined while the mail is read.
  const gtmLanding = useGtmInviteLanding();
  const stepOrder = useMemo<readonly CareerOnboardingStepKind[]>(
    () => (gtmShort ? ["profile"] : getCareerOnboardingStepOrder()),
    [gtmShort]
  );
  const email = String(user?.email ?? "")
    .trim()
    .toLowerCase();
  const { fetchWithAuth } = useCareerApi();
  const logCareerEvent = useCareerLogEvent();
  const [bootstrapLoading, setBootstrapLoading] = useState(true);
  const [conversationId, setConversationId] = useState("");
  const [name, setName] = useState("");
  const [selectedProfileInputs, setSelectedProfileInputs] = useState<
    TalentNetworkProfileInputType[]
  >(["linkedin"]);
  const [linkedin, setLinkedin] = useState("");
  // Came from a #4 mail sent from their LinkedIn profile: 프로필 연결 starts with it (they confirm, change or remove it).
  useGtmInviteLinkedinPrefill(useCallback((url: string) => setLinkedin((current) => current || url), []));
  const [github, setGithub] = useState("");
  const [scholar, setScholar] = useState("");
  const [website, setWebsite] = useState("");
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  // "empty": nothing was connected; "failed": a connected source could not be read.
  const [resumeRecovery, setResumeRecovery] = useState<
    false | "empty" | "failed"
  >(false);
  const [pastedResumeText, setPastedResumeText] = useState("");
  const [selectedEngagements, setSelectedEngagements] = useState<
    TalentNetworkEngagementOptionId[]
  >(["full_time"]);
  const [profileVisibility, setProfileVisibility] =
    useState<OnboardingProfileVisibility>(
      DEFAULT_ONBOARDING_PROFILE_VISIBILITY
    );
  const [submitState, setSubmitState] = useState<"form" | "loading" | "done">(
    "form"
  );
  const [guideVisible, setGuideVisible] = useState(false);
  const [savedProgress, setSavedProgress] =
    useState<OnboardingSessionPayload["onboardingProgress"]>(null);
  const progressAppliedRef = useRef(false);
  const submissionInFlightRef = useRef(false);
  const defaultDoneUserMessage = useMemo(
    () => getDefaultDoneUserMessage(t),
    [t]
  );
  const defaultDoneKickoffText = useMemo(
    () => getDefaultDoneKickoffText(t),
    [t]
  );
  const officialJobTitleParam =
    router.query[OFFICIAL_JOBS_ONBOARDING_JOB_PARAM];
  const officialJobTitle = useMemo(
    () => normalizeOnboardingJobTitle(officialJobTitleParam),
    [officialJobTitleParam]
  );
  const officialJobCompanyParam =
    router.query[OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM];
  const officialJobCompanyName = useMemo(
    () => getSingleQueryParam(officialJobCompanyParam)?.trim() || "",
    [officialJobCompanyParam]
  );
  const officialJobSlugParam =
    router.query[OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM];
  const officialJobSlug = useMemo(
    () => getSingleQueryParam(officialJobSlugParam)?.trim() || "",
    [officialJobSlugParam]
  );
  const officialJobRoleId =
    getSingleQueryParam(
      router.query[OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM]
    )?.trim() || "";
  // Public /jobs links carry job_role_id whenever Harper can introduce candidates to the posting.
  const officialJobHasHarperRole = Boolean(officialJobRoleId);
  const onboardingSteps = useMemo(() => {
    const definitions = getOnboardingSteps(
      t,
      officialJobTitle,
      name,
      officialJobHasHarperRole
    );
    return stepOrder.map(
      (kind) => definitions[ONBOARDING_STEP_DEFINITION_INDEX[kind]]
    );
  }, [officialJobTitle, name, officialJobHasHarperRole, stepOrder, t]);
  const doneStepDefinition = useMemo(() => getDoneStepDefinition(t), [t]);
  const onboardingEngagementCopy = useMemo(
    () => getOnboardingEngagementCopy(t),
    [t]
  );
  const profileInputOptions = useMemo(
    () => getTalentNetworkProfileInputOptions(locale),
    [locale]
  );
  const profileVisibilityOptions = useMemo(
    () => getOnboardingProfileVisibilityOptions(t),
    [t]
  );
  const [doneUserMessage, setDoneUserMessage] = useState(
    defaultDoneUserMessage
  );
  const [doneKickoffText, setDoneKickoffText] = useState(
    defaultDoneKickoffText
  );
  const inviteToken = getSingleQueryParam(router.query.invite)?.trim() || null;
  const mail = getSingleQueryParam(router.query.mail)?.trim() || null;
  const emailOnboardingToken =
    getSingleQueryParam(
      router.query[CAREER_EMAIL_ONBOARDING_TOKEN_PARAM]
    )?.trim() || null;
  const previewSubmitState = useMemo(() => {
    if (process.env.NODE_ENV === "production" || !router.isReady) return null;

    const value = getSingleQueryParam(router.query.previewSubmitState);
    return value === "form" || value === "loading" || value === "done"
      ? value
      : null;
  }, [router.isReady, router.query.previewSubmitState]);
  const isPreviewSubmitState = previewSubmitState !== null;
  const analysisAsideVisible = useBreakpointUp("lg");
  const effectiveSubmitState =
    previewSubmitState ?? (guideVisible ? "guide" : submitState);
  const onboardingNextPath = router.asPath || "/career/onboarding";
  const requestLocale = useMemo(
    () =>
      typeof window === "undefined"
        ? locale
        : getInitialClientLocalePreference(),
    [locale]
  );
  const sessionQueryKey = useMemo(
    () =>
      careerOnboardingSessionKey(
        userId,
        requestLocale,
        inviteToken,
        mail,
        emailOnboardingToken
      ),
    [emailOnboardingToken, inviteToken, mail, requestLocale, userId]
  );
  const lastSavedBasicInfoRef = useRef("");
  const settingsSavedRef = useRef(false);
  const recoveryLinksRef = useRef<string[] | null>(null);

  const waitForProfileIngestion = useCallback(
    async (targetConversationId: string) => {
      const deadline = Date.now() + ONBOARDING_PROFILE_INGESTION_TIMEOUT_MS;

      while (Date.now() < deadline) {
        await new Promise((resolve) =>
          setTimeout(resolve, ONBOARDING_PROFILE_INGESTION_POLL_MS)
        );

        let payload: OnboardingProfileIngestionStatusPayload | null = null;
        try {
          const statusParams = new URLSearchParams({
            conversationId: targetConversationId,
          });
          const response = await fetchWithAuth(
            `/api/talent/onboarding/start?${statusParams.toString()}`
          );
          if (!response.ok) continue;

          payload = (await response
            .json()
            .catch(() => ({}))) as OnboardingProfileIngestionStatusPayload;
        } catch {
          continue;
        }

        if (String(payload?.conversationId ?? "") !== targetConversationId) {
          continue;
        }

        const status = payload?.profileIngestion?.status?.trim();
        if (status === "completed") return;
        if (status === "failed") {
          throw new Error(
            t(
              "career.onboarding.profile_ingestion_failed",
              "프로필 분석에 실패했습니다. 다시 제출해주세요."
            )
          );
        }
      }

      throw new Error(
        t(
          "career.onboarding.profile_ingestion_timeout",
          "프로필 분석이 예상보다 오래 걸리고 있습니다. 다시 시도해주세요."
        )
      );
    },
    [fetchWithAuth, t]
  );

  const fetchOnboardingSession = useCallback(async () => {
    const bootstrapRes = await fetchWithAuth("/api/talent/auth/bootstrap", {
      method: "POST",
      body: JSON.stringify({
        ...getCareerSignupAttributionPayload(),
        ...readPendingGtmInviteSignup(),
        emailOnboardingToken: emailOnboardingToken || undefined,
        inviteToken: inviteToken || undefined,
        locale: requestLocale,
        mail: mail || undefined,
      }),
    });
    if (!bootstrapRes.ok) {
      const payload = await bootstrapRes.json().catch(() => ({}));
      throw new Error(
        getErrorMessage(
          payload,
          t(
            "career.onboarding.onboarding.1sy0934",
            "로그인 정보를 초기화하지 못했습니다."
          )
        )
      );
    }
    const bootstrapPayload = await bootstrapRes.json().catch(() => ({}));
    if (bootstrapPayload?.created === true) {
      trackSignUp({
        flow: "career_onboarding",
        method: "email_or_existing_session",
      });
    }

    const sessionParams = new URLSearchParams({
      locale: requestLocale,
      statusOnly: "1",
    });
    const sessionRes = await fetchWithAuth(
      `/api/talent/session?${sessionParams.toString()}`
    );
    const payload = (await sessionRes
      .json()
      .catch(() => ({}))) as OnboardingSessionPayload;
    if (!sessionRes.ok) {
      throw new Error(
        getErrorMessage(
          payload,
          t(
            "career.onboarding.onboarding.1sh2r2c",
            "온보딩 세션을 불러오지 못했습니다."
          )
        )
      );
    }

    return payload;
  }, [
    emailOnboardingToken,
    fetchWithAuth,
    inviteToken,
    mail,
    requestLocale,
    t,
  ]);

  useEffect(() => {
    if (!user) return;
    const nextName =
      user.user_metadata?.full_name ??
      user.user_metadata?.name ??
      (typeof user.email === "string" ? user.email.split("@")[0] : "");
    setName((current) => current || String(nextName ?? ""));
  }, [user]);

  useEffect(() => {
    if (!router.isReady) return;
    if (isPreviewSubmitState) return;
    if (authLoading) return;

    if (!userId) {
      void router.replace(
        `/career_login?next=${encodeURIComponent(onboardingNextPath)}&source=network`
      );
      return;
    }

    let cancelled = false;

    const loadSession = async () => {
      // An onboarded user is sent to /career; the loader stays until that page replaces this one.
      let redirecting = false;
      const cachedSession =
        queryClient.getQueryData<OnboardingSessionPayload>(sessionQueryKey);
      if (!cachedSession && !conversationId) {
        setBootstrapLoading(true);
      }

      try {
        const payload = await queryClient.ensureQueryData({
          queryKey: sessionQueryKey,
          queryFn: fetchOnboardingSession,
          gcTime: 30 * 60_000,
          staleTime: Infinity,
        });

        if (cancelled) return;

        const loadedConversationId = String(payload?.conversation?.id ?? "");
        const profileIngestionStatus =
          payload?.conversation?.profileIngestionStatus?.trim();
        setConversationId(loadedConversationId);
        const savedLinks = payload.conversation?.resumeLinks ?? [];
        if (
          profileIngestionStatus === "failed" ||
          profileIngestionStatus === "processing"
        ) {
          settingsSavedRef.current = true;
          recoveryLinksRef.current = savedLinks;
        }

        if (loadedConversationId && profileIngestionStatus === "processing") {
          setSubmitState("loading");
          setBootstrapLoading(false);
          void waitForProfileIngestion(loadedConversationId)
            .then(() => {
              if (cancelled) return;
              queryClient.removeQueries({ queryKey: sessionQueryKey });
              queryClient.removeQueries({ queryKey: ["career-session"] });
              setSubmitState("done");
            })
            .catch((error) => {
              if (cancelled) return;
              showToast({
                message:
                  error instanceof Error
                    ? error.message
                    : t(
                        "career.onboarding.profile_ingestion_failed",
                        "프로필 분석에 실패했습니다. 다시 제출해주세요."
                      ),
                variant: "error",
                duration: 5000,
              });
              setResumeRecovery("failed");
              setSubmitState("form");
            });
          return;
        }

        if (profileIngestionStatus === "failed") {
          showToast({
            message: t(
              "career.onboarding.profile_ingestion_failed",
              "프로필 분석에 실패했습니다. 다시 제출해주세요."
            ),
            variant: "error",
            duration: 5000,
          });
          setResumeRecovery("failed");
          setSubmitState("form");
          return;
        }

        if (
          payload?.conversation?.stage !== "profile" &&
          payload?.needsOnboarding !== true
        ) {
          const query: Record<string, string> = {};
          if (inviteToken) query.invite = inviteToken;
          if (mail) query.mail = mail;
          if (emailOnboardingToken) {
            query[CAREER_EMAIL_ONBOARDING_TOKEN_PARAM] = emailOnboardingToken;
          }
          if (router.query.start === "call" || router.query.start === "chat") {
            query.start = router.query.start;
          }
          const emailChoiceDraft = getSingleQueryParam(
            router.query[EMAIL_CHOICE_DRAFT_PARAM]
          );
          if (emailChoiceDraft) query[EMAIL_CHOICE_DRAFT_PARAM] = emailChoiceDraft;
          const emailChoiceSignature = getSingleQueryParam(
            router.query[EMAIL_CHOICE_SIGNATURE_PARAM]
          );
          if (emailChoiceSignature) query[EMAIL_CHOICE_SIGNATURE_PARAM] = emailChoiceSignature;

          redirecting = true;
          void router.replace({
            pathname: "/career",
            query: Object.keys(query).length > 0 ? query : undefined,
          });
          return;
        }

        setSubmitState(isTalentOnboardingSubmissionCommitted(payload) ? "done" : "form");
        if (payload?.onboardingProgress) setSavedProgress(payload.onboardingProgress);
      } catch (error) {
        if (cancelled) return;
        showToast({
          message:
            error instanceof Error
              ? error.message
              : t(
                  "career.onboarding.onboarding.1sh2r2c",
                  "온보딩 세션을 불러오지 못했습니다."
                ),
          variant: "error",
          duration: 5000,
        });
      } finally {
        if (!cancelled && !redirecting) {
          setBootstrapLoading(false);
        }
      }
    };

    void loadSession();

    return () => {
      cancelled = true;
    };
  }, [
    authLoading,
    conversationId,
    fetchOnboardingSession,
    emailOnboardingToken,
    inviteToken,
    isPreviewSubmitState,
    mail,
    onboardingNextPath,
    queryClient,
    router,
    router.isReady,
    sessionQueryKey,
    t,
    userId,
    waitForProfileIngestion,
  ]);

  const saveBasicInfo = useCallback(async () => {
    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName || !isValidEmail(trimmedEmail)) return;

    const signature = `${trimmedName}\n${trimmedEmail}`;
    if (lastSavedBasicInfoRef.current === signature) return;

    const response = await fetchWithAuth("/api/talent/onboarding/basic-info", {
      method: "POST",
      body: JSON.stringify({
        locale,
        name: trimmedName,
      }),
    });
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        getErrorMessage(
          payload,
          t(
            "career.onboarding.onboarding.0eumq1b",
            "기본 정보를 저장하지 못했습니다."
          )
        )
      );
    }

    lastSavedBasicInfoRef.current = signature;
    queryClient.removeQueries({ queryKey: ["career-session"] });
  }, [email, fetchWithAuth, locale, name, queryClient, t]);

  const saveCurrentStep = useCallback(
    async (currentStep: number) => {
      if (currentStep !== 0) return;

      try {
        await saveBasicInfo();
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : t(
                "career.onboarding.onboarding.0eumq1b",
                "기본 정보를 저장하지 못했습니다."
              );
        showToast({ message, variant: "white" });
        throw error;
      }
    },
    [saveBasicInfo, t]
  );

  // The form opens where they stopped, and Harper's mail says where that was (Shaun 12/01). The form's whole state goes
  // into the progress record; their settings still change only at submit. Saving never holds the person back.
  const saveOnboardingProgress = useCallback(
    (step: string) => {
      void fetchWithAuth("/api/talent/onboarding/progress", {
        method: "POST",
        body: JSON.stringify({
          step,
          engagementTypes: selectedEngagements,
          profileVisibility,
        }),
      }).catch(() => undefined);
    },
    [fetchWithAuth, profileVisibility, selectedEngagements]
  );

  const handleProfileInputToggle = useCallback(
    (option: TalentNetworkProfileInputType) => {
      logCareerEvent(`click_onboarding_profile_input_${option}`);
      setSelectedProfileInputs((current) =>
        current.includes(option)
          ? current.filter((item) => item !== option)
          : [...current, option]
      );
    },
    [logCareerEvent]
  );

  const handleEngagementToggle = useCallback(
    (option: TalentNetworkEngagementOptionId) => {
      logCareerEvent(`click_onboarding_engagement_${option}`);
      setSelectedEngagements((current) =>
        current.includes(option)
          ? current.filter((item) => item !== option)
          : [...current, option]
      );
    },
    [logCareerEvent]
  );

  const links = useMemo(
    () =>
      [
        selectedProfileInputs.includes("linkedin")
          ? normalizeLink(linkedin)
          : "",
        selectedProfileInputs.includes("github") ? normalizeLink(github) : "",
        selectedProfileInputs.includes("scholar") ? normalizeLink(scholar) : "",
        selectedProfileInputs.includes("website") ? normalizeLink(website) : "",
      ].filter(Boolean),
    [github, linkedin, scholar, selectedProfileInputs, website]
  );

  const validateStep = useCallback(
    (currentStep: number) => {
      if (stepOrder[currentStep] === "basic") {
        if (!name.trim()) {
          showToast({
            message: t(
              "career.onboarding.onboarding.0ehh5yz",
              "이름을 입력해주세요."
            ),
            variant: "white",
          });
          return false;
        }
        if (!isValidEmail(email.trim())) {
          showToast({
            message: t(
              "career.onboarding.onboarding.09uxsj9",
              "유효한 이메일을 입력해주세요."
            ),
            variant: "white",
          });
          return false;
        }
      }

      if (stepOrder[currentStep] === "engagement") {
        if (selectedEngagements.length === 0) {
          showToast({
            message: t(
              "career.onboarding.onboarding.0w4wbae",
              "찾고 있는 업무 형태를 선택해주세요."
            ),
            variant: "white",
          });
          return false;
        }
      }

      if (stepOrder[currentStep] === "profile") {
        const hasInvalidLinkedinLink = links.some(
          (link) => isLinkedinLink(link) && !isLinkedinProfileLink(link)
        );
        if (hasInvalidLinkedinLink) {
          showToast({
            message: t(
              "career.onboarding.linkedin_url_invalid",
              "올바른 URL이 아닙니다."
            ),
            variant: "white",
          });
          return false;
        }


      }

      return true;
    },
    [
      email,
      links,
      name,
      selectedEngagements,
      stepOrder,
      t,
    ]
  );

  const uploadResumeFile = useCallback(
    async (file: File) => {
      const payload = await uploadTalentDocument({
        fetchWithAuth,
        file,
      });

      return {
        resumeFileName: String(payload?.resumeFileName ?? file.name),
        resumeStoragePath: String(payload?.resumeStoragePath ?? ""),
        resumeDocumentId:
          typeof payload?.document?.id === "string" ? payload.document.id : "",
        hasResumeText: payload.hasResumeText === true,
      };
    },
    [fetchWithAuth]
  );

  const completeOnboardingSubmission = useCallback(
    (payload: OnboardingStartPayload) => {
      queryClient.removeQueries({ queryKey: ["career-session"] });
      queryClient.removeQueries({ queryKey: sessionQueryKey });
      queryClient.removeQueries({ queryKey: ["career-message-history"] });
      queryClient.removeQueries({
        queryKey: ["career-history-opportunities"],
      });
      queryClient.setQueryData(talentOnboardingStatusQueryKey(userId), {
        isOnboardingDone: true,
        needsOnboarding: false,
      });
      setDoneUserMessage(
        payload.profileSubmitMessage?.trim() ||
          payload.userMessage?.content?.trim() ||
          defaultDoneUserMessage
      );
      setDoneKickoffText(getOnboardingKickoffText(payload, t));
      setSubmitState("done");
    },
    [defaultDoneUserMessage, queryClient, sessionQueryKey, t, userId]
  );

  const getResumeUploadFailureMessage = useCallback(
    (error: unknown) => {
      if (
        error instanceof TalentDocumentUploadError &&
        error.code === "file_too_large"
      ) {
        return t(
          "career.resume_dropzone.file_too_large",
          "이력서 파일은 최대 20MB까지 업로드할 수 있습니다."
        );
      }
      if (
        error instanceof TalentDocumentUploadError &&
        error.code === "unsupported_file_type"
      ) {
        return t(
          "career.resume_dropzone.unsupported_file",
          "지원하는 이력서 파일 형식만 업로드해 주세요."
        );
      }
      if (
        error instanceof TalentDocumentUploadError &&
        error.code === "invalid_file_content"
      ) {
        return t(
          "career.onboarding.resume_upload.invalid_file_content",
          "파일 형식과 실제 내용이 일치하지 않거나 파일이 손상되었습니다. PDF 또는 DOCX로 다시 저장한 뒤 업로드해 주세요."
        );
      }
      return t(
        "career.onboarding.onboarding.0yuh7d0",
        "이력서 업로드에 실패했습니다."
      );
    },
    [t]
  );

  const submitOnboarding = useCallback(async (skipProfileSources = false) => {
    if (submissionInFlightRef.current || submitState === "done") return true;
    if (!conversationId) {
      showToast({
        message: t(
          "career.onboarding.onboarding.0pijbir",
          "온보딩 세션을 아직 준비하지 못했습니다."
        ),
        variant: "error",
        duration: 5000,
      });
      return;
    }

    submissionInFlightRef.current = true;
    logCareerEvent("click_onboarding_submit");
    setSubmitState("loading");
    let resumeUploadFailureMessage: string | null = null;
    let sourceFailed = false;

    try {
      let resumeFileName: string | undefined;
      let resumeStoragePath: string | undefined;
      let resumeDocumentId: string | undefined;

      const sourceFile = skipProfileSources ? null :
        resumeRecovery && pastedResumeText.trim()
          ? new File([pastedResumeText], "resume.txt", { type: "text/plain" })
          : resumeFile;
      if (sourceFile) {
        let uploadResult: Awaited<ReturnType<typeof uploadResumeFile>>;
        try {
          uploadResult = await uploadResumeFile(sourceFile);
        } catch (error) {
          sourceFailed = true;
          resumeUploadFailureMessage = getResumeUploadFailureMessage(error);
          throw error;
        }
        resumeFileName = uploadResult.resumeFileName;
        resumeStoragePath = uploadResult.resumeStoragePath;
        resumeDocumentId = uploadResult.resumeDocumentId;
        if (!uploadResult.hasResumeText) {
          sourceFailed = true;
          throw new Error("Resume text unavailable");
        }
      }

      if (!settingsSavedRef.current) {
        const preferencesRes = await fetchWithAuth("/api/talent/preferences", {
          method: "POST",
          body: JSON.stringify({
            // The short onboarding skips 기회 유형: someone answering a job mail is looking for a full-time role.
            engagementTypes:
              gtmShort && selectedEngagements.length === 0
                ? ["full_time"]
                : selectedEngagements,
          }),
        });
        const preferencesPayload = await preferencesRes
          .json()
          .catch(() => ({}));
        if (!preferencesRes.ok) {
          throw new Error(
            getErrorMessage(
              preferencesPayload,
              t(
                "career.onboarding.onboarding.1kdng2n",
                "선호 정보를 저장하지 못했습니다."
              )
            )
          );
        }
        if (preferencesPayload?.opportunityDiscoveryQueued) {
          showToast({
            message: t(
              "career.onboarding.onboarding.0hobsv6",
              "기회 검색을 시작했습니다."
            ),
            variant: "white",
          });
        }

        const settingsRes = await fetchWithAuth("/api/talent/settings", {
          method: "POST",
          body: JSON.stringify({
            preferredLocale: locale,
            profileVisibility,
            profileVisibilitySource: "onboarding",
          }),
        });
        const settingsPayload = await settingsRes.json().catch(() => ({}));
        if (!settingsRes.ok) {
          throw new Error(
            getErrorMessage(
              settingsPayload,
              t(
                "career.onboarding.onboarding.01ywpeo",
                "프로필 공개 설정을 저장하지 못했습니다."
              )
            )
          );
        }

        settingsSavedRef.current = true;
      }

      const startRes = await fetchWithAuth("/api/talent/onboarding/start", {
        method: "POST",
        body: JSON.stringify({
          conversationId,
          applyProfileSources: !skipProfileSources,
          ...readPendingGtmInviteSignup(),
          links: skipProfileSources ? [] :
            resumeRecovery && recoveryLinksRef.current
              ? recoveryLinksRef.current
              : links,
          locale,
          name: name.trim(),
          officialJobSlug: officialJobSlug || undefined,
          officialJobTitle: officialJobTitle || undefined,
          resumeFileName,
          resumeDocumentId,
          resumeStoragePath,
        }),
      });
      const payload = (await startRes
        .json()
        .catch(() => ({}))) as OnboardingStartPayload;
      if (!startRes.ok) {
        if (["resume_text_required", "profile_ingestion_failed"].includes((payload as { code?: string }).code ?? ""))
          sourceFailed = true;
        throw new Error(
          getErrorMessage(
            payload,
            t(
              "career.onboarding.onboarding.059do1c",
              "프로필 구조화를 시작하지 못했습니다."
            )
          )
        );
      }

      if (payload.profileIngestion?.status === "failed") {
        sourceFailed = true;
        throw new Error("Profile extraction failed");
      }
      if (
        payload.profileIngestion?.queued === true ||
        payload.profileIngestion?.status === "processing"
      ) {
        try {
          await waitForProfileIngestion(conversationId);
        } catch (error) {
          sourceFailed = true;
          throw error;
        }
      }

      setResumeRecovery(false);
      completeOnboardingSubmission(payload);
      return true;
    } catch (error) {
      if (!sourceFailed) {
        try {
          const recoveredSession = await fetchOnboardingSession();
          const recoveredStatus =
            recoveredSession.conversation?.profileIngestionStatus;
          if (recoveredStatus === "processing" && conversationId) {
            try {
              await waitForProfileIngestion(conversationId);
              completeOnboardingSubmission({});
              return true;
            } catch {
              sourceFailed = true;
            }
          } else if (recoveredStatus === "failed") {
            sourceFailed = true;
          } else if (isTalentOnboardingSubmissionCommitted(recoveredSession)) {
            completeOnboardingSubmission({});
            return true;
          }
        } catch (recoveryError) {
          console.warn(
            "[CareerOnboarding] failed to verify submission after request error",
            recoveryError
          );
        }
      }

      if (sourceFailed) {
        setResumeRecovery("failed");
        console.warn("[CareerOnboarding] profile source needs recovery", error);
      } else {
        console.error("[CareerOnboarding] submission failed", error);
      }
      showToast({
        message:
          resumeUploadFailureMessage ??
          t(
            "career.onboarding.onboarding.1p04ixt",
            "온보딩 제출 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요."
          ),
        variant: "error",
        duration: 5000,
      });
      setSubmitState("form");
      return false;
    } finally {
      submissionInFlightRef.current = false;
    }
  }, [
    conversationId,
    completeOnboardingSubmission,
    fetchOnboardingSession,
    fetchWithAuth,
    getResumeUploadFailureMessage,
    gtmShort,
    links,
    locale,
    name,
    profileVisibility,
    resumeFile,
    resumeRecovery,
    pastedResumeText,
    selectedEngagements,
    submitState,
    logCareerEvent,
    officialJobSlug,
    officialJobTitle,
    t,
    uploadResumeFile,
    waitForProfileIngestion,
  ]);

  const { step, handleNext, handlePrev, setStep } = useOnboarding({
    save: async (currentStep) => {
      await saveCurrentStep(currentStep);
      const leaving = stepOrder[currentStep];
      const next = stepOrder[currentStep + 1];
      if (leaving !== "profile" && next && next !== "guide") saveOnboardingProgress(next);
      if (stepOrder[currentStep] !== "profile") return;
      if (!conversationId) {
        // Preserve the submission error and stay on the profile form.
        await submitOnboarding();
        throw new Error("Onboarding session is not ready");
      }
      if (gtmShort) {
        // No guide and no 대화 시작 screen: the analysis screen while the profile is read, then 내 기회 (below).
        await submitOnboarding();
        return;
      }

      submitBehindGuide();
    },
    totalSteps: stepOrder.length,
    beforeNext: (currentStep) => {
      // The hook also handles Enter; loading, recovery and done screens must
      // not start another submission through their hidden form controls.
      if (resumeRecovery || (!guideVisible && submitState !== "form")) {
        return false;
      }
      if (!validateStep(currentStep)) return false;
      // Nothing to read: ask for a short description instead of the analysis screen.
      if (
        stepOrder[currentStep] === "profile" &&
        links.length === 0 &&
        !resumeFile
      ) {
        logCareerEvent("view_onboarding_manual_profile");
        saveOnboardingProgress("profile_manual");
        setResumeRecovery("empty");
        return false;
      }
      return true;
    },
    onComplete: () => setGuideVisible(false),
    enableWheelNavigation: false,
  });
  // The guide stays until the person clicks on; the submission runs behind it
  // without waiting for analysis, and a failure returns to the profile step.
  const submitBehindGuide = useCallback(
    (skipProfileSources = false) => {
      setGuideVisible(true);
      void submitOnboarding(skipProfileSources).then((succeeded) => {
        if (succeeded) return;
        setGuideVisible(false);
        setStep(stepOrder.indexOf("profile"));
      });
    },
    [setStep, stepOrder, submitOnboarding]
  );
  // Nothing was connected: describing it by hand, or skipping, also passes through the guide.
  const submitProfileRecovery = useCallback(
    (skipProfileSources = false) => {
      const guideStep = stepOrder.indexOf("guide");
      if (resumeRecovery !== "empty" || guideStep < 0) {
        void submitOnboarding(skipProfileSources);
        return;
      }
      setResumeRecovery(false);
      setStep(guideStep);
      submitBehindGuide(skipProfileSources);
    },
    [resumeRecovery, setStep, stepOrder, submitBehindGuide, submitOnboarding]
  );
  // Back from Harper's mail (or any later visit): open where they stopped, with what they chose (Shaun 12/01).
  useEffect(() => {
    if (!savedProgress || progressAppliedRef.current || submitState !== "form") return;
    progressAppliedRef.current = true;
    const engagements = (savedProgress.engagementTypes ?? []).filter(
      (id: string): id is TalentNetworkEngagementOptionId =>
        TALENT_NETWORK_ENGAGEMENT_OPTIONS.some((option) => option.id === id)
    );
    if (engagements.length) setSelectedEngagements(engagements);
    if (
      savedProgress.profileVisibility === "open_to_matches" ||
      savedProgress.profileVisibility === "exceptional_only"
    ) {
      setProfileVisibility(savedProgress.profileVisibility);
    }
    const saved = savedProgress.step === "profile_manual" ? "profile" : savedProgress.step;
    const index = saved ? stepOrder.indexOf(saved as CareerOnboardingStepKind) : -1;
    if (index > 0) setStep(index);
    if (savedProgress.step === "profile_manual" && index >= 0) setResumeRecovery("empty");
  }, [savedProgress, setStep, stepOrder, submitState]);
  const currentStepKind = stepOrder[step] ?? "basic";

  const handleOnboardingLogout = useCallback(async () => {
    logCareerEvent("click_onboarding_logout");
    await handleLogout();
    await router.replace("/");
  }, [handleLogout, logCareerEvent, router]);

  const handleLoggedNext = useCallback(() => {
    logCareerEvent(
      currentStepKind === "profile"
        ? "click_onboarding_submit_button"
        : `click_onboarding_next_step_${step + 1}`
    );
    handleNext();
  }, [currentStepKind, handleNext, logCareerEvent, step]);

  const handleLoggedPrev = useCallback(() => {
    logCareerEvent(`click_onboarding_prev_step_${step + 1}`);
    handlePrev();
  }, [handlePrev, logCareerEvent, step]);

  const handleProfileVisibilitySelect = useCallback(
    (value: OnboardingProfileVisibility) => {
      logCareerEvent(`click_onboarding_profile_visibility_${value}`);
      setProfileVisibility(value);
    },
    [logCareerEvent]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (
        (currentStepKind !== "engagement" &&
          currentStepKind !== "visibility") ||
        !/^[1-9]$/.test(event.key)
      ) {
        return;
      }

      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      const optionIndex = Number(event.key) - 1;
      if (currentStepKind === "engagement") {
        const engagement = TALENT_NETWORK_ENGAGEMENT_OPTIONS[optionIndex];
        if (!engagement) return;

        event.preventDefault();
        handleEngagementToggle(engagement.id);
        return;
      }

      const visibility = profileVisibilityOptions[optionIndex];
      if (!visibility) return;

      event.preventDefault();
      handleProfileVisibilitySelect(visibility.id);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    currentStepKind,
    handleEngagementToggle,
    handleProfileVisibilitySelect,
    profileVisibilityOptions,
  ]);

  const currentStepDefinition = onboardingSteps[step] ?? onboardingSteps[0];

  const selectedVisibilityOption =
    profileVisibilityOptions.find(
      (option) => option.id === profileVisibility
    ) ?? profileVisibilityOptions[0];

  const navigateToCareerStart = useCallback(
    (startMode: "call" | "chat") => {
      logCareerEvent(`click_onboarding_done_start_${startMode}`);
      queryClient.setQueryData(talentOnboardingStatusQueryKey(userId), {
        isOnboardingDone: true,
        needsOnboarding: false,
      });
      const invite = getSingleQueryParam(router.query.invite);
      const mail = getSingleQueryParam(router.query.mail);
      const emailOnboarding = getSingleQueryParam(
        router.query[CAREER_EMAIL_ONBOARDING_TOKEN_PARAM]
      );
      const query: Record<string, string> = { start: startMode };
      if (invite) query.invite = invite;
      if (mail) query.mail = mail;
      if (emailOnboarding) {
        query[CAREER_EMAIL_ONBOARDING_TOKEN_PARAM] = emailOnboarding;
      }
      if (
        officialJobTitle ||
        officialJobCompanyName ||
        officialJobSlug ||
        officialJobRoleId
      ) {
        query.source = OFFICIAL_JOBS_LANDING_SOURCE;
      }
      if (officialJobCompanyName) {
        query[OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM] = officialJobCompanyName;
      }
      if (officialJobTitle) {
        query[OFFICIAL_JOBS_ONBOARDING_JOB_PARAM] = officialJobTitle;
      }
      if (officialJobSlug) {
        query[OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM] = officialJobSlug;
      }
      if (officialJobRoleId) {
        query[OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM] = officialJobRoleId;
      }
      const emailChoiceDraft = getSingleQueryParam(
        router.query[EMAIL_CHOICE_DRAFT_PARAM]
      );
      if (emailChoiceDraft) query[EMAIL_CHOICE_DRAFT_PARAM] = emailChoiceDraft;
          const emailChoiceSignature = getSingleQueryParam(
            router.query[EMAIL_CHOICE_SIGNATURE_PARAM]
          );
          if (emailChoiceSignature) query[EMAIL_CHOICE_SIGNATURE_PARAM] = emailChoiceSignature;

      void router.push({
        pathname: "/career",
        query,
      });
    },
    [
      logCareerEvent,
      officialJobCompanyName,
      officialJobRoleId,
      officialJobSlug,
      officialJobTitle,
      queryClient,
      router,
      userId,
    ]
  );

  useEffect(() => {
    if (submitState === "done" && !guideVisible && !isPreviewSubmitState) {
      navigateToCareerStart("chat");
    }
  }, [guideVisible, isPreviewSubmitState, navigateToCareerStart, submitState]);

  // Came from a Harper GTM mail: that posting is the first screen (once per mail), then onboarding.
  const gtmInviteFirstScreen = useGtmInviteFirstScreen(!isPreviewSubmitState && effectiveSubmitState === "form");

  // The short onboarding ends in 내 기회, where the mail's postings are put in and the 5-minute conversation is offered;
  // after a coaching mail, in Harper's chat (its entry record tells Harper they came for career help).
  const gtmShortDone = gtmShort && !isPreviewSubmitState && submitState === "done";
  useEffect(() => {
    if (!gtmShortDone || gtmLanding === undefined) return;
    if (gtmLanding === "chat") {
      logCareerEvent("gtm_short_onboarding_to_chat");
      void router.replace({ pathname: "/career", query: { start: "chat" } });
      return;
    }
    // 내 기회 opens the mail's posting there (useGtmInviteClaim); a mail of events only stays on home, with its events.
    logCareerEvent(gtmLanding === "events" ? "gtm_short_onboarding_to_events" : "gtm_short_onboarding_to_opportunities");
    void router.replace({ pathname: "/career" });
  }, [gtmLanding, gtmShortDone, logCareerEvent, router]);

  if (!isPreviewSubmitState && (authLoading || bootstrapLoading)) {
    return (
      <main
        className={cn(
          "flex min-h-svh items-center justify-center text-neutral-primary",
          "career-onboarding"
        )}
      >
        <FaceLoading />
      </main>
    );
  }
  if (gtmInviteFirstScreen) return gtmInviteFirstScreen;
  if (gtmShortDone) {
    return (
      <main className={cn("flex min-h-svh items-center justify-center text-neutral-primary", "career-onboarding")}>
        <FaceLoading />
      </main>
    );
  }

  return (
    <>
      <Head>
        <title>Harper Onboarding</title>
      </Head>
      <main
        className={cn(
          "font-sans text-neutral-primary",
          effectiveSubmitState === "form" || effectiveSubmitState === "guide"
            ? "min-h-svh"
            : "h-svh overflow-y-auto overscroll-contain scrollbar-thin scrollbar-track-transparent scrollbar-thumb-neutral-1000-a10 hover:scrollbar-thumb-neutral-1000-a50",
          "career-onboarding"
        )}
      >
        {/* Came from a Harper GTM mail: the posting stays in view until onboarding is done. */}
        {effectiveSubmitState === "form" ? <GtmInvitePostingNote /> : null}
        {(effectiveSubmitState === "loading" || (effectiveSubmitState === "done" && !isPreviewSubmitState)) && (
          <OnboardingFrame
            // Below lg the frame stacks the aside above the card, which put a second loader above this one.
            aside={
              analysisAsideVisible ? (
                <OnboardingLoadingState className="h-full" />
              ) : undefined
            }
            progressStep={TOTAL_STEPS}
            showProgress={false}
            title={null}
            footer={<OnboardingLoadingFooter />}
          >
            <OnboardingLoadingBody />
          </OnboardingFrame>
        )}

        {effectiveSubmitState === "done" && isPreviewSubmitState && (
          <DoneState
            kickoffText={doneKickoffText}
            name={name}
            officialJobHasHarperRole={officialJobHasHarperRole}
            officialJobTitle={officialJobTitle}
            onStartCall={() => navigateToCareerStart("call")}
            onStartChat={() => navigateToCareerStart("chat")}
            selectedEngagements={selectedEngagements}
            userMessage={doneUserMessage}
          />
        )}

        {effectiveSubmitState === "form" && resumeRecovery && (
          <OnboardingFrame
            title={null}
            footer={
              <div className="flex w-full items-center justify-between gap-3">
                {resumeRecovery === "empty" ? (
                  <AnimatedButton
                    variant="secondary"
                    onClick={() => setResumeRecovery(false)}
                  >
                    {t("career.onboarding.onboarding.0wrohr9", "이전")}
                  </AnimatedButton>
                ) : (
                  <span />
                )}
                <AnimatedButton
                  variant="secondary"
                  onClick={() => {
                    logCareerEvent("click_onboarding_skip_profile_sources");
                    submitProfileRecovery(true);
                  }}
                >
                  {t("career.onboarding.skip_profile_sources", "건너뛰기")}
                </AnimatedButton>
              </div>
            }
            progressStep={step}
            showProgress={false}
          >
            <ResumeTextRecovery
              reason={resumeRecovery}
              value={pastedResumeText}
              onChange={setPastedResumeText}
              onSubmit={() => submitProfileRecovery()}
            />
          </OnboardingFrame>
        )}
        {(effectiveSubmitState === "form" || effectiveSubmitState === "guide") && !resumeRecovery && (
          <OnboardingFrame
            progressStep={step}
            totalSteps={stepOrder.length}
            expandContent={currentStepKind === "profile" || currentStepKind === "guide"}
            title={
              <OnboardingTransition
                stepKey={`header-${step}`}
                className="h-full"
              >
                {currentStepKind === "guide" ? (
                  <CareerOnboardingGuideHeader />
                ) : (
                  <OnboardingStepHeader stepDefinition={currentStepDefinition} />
                )}
              </OnboardingTransition>
            }
            footer={
              <OnboardingFooterControls
                step={step}
                nextLabel={gtmShort ? gtmInviteNextLabel(gtmLanding, locale) ?? t("career.onboarding.gtm_short.next", "내 기회에서 공고 보기") : undefined}
                onNext={handleLoggedNext}
                onPrev={currentStepKind === "guide" ? undefined : handleLoggedPrev}
              />
            }
          >
            <OnboardingTransition
              stepKey={`body-${step}`}
              className="flex min-h-full w-full flex-col items-stretch"
            >
              {currentStepKind === "guide" && <CareerOnboardingGuideBody />}
              {currentStepKind === "basic" && (
                <div className={currentStepDefinition.bodyClassName}>
                  <div>
                    <OnboardingFieldLabel>
                      {t(
                        "career.onboarding.onboarding.1njrwx4",
                        "이름 (한글 이름의 경우 한글로 적어주세요.)"
                      )}
                    </OnboardingFieldLabel>
                    <Input
                      autoFocus
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder={t(
                        "career.onboarding.onboarding.1wh5aat",
                        "이름"
                      )}
                      className="h-12 text-base mt-1"
                    />
                  </div>
                  <div>
                    <OnboardingFieldLabel>
                      {t("career.onboarding.onboarding.17sy1or", "이메일")}
                    </OnboardingFieldLabel>
                    <Input
                      type="email"
                      value={email}
                      readOnly
                      onClick={() =>
                        showToast({
                          message: t(
                            "career.onboarding.onboarding.email_change_requires_verification",
                            "가입 후 이메일 인증을 통해 변경할 수 있습니다."
                          ),
                          variant: "white",
                        })
                      }
                      placeholder="email@example.com"
                      className="h-12 cursor-pointer text-base mt-1"
                    />
                  </div>
                </div>
              )}

              {currentStepKind === "engagement" && (
                <div className={currentStepDefinition.bodyClassName}>
                  {TALENT_NETWORK_ENGAGEMENT_OPTIONS.map((option, index) => {
                    const copy = onboardingEngagementCopy[option.id];

                    return (
                      <EngagementCardButton
                        key={option.id}
                        id={option.id}
                        label={copy.label}
                        description={copy.description}
                        active={selectedEngagements.includes(option.id)}
                        onClick={() => handleEngagementToggle(option.id)}
                      />
                    );
                  })}
                </div>
              )}

              {currentStepKind === "profile" && (
                <>
                  <div
                    className={cn(
                      currentStepDefinition.bodyClassName,
                      "mt-[-20px] sm:mt-0"
                    )}
                  >
                    {profileInputOptions.map((option) => (
                      <ProfileInputToggle
                        key={option.id}
                        id={option.id}
                        label={option.label}
                        active={selectedProfileInputs.includes(option.id)}
                        onClick={() => handleProfileInputToggle(option.id)}
                      />
                    ))}
                  </div>
                  <div
                    className={cn(currentStepDefinition.secondaryBodyClassName)}
                  >
                    {selectedProfileInputs.includes("linkedin") && (
                      <LinkInput
                        label="LinkedIn"
                        placeholder="https://linkedin.com/in/..."
                        value={linkedin}
                        onChange={(event) => {
                          const nextLinkedin = event.target.value;
                          setLinkedin(nextLinkedin);

                        }}
                      />
                    )}
                    {selectedProfileInputs.includes("github") && (
                      <LinkInput
                        label="GitHub"
                        placeholder="https://github.com/..."
                        value={github}
                        onChange={(event) => setGithub(event.target.value)}
                      />
                    )}
                    {selectedProfileInputs.includes("scholar") && (
                      <LinkInput
                        label="Google Scholar"
                        placeholder="https://scholar.google.com/..."
                        value={scholar}
                        onChange={(event) => setScholar(event.target.value)}
                      />
                    )}
                    {selectedProfileInputs.includes("website") && (
                      <LinkInput
                        label={t(
                          "career.onboarding.onboarding.0fcepf9",
                          "개인 페이지"
                        )}
                        placeholder="https://..."
                        value={website}
                        onChange={(event) => setWebsite(event.target.value)}
                      />
                    )}
                    {selectedProfileInputs.includes("cv") && (
                      <ResumeUploadInput
                        fileName={resumeFile?.name ?? ""}
                        onFileSelect={(file, source) => {
                          logCareerEvent(
                            source === "drop"
                              ? "drop_onboarding_resume_select"
                              : "click_onboarding_resume_select"
                          );
                          setResumeFile(file);
                        }}
                      />
                    )}
                  </div>
                </>
              )}

              {currentStepKind === "visibility" && (
                <>
                  <div className={currentStepDefinition.bodyClassName}>
                    {profileVisibilityOptions.map((option) => (
                      <EngagementCardButton
                        key={option.id}
                        Icon={option.Icon}
                        label={option.label}
                        description={option.description.replace(
                          /\n/g,
                          "<br />"
                        )}
                        active={profileVisibility === option.id}
                        onClick={() => handleProfileVisibilitySelect(option.id)}
                      />
                    ))}
                  </div>
                  <Text
                    as="p"
                    variant="caption"
                    tone="caption"
                    className={currentStepDefinition.footnoteClassName}
                  >
                    {selectedVisibilityOption.sub}
                  </Text>
                </>
              )}
            </OnboardingTransition>
          </OnboardingFrame>
        )}
        {user ? (
          <BareButton
            type="button"
            onClick={() => void handleOnboardingLogout()}
            className="fixed bottom-4 right-5 hidden text-[12px] text-critical opacity-25 transition-opacity duration-150 hover:opacity-60 focus-visible:opacity-60 md:block"
          >
            {t("career.profile.career_profile_menu.1k7ppv0", "로그아웃")}
          </BareButton>
        ) : null}
      </main>
    </>
  );
};

const CareerNetworkOnboardingPage = () => {
  return <CareerNetworkOnboardingContent />;
};

export default CareerNetworkOnboardingPage;
