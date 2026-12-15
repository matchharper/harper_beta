import {
  CompanyLandingVariantSwitch,
  CompanyWaitlistLanding,
  type CompanyLandingVariant,
} from "@/components/landing/CompanyWaitlistLanding";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import Head from "next/head";
import dynamic from "next/dynamic";
import Link from "next/link";
import Reveal from "@/components/landing/Animation/Reveal";
import {
  ArrowRight,
  BadgeCheck,
  BriefcaseBusiness,
  CalendarCheck,
  CalendarDays,
  CheckCircle2,
  CircleHelp,
  HelpCircle,
  Lightbulb,
  LucideLink,
  MapPin,
  SearchCheck,
  ShieldCheck,
  TimerReset,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { pub, publicButton } from "@/components/landing/public/ui";
import { showToast } from "@/components/toast/toast";
import CareerAppBar from "@/components/landing/career/CareerAppBarNew";
import CareerLandingFooter from "@/components/landing/CareerLandingFooter";
// import CareerLandingClosingSection from "@/components/landing/CareerLandingClosingSection";
// import { MuteButton } from "@/components/ui/button";
import {
  CompanyTalentStatement,
  CompanyHiringProcess,
  CompanyLandingFaq,
} from "@/components/landing/CompanyLandingSections";
import {
  CompanyTalentLogoTile,
  companySocialProofCopy,
  companyTalentLogos as logos,
  companyTeamHighlights,
} from "@/components/landing/CompanySocialProof";
import DemoVideo from "@/components/landing/DemoVideo";
import {
  getConceptHero,
  getConceptClosing,
  type CompanyConcept,
} from "@/components/landing/company-preview/CompanyLandingConceptCopy";
import companyConceptStyles from "@/components/landing/company-preview/CompanyLandingConcepts.module.css";

import Image from "next/image";
import { useRouter } from "next/router";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEventHandler,
} from "react";
import { openCustomCrispWidget } from "@/lib/feedback/customCrispEvents";
import Face from "@/components/common/Face";
import { MessagesProvider, type Locale } from "@/i18n/useMessage";
import { resolveOfficialJobsLocaleFromRequest } from "@/lib/officialJobs/copy";
import type { GetServerSideProps } from "next";
import { usePublicPageVisitLog } from "@/hooks/usePublicPageVisitLog";
import {
  COMPANY_OG_IMAGE_URL,
  COMPANY_ORGANIZATION_ID,
  COMPANY_SITE_URL,
  COMPANY_WEBSITE_ID,
  getCompanyLanguageEntryUrl,
  getCompanyLocalePath,
  getCompanyLocaleUrl,
} from "@/lib/companyLandingSeo";
import { OrgCriterionFitIcon } from "@/components/org/OrgCriteriaEvaluation";
import type { OrgCompanyCriterionFitness } from "@/lib/org/companyCriteriaEvaluations";

const CompanyConceptBeforeAgents = dynamic(() =>
  import("@/components/landing/company-preview/CompanyLandingConcepts").then(
    (m) => m.CompanyConceptBeforeAgents
  )
);
const CompanyConceptAfterAgents = dynamic(() =>
  import("@/components/landing/company-preview/CompanyLandingConcepts").then(
    (m) => m.CompanyConceptAfterAgents
  )
);
const CompanyConceptGettingStarted = dynamic(() =>
  import("@/components/landing/company-preview/CompanyLandingConcepts").then(
    (m) => m.CompanyConceptGettingStarted
  )
);
const CompanyConceptFaq = dynamic(() =>
  import("@/components/landing/company-preview/CompanyLandingConcepts").then(
    (m) => m.CompanyConceptFaq
  )
);
const CompanyLandingPreviewBar = dynamic(() =>
  import("@/components/landing/company-preview/CompanyLandingConcepts").then(
    (m) => m.CompanyLandingPreviewBar
  )
);

const fontMain =
  "text-[22px] font-normal leading-[1.5] text-neutral-900 md:text-[28px]";
const fontBig =
  "text-[20px] font-normal leading-[1.4] text-neutral-900 md:text-[26px]";
const fontMedium =
  "text-[15px] font-light leading-[1.4] text-neutral-900 md:text-[17px]";
const fontSmall =
  "text-[14px] font-light leading-[1.25] text-neutral-800 md:text-[15px]";

const CONTACT_SALES_SECTION_ID = "company-contact";
const CONTACT_SALES_HREF = `#${CONTACT_SALES_SECTION_ID}`;
const LINKEDIN_COMPANY_URL = "https://www.linkedin.com/company/matchharper/";

