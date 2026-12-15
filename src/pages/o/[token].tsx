import { BriefcaseBusiness, Building2, CalendarDays, ExternalLink, House, MapPin, Users, Wallet } from "lucide-react";
import type { GetServerSideProps } from "next";
import Head from "next/head";
import Link from "next/link";
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { CompanyLogo } from "@/components/career/watchlist/CompanyLogo";
import OfficialJobMarkdown from "@/components/jobs/OfficialJobMarkdown";
import OfficialJobsHeader from "@/components/jobs/OfficialJobsHeader";
import CareerLandingFooter from "@/components/landing/CareerLandingFooter";
import { Page } from "@/components/layout/Page";
import { PageContainer } from "@/components/layout/PageContainer";
import { MuteButton } from "@/components/ui/button";
import type { ResolvedLocale } from "@/i18n/localeResolution";
import {
  CAREER_LANDING_LOCAL_ID_STORAGE_KEY,
  CAREER_UTM_SOURCE_STORAGE_KEY,
  readActiveCareerExplicitUtmSourceFromStorage,
} from "@/lib/career/utm";
import { resolveOfficialJobsLocaleFromRequest } from "@/lib/officialJobs/copy";
import { OFFICIAL_JOBS_OG_IMAGE_URL } from "@/lib/officialJobs/seo";
import { rememberOpportunityShare, reportOpportunityShareEvent } from "@/lib/opportunityShare/client";
import { getOpportunitySharePageCopy } from "@/lib/opportunityShare/copy";
import {
  OPPORTUNITY_SHARE_QUERY,
  OPPORTUNITY_SHARE_SOURCE,
  isOpportunityShareToken,
  opportunityShareCareerHref,
  type OpportunityShareCtaBranch,
  type OpportunityShareCtaPlace,
  type OpportunitySharePageData,
} from "@/lib/opportunityShare/shared";
import { useAuthStore } from "@/store/useAuthStore";

type Props = { data: OpportunitySharePageData; locale: ResolvedLocale };

/**
 * /o/<token>: an opportunity a Career user shared (lib/opportunityShare). Anyone can read it without signing in: the
 * company, the role, its public facts and summary, and the original posting. Nothing about the person who shared it
 * is shown, their name included: a forwarded link could tell its readers that person is looking. Not signed in, the
 * button signs up through /career/join (source opportunity_share) and Career opens the same opportunity afterwards;
 * signed in, it opens there now.
 */
