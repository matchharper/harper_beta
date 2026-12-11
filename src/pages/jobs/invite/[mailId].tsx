import { ArrowLeft, CalendarDays, ChevronRight, ExternalLink, MapPin } from "lucide-react";
import type { GetServerSideProps } from "next";
import Head from "next/head";
import Link from "next/link";
import { CompanyLogo } from "@/components/career/watchlist/CompanyLogo";
import OfficialJobMarkdown from "@/components/jobs/OfficialJobMarkdown";
import CareerLandingFooter from "@/components/landing/CareerLandingFooter";
import { LANDING_META } from "@/components/landing/landingMeta";
import { TemporalAppBar } from "@/components/landing/temporal/TemporalAppBar";
import { Page } from "@/components/layout/Page";
import { PageContainer } from "@/components/layout/PageContainer";
import { MuteButton } from "@/components/ui/button";
import { useRememberGtmInvite } from "@/hooks/career/useGtmInviteClaim";
import { MessagesProvider } from "@/i18n/useMessage";
import { getCompanyLocalePath } from "@/lib/companyLandingSeo";
import { reportGtmInviteStep, useGtmInviteStepOnOpen } from "@/hooks/gtmPlays/useGtmInviteStep";
import { GTM_OPEN_PARAM, useGtmMailCta, useGtmMailOpened } from "@/hooks/gtmPlays/useGtmMailOpened";
import { eventDay } from "@/lib/gtmPlays/agent/events";
import { parseSignupNext, signupNextQuery } from "@/lib/gtmPlays/agent/signupMove";
import type { AgentOfferEvent } from "@/lib/gtmPlays/agent/types";
import { detailSignupQuery, inviteItemOf, webLink } from "@/lib/gtmPlays/inviteSteps";
import type { GtmInvitePage, GtmInvitePosting } from "@/lib/gtmPlays/invitePage.server";
import { useAuthStore } from "@/store/useAuthStore";

/** signupQuery: an Ashley link's next step (?next=&posting=&question=), carried on to /career (#5). */
type Props = { invite: GtmInvitePage; signupQuery: string };

/** 이/가 after the sender's name: a Hangul name by its last syllable, a Latin one by how it usually ends (Kim → 이, Ashley → 가). */
function subjectParticle(name: string): "이" | "가" {
  const last = name.trim().slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? "이" : "가";
  return /[bcgklmnpt]$/i.test(last) ? "이" : "가";
}