const COMPANY_PAGE_COPY = {
  ko: {
    meta: {
      title: "Harper for Companies | 채용을 함께할 AI 동료",
      description:
        "Harper는 후보자와 직접 대화해 연봉 범위, 이동 의향, 관심도까지 확인하고 회사가 바로 인터뷰할 수 있는 Top talent만 선별해 연결합니다.",
      ogLocale: "ko_KR",
      language: "ko-KR",
    },
    hero: {
      title: ["Harper와 대화중인 인재들을", "자연스럽게 연결해드립니다."],
      description: [
        "단순한 후보자 이력서 리스트가 아닙니다.",
        "회사의 모든 기준을 통과하고, 우리 팀을 좋아할만한 뛰어난 인재들입니다.",
      ],
      // cta: "무료로 시작하기", // Restore when self-serve signup launches.
      cta: "미팅 신청하기",
    },
    videoSoundHint: "소리를 켜고 보시면 좋습니다.",
    socialProof: companySocialProofCopy.ko,
    chat: {
      request: "AI infra를 리드할 senior backend engineer가 필요합니다.",
      prompt: "좋습니다. 팀 상황과 꼭 맞아야 하는 조건을 알려주세요.",
      criteria:
        "LLM serving, Python/Rust, 한국/APAC 확장에 관심 있는 분이면 좋겠습니다.",
      answer:
        "정리했습니다. Harper가 연봉 범위, 이동 의향, AI 제품 관심도까지 확인한 후보자만 추려 소개드릴게요.",
      notificationTitle: "OO님을 연결해드립니다.",
      notificationBody: "미팅 날짜를 잡아보세요.",
    },
    candidateProfile: {
      locationLabel: "위치",
      location: "서울, 대한민국",
      experienceLabel: "경력",
      experience: "8년 2개월",
      lastMoveLabel: "마지막 이직",
      lastMove: "1년 6개월 전",
      summary:
        "ex-NVIDIA, ex-Coupang 출신으로 LLM serving과 distributed systems를 실제 운영 규모에서 설계해온 엔지니어입니다.",
      recommendationLabel: "추천 이유",
      recommendation: [
        "현재 이직을 적극적으로 진행하고 있지는 않지만, AI 제품을 직접 소유하고 작은 팀에서 영향력을 넓힐 수 있는 역할에는 열려 있습니다. Harper와의 대화에서 해당 포지션에 구체적인 관심을 표시했습니다.",
        "Kakao에서 Attention Cache 최적화를 통해 월 GPU 비용 28% 절감 경험이 있고, 팀장으로 리딩 경험이 있습니다. 지난번에 핏이 맞다고 이야기하셨던 OOO님과 비슷한 경험을 가지고 있습니다.",
        "Harper와의 대화 및 Github 확인 결과 최근까지 사이드 프로젝트로 본인 만의 제품을 만들고 유저를 모아본 경험이 있습니다.",
      ],
      requirements: [
        {
          fitness: "excellent",
          rating: "Excellent",
          title: "LLM serving 설계·운영 경험",
          description:
            "Nvidia에서 Rust 기반 LLM serving pipeline을 설계하고 운영한 경험이 있습니다. (1년 6개월)",
        },
        {
          fitness: "good",
          rating: "Good",
          title: "엔지니어링 팀 리딩 경험",
          description:
            "Optimization팀에서 최근 8개월간 팀장으로 재직 중입니다.",
        },
        {
          fitness: "uncertain",
          rating: "Uncertain",
          title: "4주 이내 합류 가능 여부",
          description:
            "인터뷰 시점으로부터 4주 안에 합류가 가능한지에 대해서는 직접 확인이 필요합니다.",
        },
      ],
      confirmedLabel: "Harper가 직접 확인한 정보",
      confirmedItems: [
        "희망 연봉이 제시한 연봉 범위에 충족됩니다.",
        "기술적 토론이 가능한 수준의 영어 회화 실력을 가지고 있습니다.",
      ],
      scheduleInterview: "인터뷰 일정 잡기",
    },
    agents: {
      title: "Harper의 방식",
      requestCard: {
        title: "원하는 인재에 대해 자세히 알려주세요.",
        description:
          "역할명보다 팀 상황, 기술적 요구사항, 충족되어야 하는 내부적 기준을 전부 알려주세요. Harper가 후보자와 직접 대화해 정보를 얻고, 연결합니다.",
      },
      verifiedCard: {
        title: "이미 대화하고 검증한 인재만 연결합니다.",
        description:
          "Harper는 후보자와 직접 대화해 외부에서 알 수 없는 맥락을 파악하고 이를 기반으로 연결합니다. 바로 미팅을 잡을 수 있는 상태로 연결해드립니다.",
      },
    },
    closing: [
      "Harper는 24/7 일하는 AI 에이전트입니다.",
      "가장 채용하기 어려운 역할도, 일주일 안에 적합한 사람을 연결합니다.",
      "역할을 설명하면 Harper는 팀에게 맞는 사람이 누구인지 정의하고, 직접 대화한 인재들 중 그 기준에 맞는 사람을 찾아냅니다.",
      "회사를 대신해 기회를 소개하고 설득한 뒤, 실제로 관심을 보인 후보자만 인터뷰로 연결합니다.",
      "좋은 사람들의 목록이 아니라, 지금 바로 채용 대화를 시작할 수 있는 사람을 연결합니다.",
    ],
    contact: {
      title: "지금 필요한 Top talent를 알려주세요.",
      description:
        "Harper는 후보자와 직접 대화해 연봉 범위, 이동 의향, 관심도처럼 프로필만으로 알 수 없는 정보를 확인합니다. 그래서 회사는 많은 이력서를 검토하는 대신, 바로 인터뷰할 만한 소수의 후보자만 받을 수 있습니다.",
      talentLink: "For candidates",
      help: "궁금한 점이 있으신가요?",
      formTitle: "신청하기",
      email: "이메일*",
      name: "이름*",
      organization: "회사 또는 팀명*",
      organizationPlaceholder: "회사 또는 팀명",
      purpose: "채용 목표*",
      purposePlaceholder:
        "예: 한국/APAC 확장을 리드할 senior backend engineer를 찾고 있습니다.",
      submit: "신청하기",
      submitting: "신청 중...",
      submittedTitle: "신청이 접수되었습니다.",
      submittedBody: [
        "남겨주신 내용을 확인한 뒤, 최대한 빠른 시일에 연락드리겠습니다.",
        "감사합니다.",
      ],
      confirm: "확인",
      share: "공유하기",
      toast: {
        copied: "링크가 복사되었습니다.",
        copyFailed: "링크 복사에 실패했습니다.",
        emailRequired: "이메일을 입력해주세요.",
        emailInvalid: "유효한 이메일 주소를 입력해주세요.",
        companyEmailRequired: "회사 이메일을 입력해주세요.",
        nameRequired: "이름을 입력해주세요.",
        organizationRequired: "회사 또는 팀명을 입력해주세요.",
        purposeRequired: "채용 목표를 입력해주세요.",
        submitFailed: "미팅 신청 제출에 실패했습니다.",
      },
    },
  },
  en: {
    meta: {
      title: "Harper for Companies | Your AI Recruiting Partner",
      description:
        "Your AI recruiting partner. Harper finds candidates, learns what they want next, and helps you connect with the right people.",
      ogLocale: "en_US",
      language: "en-US",
    },
    hero: {
      title: ["Meet candidates", " who fit your team."],
      description: [
        "Harper gets to know your team and your candidates, then helps you connect with people who could be a great fit.",
      ],
      // cta: "Start for free",
      cta: "Request a demo",
    },
    videoSoundHint: "Best watched with sound on.",
    socialProof: companySocialProofCopy.en,
    chat: {
      request: "We need a senior backend engineer to lead AI infrastructure.",
      prompt: "Great. Tell me about the team and your must-have criteria.",
      criteria:
        "Someone experienced with LLM serving and Rust who is excited about challenging problems.",
      answer:
        "I’ll find candidates with that experience and check their interest, compensation expectations, and willingness to relocate.",
      notificationTitle: "Meet your candidate",
      notificationBody: "Choose a time to meet.",
    },
    candidateProfile: {
      locationLabel: "Location",
      location: "Seoul, South Korea",
      experienceLabel: "Experience",
      experience: "8 yr, 2 mo",
      lastMoveLabel: "Last job change",
      lastMove: "1 yr, 6 mo ago",
      summary:
        "Previously at NVIDIA and Coupang, Alex has designed and operated production-scale LLM serving and distributed systems.",
      recommendationLabel: "Why we recommend Alex",
      recommendation: [
        "Alex is not actively searching, but is open to a role with ownership of an AI product and broader impact on a small team. In a conversation with Harper, Alex expressed specific interest in this opportunity.",
        "At Kakao, Alex reduced monthly GPU costs by 28% through Attention Cache optimization and has experience leading a team. Alex’s experience is similar to the candidate you previously liked.",
        "Conversations with Alex and a review of their GitHub show recent experience launching a side project and growing its user base.",
      ],
      requirements: [
        {
          fitness: "excellent",
          rating: "Excellent",
          title: "Designing and operating LLM serving systems",
          description:
            "Spent 18 months designing and operating a Rust-based LLM serving pipeline at NVIDIA.",
        },
        {
          fitness: "good",
          rating: "Good",
          title: "Engineering team leadership",
          description:
            "Has led the Optimization team for the past eight months.",
        },
        {
          fitness: "uncertain",
          rating: "Uncertain",
          title: "Available to start within four weeks",
          description:
            "We still need to confirm whether Alex can start within four weeks of the interview.",
        },
      ],
      confirmedLabel: "Confirmed by Harper",
      confirmedItems: [
        "Compensation expectations are within the proposed range.",
        "Comfortable discussing technical topics in English.",
      ],
      scheduleInterview: "Schedule an interview",
    },
    agents: {
      title: "How Harper works",
      requestCard: {
        title: "Tell us who you’re looking for.",
        description:
          "Go beyond the job title: share your team context, technical bar, and non-negotiables. Harper speaks directly with candidates and introduces them over Slack or email only when the fit is clear.",
      },
      verifiedCard: {
        title: "Meet candidates Harper has spoken with.",
        description:
          "Harper speaks directly with candidates to confirm your requirements, their interest, compensation expectations, and relocation preferences—so you can decide whether to interview as soon as an introduction arrives.",
      },
    },
    closing: [
      "Get help finding candidates for even your hardest-to-fill roles.",
      "Describe the role, and Harper helps define what a strong fit looks like, then searches its candidate network.",
      "We present your opportunity, answer questions, and build genuine interest before introducing only the candidates who want to interview.",
      "You do not get another list of names. You meet people who are ready to start a hiring conversation now.",
    ],
    contact: {
      title: "Tell us who you need on your team.",
      description:
        "Harper talks with candidates to learn what a profile can’t tell you. Get a shortlist with the context you need to decide who to meet.",
      talentLink: "For candidates",
      help: "Have a question?",
      formTitle: "Request a demo",
      email: "Work email*",
      name: "Name*",
      organization: "Company or team*",
      organizationPlaceholder: "Company or team",
      purpose: "Who are you hiring for?*",
      purposePlaceholder:
        "e.g. We are looking for a senior backend engineer to lead our Korea/APAC expansion.",
      submit: "Submit request",
      submitting: "Submitting...",
      submittedTitle: "Request received.",
      submittedBody: [
        "We’ll review what you shared and get back to you as soon as possible.",
        "Thank you.",
      ],
      confirm: "Done",
      share: "Share",
      toast: {
        copied: "Link copied.",
        copyFailed: "Could not copy the link.",
        emailRequired: "Enter your work email.",
        emailInvalid: "Enter a valid email address.",
        companyEmailRequired: "Use your work email.",
        nameRequired: "Enter your name.",
        organizationRequired: "Enter your company or team name.",
        purposeRequired: "Tell us who you’re hiring for.",
        submitFailed: "We couldn’t send your request. Try again.",
      },
    },
  },
} as const;