export default function OpportunitySharePage({ data, locale }: Props) {
  const copy = getOpportunitySharePageCopy(locale);
  const user = useAuthStore((state) => state.user);
  const authLoading = useAuthStore((state) => state.loading);
  const signedIn = !authLoading && Boolean(user);
  const [viewerIsSharer, setViewerIsSharer] = useState(false);
  const { state, token, target, company, role } = data;

  useEffect(() => {
    let cancelled = false;
    void reportOpportunityShareEvent({ token, event: "view", state, visitorId: readLandingId() }).then((answer) => {
      if (!cancelled) setViewerIsSharer(answer.viewerIsSharer);
    });
    return () => {
      cancelled = true;
    };
  }, [state, token]);

  const opens = state !== "invalid";
  const careerHref = state === "open" ? opportunityShareCareerHref(target) : "/career";
  const signupHref = useMemo(() => joinHref(opens ? token : null, null), [opens, token]);
  const ctaHref = signedIn ? careerHref : signupHref;

  const pressCta = (place: OpportunityShareCtaPlace) => (event: MouseEvent<HTMLAnchorElement>) => {
    const branch: OpportunityShareCtaBranch = signedIn ? "open" : "signup";
    void reportOpportunityShareEvent({ token, event: "click_cta", state, branch, place, visitorId: readLandingId() });
    if (opens) rememberOpportunityShare(token);
    if (signedIn || authLoading || event.defaultPrevented) return;
    // As a /jobs posting's button: the visit's landing id and source go with the sign-up (logs career signup).
    event.preventDefault();
    window.location.href = joinHref(opens ? token : null, keepLandingAttribution());
  };

  const pressLink = (event: "click_posting" | "click_homepage") => () => {
    void reportOpportunityShareEvent({ token, event, state, visitorId: readLandingId() });
  };

  const ctaLabel = signedIn
    ? state === "open"
      ? copy.ctaOpen
      : copy.ctaHome
    : copy.ctaSignup;
  const ctaNote =
    !signedIn && state === "open" ? (target?.kind === "company" ? copy.ctaSignupNoteCompany : copy.ctaSignupNote) : null;

  const name = company?.name ?? "";
  const heading = role ? role.title : name;
  const pageTitle =
    state === "invalid" ? copy.invalidPageTitle : `${[heading, role ? name : null].filter(Boolean).join(" · ")} | ${copy.titleSuffix}`;
  const pageDescription =
    state === "invalid" ? copy.invalidDetail : (company?.description ?? role?.summarySections[0]?.content ?? copy.harperLine);

  const cta = (place: OpportunityShareCtaPlace, fullWidth = false) => (
    <MuteButton asChild size="lg" variant="primary" className={fullWidth ? "w-full" : undefined}>
      <Link href={ctaHref} onClick={pressCta(place)}>
        {ctaLabel}
      </Link>
    </MuteButton>
  );

  const facts = role
    ? [
        { icon: <MapPin className="h-3.5 w-3.5" />, label: copy.facts.location, value: role.facts.location },
        { icon: <House className="h-3.5 w-3.5" />, label: copy.facts.workMode, value: role.facts.workMode },
        {
          icon: <BriefcaseBusiness className="h-3.5 w-3.5" />,
          label: copy.facts.employment,
          value: role.facts.employmentTypes.join(", ") || null,
        },
        { icon: <Wallet className="h-3.5 w-3.5" />, label: copy.facts.salary, value: role.facts.salary },
      ]
    : [];
  const companyFacts = company
    ? [
        { icon: <Users className="h-3.5 w-3.5" />, label: copy.facts.size, value: company.size },
        { icon: <Building2 className="h-3.5 w-3.5" />, label: copy.facts.hq, value: company.location },
        {
          icon: <CalendarDays className="h-3.5 w-3.5" />,
          label: copy.facts.founded,
          value: company.foundedYear ? copy.founded(company.foundedYear) : null,
        },
      ]
    : [];
  const summary = role
    ? role.summarySections.length
      ? role.summarySections.map((section) => `### ${section.label}\n\n${section.content}`).join("\n\n")
      : role.description
    : null;

  return (
    <>
      <Head>
        <title>{pageTitle}</title>
        <meta name="description" content={pageDescription.slice(0, 160)} />
        <meta name="robots" content="noindex,nofollow" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Harper" />
        <meta property="og:title" content={pageTitle} />
        <meta property="og:description" content={pageDescription.slice(0, 160)} />
        <meta property="og:image" content={OFFICIAL_JOBS_OG_IMAGE_URL} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={pageTitle} />
        <meta name="twitter:image" content={OFFICIAL_JOBS_OG_IMAGE_URL} />
        <link rel="icon" href="/images/logo.ico" />
      </Head>
      <Page as="div" background="beige" minHeight="svh" safeArea="bottom">
        <OfficialJobsHeader locale={locale} hideCta />
        <main className="flex-1">
          <PageContainer as="article" size="default" padding="default" className="py-8 md:py-12">
            {state === "invalid" || !company ? (
              <div className="mx-auto flex max-w-[560px] flex-col items-start py-10 md:py-16">
                <h1 className="text-[24px] font-medium leading-[1.4] text-neutral-primary md:text-[28px]">
                  {copy.invalidTitle}
                </h1>
                <p className="mt-3 break-keep text-[15px] leading-7 text-neutral-primary/70">{copy.invalidDetail}</p>
                <p className="mt-6 break-keep text-[15px] leading-7 text-neutral-primary/70">{copy.harperLine}</p>
                <div className="mt-8 w-full md:w-fit">{cta("main", true)}</div>
              </div>
            ) : (
              <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
                <div className="min-w-0">
                  {viewerIsSharer ? (
                    <p className="mb-6 rounded-sm bg-surface-tint px-4 py-3 text-[13px] leading-6 text-neutral-primary/70">
                      {copy.sharerNote}
                    </p>
                  ) : null}
                  <span className="rounded-full bg-surface-tint px-4 py-1.5 text-[14px] font-normal text-neutral-primary">
                    {role ? copy.eyebrowRole : copy.eyebrowCompany}
                  </span>
                  <div className="mt-6 flex items-center gap-3">
                    <CompanyLogo logoUrl={company.logoUrl} name={name} size="md" />
                    {role ? <span className="min-w-0 text-[15px] font-medium text-neutral-primary">{name}</span> : null}
                  </div>
                  <h1 className="mt-4 max-w-[680px] wrap-break-word text-[24px] font-normal leading-[1.4] text-neutral-primary md:text-[32px] md:font-medium">
                    {heading}
                  </h1>
                  {role ? (
                    <div className="mt-4 flex max-w-[720px] flex-row flex-wrap items-center gap-4 text-[13px] text-neutral-primary md:text-[15px]">
                      {facts.map((fact) =>
                        fact.value ? (
                          <span key={fact.label} className="inline-flex items-center gap-2 whitespace-nowrap">
                            {fact.icon}
                            {fact.value}
                          </span>
                        ) : null
                      )}
                    </div>
                  ) : null}
                  {company.description ? (
                    <p className="mt-6 line-clamp-3 max-w-[720px] break-keep text-[14px] leading-7 text-neutral-primary/70 md:text-[16px]">
                      {company.description}
                    </p>
                  ) : null}

                  {state === "closed" ? (
                    <div className="mt-6 w-full rounded-sm border border-beige900/10 bg-bg-floating/65 px-4 py-3 md:w-fit">
                      <p className="text-[14px] font-medium text-neutral-primary">{copy.closed}</p>
                      <p className="mt-1 text-[13px] leading-6 text-neutral-primary/70">{copy.closedDetail}</p>
                    </div>
                  ) : null}

                  <div className="mt-8 flex w-full flex-col gap-2 md:w-fit md:flex-row">
                    {cta("main")}
                    {state === "open" && role?.postingUrl ? (
                      <MuteButton asChild size="lg">
                        <a href={role.postingUrl} target="_blank" rel="noopener noreferrer" onClick={pressLink("click_posting")}>
                          {copy.posting}
                          <ExternalLink className="h-4 w-4" aria-hidden />
                        </a>
                      </MuteButton>
                    ) : null}
                  </div>
                  {ctaNote ? <p className="mt-3 text-[13px] leading-6 text-neutral-primary/60">{ctaNote}</p> : null}

                  {summary && state === "open" ? (
                    <section className="mt-14 space-y-8 rounded-sm border border-bg-floating/0 bg-bg-floating/0 p-0 md:border-beige900/10 md:bg-bg-floating/35 md:p-8">
                      <h2 className="sr-only">{copy.summary}</h2>
                      <OfficialJobMarkdown content={summary} />
                    </section>
                  ) : null}
                </div>

                <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
                  <section className="rounded-md border border-beige900/10 bg-bg-floating/65 p-4">
                    <div className="flex items-center gap-3 p-1">
                      <CompanyLogo logoUrl={company.logoUrl} name={name} size="sm" />
                      <h2 className="min-w-0 text-[18px] font-medium leading-snug text-beige900">{name}</h2>
                    </div>
                    {companyFacts.some((fact) => fact.value) ? (
                      <dl className="mt-5 overflow-hidden rounded-sm border border-beige900/5 bg-beige50/65">
                        {companyFacts.map((fact) => (
                          <Fact key={fact.label} icon={fact.icon} label={fact.label} value={fact.value} />
                        ))}
                      </dl>
                    ) : null}
                    {company.homepageUrl ? (
                      <a
                        href={company.homepageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={pressLink("click_homepage")}
                        className="mt-4 inline-flex items-center gap-1.5 px-1 text-[13px] text-neutral-primary/70 transition hover:text-neutral-primary"
                      >
                        {copy.homepage}
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                      </a>
                    ) : null}
                    <p className="mt-5 break-keep px-1 text-[13px] leading-6 text-neutral-primary/70">{copy.harperLine}</p>
                    <div className="mt-4">{cta("aside", true)}</div>
                  </section>
                </aside>
              </div>
            )}
          </PageContainer>
        </main>
        <CareerLandingFooter careerStartHref={ctaHref} locale={locale} onCareerStartClick={pressCta("footer")} />
      </Page>
    </>
  );
}

function Fact({ icon, label, value }: { icon: ReactNode; label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="border-b border-beige900/10 px-4 py-3 last:border-b-0">
      <dt className="flex items-center gap-2 text-[12px] font-normal uppercase text-beige900/60">
        {icon}
        {label}
      </dt>
      <dd className="mt-2 text-[14px] font-medium leading-6 text-beige900/82">{value}</dd>
    </div>
  );
}

/** This browser's landing id, if a Harper page gave it one: a view lines up with the sign-up that follows. */
function readLandingId() {
  try {
    return window.localStorage.getItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Sign-up from the share: /career/join with the source, the visit's landing id, and the token for the signup log. */
function joinHref(token: string | null, landingId: string | null) {
  const params = new URLSearchParams({ source: OPPORTUNITY_SHARE_SOURCE });
  if (landingId) params.set("lid", landingId);
  if (token) params.set(OPPORTUNITY_SHARE_QUERY, token);
  return `/career/join?${params.toString()}`;
}

/**
 * The landing id this browser signs up with, kept the way a /jobs posting's button keeps it (OfficialJobsCtaLink):
 * a source someone arrived with on purpose (utm) stays; otherwise this page becomes the source.
 */
function keepLandingAttribution() {
  try {
    const saved = window.localStorage.getItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY);
    const landingId = saved || (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    if (!readActiveCareerExplicitUtmSourceFromStorage()) {
      window.localStorage.setItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY, landingId);
      window.localStorage.setItem(CAREER_UTM_SOURCE_STORAGE_KEY, OPPORTUNITY_SHARE_SOURCE);
    }
    return landingId;
  } catch {
    return null;
  }
}

export const getServerSideProps: GetServerSideProps<Props> = async (context) => {
  const locale = resolveOfficialJobsLocaleFromRequest(context.req);
  const token = typeof context.params?.token === "string" ? context.params.token : "";
  const invalid: OpportunitySharePageData = { state: "invalid", token, shareId: null, target: null, company: null, role: null };
  context.res.setHeader("Cache-Control", "private, no-store");
  if (!isOpportunityShareToken(token)) return { props: { data: invalid, locale } };
  const [{ readOpportunitySharePage }, { getTalentSupabaseAdmin }] = await Promise.all([
    import("@/lib/opportunityShare/server"),
    import("@/lib/talentOnboarding/admin"),
  ]);
  const data = await readOpportunitySharePage(getTalentSupabaseAdmin(), token, locale);
  return { props: { data, locale } };
};
