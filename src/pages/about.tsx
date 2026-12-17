import CareerLandingFooter from "@/components/landing/CareerLandingFooter";
import { TemporalAppBar } from "@/components/landing/temporal/TemporalAppBar";
import { tw } from "@/components/landing/temporal/tw";
import OfficialJobsCtaLink from "@/components/jobs/OfficialJobsCtaLink";
import { useCareerLandingStart } from "@/hooks/useCareerLandingStart";
import { getPublicOfficialJobListItems } from "@/lib/officialJobs/server";
import {
  resolveOfficialJobsLocaleFromRequest,
  type OfficialJobsLocale,
} from "@/lib/officialJobs/copy";
import type { OfficialJobListItem } from "@/lib/officialJobs";
import type { GetServerSideProps } from "next";
import Head from "next/head";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { usePublicPageVisitLog } from "@/hooks/usePublicPageVisitLog";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { MessagesProvider } from "@/i18n/useMessage";
import { cn } from "@/lib/cn";
import { pub } from "@/components/landing/public/ui";
import { getCompanyLocalePath } from "@/lib/companyLandingSeo";
import { useAuthStore } from "@/store/useAuthStore";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useCountryLang } from "@/hooks/useCountryLang";
import { CAREER_LANDING_LOCAL_ID_STORAGE_KEY } from "@/lib/career/utm";

const CONTACT_EMAIL = "chris@matchharper.com";
const HARPER_COMPANY_NAME = "harper";
const HARPER_ABOUT_JOBS_LIMIT = 4;
const ABOUT_PAGE_URL = `${getConfiguredPublicSiteUrl()}/about`;

type AboutPageProps = {
  harperJobs: OfficialJobListItem[];
  locale: OfficialJobsLocale;
};

const ABOUT_COPY = {
  ko: {
    eyebrow: "[ 뛰어난 분들을 모십니다. ]",
    roleIntro:
      "저희의 비전에 공감하시는 분들은 아래 역할을 클릭해서 Harper에게 알려주세요.",
    thanks: "방문해주셔서 감사합니다.",
  },
  en: {
    eyebrow: "[ We are looking for exceptional builders. ]",
    roleIntro:
      "If Harper's vision resonates with you, click a role below and let Harper know.",
    thanks: "Thanks for visiting.",
  },
} as const;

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

function isHarperOfficialJob(job: OfficialJobListItem) {
  const normalizedCompanyName = job.companyName.trim().toLowerCase();
  return (
    normalizedCompanyName === HARPER_COMPANY_NAME ||
    normalizedCompanyName === `[${HARPER_COMPANY_NAME}]`
  );
}