type CopyText<T> = T extends string
  ? string
  : { [Key in keyof T]: CopyText<T[Key]> };
type CompanyPageCopy = CopyText<(typeof COMPANY_PAGE_COPY)[Locale]>;

function buildCompanyPageStructuredData(
  copy: CompanyPageCopy,
  canonicalUrl: string
) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": COMPANY_ORGANIZATION_ID,
        name: "Harper",
        url: `${COMPANY_SITE_URL}/`,
        logo: {
          "@type": "ImageObject",
          url: `${COMPANY_SITE_URL}/images/logo.png`,
          width: 264,
          height: 264,
        },
        sameAs: [LINKEDIN_COMPANY_URL],
      },
      {
        "@type": "WebSite",
        "@id": COMPANY_WEBSITE_ID,
        name: "Harper",
        url: `${COMPANY_SITE_URL}/`,
        publisher: {
          "@id": COMPANY_ORGANIZATION_ID,
        },
      },
      {
        "@type": "Service",
        "@id": `${canonicalUrl}#service`,
        name: "Harper for Companies",
        url: canonicalUrl,
        image: COMPANY_OG_IMAGE_URL,
        description: copy.meta.description,
        serviceType: "AI recruiting and candidate sourcing",
        areaServed: ["KR", "US", "APAC"],
        provider: {
          "@id": COMPANY_ORGANIZATION_ID,
        },
      },
      {
        "@type": "WebPage",
        "@id": `${canonicalUrl}#webpage`,
        name: copy.meta.title,
        url: canonicalUrl,
        description: copy.meta.description,
        inLanguage: copy.meta.language,
        isPartOf: {
          "@id": COMPANY_WEBSITE_ID,
        },
        mainEntity: {
          "@id": `${canonicalUrl}#service`,
        },
      },
    ],
  };
}

const initialContactSalesForm = {
  name: "",
  email: "",
  organization: "",
  purpose: "",
};

const isValidEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

const PERSONAL_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "naver.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.kr",
  "icloud.com",
  "me.com",
  "mac.com",
  "daum.net",
  "hanmail.net",
  "kakao.com",
  "nate.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "mail.com",
]);

const isPersonalEmailDomain = (value: string) => {
  const [, domain = ""] = value.trim().toLowerCase().split("@");
  return PERSONAL_EMAIL_DOMAINS.has(domain.replace(/\.$/, ""));
};

async function copyTextToClipboard(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();

  try {
    return document.execCommand("copy");
  } finally {
    document.body.removeChild(textarea);
  }
}

const labelClass = "block text-[14px] font-medium text-pub-ink";

const darkBtnClass =
  "bg-linear-to-b shadow-(--shadow-xs) from-surface-inverse to-surface-inverse text-neutral-00 transition-colors hover:bg-surface-inverse border border-stroke-strong/40";

function PillLink({
  children,
  href = "#",
  onClick,
  variant = "light",
}: {
  children: React.ReactNode;
  href?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  variant?: "dark" | "light";
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={cn(
        "inline-flex h-11 items-center justify-center rounded-full px-6 text-[15px] font-light",
        variant === "dark"
          ? darkBtnClass
          : "border border-neutral-1000-a10 bg-bg-floating text-neutral-primary shadow-(--shadow-sm) transition-colors hover:bg-bg-weak"
      )}
    >
      {children}
    </Link>
  );
}

const Card = ({
  className,
  background,
  children,
  title,
  description,
}: {
  className?: string;
  background?: React.ReactNode;
  children: React.ReactNode;
  title: string;
  description: string;
}) => {
  return (
    <div
      className={cn(
        "relative min-h-[600px] flex flex-col overflow-hidden rounded-2xl bg-neutral-100 border border-neutral-1000-a05",
        className
      )}
    >
      {background && <div className="absolute inset-0">{background}</div>}
      <div className="relative z-10 h-[80%]">{children}</div>
      <div className="w-full p-6 flex flex-col items-start justify-center gap-4 mb-0 z-10">
        <div
          className={cn(
            fontSmall,
            background ? "text-neutral-00/85" : "text-neutral-muted"
          )}
        >
          {title}
        </div>
        <div className={cn(fontSmall, background && "text-neutral-00")}>
          {description}
        </div>
      </div>
    </div>
  );
};