const COPY = {
  ko: {
    from: (name: string | null) => (name ? `${name}님이 Harper를 통해 공유한 공고예요.` : "Harper를 통해 공유한 공고예요."),
    // Harper introduces itself above the postings, in words, with no face; the sender is named in the line about them.
    greet: ["안녕하세요, 커리어의 모든 단계를 돕는", "개인 AI 비서 Harper입니다."],
    one: (sender: string | null) =>
      sender ? `아래는 ${sender}${subjectParticle(sender)} 저를 통해서 추천드리는 회사예요.` : "아래는 제가 추천드리는 회사예요.",
    many: (sender: string | null, count: number) =>
      sender ? `아래는 ${sender}${subjectParticle(sender)} 저를 통해서 추천드리는 회사 ${count}곳이에요.` : `아래는 제가 추천드리는 회사 ${count}곳이에요.`,
    oneNext: "원하신다면 제가 이 회사에 대해서 더 자세히 설명하고, 대신 지원까지 해드릴게요.",
    manyNext: "원하신다면 제가 각 회사에 대해서 더 자세히 설명하고, 대신 지원까지 해드릴게요.",
    apply: "지원하기",
    applyNote: "최종 지원 전에 한번 더 여쭤볼게요.",
    // A mail with several postings: the list's one button starts sign-up for all of them; the choice comes in Harper
    // (Shaun 12/10: one button on each screen, so applying to one posting is that posting's own page).
    listCta: "가입하고 공고 보기",
    listNote: "어디에 지원할지는 가입한 뒤 Harper가 여쭤볼게요.",
    original: "공고 원문 보기",
    // One posting opened from the list (12/9); its button is the posting's own application (12/10).
    detailCta: "지원하기",
    detailInbox: "가입하거나 로그인하면 이 공고가 내 기회에 담기고, Harper가 지원까지 도와드려요. 메일의 다른 공고도 함께 담겨요.",
    back: (count: number) => `이 메일의 공고 ${count}곳 모두 보기`,
    more: "자세히 보기",
    // A general mail (agent/channels.ts): its postings and events, in the mail's words, and a plain start.
    general: "맞을 만한 기회를 모아 봤어요.",
    generalNext: "간단한 정보만 알려주시면 제가 더 자세히 설명하고, 맞는 기회를 계속 찾아 드릴게요.",
    cta: "시작하기",
    free: "무료입니다.",
    postings: "지금 사람을 찾는 팀",
    events: "다가오는 행사",
    online: "온라인",
    eventPage: "행사 페이지 보기",
  },
  en: {
    from: (name: string | null) => (name ? `${name} shared this role with you through Harper.` : "A role shared with you through Harper."),
    greet: ["Hi, I'm Harper, your personal AI assistant", "for every step of your career."],
    one: (sender: string | null) => (sender ? `Below is a company ${sender} recommends through me.` : "Below is a company I'd recommend."),
    many: (sender: string | null, count: number) =>
      sender ? `Below are ${count} companies ${sender} recommends through me.` : `Below are ${count} companies I'd recommend.`,
    oneNext: "If you'd like, I'll tell you more about this company and apply for you.",
    manyNext: "If you'd like, I'll tell you more about each company and apply for you.",
    apply: "Apply",
    applyNote: "I'll check with you once more before the final application.",
    listCta: "Sign up and see the roles",
    listNote: "Harper will ask where to apply after you sign up.",
    original: "Original posting",
    detailCta: "Apply",
    detailInbox: "Sign up or log in and this role will be in your opportunities, with Harper helping you apply. The mail's other roles come along too.",
    back: (count: number) => `All ${count} roles from this mail`,
    more: "Read more",
    general: "Opportunities that might fit you.",
    generalNext: "Tell me a little about yourself, and I'll tell you more and keep finding opportunities that fit you.",
    cta: "Get started",
    free: "It's free.",
    postings: "Teams hiring now",
    events: "Upcoming events",
    online: "Online",
    eventPage: "Event page",
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];

/** Harper's introduction at the top of the page: who it is, then what the mail carries and what it does next. */
function Intro({ copy, lines, className = "" }: { copy: Copy; lines: readonly string[]; className?: string }) {
  return (
    <>
      <h1 className={`${className} break-keep text-[24px] font-normal leading-[1.4] text-neutral-primary md:text-[32px] md:font-medium`}>
        {/* Two lines from md up; one flowing sentence on a phone, where the first line does not fit. */}
        {copy.greet.map((line, index) => (
          <span key={line}>
            {index ? " " : null}
            <span className="md:block">{line}</span>
          </span>
        ))}
      </h1>
      <p className="mt-4 break-keep text-[15px] leading-7 text-neutral-primary/70">
        {lines.map((line) => (
          <span key={line} className="block">{line}</span>
        ))}
      </p>
    </>
  );
}

/** One full-width button, with one line under it. */
function Start({ label, note, href, onClick, className = "mt-12" }: {
  label: string; note: string; href: string; onClick?: () => void; className?: string;
}) {
  return (
    <>
      <MuteButton asChild size="lg" variant="primary" className={`${className} w-full rounded-full`}>
        <Link href={href} onClick={onClick}>{label}</Link>
      </MuteButton>
      <p className="mt-3 text-center text-[13px] leading-6 text-neutral-primary/60">{note}</p>
    </>
  );
}

/**
 * The landing's bar without its middle menu. 시작하기 and 로그인 keep the mail (/career/join?gtm=…). The mail's language
 * is kept as the visitor's language, as the landing keeps its own, so the sign-up screens and the code mail follow it.
 */
function InviteAppBar({ language, href }: { language: "ko" | "en"; href: string }) {
  const signedIn = useAuthStore((state) => Boolean(state.user));
  return (
    <MessagesProvider locale={language} manageDocumentLanguage={false}>
      <TemporalAppBar
        hideNav
        audienceHref={getCompanyLocalePath(language)}
        startHref={href}
        signInHref={`${href}&mode=login`}
        signedIn={signedIn}
        sectionHrefPrefix="/"
      />
    </MessagesProvider>
  );
}

/** A company's name with its logo in front, when there is one. */
function CompanyName({ name, logoUrl, className = "" }: { name: string; logoUrl: string | null; className?: string }) {
  return (
    <div className={`${className} flex items-center gap-2.5`}>
      <CompanyLogo logoUrl={logoUrl} name={name} size="xm" hideWhenMissing />
      <p className="min-w-0 text-[15px] font-medium text-neutral-primary">{name}</p>
    </div>
  );
}

/** A general mail's events as cards like the postings': who runs it, its name, day and place, why, its own page. */
function EventList({ events, copy, language }: { events: readonly AgentOfferEvent[]; copy: Copy; language: "ko" | "en" }) {
  return (
    <ul className="mt-3 space-y-3">
      {events.map((event) => (
        <li key={event.url} className="rounded-lg border border-beige900/10 bg-bg-floating/35 p-5 md:p-6">
          {event.organizer ? <p className="text-[15px] font-medium text-neutral-primary">{event.organizer}</p> : null}
          <p className={`${event.organizer ? "mt-1 " : ""}text-[17px] leading-[1.5] text-neutral-primary wrap-break-word`}>{event.title}</p>
          <p className="mt-2 inline-flex items-center gap-2 text-[13px] text-neutral-primary/70">
            <CalendarDays className="h-3.5 w-3.5 shrink-0" />
            {[eventDay(event.startsAt, language), event.online ? copy.online : event.place].filter(Boolean).join(" · ")}
          </p>
          {event.why ? <p className="mt-3 break-keep text-[14px] leading-6 text-neutral-primary/80">{event.why}</p> : null}
          <a href={event.url} target="_blank" rel="noopener noreferrer" className="mt-3 flex w-fit items-center text-[13px] text-neutral-primary/70 underline">
            {copy.eventPage}
            <ExternalLink className="ml-1 h-3.5 w-3.5" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The continue link to Harper (/career/join?gtm=…: the code goes to the mail's address), with a next step's query. */
function continueLink(invite: GtmInvitePage, query: string) {
  return `/career/join?gtm=${encodeURIComponent(invite.mailId)}&utm_source=harper_gtm&utm_medium=email&utm_campaign=${invite.campaign}${query ? `&${query}` : ""}`;
}

/**
 * This page with one of the mail's postings opened (?item=<n>), the link's own next step kept. The list itself is
 * ?item=0 when the link names a posting (the page opens that posting otherwise, getServerSideProps).
 */
function itemLink(invite: GtmInvitePage, item: number | null, signupQuery: string) {
  const namesPosting = Boolean(new URLSearchParams(signupQuery).get("posting"));
  const query = [item ? `item=${item}` : namesPosting ? "item=0" : "", signupQuery].filter(Boolean).join("&");
  return `/jobs/invite/${encodeURIComponent(invite.mailId)}${query ? `?${query}` : ""}`;
}

/**
 * One of a #5 mail's postings opened from the list (12/9): read in Harper first, its "지원하기" at the top (12/10; sign-up,
 * then Harper asks them to approve applying to it: agent/signupMove.ts apply_on_behalf) and the original link at the
 * bottom.
 */
function PostingDetail({ invite, posting, item, count, description, customerRoleId, fromLink, signupQuery }: {
  invite: GtmInvitePage; posting: GtmInvitePosting; item: number; count: number; description: string | null;
  customerRoleId: string | null; fromLink: boolean; signupQuery: string;
}) {
  const copy = COPY[invite.language];
  // Opened by Ashley's link (the posting they picked) is told apart from one picked on the list.
  useGtmInviteStepOnOpen(invite.mailId, "detail_open", { item, ...(fromLink ? { reason: "link" } : {}) });
  const linkNext = parseSignupNext(Object.fromEntries(new URLSearchParams(signupQuery)));
  const href = continueLink(invite, detailSignupQuery({ ...posting, roleId: customerRoleId }, linkNext));
  const text = description ?? [posting.summary || posting.why, ...posting.fit.map((line) => `- ${line}`)].filter(Boolean).join("\n\n");
  const original = webLink(posting.url);
  return (
    <PageContainer as="article" size="default" padding="default" className="py-8 md:py-12">
      <Link href={itemLink(invite, null, signupQuery)} className="inline-flex items-center gap-1 text-[13px] text-neutral-primary/60 hover:text-neutral-primary">
        <ArrowLeft className="h-3.5 w-3.5" />
        {copy.back(count)}
      </Link>
      <CompanyName className="mt-6" name={posting.companyName} logoUrl={posting.logoUrl} />
      <h1 className="mt-2 max-w-[680px] text-[24px] font-normal leading-[1.4] text-neutral-primary wrap-break-word md:text-[32px] md:font-medium">
        {posting.title}
      </h1>
      {posting.location ? (
        <p className="mt-4 inline-flex items-center gap-2 text-[13px] text-neutral-primary md:text-[15px]">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          {posting.location}
        </p>
      ) : null}
      <div className="mt-8 flex w-full md:w-fit">
        <MuteButton asChild size="lg" variant="primary" className="w-full">
          <Link href={href} onClick={() => reportGtmInviteStep(invite.mailId, "detail_cta", { item })}>{copy.detailCta}</Link>
        </MuteButton>
      </div>
      <p className="mt-3 max-w-[560px] break-keep text-[13px] leading-6 text-neutral-primary/60">{copy.applyNote}</p>
      <p className="mt-1 max-w-[560px] break-keep text-[13px] leading-6 text-neutral-primary/60">{copy.detailInbox}</p>
      {text ? (
        <div className="mt-12 max-w-[760px] rounded-sm border border-bg-floating/0 bg-bg-floating/0 p-0 md:border-beige900/10 md:bg-bg-floating/35 md:p-8">
          <OfficialJobMarkdown content={text} />
        </div>
      ) : null}
      {original ? (
        <a
          href={original}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => reportGtmInviteStep(invite.mailId, "original_click", { item })}
          className="mt-8 inline-flex items-center text-[13px] text-neutral-primary/70 underline"
        >
          {copy.original}
          <ExternalLink className="ml-1 h-3.5 w-3.5" />
        </a>
      ) : null}
    </PageContainer>
  );
}

/**
 * Where a #4 후보 메일's button lands (/jobs/invite/<mail id>): the posting the mail was about, readable before
 * signing up, then "시작하기" (/career/join?gtm=…, which keeps the mail through sign-up and onboarding and
 * then puts the posting in the inbox). Not indexed. A general agent mail's events show under its postings (or alone
 * when it proposed none), with the same button.
 */
export default function GtmInvitePostingPage({ invite, signupQuery }: Props) {
  const copy = COPY[invite.language];
  const { posting, events } = invite;
  // An events-only mail keeps the mail alone (no posting name for the sign-up screens).
  useRememberGtmInvite({
    mailId: invite.mailId, title: posting?.title ?? "", companyName: posting?.companyName ?? null, count: invite.postings?.length ?? 1,
  });
  // Counted on the mail as a click (Ops #4 숫자 표) once the page has been on screen for a second.
  useGtmMailOpened(invite.mailId);
  // And as a CTA click (/ops/update-metrics) when a link to /career/join is pressed.
  useGtmMailCta(invite.mailId);
  // /career/join sends the code to the mail's address, and goes on to /career for anyone already signed in.
  const continueHref = continueLink(invite, signupQuery);
  // #5 agent mails propose 2-3 postings: the page lists them all, and signing up puts all of them in the inbox. A
  // general mail lists its events too (signing up saves them in the person's 볼 만한 것 as well).
  const postings = invite.postings ?? [];
  const general = events.length > 0;
  // One posting of a #5 mail opened from its list (?item=<n>, 12/9).
  const detail = invite.detail && postings[invite.detail.item - 1] ? invite.detail : null;
  if (detail) {
    const opened = postings[detail.item - 1];
    return (
      <>
        <Head>
          <title>{`${[opened.companyName, opened.title].filter(Boolean).join(" · ")} | Harper`}</title>
          <meta key="robots" name="robots" content="noindex,nofollow" />
          <link rel="icon" href="/images/logo.ico" />
        </Head>
        <Page as="div" background="beige" minHeight="svh" safeArea="bottom">
          <InviteAppBar language={invite.language} href={continueHref} />
          <main className="flex-1 pt-[60px]">
            <PostingDetail
              invite={invite} posting={opened} item={detail.item} count={postings.length} description={detail.description}
              customerRoleId={detail.customerRoleId ?? null} fromLink={Boolean(detail.fromLink)} signupQuery={signupQuery}
            />
          </main>
          <CareerLandingFooter careerStartHref={continueHref} locale={invite.language} showLocaleSwitcher={false} />
        </Page>
      </>
    );
  }
  if (!posting || postings.length > 1 || general) {
    const lead = general ? copy.general : postings.length > 1 ? copy.many(invite.senderName, postings.length) : copy.one(invite.senderName);
    return (
      <>
        <Head>
          <title>{LANDING_META[invite.language].title}</title>
          <meta key="robots" name="robots" content="noindex,nofollow" />
          <link rel="icon" href="/images/logo.ico" />
        </Head>
        <Page as="div" background="beige" minHeight="svh" safeArea="bottom">
          <InviteAppBar language={invite.language} href={continueHref} />
          <main className="flex-1 pt-[60px]">
            <PageContainer as="article" size="default" padding="default" className="pt-10 pb-30 md:pt-16 md:pb-48">
              <div className="mx-auto w-full max-w-[680px]">
                {/* A general mail keeps its sender line; a postings mail names the sender in the intro. */}
                {general ? <p className="text-[13px] text-neutral-primary/60">{copy.from(invite.senderName)}</p> : null}
                <Intro
                  copy={copy}
                  className={general ? "mt-6" : ""}
                  lines={[lead, general ? copy.generalNext : postings.length > 1 ? copy.manyNext : copy.oneNext]}
                />
                {/* The button first, under the intro (Shaun 12/9, kept 12/10: below the list it is out of sight on a phone). */}
                {general ? (
                  <Start className="mt-8" label={copy.cta} note={copy.free} href={continueHref} onClick={() => reportGtmInviteStep(invite.mailId, "list_cta")} />
                ) : (
                  <Start
                    className="mt-8"
                    label={postings.length > 1 ? copy.listCta : copy.apply}
                    note={postings.length > 1 ? copy.listNote : copy.applyNote}
                    href={continueHref}
                    onClick={() => reportGtmInviteStep(invite.mailId, "list_cta")}
                  />
                )}
                {general && postings.length ? <p className="mt-10 text-[13px] text-neutral-primary/60">{copy.postings}</p> : null}
                {postings.length ? (
                  <ul className={`${general ? "mt-3" : "mt-10"} space-y-3`}>
                    {postings.map((item, index) => {
                      const card = (
                        <>
                          <CompanyName name={item.companyName} logoUrl={item.logoUrl} />
                          <p className="mt-2 text-[17px] leading-[1.5] text-neutral-primary wrap-break-word">{item.title}</p>
                          {item.location ? (
                            <p className="mt-2 inline-flex items-center gap-2 text-[13px] text-neutral-primary/70">
                              <MapPin className="h-3.5 w-3.5 shrink-0" />
                              {item.location}
                            </p>
                          ) : null}
                          {item.summary || item.why ? (
                            <p className="mt-3 break-keep text-[14px] leading-6 text-neutral-primary/80">{item.summary || item.why}</p>
                          ) : null}
                        </>
                      );
                      return (
                        <li key={`${item.companyName}|${item.title}`}>
                          {/* With more than one posting, the whole card opens it in Harper, where its own 지원하기 is (12/9, 12/10). */}
                          {postings.length > 1 ? (
                            <Link
                              href={itemLink(invite, index + 1, signupQuery)}
                              className="block rounded-lg border border-beige900/10 bg-bg-floating/35 p-5 transition-colors hover:bg-bg-floating/60 md:p-6"
                            >
                              {card}
                              <span className="mt-3 inline-flex items-center text-[13px] text-neutral-primary/70 underline">
                                {copy.more}
                                <ChevronRight className="ml-0.5 h-3.5 w-3.5" />
                              </span>
                            </Link>
                          ) : (
                            <div className="rounded-lg border border-beige900/10 bg-bg-floating/35 p-5 md:p-6">
                              {card}
                              {webLink(item.url) ? (
                                <a
                                  href={webLink(item.url) ?? undefined}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => reportGtmInviteStep(invite.mailId, "original_click", { item: index + 1 })}
                                  className="mt-3 inline-flex items-center text-[13px] text-neutral-primary/70 underline"
                                >
                                  {copy.original}
                                  <ExternalLink className="ml-1 h-3.5 w-3.5" />
                                </a>
                              ) : null}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                {general ? (
                  <>
                    <p className="mt-8 text-[13px] text-neutral-primary/60">{copy.events}</p>
                    <EventList events={events} copy={copy} language={invite.language} />
                  </>
                ) : null}
              </div>
            </PageContainer>
          </main>
          {/* Its start link keeps the mail too; the page's language is the mail's, so no language switch. */}
          <CareerLandingFooter careerStartHref={continueHref} locale={invite.language} showLocaleSwitcher={false} />
        </Page>
      </>
    );
  }

  return (
    <>
      <Head>
        <title>{LANDING_META[invite.language].title}</title>
        <meta key="robots" name="robots" content="noindex,nofollow" />
        <link rel="icon" href="/images/logo.ico" />
      </Head>
      <Page as="div" background="beige" minHeight="svh" safeArea="bottom">
        <InviteAppBar language={invite.language} href={continueHref} />
        <main className="flex-1 pt-[60px]">
          <PageContainer as="article" size="default" padding="default" className="pt-10 pb-30 md:pt-16 md:pb-48">
            <div className="mx-auto w-full max-w-[680px]">
              <Intro copy={copy} lines={[copy.one(invite.senderName), copy.oneNext]} />
              {posting.companyName ? <CompanyName className="mt-10" name={posting.companyName} logoUrl={invite.postingLogoUrl} /> : null}
              <h2 className={`${posting.companyName ? "mt-2" : "mt-10"} text-[20px] font-normal leading-[1.45] text-neutral-primary wrap-break-word md:text-[24px] md:font-medium`}>
                {posting.title}
              </h2>
              {posting.location ? (
                <p className="mt-4 inline-flex items-center gap-2 text-[13px] text-neutral-primary md:text-[15px]">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  {posting.location}
                </p>
              ) : null}
              {posting.url ? (
                <a href={posting.url} target="_blank" rel="noopener noreferrer" onClick={() => reportGtmInviteStep(invite.mailId, "original_click")} className="mt-3 flex w-fit items-center text-[13px] text-neutral-primary/70 underline">
                  {copy.original}
                  <ExternalLink className="ml-1 h-3.5 w-3.5" />
                </a>
              ) : null}
              <Start label={copy.apply} note={copy.applyNote} href={continueHref} onClick={() => reportGtmInviteStep(invite.mailId, "cta")} />
              {/* One button, at the top (Shaun 11/23: a second one under the box read as a different step). */}
              <div className="mt-12 rounded-lg border border-bg-floating/0 bg-bg-floating/0 p-0 md:border-beige900/10 md:bg-bg-floating/35 md:p-8">
                <OfficialJobMarkdown content={posting.description} />
              </div>
            </div>
          </PageContainer>
        </main>
        {/* Its start link keeps the mail too; the page's language is the mail's, so no language switch. */}
        <CareerLandingFooter careerStartHref={continueHref} locale={invite.language} showLocaleSwitcher={false} />
      </Page>
    </>
  );
}

export const getServerSideProps: GetServerSideProps<Props> = async (context) => {
  const mailId = typeof context.params?.mailId === "string" ? context.params.mailId : "";
  const signupNext = parseSignupNext(context.query);
  const signupQuery = signupNextQuery(signupNext);
  const { readGtmInvitePage } = await import("@/lib/gtmPlays/invitePage.server");
  // An Ashley link that names the posting they picked opens it (Shaun 12/10); ?item=0 asks for the list.
  const item = inviteItemOf(context.query.item);
  const listAsked = context.query.item === "0";
  const invite = await readGtmInvitePage(mailId, { item, posting: item || listAsked ? null : signupNext.posting }).catch((error: unknown) => {
    console.error("[jobs/invite] could not read the mail", error);
    return null;
  });
  // A mail without a stored posting or events to come (a coaching mail, an old link) still works: straight to Harper
  // with the mail kept. No page here counts the click, so the sign-in page does (GTM_OPEN_PARAM).
  if (!invite) {
    const id = /^[0-9a-f-]{36}$/i.test(mailId) ? mailId : "";
    return {
      redirect: { destination: id ? `/career?gtm=${id}&${GTM_OPEN_PARAM}=1${signupQuery ? `&${signupQuery}` : ""}` : "/career", permanent: false },
    };
  }
  context.res.setHeader("Cache-Control", "private, no-store");
  return { props: { invite, signupQuery } };
};
