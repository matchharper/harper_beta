import Link from "next/link";
import type React from "react";
import { ArrowUpRight, ChevronDown, Globe2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { openCustomCrispWidget } from "@/lib/feedback/customCrispEvents";
import { persistLocalePreference } from "@/i18n/useMessage";
import { getCompanyLocalePath } from "@/lib/companyLandingSeo";
import Image from "next/image";
import { cn } from "@/lib/cn";
import {
  SERVICE_STATUS_PAGE_URL,
  type ServiceStatus,
  type ServiceStatusResponse,
} from "@/lib/serviceStatus";
// import { useCareerT } from "@/i18n/useCareerT";

type FooterLocale = "ko" | "en";
type FooterTheme = "light" | "dark";

type CareerLandingFooterProps = {
  careerStartHref: string;
  onCareerStartClick?: React.MouseEventHandler<HTMLAnchorElement>;
  onScheduleCallClick?: React.MouseEventHandler<HTMLButtonElement>;
  locale?: FooterLocale;
  onLocaleChange?: (locale: FooterLocale) => void;
  showLocaleSwitcher?: boolean;
  theme?: FooterTheme;
  audience?: "talent" | "company";
};

const blockStyle = "flex flex-col items-start justify-start md:min-w-[180px]";

const SERVICE_STATUS_COPY: Record<
  FooterLocale,
  Record<ServiceStatus, string>
> = {
  ko: {
    operational: "모든 서비스 정상 운영 중",
    incident: "일부 서비스에 문제가 있습니다",
    maintenance: "서비스 점검 중",
    unknown: "서비스 상태",
  },
  en: {
    operational: "All systems operational",
    incident: "Some systems are experiencing issues",
    maintenance: "Maintenance in progress",
    unknown: "Service status",
  },
};

const SERVICE_STATUS_DOT: Record<ServiceStatus, string> = {
  operational: "bg-positive",
  incident: "bg-critical",
  maintenance: "bg-info",
  unknown: "bg-neutral-500",
};

const FOOTER_COPY: Record<
  FooterLocale,
  {
    start: string;
    howItWorks: string;
    jobs: string;
    about: string;
    blog: string;
    forTalent: string;
    forCompanies: string;
    company: string;
    harperForCompanies: string;
    pricing: string;
    scheduleCall: string;
    linkedin: string;
    contact: string;
    privacy: string;
    startForFree: string;
    hiringProcess: string;
    faq: string;
  }
> = {
  ko: {
    start: "시작하기",
    howItWorks: "이용 방법",
    jobs: "Harper 네트워크",
    about: "About",
    blog: "블로그",
    forTalent: "Talent",
    forCompanies: "Companies",
    company: "Harper",
    harperForCompanies: "Harper for Companies",
    pricing: "요금제",
    scheduleCall: "상담 예약하기",
    linkedin: "LinkedIn",
    contact: "문의하기",
    privacy: "개인정보 처리방침",
    startForFree: "무료로 시작하기",
    hiringProcess: "채용 과정",
    faq: "자주 묻는 질문",
  },
  en: {
    start: "Get started",
    howItWorks: "How it works",
    jobs: "Harper network",
    about: "About",
    blog: "Blog",
    forTalent: "Talent",
    forCompanies: "Companies",
    company: "Company",
    harperForCompanies: "Harper for Companies",
    pricing: "Pricing",
    scheduleCall: "Schedule a call",
    linkedin: "LinkedIn",
    contact: "Contact",
    privacy: "Privacy",
    startForFree: "Start for free",
    hiringProcess: "How it works",
    faq: "FAQ",
  },
};

const languageOptions: readonly { value: FooterLocale; label: string }[] = [
  { value: "en", label: "English" },
  { value: "ko", label: "한국어" },
];

function FooterLanguageDropdown({
  locale,
  onLocaleChange,
  theme,
  compact = false,
}: {
  locale: FooterLocale;
  onLocaleChange?: (locale: FooterLocale) => void;
  theme: FooterTheme;
  compact?: boolean;
}) {
  const selected = languageOptions.find((option) => option.value === locale);
  const isDark = theme === "dark";

  const handleLocaleSelect = (nextLocale: FooterLocale) => {
    if (nextLocale === locale) return;

    persistLocalePreference(nextLocale);
    if (onLocaleChange) {
      onLocaleChange(nextLocale);
      return;
    }

    window.location.reload();
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={locale === "ko" ? "언어 선택" : "Choose language"}
          className={`${compact ? "" : "mt-5"} inline-flex h-9 items-center gap-2 rounded-full border px-3 text-xs font-medium transition focus:outline-none focus:ring-2 ${
            isDark
              ? "border-bg-floating/20 bg-bg-floating/10 text-on-inverse/80 hover:border-bg-floating/35 hover:bg-bg-floating/15 hover:text-on-inverse focus:ring-white/30"
              : "border-stroke bg-bg-floating text-neutral-primary/60 hover:border-stroke-strong/20 hover:bg-surface-inverse/[0.03] hover:text-neutral-primary focus:ring-black/10"
          }`}
        >
          <Globe2 size={14} strokeWidth={1.5} aria-hidden="true" />
          <span>{selected?.label ?? "English"}</span>
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className={`min-w-[136px] ${
          isDark ? "border-bg-floating/20 bg-neutral-900 text-on-inverse" : ""
        }`}
      >
        {languageOptions.map((option) => (
          <DropdownMenuItem
            key={option.value}
            selected={option.value === locale}
            onSelect={() => handleLocaleSelect(option.value)}
            className={
              isDark
                ? `text-on-inverse hover:bg-bg-floating/10 focus:bg-bg-floating/10 focus:text-on-inverse data-[highlighted]:bg-bg-floating/10 data-[highlighted]:text-on-inverse [&>svg]:text-on-inverse/60 ${
                    option.value === locale ? "bg-bg-floating/10" : ""
                  }`
                : undefined
            }
          >
            <span>{option.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function CareerLandingFooter({
  careerStartHref,
  onCareerStartClick,
  onScheduleCallClick,
  locale,
  onLocaleChange,
  showLocaleSwitcher = true,
  theme = "light",
  audience = "talent",
}: CareerLandingFooterProps) {
  const isDark = theme === "dark";
  const resolvedLocale = locale ?? "ko";
  const statusQuery = useQuery<ServiceStatusResponse>({
    queryKey: ["public-service-status"],
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/service-status", { signal });
      if (!response.ok) throw new Error("Service status unavailable");
      return response.json();
    },
    enabled: Boolean(SERVICE_STATUS_PAGE_URL),
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const serviceStatus = statusQuery.isError
    ? "unknown"
    : (statusQuery.data?.status ?? "unknown");
  const companyPageHref = getCompanyLocalePath(resolvedLocale);
  const companyContactHref = `${companyPageHref}#company-contact`;
  const labels = FOOTER_COPY[resolvedLocale];
  const openSupportChat = () => {
    openCustomCrispWidget();
  };

  const liststyle = `mt-4 flex flex-col gap-2 md:gap-3 text-xs md:text-sm font-normal ${
    isDark ? "text-on-inverse/90" : "text-neutral-primary/90"
  }`;
  const liStyle = `inline-flex items-center gap-1 cursor-pointer text-xs md:text-sm font-normal transition duration-300 ${
    isDark ? "text-on-inverse/90 hover:text-on-inverse" : "text-neutral-primary hover:text-neutral-primary/90"
  }`;
  const labelStyle = isDark
    ? "font-normal text-sm text-on-inverse/60"
    : "font-normal text-sm text-neutral-700/80";
  const externalIconStyle = "size-3.5 shrink-0 opacity-50";
  const strongTextStyle = isDark ? "text-on-inverse" : "text-neutral-primary";

  const isCompany = audience === "company";
  const scheduleCallLink = onScheduleCallClick ? (
    <button
      type="button"
      onClick={onScheduleCallClick}
      className={`${liStyle} text-left`}
    >
      {labels.scheduleCall}
    </button>
  ) : (
    <Link href={companyContactHref} className={liStyle}>
      {labels.scheduleCall}
    </Link>
  );

  const talentColumn = (
    <div className={blockStyle}>
      <div className={`w-full ${labelStyle}`}>{labels.forTalent}</div>
      <div className={liststyle}>
        <Link
          href={careerStartHref}
          className={liStyle}
          onClick={onCareerStartClick}
        >
          {labels.start}
        </Link>
        {isCompany ? null : (
          <Link href="/#workflow" className={liStyle}>
            {labels.howItWorks}
          </Link>
        )}
        <Link href={`/jobs?lang=${resolvedLocale}`} className={liStyle}>
          {labels.jobs}
        </Link>
      </div>
    </div>
  );

  const companyColumn = (
    <div className={blockStyle}>
      <div className={`w-full ${labelStyle}`}>{labels.forCompanies}</div>
      <div className={liststyle}>
        {isCompany ? (
          <>
            <Link href={`/org?lang=${resolvedLocale}`} className={liStyle}>
              {labels.startForFree}
            </Link>
            <Link href={`${companyPageHref}#company-process`} className={liStyle}>
              {labels.hiringProcess}
            </Link>
            <Link href={`${companyPageHref}#company-pricing`} className={liStyle}>
              {labels.pricing}
            </Link>
            <Link href={`${companyPageHref}#company-faq`} className={liStyle}>
              {labels.faq}
            </Link>
            {scheduleCallLink}
          </>
        ) : (
          <>
            <Link href={companyPageHref} className={liStyle}>
              {labels.harperForCompanies}
            </Link>
            <Link
              href={{ pathname: "/pricing", query: { lang: resolvedLocale } }}
              className={liStyle}
            >
              {labels.pricing}
            </Link>
            {scheduleCallLink}
          </>
        )}
      </div>
    </div>
  );

  return (
    <footer
      className={`border-t px-4 py-14 text-[12px] md:px-10 md:py-16 ${
        isDark
          ? "border-bg-floating/15 bg-neutral-950 text-on-inverse"
          : "border-stroke bg-bg-floating text-neutral-primary"
      }`}
    >
      <div className="mx-auto max-w-[1140px]">
        <div className="flex flex-col items-start justify-between gap-10 md:pb-16 pb-10 lg:flex-row">
          <div className="max-w-[360px]">
            <div className="flex items-center gap-2">
              <Image src="/svgs/logov2.svg" alt="Harper" width={77} height={35} />

            </div>
            <p
              lang={isCompany ? "en" : undefined}
              className={`font-hedvig mt-5 text-base font-semibold ${
                isDark ? "text-on-inverse/60" : "text-neutral-primary/60"
              }`}
            >
              {isCompany ? (
                <>
                  Build your <span className={strongTextStyle}>next great team</span>.
                  <br />
                  With <span className={strongTextStyle}>Harper</span>.
                </>
              ) : resolvedLocale === "ko" ? (
                <>
                  <span className={strongTextStyle}>원하던 자리</span>에{" "}
                  <span className={strongTextStyle}>소개</span>받으세요.
                  <br />
                  <span className={strongTextStyle}>Harper</span>와 함께.
                </>
              ) : (
                <>
                  Get <span className={strongTextStyle}>introduced</span> to
                  your <span className={strongTextStyle}>dream role</span>.
                  <br />
                  With <span className={strongTextStyle}>Harper</span>.
                </>
              )}
            </p>
            {locale && showLocaleSwitcher ? (
              <FooterLanguageDropdown
                locale={locale}
                onLocaleChange={onLocaleChange}
                theme={theme}
              />
            ) : null}
          </div>

          <nav
            aria-label={
              resolvedLocale === "ko" ? "Harper 페이지" : "Harper pages"
            }
            className="grid w-full grid-cols-2 gap-8 sm:grid-cols-3 lg:w-auto lg:grid-cols-[180px_180px_120px] lg:gap-12"
          >
            {isCompany ? (
              <>
                {companyColumn}
                {talentColumn}
              </>
            ) : (
              <>
                {talentColumn}
                {companyColumn}
              </>
            )}

            <div className={cn(blockStyle, "lg:min-w-0")}>
              <div className={`w-full ${labelStyle}`}>{labels.company}</div>
              <div className={`${liststyle}`}>
                <Link href="/about" className={liStyle}>
                  {labels.about}
                </Link>
                <Link href="/blog" className={liStyle}>
                  {labels.blog}
                </Link>
                {isCompany ? (
                  <a href="mailto:chris@matchharper.com" className={liStyle}>
                    {labels.contact}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={openSupportChat}
                    className={`${liStyle} text-left`}
                  >
                    {labels.contact}
                  </button>
                )}
                <a
                  href="https://www.linkedin.com/company/matchharper/"
                  target="_blank"
                  rel="noreferrer"
                  className={liStyle}
                >
                  {labels.linkedin}
                  <ArrowUpRight className={externalIconStyle} aria-hidden />
                </a>
                <a
                  href={`/privacy?lang=${resolvedLocale}`}
                  target="_blank"
                  rel="noreferrer"
                  className={liStyle}
                >
                  {labels.privacy}
                  <ArrowUpRight className={externalIconStyle} aria-hidden />
                </a>
              </div>
            </div>
          </nav>
        </div>

        <div
          className={`mt-6 flex flex-col gap-3 text-[12.5px] md:flex-row md:items-center md:justify-between ${
            isDark ? "text-on-inverse/45" : "text-neutral-primary/45"
          }`}
        >
          <div>© 2026 Harper. All rights reserved.</div>
          {SERVICE_STATUS_PAGE_URL ? (
            <a
              href={SERVICE_STATUS_PAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                "inline-flex w-fit items-center gap-2 rounded-sm py-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2",
                isDark
                  ? "text-on-inverse/70 hover:text-on-inverse focus-visible:ring-offset-neutral-950"
                  : "text-neutral-muted hover:text-neutral-primary focus-visible:ring-offset-bg-default"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "h-2 w-2 shrink-0 rounded-full",
                  SERVICE_STATUS_DOT[serviceStatus]
                )}
              />
              <span>{SERVICE_STATUS_COPY[resolvedLocale][serviceStatus]}</span>
            </a>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