function TalentRequestChatMockup({ copy }: { copy: CompanyPageCopy["chat"] }) {
  const [isThinking, setIsThinking] = useState(true);
  const [visibleAnswer, setVisibleAnswer] = useState("");
  const [isGmailNotificationVisible, setIsGmailNotificationVisible] =
    useState(false);

  useEffect(() => {
    let phaseTimer: ReturnType<typeof setTimeout> | undefined;
    let typingTimer: ReturnType<typeof setInterval> | undefined;
    let notificationTimer: ReturnType<typeof setTimeout> | undefined;
    let isCancelled = false;
    const answerCharacters = Array.from(copy.answer);

    const runCycle = () => {
      if (isCancelled) return;

      setIsThinking(true);
      setVisibleAnswer("");
      setIsGmailNotificationVisible(false);

      phaseTimer = setTimeout(() => {
        if (isCancelled) return;

        setIsThinking(false);
        let characterIndex = 0;

        typingTimer = setInterval(() => {
          characterIndex += 1;
          setVisibleAnswer(answerCharacters.slice(0, characterIndex).join(""));

          if (characterIndex >= answerCharacters.length) {
            if (typingTimer) clearInterval(typingTimer);
            typingTimer = undefined;
            notificationTimer = setTimeout(() => {
              if (!isCancelled) setIsGmailNotificationVisible(true);
            }, 350);
            phaseTimer = setTimeout(runCycle, 6500);
          }
        }, 45);
      }, 2200);
    };

    runCycle();

    return () => {
      isCancelled = true;
      if (phaseTimer) clearTimeout(phaseTimer);
      if (typingTimer) clearInterval(typingTimer);
      if (notificationTimer) clearTimeout(notificationTimer);
    };
  }, [copy.answer]);

  return (
    <div className="relative z-10 h-full w-full overflow-hidden p-1 text-neutral-00">
      <div className="relative mx-auto mt-16 max-w-[310px] space-y-4 text-[13px] font-normal">
        <div className="ml-auto w-fit max-w-[88%] rounded-xl border border-bg-floating/45 px-4 py-2">
          {copy.request}
        </div>
        <div className="mr-auto w-fit max-w-[88%] rounded-2xl bg-bg-floating px-4 py-3 text-neutral-primary">
          {copy.prompt}
        </div>
        <div className="ml-auto w-fit max-w-[88%] rounded-xl border border-bg-floating/45 px-4 py-2">
          {copy.criteria}
        </div>
        <div className="grid">
          <div
            aria-hidden="true"
            className="invisible col-start-1 row-start-1 w-full rounded-2xl px-4 py-3"
          >
            {copy.answer}
          </div>
          <div
            className={cn(
              "relative col-start-1 row-start-1 mr-auto block min-h-9 w-[310px] self-start overflow-hidden bg-bg-floating px-4 py-3 text-neutral-primary transition-[max-width,max-height,border-radius] duration-700 ease-out-expo motion-reduce:transition-none",
              isThinking
                ? "max-h-[42px] max-w-[116px] rounded-lg"
                : "max-h-[150px] max-w-full rounded-2xl md:max-h-32"
            )}
          >
            {isThinking ? (
              <div className="absolute top-1/2 left-5 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap">
                <span>Thinking</span>
                <span className="inline-flex gap-0.5">
                  <span className="inline-block motion-safe:animate-bounce motion-safe:[animation-duration:720ms]">
                    .
                  </span>
                  <span className="inline-block motion-safe:animate-bounce motion-safe:[animation-delay:120ms] motion-safe:[animation-duration:720ms]">
                    .
                  </span>
                  <span className="inline-block motion-safe:animate-bounce motion-safe:[animation-delay:240ms] motion-safe:[animation-duration:720ms]">
                    .
                  </span>
                </span>
              </div>
            ) : (
              <div className="min-h-[1.4em] w-full">{visibleAnswer}</div>
            )}
          </div>
        </div>
        <div
          className={cn(
            "-mt-2 flex w-full max-w-[286px] items-center gap-2.5 overflow-hidden rounded-xl border border-bg-floating/42 bg-bg-floating/52 px-3 py-2.5 text-neutral-primary shadow-(--shadow-lg) shadow-black/16 backdrop-blur-md backdrop-saturate-[160%] transition-all duration-500 will-change-transform motion-reduce:transition-none",
            isGmailNotificationVisible
              ? "translate-y-0 opacity-100"
              : "translate-y-2 opacity-0"
          )}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-bg-floating/78 shadow-(--shadow-inset-highlight)">
            <Image
              src="/images/logos/gmail.svg"
              alt="Gmail"
              width={18}
              height={18}
              className="h-[18px] w-[18px] shrink-0"
            />
          </span>
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium leading-4">
              {copy.notificationTitle}
            </div>
            <div className="truncate text-[11px] font-light leading-4 text-neutral-800">
              {copy.notificationBody}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CandidateProfileMockup({
  copy,
  standalone = false,
}: {
  standalone?: boolean;
  copy: CompanyPageCopy["candidateProfile"];
}) {
  return (
    <div
      className={
        standalone
          ? "relative w-full"
          : "relative h-full w-full overflow-hidden"
      }
    >
      <div
        className={
          standalone
            ? cn(pub.card, "p-5 md:p-8")
            : "absolute right-0 top-0 flex h-full w-[92%] -mt-4 flex-col justify-end overflow-hidden rounded-bl-xl bg-bg-floating px-4 pb-4 shadow-(--shadow-sm) md:w-[86%] xl:px-5 xl:pb-4"
        }
      >
        <div className="flex min-w-0 items-center gap-3">
          <Image
            src="/images/person1.png"
            alt="Candidate profile"
            width={52}
            height={52}
            className="h-[52px] w-[52px] shrink-0 rounded-full object-cover"
          />
          <div className="min-w-0">
            <div className="mt-1 truncate text-[20px] font-medium leading-tight text-neutral-primary">
              Alex Kim
            </div>
            <div className="mt-1 truncate text-[12px] font-light leading-4 text-neutral-muted">
              Senior AI Infrastructure Engineer
            </div>
          </div>
        </div>

        <p className="mt-4 text-[13px] md:text-[14px] font-normal leading-[1.75] text-neutral-primary">
          {copy.summary}
        </p>

        <section className="mt-3">
          <div className="flex items-center gap-2 text-[12px] font-normal text-primary">
            {copy.recommendationLabel}
          </div>
          <p
            className={cn(
              "mt-2 text-[13px] font-normal leading-[1.6] text-neutral-800",
              !standalone && "w-[140%]"
            )}
          >
            {(standalone
              ? copy.recommendation.slice(0, 1)
              : copy.recommendation
            ).map((paragraph, index) => (
              <span key={paragraph}>
                {index > 0 ? <br /> : null}
                {paragraph}
              </span>
            ))}
          </p>
        </section>

        <dl className="my-8 grid grid-cols-2 gap-4 gap-y-6 md:grid-cols-3">
          {[
            { label: copy.locationLabel, value: copy.location, icon: MapPin },
            {
              label: copy.experienceLabel,
              value: copy.experience,
              icon: CalendarDays,
            },
            {
              label: copy.lastMoveLabel,
              value: copy.lastMove,
              icon: BriefcaseBusiness,
            },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className="min-w-0">
              <dt className="text-[13px] font-normal text-neutral-primary">
                {label}
              </dt>
              <dd className="mt-2 flex items-start gap-2 text-[13px] leading-6 text-neutral-primary">
                <Icon aria-hidden className="mt-1 size-4 shrink-0" />
                <span className="min-w-0 break-words">{value}</span>
              </dd>
            </div>
          ))}
        </dl>

        <div className="space-y-5">
          {copy.requirements.map((requirement) => (
            <div key={requirement.title} className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="text-xs font-medium leading-4 text-neutral-primary">
                  {requirement.title}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium leading-4 text-neutral-primary">
                  <OrgCriterionFitIcon
                    className="size-4"
                    fitness={requirement.fitness as OrgCompanyCriterionFitness}
                  />
                  {requirement.rating}
                </span>
              </div>
              <p className="mt-1.5 text-[13px] font-normal leading-[1.6] text-neutral-muted md:text-sm">
                {requirement.description}
              </p>
            </div>
          ))}
        </div>

        <section className="mt-6">
          <div className="flex items-center gap-1 text-[12px] font-normal text-primary">
            <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.8} />
            {copy.confirmedLabel}
          </div>
          <ul className="mt-2 space-y-1.5">
            {copy.confirmedItems.map((item) => (
              <li
                key={item}
                className="flex items-start gap-2 text-[12px] md:text-[13px] font-normal leading-[1.7] text-neutral-muted"
              >
                <span>- {item}</span>
              </li>
            ))}
          </ul>
        </section>

        <div className="mt-5">
          <MuteButton
            asChild
            variant="transparent"
            size="lg"
            className="text-primary hover:text-primary"
          >
            <a href="#company-contact">
              {copy.scheduleInterview}
              <ArrowRight className="h-4 w-4" />
            </a>
          </MuteButton>
        </div>
      </div>
    </div>
  );
}