export default function AboutPage({ harperJobs, locale }: AboutPageProps) {
  const logCareerEvent = useCareerLogEvent();
  const [aboutLocale, setAboutLocale] = useState<OfficialJobsLocale>(locale);
  const copy = ABOUT_COPY[aboutLocale];
  usePublicPageVisitLog();
  const {
    careerSignInHref,
    careerStartHref,
    handleCareerSignInClick,
    handleCareerStartClick,
  } = useCareerLandingStart({
    trackingEnabled: false,
  });
  const [isEmailCopied, setIsEmailCopied] = useState(false);
  const user = useAuthStore((state) => state.user);
  const isMobile = useIsMobile();
  const countryLang = useCountryLang();

  useEffect(() => {
    logCareerEvent("view_about");
  }, [logCareerEvent]);

  useEffect(() => {
    if (!isEmailCopied) return;

    const timeoutId = window.setTimeout(() => {
      setIsEmailCopied(false);
    }, 1600);

    return () => window.clearTimeout(timeoutId);
  }, [isEmailCopied]);

  // Records a click on a Harper role under the same visitor id as the /about visit,
  // read before the role link overwrites it for sign-in. keepalive lets the row land
  // when a signed-out click leaves the page at once.
  const logRoleClick = (job: OfficialJobListItem) => {
    const roleKey = job.roleId || job.slug;
    if (user) logCareerEvent("about_role_click", { roleId: roleKey });
    let localId = "";
    try {
      localId = localStorage.getItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY) ?? "";
    } catch {}
    if (!localId) return;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string;
    void fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/landing_logs`, {
      method: "POST",
      keepalive: true,
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        local_id: localId,
        type: `about_role_click:${roleKey}`,
        abtest_type: "public_page_visit_v1",
        is_mobile: isMobile,
        country_lang: countryLang,
      }),
    }).catch(() => {});
  };

  const handleCopyEmail = async () => {
    const didCopy = await copyTextToClipboard(CONTACT_EMAIL);
    if (didCopy) setIsEmailCopied(true);
  };

  return (
    <>
      <Head>
        <title>A Note from the Founders - Harper</title>
        <meta
          name="description"
          content="A note from Harper's founders on why Harper was built."
        />
        <link rel="canonical" href={ABOUT_PAGE_URL} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Harper" />
        <meta property="og:title" content="A Note from the Founders - Harper" />
        <meta
          property="og:description"
          content="A note from Harper's founders on why Harper was built."
        />
        <meta property="og:url" content={ABOUT_PAGE_URL} />
        <link rel="icon" href="/images/logo.ico" />
      </Head>

      <MessagesProvider locale={aboutLocale}>
        <div id="top" className={cn("career-landing-preview", tw.page)}>
          <TemporalAppBar
            audienceHref={getCompanyLocalePath(aboutLocale)}
            startHref={careerStartHref}
            onStartClick={handleCareerStartClick}
            signInHref={careerSignInHref}
            onSignInClick={handleCareerSignInClick}
            signedIn={Boolean(user)}
            sectionHrefPrefix="/"
          />

          <main
            className={cn(
              "pb-24 pt-[124px] md:pb-32 md:pt-[156px]"
            )}
          >
            <article className={pub.containerProse}>
              <p className={pub.eyebrow}>{copy.eyebrow}</p>
              <h1 className={cn(pub.h1, "mt-4")}>
                We are rebuilding how people discover their next team.
              </h1>

              <div className={cn(pub.prose, "mt-8 space-y-6 md:mt-10")}>
                <p className="text-pub-ink">
                  Everyone deserves equal access to the best builds on earth.
                </p>
                <p>
                  Having spent over a decade building marketplaces, hiring was
                  always the most broken, high-stress bottleneck. Over the last
                  30 years, recruitment tools evolved from newspaper classifieds
                  to web boards and social networks. The interfaces grew
                  flashier, but the primitive mechanism never changed. It
                  remained deeply repetitive, draining, and
                  friction-heavy—requiring massive cognitive energy just to
                  explore a new move.
                </p>
                <p>
                  We realized AI could fundamentally break this paradigm. Harper
                  was built to democratize elite leverage. To level the playing
                  field for exceptional talent who lack private networks, for
                  passive builders who leave their potential unmaximized simply
                  because they hate the job search, and for those who only look
                  at public indexes like LinkedIn when it’s too late, entirely
                  missing the hidden market.
                </p>
                <p className="pt-2 font-medium text-pub-ink">
                  — Chris & Daniel
                </p>
              </div>

              <div
                className={cn(
                  pub.body,
                  "mt-16 border-t border-pub-line pt-10 md:mt-20"
                )}
              >
                {copy.roleIntro}
                <br />
                {copy.thanks}
                {harperJobs.length > 0 ? (
                  <ul className="mt-6 list-disc space-y-2 pl-5 marker:text-pub-ink-3">
                    {harperJobs.map((job) => (
                      <li
                        key={job.id}
                        className="group/job"
                        onClickCapture={() => logRoleClick(job)}
                      >
                        <OfficialJobsCtaLink
                          job={job}
                          locale={aboutLocale}
                          variant="transparent"
                          className={cn("min-h-0 justify-start border-0 bg-transparent p-0 shadow-none backdrop-blur-none hover:bg-transparent", pub.link, "inline-flex text-left")}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <span>{job.roleTitle}</span>
                            {/* Slide Blur Swap (슬라이드 블러 스왑): 기존 아이콘은 오른쪽으로 흐려지며 퇴장,
                                새 아이콘은 왼쪽에서 선명해지며 등장. 500ms / 6px / blur 3px.
                                공통 사용 기준: src/styles/Design.md의 Slide Blur Swap. */}
                            <span
                              aria-hidden="true"
                              className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center"
                            >
                              <ArrowRight className="absolute h-3.5 w-3.5 translate-x-0 opacity-100 blur-[0px] transition-[translate,opacity,filter] duration-500 ease-in-out group-hover/job:translate-x-1.5 group-hover/job:opacity-0 group-hover/job:blur-[3px] group-focus-within/job:translate-x-1.5 group-focus-within/job:opacity-0 group-focus-within/job:blur-[3px] motion-reduce:transition-none" />
                              <span className="absolute -translate-x-1.5 text-[13px] leading-none opacity-0 blur-[3px] transition-[translate,opacity,filter] duration-500 ease-in-out group-hover/job:translate-x-0 group-hover/job:opacity-100 group-hover/job:blur-[0px] group-focus-within/job:translate-x-0 group-focus-within/job:opacity-100 group-focus-within/job:blur-[0px] motion-reduce:transition-none">
                                💼
                              </span>
                            </span>
                          </span>
                        </OfficialJobsCtaLink>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="mt-8 flex flex-wrap items-center gap-2">
                  <span>Contact</span>
                  <button
                    type="button"
                    onClick={handleCopyEmail}
                    className={pub.link}
                  >
                    {CONTACT_EMAIL}
                  </button>
                  {isEmailCopied ? (
                    <span className={pub.caption}>Copied</span>
                  ) : null}
                </div>
              </div>
            </article>
          </main>

          <CareerLandingFooter
            careerStartHref={careerStartHref}
            onCareerStartClick={handleCareerStartClick}
            locale={aboutLocale}
            onLocaleChange={setAboutLocale}
          />
        </div>
      </MessagesProvider>
    </>
  );
}

export const getServerSideProps: GetServerSideProps<AboutPageProps> = async (
  context
) => {
  const jobs = await getPublicOfficialJobListItems();
  const harperJobs = jobs
    .filter(isHarperOfficialJob)
    .slice(0, HARPER_ABOUT_JOBS_LIMIT);

  return {
    props: {
      harperJobs,
      locale: resolveOfficialJobsLocaleFromRequest(context.req),
    },
  };
};