function AgentsSection({
  copy,
  preview = false,
  locale = "ko",
}: {
  copy: CompanyPageCopy;
  preview?: boolean;
  locale?: Locale;
}) {
  return (
    <Section bgColor="bg-neutral-00" marker="how-harper-works">
      <div className="mx-auto grid w-full gap-8 md:grid-cols-2">
        <h2 className={cn(fontBig, "max-w-[620px]")}>{copy.agents.title}</h2>
      </div>
      {preview && (
        <p className="mt-3 text-xs text-neutral-muted">
          {locale === "ko"
            ? "제품 이해를 위한 가상 예시입니다."
            : "Illustrative product examples with a fictional candidate."}
        </p>
      )}
      <div className="mx-auto mt-10 grid w-full gap-4 md:grid-cols-2">
        <Card
          title={copy.agents.requestCard.title}
          description={copy.agents.requestCard.description}
          background={
            <>
              <Image
                src="/images/bluesky.jpg"
                alt=""
                fill
                sizes="(min-width: 768px) 50vw, 100vw"
                className="object-cover"
              />
              <div className="absolute inset-0 bg-neutral-950/10" />
            </>
          }
        >
          <TalentRequestChatMockup copy={copy.chat} />
        </Card>
        <Card
          title={
            preview
              ? locale === "ko"
                ? "경력과 맥락을 함께 살펴봅니다."
                : "Experience and context, considered together."
              : copy.agents.verifiedCard.title
          }
          description={
            preview
              ? locale === "ko"
                ? "Harper는 후보자의 경험과 다음에 원하는 일을 함께 살펴봅니다. 확인된 내용과 더 알아볼 점을 이해하고, 만나볼 사람을 결정하세요."
                : "Harper considers a candidate’s experience alongside what they want next. See what is known and what needs exploring, then decide who to meet."
              : copy.agents.verifiedCard.description
          }
        >
          <CandidateProfileMockup copy={copy.candidateProfile} />
        </Card>
      </div>
    </Section>
  );
}

const Section = ({
  children,
  bgColor = "bg-neutral-100",
  className,
  id,
  marker,
}: {
  children: React.ReactNode;
  bgColor?: string;
  className?: string;
  id?: string;
  marker?: string;
}) => {
  return (
    <div
      id={id}
      data-company-existing-section={marker}
      className={cn("w-full py-16 md:py-24", bgColor, className)}
    >
      <section className="mx-auto w-full max-w-[1244px] px-5 md:px-10">
        {children}
      </section>
    </div>
  );
};

const PillBtn = ({
  icon = null,
  text,
  onClick,
  variant = "light",
}: {
  icon?: React.ReactNode;
  text: string;
  onClick: () => void;
  variant?: "light" | "dark";
}) => {
  return (
    <div
      className={cn(
        variant === "light"
          ? "bg-neutral-00 text-neutral-primary border border-neutral-1000-a05 font-normal hover:bg-neutral-100"
          : "bg-neutral-950 text-neutral-00 border border-neutral-1000-a05 font-light hover:bg-neutral-900",
        "px-3 py-1.5 cursor-pointer rounded-full shadow-(--shadow-xs) transition-colors text-[13px] inline-flex items-center gap-2"
      )}
      onClick={onClick}
    >
      {icon}
      {text}
    </div>
  );
};

function ContactSalesSection({
  copy,
  shareUrl,
  purpose: controlledPurpose,
  onPurposeChange,
  compact = false,
}: {
  copy: CompanyPageCopy["contact"];
  shareUrl: string;
  purpose?: string;
  onPurposeChange?: (value: string) => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const emailInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(initialContactSalesForm);
  const purposeValue = controlledPurpose ?? form.purpose;
  const [hasCompanyEmailError, setHasCompanyEmailError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);

  const handleShareClick = async () => {
    try {
      const didCopy = await copyTextToClipboard(shareUrl);

      if (!didCopy) {
        throw new Error("Copy command failed");
      }

      showToast({
        message: copy.toast.copied,
        variant: "success",
      });
    } catch {
      showToast({
        message: copy.toast.copyFailed,
        variant: "error",
      });
    }
  };

  const updateForm = (
    field: keyof typeof initialContactSalesForm,
    value: string
  ) => {
    if (field === "email" && hasCompanyEmailError) {
      setHasCompanyEmailError(false);
    }

    if (field === "purpose" && onPurposeChange) onPurposeChange(value);
    else setForm((current) => ({ ...current, [field]: value }));
  };

  const submitForm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    const email = form.email.trim();

    if (!email) {
      showToast({ message: copy.toast.emailRequired, variant: "white" });
      return;
    }

    if (!isValidEmail(email)) {
      showToast({
        message: copy.toast.emailInvalid,
        variant: "white",
      });
      return;
    }

    if (isPersonalEmailDomain(email)) {
      setHasCompanyEmailError(true);
      emailInputRef.current?.focus();
      showToast({
        message: copy.toast.companyEmailRequired,
        variant: "white",
      });
      return;
    }

    const purpose = purposeValue.trim();
    const payload = {
      name: form.name.trim(),
      email,
      organization: form.organization.trim(),
      purpose,
      pagePath:
        typeof window !== "undefined"
          ? `${window.location.pathname}${window.location.search}`
          : router.asPath,
    };

    if (!payload.name) {
      showToast({ message: copy.toast.nameRequired, variant: "white" });
      return;
    }

    if (!payload.organization) {
      showToast({
        message: copy.toast.organizationRequired,
        variant: "white",
      });
      return;
    }

    if (!purpose) {
      showToast({ message: copy.toast.purposeRequired, variant: "white" });
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch("/api/feedback/company-demo-request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || data?.error) {
        throw new Error(data?.error ?? copy.toast.submitFailed);
      }

      setIsSubmitted(true);
      setForm(initialContactSalesForm);
    } catch (error) {
      showToast({
        message:
          error instanceof Error ? error.message : copy.toast.submitFailed,
        variant: "error",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const contactForm = (
    <aside
      id={compact ? CONTACT_SALES_SECTION_ID : undefined}
      className={cn(
        "self-start scroll-mt-24",
        compact
          ? "rounded-[24px] bg-pub-subtle p-6 md:p-8"
          : cn(pub.card, "p-5")
      )}
    >
      {isSubmitted ? (
        <div role="status" className="flex flex-col justify-between">
          <div>
            <h2
              className={cn(
                fontMedium,
                "font-normal mt-2 flex items-center gap-2"
              )}
            >
              {copy.submittedTitle}
            </h2>
            <p
              className={cn(
                fontSmall,
                "mt-2 mb-4 text-neutral-muted leading-6"
              )}
            >
              {copy.submittedBody[0]}
              <br />
              {copy.submittedBody[1]}
            </p>
            <div className="flex flex-row items-center justify-start gap-2">
              <button
                onClick={() => setIsSubmitted(false)}
                className="text-primary text-sm px-2 py-2 rounded-md flex gap-2 flex-row items-center justify-center hover:bg-primary-faded"
              >
                {copy.confirm}
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleShareClick}
                className="text-neutral-primary text-sm px-2 py-2 rounded-md flex gap-2 flex-row items-center justify-center hover:bg-surface-tint"
              >
                <LucideLink className="h-4 w-4" />
                {copy.share}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className={pub.h3}>{copy.formTitle}</div>

          {compact && (
            <p className={cn(pub.small, "mt-2")}>{copy.description}</p>
          )}
          <form onSubmit={submitForm} className="mt-6 space-y-4">
            <label className={labelClass}>
              {copy.email}
              <Input
                id="company-contact-email"
                ref={emailInputRef}
                value={form.email}
                onChange={(event) => updateForm("email", event.target.value)}
                unstyled
                className={cn(pub.input, "mt-2")}
                placeholder="jane@matchharper.com"
                type="email"
                autoComplete="email"
                aria-invalid={hasCompanyEmailError}
                required
              />
            </label>

            <div className="grid gap-4 md:grid-cols-2">
              <label className={labelClass}>
                {copy.name}
                <Input
                  value={form.name}
                  onChange={(event) => updateForm("name", event.target.value)}
                  unstyled
                  className={cn(pub.input, "mt-2")}
                  autoComplete="name"
                  required
                />
              </label>

              <label className={labelClass}>
                {copy.organization}
                <Input
                  value={form.organization}
                  onChange={(event) =>
                    updateForm("organization", event.target.value)
                  }
                  unstyled
                  className={cn(pub.input, "mt-2")}
                  placeholder={copy.organizationPlaceholder}
                  autoComplete="organization"
                  required
                />
              </label>
            </div>

            <label className={labelClass}>
              {copy.purpose}
              <Textarea
                value={purposeValue}
                onChange={(event) => updateForm("purpose", event.target.value)}
                unstyled
                className={cn(
                  pub.input,
                  "mt-2 block h-auto min-h-28 resize-y py-3 leading-[1.6]"
                )}
                placeholder={copy.purposePlaceholder}
                required
              />
            </label>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                className={publicButton({ size: "md", className: "w-full" })}
                disabled={isSubmitting}
              >
                {isSubmitting ? copy.submitting : copy.submit}
                {!isSubmitting && <ArrowRight className="h-4 w-4" />}
              </button>
            </div>
          </form>
        </>
      )}
    </aside>
  );
  if (compact) return contactForm;

  return (
    <Section
      id={CONTACT_SALES_SECTION_ID}
      bgColor="bg-bg-weak"
      className="scroll-mt-[70px] pt-16 pb-20 md:pt-20 md:pb-28"
    >
      <div className="grid w-full gap-8 lg:grid-cols-2 xl:gap-[30px]">
        <div>
          <h2 className={cn(fontMain, "max-w-[610px]")}>{copy.title}</h2>

          <div
            className={cn(
              "mt-5 flex max-w-[635px] flex-col justify-between rounded-lg border border-neutral-1000-a05 bg-bg-floating p-4 md:p-5",
              !compact && "min-h-[200px]"
            )}
          >
            <p className="text-[15px] font-light leading-[1.55] text-neutral-primary">
              {copy.description}
            </p>

            {!compact && (
              <div className="flex items-center gap-2 flex-wrap mt-12 md:mt-0">
                <PillBtn
                  icon={
                    <Image
                      src="/images/logos/linkedin.svg"
                      alt="Linkedin"
                      width={18}
                      height={18}
                    />
                  }
                  text="Harper"
                  onClick={() => {
                    window.open(
                      "https://www.linkedin.com/company/matchharper/",
                      "_blank"
                    );
                  }}
                />
                <PillBtn
                  icon={<Face size={24} />}
                  text={copy.talentLink}
                  onClick={() => {
                    window.open("https://matchharper.com", "_blank");
                  }}
                />
                <PillBtn
                  icon={<HelpCircle className="h-4 w-4" strokeWidth={1.6} />}
                  variant="dark"
                  text={copy.help}
                  onClick={() => {
                    openCustomCrispWidget();
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {contactForm}
      </div>
    </Section>
  );
}

export type CompanyPageProps = {
  locale: Locale;
  previewConcept?: CompanyConcept;
  /** 랜딩 안. 주소의 `?v=a|b`로 고르고, 없으면 기본 안이다. */
  variant?: CompanyLandingVariant;
  /** A/B 전환 버튼을 보일지. 개발 서버이거나 주소에 `v`가 있을 때만 보인다. */
  showVariantSwitch?: boolean;
};

/** `?v`가 없을 때 보이는 안. A로 되돌리려면 이 값만 바꾼다. */
const DEFAULT_COMPANY_LANDING_VARIANT: CompanyLandingVariant = "b";

function readCompanyLandingVariant(value: unknown) {
  return value === "a" || value === "b" ? value : null;
}

function CompanyPageVisitLog() {
  usePublicPageVisitLog();
  return null;
}

export default function CompanyPage({
  locale,
  previewConcept,
  variant = DEFAULT_COMPANY_LANDING_VARIANT,
  showVariantSwitch = false,
}: CompanyPageProps) {
  const router = useRouter();
  const companyLocale = locale;
  const socialProofAnimationReady = true;
  const copy = COMPANY_PAGE_COPY[companyLocale];
  const heroCopy = previewConcept
    ? getConceptHero(previewConcept, companyLocale)
    : copy.hero;
  const closingCopy = previewConcept
    ? getConceptClosing(companyLocale)
    : copy.closing;
  // 탭 제목과 공유 미리보기 제목은 첫 화면 제목과 맞춘다.
  const metaTitle =
    variant === "b" && !previewConcept
      ? companyLocale === "ko"
        ? "Harper for Companies | 이력서 말고, 소개를 받으세요"
        : "Harper for Companies | Skip the resumes. Get introduced."
      : copy.meta.title;
  const canonicalUrl = getCompanyLocaleUrl(companyLocale);
  const structuredData = buildCompanyPageStructuredData(copy, canonicalUrl);

  const scrollToContactSales = () => {
    document.getElementById(CONTACT_SALES_SECTION_ID)?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const handleContactSalesAnchorClick: MouseEventHandler<HTMLAnchorElement> = (
    event
  ) => {
    event.preventDefault();
    // void router.push(`/org?lang=${companyLocale}`);
    scrollToContactSales();
  };

  const handleFooterScheduleClick: MouseEventHandler<HTMLButtonElement> = (
    event
  ) => {
    event.preventDefault();
    scrollToContactSales();
  };

  return (
    <MessagesProvider locale={companyLocale}>
      <>
        {!previewConcept && <CompanyPageVisitLog />}
        <Head>
          <title>
            {previewConcept
              ? `Harper · Company Concept 0${previewConcept}`
              : metaTitle}
          </title>
          <meta
            key="description"
            name="description"
            content={copy.meta.description}
          />
          <meta
            name="robots"
            content={
              previewConcept
                ? "noindex,nofollow"
                : "index,follow,max-image-preview:large"
            }
          />
          <meta name="application-name" content="Harper" />
          <meta name="author" content="Harper" />
          <meta key="theme-color" name="theme-color" content="#f7f6f1" />
          <link rel="icon" href="/images/logo.ico" />
          <link rel="canonical" href={canonicalUrl} />
          <link
            rel="alternate"
            hrefLang="en"
            href={getCompanyLocaleUrl("en")}
          />
          <link
            rel="alternate"
            hrefLang="ko"
            href={getCompanyLocaleUrl("ko")}
          />
          <link
            rel="alternate"
            hrefLang="x-default"
            href={getCompanyLanguageEntryUrl()}
          />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content="Harper" />
          <meta property="og:locale" content={copy.meta.ogLocale} />
          <meta property="og:title" content={metaTitle} />
          <meta property="og:description" content={copy.meta.description} />
          <meta property="og:url" content={canonicalUrl} />
          <meta property="og:image" content={COMPANY_OG_IMAGE_URL} />
          <meta property="og:image:alt" content={copy.meta.title} />
          <meta name="twitter:card" content="summary_large_image" />
          <meta name="twitter:title" content={metaTitle} />
          <meta name="twitter:description" content={copy.meta.description} />
          <meta name="twitter:image" content={COMPANY_OG_IMAGE_URL} />
          <meta name="twitter:image:alt" content={copy.meta.title} />
          <script
            key="ld-company-service"
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(structuredData),
            }}
          />
        </Head>
        {!previewConcept ? (
          <CompanyWaitlistLanding
            locale={companyLocale}
            variant={variant}
            candidateCard={
              <CandidateProfileMockup copy={copy.candidateProfile} standalone />
            }
            renderContact={(purpose, onPurposeChange) => (
              <ContactSalesSection
                copy={{
                  ...copy.contact,
                  description:
                    companyLocale === "ko"
                      ? "Enterprise는 채용 규모와 지원 범위에 따라 별도 계약으로 이용해요."
                      : "Enterprise agreements are tailored to your hiring volume and support needs.",
                  formTitle:
                    companyLocale === "ko"
                      ? "Enterprise 도입 문의"
                      : "Contact Enterprise sales",
                  submit:
                    companyLocale === "ko"
                      ? "미팅 신청하기"
                      : "Request a meeting",
                }}
                shareUrl={canonicalUrl}
                purpose={purpose}
                onPurposeChange={onPurposeChange}
                compact
              />
            )}
          />
        ) : (
          <main
            id="top"
            lang={companyLocale}
            className={cn(
              "min-h-screen text-neutral-primary",
              previewConcept && companyConceptStyles.page
            )}
          >
            <CareerAppBar
              // primaryActionLabel={heroCopy.cta}
              // careerStartHref={`/org?lang=${companyLocale}`}
              careerStartHref={CONTACT_SALES_HREF}
              onCareerStartClick={handleContactSalesAnchorClick}
              showSectionLinks={false}
              audienceHref="/"
              locale={companyLocale}
            />
            <Section
              marker="hero"
              bgColor="bg-neutral-100"
              className={cn(
                "pb-14 pt-20 md:pb-20 md:pt-36",
                previewConcept && companyConceptStyles.hero
              )}
            >
              <div className="grid gap-6 md:grid-cols-[0.95fr_1fr] md:items-end md:justify-between md:gap-10">
                <h1
                  className={
                    previewConcept
                      ? companyConceptStyles.heroTitle
                      : cn(fontMain, "max-w-[620px] leading-[1.4]")
                  }
                >
                  {/* 채용 공고로는 닿기 어려운 */}
                  {heroCopy.title.map((line, index) => (
                    <Fragment key={line}>
                      {index > 0 && <br />}
                      {line}
                    </Fragment>
                  ))}
                  {/* Top talent를 연결해드립니다. */}
                </h1>
                <p
                  className={
                    previewConcept
                      ? companyConceptStyles.heroDescription
                      : `max-w-[500px] ${fontMedium}`
                  }
                >
                  {heroCopy.description.map((line, index) => (
                    <Fragment key={line}>
                      {index > 0 && <br />}
                      {line}
                    </Fragment>
                  ))}
                </p>
              </div>
              <div className="mt-8 md:mt-6">
                <PillLink
                  // href={`/org?lang=${companyLocale}`}
                  href={CONTACT_SALES_HREF}
                  onClick={handleContactSalesAnchorClick}
                  variant="dark"
                >
                  {heroCopy.cta}&nbsp; <ArrowRight className="h-4 w-4" />
                </PillLink>
              </div>
            </Section>

            <Section
              marker="demo-video"
              className="pt-0 pb-14 md:pt-0 md:pb-20"
            >
              <p className="mb-3 text-left text-[12px] font-normal text-neutral-muted md:text-[13px]">
                {copy.videoSoundHint}
              </p>
              <DemoVideo playerName="Harper company page" />
            </Section>

            <Section marker="social-proof" className="pt-0 md:pt-0">
              <div className="grid gap-14 md:grid-cols-[0.6fr_0.4fr] md:gap-8">
                <div>
                  <div className={cn(fontMedium, "text-neutral-muted")}>
                    {copy.socialProof.talentTitle}
                  </div>
                  <div className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-4 md:mt-8">
                    {logos.map((logo, index) => (
                      <Reveal
                        key={logo.name}
                        enabled={socialProofAnimationReady}
                        delay={index * 0.025}
                        duration={0.36}
                        distance={14}
                        blur={7}
                        amount={0.1}
                        className={cn(
                          "h-[72px] md:h-24",
                          logo.hideOnMobile && "hidden md:block"
                        )}
                      >
                        <CompanyTalentLogoTile logo={logo} />
                      </Reveal>
                    ))}
                  </div>
                </div>
                <div className="flex min-w-0 flex-col">
                  <div className={cn(fontMedium, "text-neutral-muted")}>
                    {copy.socialProof.companyTitle}
                  </div>
                  <div className="mt-6 flex flex-1 flex-col md:mt-8">
                    <div className="flex w-full flex-col gap-2">
                      {companyTeamHighlights.map((item, index) => (
                        <Reveal
                          key={item.label}
                          enabled={socialProofAnimationReady}
                          delay={index * 0.04}
                          duration={0.36}
                          distance={14}
                          blur={7}
                          amount={0.1}
                        >
                          <p className={fontMedium}>
                            <span className="text-primary">{item.accent}</span>{" "}
                            {item.label}
                          </p>
                        </Reveal>
                      ))}
                      <Reveal
                        enabled={socialProofAnimationReady}
                        delay={0.12}
                        duration={0.36}
                        distance={14}
                        blur={7}
                        amount={0.1}
                      >
                        <p className={cn(fontSmall, "text-neutral-muted")}>
                          + more
                        </p>
                      </Reveal>
                    </div>
                    <Reveal
                      enabled={socialProofAnimationReady}
                      delay={0.16}
                      duration={0.4}
                      distance={14}
                      blur={7}
                      amount={0.1}
                      className="mt-8 md:mt-auto"
                    >
                      <div className="flex min-h-[220px] w-full flex-col items-start justify-between rounded-sm border border-neutral-200 bg-neutral-200/80 p-5 md:min-h-[240px]">
                        <div className="text-[15px] font-light leading-[1.55] text-neutral-primary md:text-[16px]">
                          {'"'}
                          {copy.socialProof.testimonial}
                          {'"'}
                        </div>
                        <div className="mt-8 flex flex-row items-center gap-2">
                          <Image
                            src="/images/logos/wonderful.jpg"
                            alt="Wonderful"
                            width={40}
                            height={40}
                            className="h-10 w-10 rounded-full bg-neutral-00 object-contain p-2"
                          />
                          <div className="flex flex-col items-start gap-0 text-left">
                            <div className="w-full text-left text-[15px] font-light">
                              General Manager
                            </div>
                            <div className="text-[14px] font-light text-neutral-muted">
                              at $5B Agentic Company
                            </div>
                          </div>
                        </div>
                      </div>
                    </Reveal>
                  </div>
                </div>
              </div>
            </Section>
            {!previewConcept && (
              <CompanyTalentStatement locale={companyLocale} />
            )}
            {previewConcept && (
              <CompanyConceptBeforeAgents
                concept={previewConcept}
                locale={companyLocale}
              />
            )}
            <AgentsSection
              copy={copy}
              preview={Boolean(previewConcept)}
              locale={companyLocale}
            />
            {previewConcept && (
              <CompanyConceptAfterAgents
                concept={previewConcept}
                locale={companyLocale}
              />
            )}

            <Section
              marker="closing-message"
              bgColor="bg-neutral-00"
              className={cn(
                "md:pt-8 pt-4",
                previewConcept ? "md:pb-48 pb-32" : "md:pb-24 pb-16",
                previewConcept && "company-existing-closing"
              )}
            >
              <div className="flex flex-col gap-2 text-xl font-normal leading-[1.3]">
                {closingCopy.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
              </div>
            </Section>

            {!previewConcept && <CompanyHiringProcess locale={companyLocale} />}
            {!previewConcept && <CompanyLandingFaq locale={companyLocale} />}

            {previewConcept && (
              <CompanyConceptGettingStarted
                concept={previewConcept}
                locale={companyLocale}
              />
            )}
            {previewConcept && (
              <CompanyConceptFaq
                concept={previewConcept}
                locale={companyLocale}
              />
            )}

            {/* Self-serve closing section preserved for the payment launch.
          <div
            data-company-existing-section="get-started"
            id={CONTACT_SALES_SECTION_ID}
            className="scroll-mt-16"
          >
            <CareerLandingClosingSection
              variant="company"
              copy={
                companyLocale === "ko"
                  ? {
                      title: ["Harper로 채용을 시작하세요."],
                      note: "",
                    }
                  : {
                      title: ["Start hiring with Harper."],
                      note: "",
                    }
              }
              action={
                <div className="flex flex-wrap items-center gap-3">
                  <MuteButton asChild variant="dark" size="lg">
                    <Link href={`/org?lang=${companyLocale}`}>
                      {companyLocale === "ko"
                        ? "무료로 시작하기"
                        : "Start for free"}
                      <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                    </Link>
                  </MuteButton>
                </div>
              }
            />
          </div>
          */}
            <ContactSalesSection copy={copy.contact} shareUrl={canonicalUrl} />
          </main>
        )}
        <CareerLandingFooter
          audience="company"
          careerStartHref={`/career?lang=${companyLocale}`}
          onScheduleCallClick={handleFooterScheduleClick}
          locale={companyLocale}
          onLocaleChange={(nextLocale) => {
            void router.push(
              previewConcept
                ? `/company/preview/${previewConcept}?lang=${nextLocale}`
                : getCompanyLocalePath(nextLocale)
            );
          }}
        />
        {previewConcept && (
          <CompanyLandingPreviewBar
            concept={previewConcept}
            locale={companyLocale}
          />
        )}
        {!previewConcept && showVariantSwitch && (
          <CompanyLandingVariantSwitch
            locale={companyLocale}
            variant={variant}
          />
        )}
      </>
    </MessagesProvider>
  );
}

export function getCompanyPageServerSideProps(
  routeLocale: Locale
): GetServerSideProps<CompanyPageProps> {
  return async ({ query }) => {
    const requested = readCompanyLandingVariant(query.v);
    return {
      props: {
        locale: routeLocale,
        variant: requested ?? DEFAULT_COMPANY_LANDING_VARIANT,
        showVariantSwitch:
          process.env.NODE_ENV !== "production" || requested !== null,
      },
    };
  };
}

export const getServerSideProps: GetServerSideProps = async ({
  req,
  query,
}) => {
  const requested = readCompanyLandingVariant(query.v);
  const path = getCompanyLocalePath(resolveOfficialJobsLocaleFromRequest(req));
  return {
    redirect: {
      destination: requested ? `${path}?v=${requested}` : path,
      permanent: false,
    },
  };
};
