"use client";

import { useState } from "react";
import { ArrowLeft01 } from "@/components/animate-ui/icons/hugeicons/arrow-left-01";
import { CalendarClock } from "@/components/animate-ui/icons/hugeicons/calendar-clock";
import { Copy01 } from "@/components/animate-ui/icons/hugeicons/copy-01";
import { Mail01 } from "@/components/animate-ui/icons/hugeicons/mail-01";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { BareButton } from "@/components/ui/button";
import { useConnectionAction } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { ScreenEvent, ScreenPerson, ScreenRequest } from "@/lib/connections/screens";
import { cn, formatRelativeTime } from "@/lib/utils";
import { DotsButton, DotsSegment } from "../dots/CareerDotsControls";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";
import { DotsIcon } from "../dots/DotsIcon";
import { dotsButton } from "../dots/dotsStyles";
import { dotsText } from "../dots/DotsText";
import { PROGRESS_TONE } from "../dots/opportunities/DotsFeed";
import { standingLive, useRequestWords } from "./ConnectionRequests";
import { CONN_MODAL_BODY, ConnAvatar, ConnBlock, ConnButton, ConnCard, ConnNote, ConnTag, ConnText } from "./parts";
import { PERSON_TONE, STANDING_TONE, requestStanding, requestStep, waitingPeople, waitedDays } from "./requestStatus";

/**
 * One request on its own page, for the side that made it: where it stands and what changes that, the people who said
 * yes (each opens as a profile), the text others read, and what happened so far. `canAct` is off for a room's viewer,
 * who reads all of it and has no button.
 */

const failed = (t: ReturnType<typeof useCareerT>) => t("career.connections.failed", "처리하지 못했어요. 잠시 뒤 다시 해 주세요.");

function useDay() {
  const { locale } = useMessages();
  const format = new Intl.DateTimeFormat(locale === "en" ? "en" : "ko", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (at: string) => format.format(new Date(at));
}

/** How far the request has come: the text, looking, a yes, a connection. */
function Track({ request }: { request: ScreenRequest }) {
  const t = useCareerT();
  const standing = requestStanding(request);
  const step = requestStep(request);
  const count = (value: number) => t("career.connections.count_people", "{count}명", { values: { count: value } });
  const { locale } = useMessages();
  const waited = waitedDays(request);
  const next = request.nextLookAt && !request.closed && !waitingPeople(request).length
    ? new Intl.DateTimeFormat(locale === "en" ? "en" : "ko", { month: "short", day: "numeric" }).format(new Date(request.nextLookAt)) : "";
  const steps = [
    {
      label: t("career.connections.track.text", "글 준비"),
      fact: !request.share ? t("career.connections.track.text_writing", "Harper가 쓰는 중") : "",
    },
    {
      label: t("career.connections.track.looking", "사람 찾기"),
      fact: [
        request.asked !== null ? t("career.connections.track.asked", "{count}명에게 물음", { values: { count: request.asked } })
          // Nobody asked yet is said as it is: with only a "next look" date here, a person whose request had reached
          // nobody took it that people were being asked (a world run, 2026-12-23). A hire's people are written to
          // from the desk, which this count does not see.
          : request.started && !request.reached && !request.hiring && !request.closed ? t("career.connections.track.asked_none", "아직 물어본 사람 없음")
          : request.reach === "open" && request.started ? t("career.connections.track.open", "모두에게 공개") : "",
        // When Harper comes back to it by itself: said only while nobody waits on this side.
        next && !waited ? t("career.connections.track.next_look", "다음 확인 {date}", { values: { date: next } }) : "",
      ].filter(Boolean).join(" · "),
    },
    {
      label: t("career.connections.track.yes", "좋다는 답"),
      fact: [
        request.people.length ? count(request.people.length) : "",
        waited ? t("career.connections.track.waited", "{days}일째 기다림", { values: { days: waited } }) : "",
      ].filter(Boolean).join(" · "),
    },
    { label: t("career.connections.track.connected", "이어짐"), fact: request.connected ? count(request.connected) : "" },
  ];
  const tone = request.connected && step === 3 ? "positive" : STANDING_TONE[standing];
  return (
    <ol
      aria-label={t("career.connections.track.label", "진행 단계")}
      className={cn("m-0 grid list-none grid-cols-4 p-0", tone === "plain" ? "[--tone:var(--career-dots-secondary)]" : PROGRESS_TONE[tone], request.closed && "opacity-60")}
    >
      {steps.map((item, index) => {
        const now = index === step;
        const ahead = index > step;
        return (
          <li key={item.label} className="min-w-0 pr-3" aria-current={now ? "step" : undefined}>
            <div className="flex items-center">
              <span className={cn("size-2.5 flex-none rounded-full", ahead ? "bg-dots-border-heavy" : now ? "bg-(--tone)" : "bg-dots-ink", now && step < 3 && standingLive(standing) && "animate-dots-live motion-reduce:animate-none")} />
              {index < steps.length - 1 ? <span className={cn("ml-1.5 h-px flex-1", index < step ? "bg-dots-ink" : "bg-dots-border")} /> : null}
            </div>
            <p className={dotsText("label", cn("mt-2 truncate", ahead && "text-dots-tertiary"))}>{item.label}</p>
            <p className={dotsText("meta", "truncate")}>{item.fact || " "}</p>
          </li>
        );
      })}
    </ol>
  );
}

function useDecide(request: ScreenRequest) {
  const action = useConnectionAction();
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const decide = (person: ScreenPerson, decision: "meet" | "pass", done?: () => void) => {
    setFailedFor(null);
    action.mutate({ action: "decide", request: request.path, person: person.ref, decision }, { onSuccess: done, onError: () => setFailedFor(person.ref) });
  };
  return { decide, pending: action.isPending, failedFor };
}

/** The tags that say who a person is to this request. */
function PersonTags({ person }: { person: ScreenPerson }) {
  const t = useCareerT();
  const words = useRequestWords();
  return (
    <>
      <ConnTag tone={PERSON_TONE[person.stage]}>{words.person(person.stage)}</ConnTag>
      {person.origin === "raised" ? <ConnTag dot={false}>{t("career.connections.person.raised", "직접 손든 분")}</ConnTag> : null}
      {person.guest ? <ConnTag dot={false}>{t("career.connections.person.guest", "회원이 아닌 분")}</ConnTag> : null}
      {person.introduced ? <ConnTag dot={false}>{t("career.connections.person.introduced_tag", "소개 메일 보냄")}</ConnTag> : null}
    </>
  );
}

/** The meeting that stands between the two: when it is, and the way into its room until it is over. */
function Meeting({ meeting }: { meeting: NonNullable<ScreenPerson["meeting"]> }) {
  const t = useCareerT();
  const { locale } = useMessages();
  const language = locale === "en" ? "en" : "ko";
  const [start, end] = [new Date(meeting.start), new Date(meeting.end)];
  const { over } = meeting;
  const when = `${new Intl.DateTimeFormat(language, { month: "short", day: "numeric", weekday: "short", hour: "numeric", minute: "2-digit" }).format(start)} – ${new Intl.DateTimeFormat(language, { hour: "numeric", minute: "2-digit" }).format(end)}`;
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-dots-item px-3.5 py-2.5", over ? "bg-dots-wash" : cn(PROGRESS_TONE.working, "bg-(--tone)/8"))}>
      <DotsIcon icon={CalendarClock} variant="inline" tone={over ? "muted" : undefined} />
      <div className="min-w-0 flex-1 basis-40">
        <p className={dotsText("label")}>{over ? t("career.connections.meeting.over", "미팅을 마쳤어요") : t("career.connections.meeting.set", "미팅이 잡혔어요")}</p>
        <p className={dotsText("meta")}>{when}</p>
      </div>
      {over || !meeting.link ? null : (
        <a href={meeting.link} target="_blank" rel="noreferrer" className={dotsButton({ variant: "white", size: "sm" })}>
          {t("career.connections.meeting.join", "Meet 열기")}
        </a>
      )}
    </div>
  );
}

function Contact({ email }: { email: string }) {
  const t = useCareerT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
      <a href={`mailto:${email}`} className={dotsText("body-line", "min-w-0 wrap-anywhere underline decoration-dots-border underline-offset-4")}>{email}</a>
      <ConnButton
        tone="quiet"
        onClick={() => void navigator.clipboard.writeText(email).then(() => setCopied(true), () => undefined)}
      >
        <DotsIcon icon={Copy01} variant="inline" />
        {copied ? t("career.connections.copied", "복사했어요") : t("career.connections.copy", "복사")}
      </ConnButton>
    </div>
  );
}

function PersonCard({ request, person, canAct, onOpen }: { request: ScreenRequest; person: ScreenPerson; canAct: boolean; onOpen: () => void }) {
  const t = useCareerT();
  const { locale } = useMessages();
  const { decide, pending, failedFor } = useDecide(request);
  const said = person.notes.filter(note => !note.mine).at(-1)?.text;
  const waiting = person.stage === "waiting_for_requester" && !request.closed;
  const name = person.name ?? person.ref;
  return (
    <li>
      <ConnCard className={cn("p-4", (person.stage === "passed" || person.stage === "closed_after_yes") && "opacity-70")}>
        <div className="flex items-start gap-3">
          <ConnAvatar name={name} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <BareButton type="button" className={dotsText("item", "min-w-0 truncate text-left underline-offset-3 hover:underline")} onClick={onOpen}>{name}</BareButton>
              <PersonTags person={person} />
              <span className={dotsText("caption", "ml-auto text-dots-xs whitespace-nowrap")}>{formatRelativeTime(person.at, locale === "en" ? "en" : "ko")}</span>
            </div>
            <p className={dotsText("description", "mt-0.5 break-keep")}>{[person.headline, person.location].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        {/* Under the name on a wide screen; the card's whole width on a phone, where three buttons need it. */}
        <div className="min-w-0 sm:pl-12">
          {said ? <blockquote className={dotsText("body-line", "mx-0 mt-2.5 mb-0 border-l-2 border-dots-border pl-3 whitespace-pre-wrap wrap-anywhere")}>{said}</blockquote> : null}
          {person.contact ? <div className="mt-2.5"><Contact email={person.contact} /></div> : null}
          {person.meeting ? <div className="mt-2.5"><Meeting meeting={person.meeting} /></div> : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {waiting && canAct ? (
              <>
                <ConnButton tone="primary" pending={pending} onClick={() => decide(person, "meet")}>{t("career.connections.person.meet", "만나 볼게요")}</ConnButton>
                <ConnButton pending={pending} onClick={() => decide(person, "pass")}>{t("career.connections.person.pass", "이번엔 괜찮아요")}</ConnButton>
              </>
            ) : null}
            <ConnButton tone={waiting && canAct ? "quiet" : "default"} onClick={onOpen}>{t("career.connections.person.profile", "프로필 보기")}</ConnButton>
          </div>
          {failedFor === person.ref ? <ConnNote className="text-critical">{failed(t)}</ConnNote> : null}
        </div>
      </ConnCard>
    </li>
  );
}

function ProfilePart({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <h3 className={dotsText("overline", "mb-1.5")}>{title}</h3>
      {children}
    </section>
  );
}

/** Everything this side may know of a person who said yes, and the answer to them. */
function PersonProfile({ request, person, canAct, onClose }: { request: ScreenRequest; person: ScreenPerson | null; canAct: boolean; onClose: () => void }) {
  const t = useCareerT();
  const day = useDay();
  const { decide, pending, failedFor } = useDecide(request);
  if (!person) return null;
  const name = person.name ?? person.ref;
  const waiting = person.stage === "waiting_for_requester" && !request.closed && canAct;
  // A card's line ends with its years in brackets ("Role at Company (2020-09–2025-07)"); they sit at the right.
  const lines = (items: string[]) => (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {items.map((item, index) => {
        const [, what = item, when = ""] = /^(.*?)\s*\(([^()]*\d{4}[^()]*)\)$/.exec(item) ?? [];
        return (
          <li key={index} className="flex items-baseline justify-between gap-4">
            <span className={dotsText("body-line", "min-w-0 break-keep wrap-anywhere")}>{what}</span>
            {when ? <span className={dotsText("meta", "shrink-0 tabular-nums")}>{when.replace(/(\d{4})-(\d{2})/g, "$1.$2")}</span> : null}
          </li>
        );
      })}
    </ul>
  );
  return (
    <TalentCareerModal
      open
      onClose={onClose}
      mobileBottomSheet
      ariaLabel={name}
      panelClassName="sm:max-w-[560px]"
      bodyClassName="px-5 pt-6 pb-2 sm:px-6"
      footer={waiting ? (
        <div className="flex w-full flex-col gap-2">
          <div className="flex justify-end gap-2">
            <DotsButton disabled={pending} onClick={() => decide(person, "pass", onClose)}>{t("career.connections.person.pass", "이번엔 괜찮아요")}</DotsButton>
            <DotsButton variant="primary" disabled={pending} onClick={() => decide(person, "meet", onClose)}>{t("career.connections.person.meet", "만나 볼게요")}</DotsButton>
          </div>
          <p className={dotsText("description", "text-right")}>{t("career.connections.person.meet_note", "만나 보겠다고 하면 서로의 이름과 연락처가 전달돼요.")}</p>
          {failedFor === person.ref ? <p className={dotsText("description", "text-right text-critical")}>{failed(t)}</p> : null}
        </div>
      ) : person.contact ? (
        <div className="flex w-full justify-end">
          <a href={`mailto:${person.contact}`} className={dotsButton({ variant: "primary" })}>
            <DotsIcon icon={Mail01} variant="inline" />{t("career.connections.person.mail", "메일 보내기")}
          </a>
        </div>
      ) : undefined}
    >
      <div className="flex min-w-0 flex-col gap-6 text-dots-ink">
        <header className="flex items-start gap-4 pr-9">
          <ConnAvatar name={name} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className={dotsText("section", "wrap-anywhere")}>{name}</h2>
            <p className={dotsText("description", "mt-0.5 break-keep")}>{[person.headline, person.location].filter(Boolean).join(" · ")}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5"><PersonTags person={person} /></div>
          </div>
        </header>
        {person.meeting ? <Meeting meeting={person.meeting} /> : null}
        {person.contact ? <ProfilePart title={t("career.connections.profile.contact", "연락처")}><Contact email={person.contact} /></ProfilePart> : null}
        {person.notes.length ? (
          <ProfilePart title={t("career.connections.profile.notes", "주고받은 말")}>
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {person.notes.map(note => (
                <li key={note.at} className="min-w-0">
                  <p className={dotsText("meta")}>{note.mine ? t("career.connections.profile.note_mine", "내 쪽") : name} · {day(note.at)}</p>
                  <p className={dotsText("body-line", "mt-0.5 whitespace-pre-wrap wrap-anywhere")}>{note.text}</p>
                </li>
              ))}
            </ul>
          </ProfilePart>
        ) : null}
        {person.why ? <ProfilePart title={t("career.connections.profile.why", "Harper가 이분께 말한 이유")}><p className={dotsText("body-line", "whitespace-pre-wrap wrap-anywhere")}>{person.why}</p></ProfilePart> : null}
        {person.link ? (
          <ProfilePart title={t("career.connections.profile.link", "공개 프로필")}>
            <a href={person.link} target="_blank" rel="noreferrer" className={dotsText("body-line", "wrap-anywhere underline underline-offset-2")}>{person.link.replace(/^https?:\/\//, "")}</a>
          </ProfilePart>
        ) : null}
        {person.bio ? <ProfilePart title={t("career.connections.profile.bio", "소개")}><p className={dotsText("body-line", "whitespace-pre-wrap wrap-anywhere")}>{person.bio}</p></ProfilePart> : null}
        {person.experience.length ? <ProfilePart title={t("career.connections.profile.experience", "경력")}>{lines(person.experience)}</ProfilePart> : null}
        {person.education.length ? <ProfilePart title={t("career.connections.profile.education", "학력")}>{lines(person.education)}</ProfilePart> : null}
      </div>
    </TalentCareerModal>
  );
}

function Log({ events }: { events: ScreenEvent[] }) {
  const t = useCareerT();
  const day = useDay();
  const who = (name: string | null) => name ?? t("career.connections.log.someone", "한 분");
  const line = (event: ScreenEvent) => {
    const values = { name: who(event.who) };
    switch (event.kind) {
      case "made": return t("career.connections.log.made", "요청을 만들었어요");
      case "said_yes": return t("career.connections.log.said_yes", "{name} 님이 좋다고 했어요", { values });
      case "raised": return t("career.connections.log.raised", "{name} 님이 직접 손들었어요", { values });
      case "met": return t("career.connections.log.met", "{name} 님을 만나 보기로 했어요", { values });
      case "passed": return t("career.connections.log.passed", "{name} 님은 이번에 넘겼어요", { values });
      case "introduced": return t("career.connections.log.introduced", "{name} 님과 소개 메일로 이어졌어요", { values });
      case "meeting_set": return event.start
        ? t("career.connections.log.meeting_set", "{name} 님과 {when}에 만나기로 했어요", { values: { ...values, when: day(event.start) } })
        : t("career.connections.log.meeting_set_plain", "{name} 님과 만날 시간을 잡았어요", { values });
      case "meeting_cancelled": return t("career.connections.log.meeting_cancelled", "{name} 님과의 미팅을 취소했어요", { values });
      case "closed": return t("career.connections.log.closed", "요청을 닫았어요");
    }
  };
  return (
    <ol className="m-0 flex list-none flex-col p-0">
      {[...events].reverse().map((event, index, all) => (
        <li key={`${event.at}:${event.kind}:${index}`} className="flex min-w-0 gap-3">
          <span className="flex w-2.5 flex-none flex-col items-center">
            <span className={cn("mt-[7px] size-1.5 flex-none rounded-full", index ? "bg-dots-border-heavy" : "bg-dots-ink")} />
            {index < all.length - 1 ? <span className="w-px flex-1 bg-dots-border" /> : null}
          </span>
          <p className={dotsText("note", "min-w-0 flex-1 pb-3 break-keep")}>
            {line(event)}
            <span className={dotsText("caption", "ml-2 text-dots-xs whitespace-nowrap")}>{day(event.at)}</span>
          </p>
        </li>
      ))}
    </ol>
  );
}

type Confirming = "open" | "closed" | null;

export function ConnectionRequestDetail({ request, canAct = true, listLabel, onBack }: {
  request: ScreenRequest;
  canAct?: boolean;
  /** The name of the list this page was opened from, and the way back to it. */
  listLabel: string;
  onBack: () => void;
}) {
  const t = useCareerT();
  const day = useDay();
  const words = useRequestWords();
  const action = useConnectionAction();
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [profile, setProfile] = useState<string | null>(null);
  const standing = requestStanding(request);
  const waiting = waitingPeople(request);
  const set = (state: "asking" | "open" | "closed") => {
    setConfirming(null);
    action.mutate({ action: "set_request", request: request.path, state });
  };
  const groups: Array<{ title: string; people: ScreenPerson[]; note?: string }> = [
    {
      title: t("career.connections.people.waiting", "답을 기다리는 분"),
      people: waiting,
      note: canAct && !request.closed ? t("career.connections.person.meet_note", "만나 보겠다고 하면 서로의 이름과 연락처가 전달돼요.") : undefined,
    },
    { title: t("career.connections.people.connected", "이어진 분"), people: request.people.filter(person => person.stage === "connected") },
    { title: t("career.connections.people.passed", "넘긴 분"), people: request.people.filter(person => person.stage === "passed") },
    { title: t("career.connections.people.closed", "닫을 때 기다리던 분"), people: request.people.filter(person => person.stage === "closed_after_yes") },
  ].filter(group => group.people.length);
  // Harper's note of what was asked, unless it only repeats the title above or the text below.
  const [first = "", ...rest] = (request.about?.trim() ?? "").split("\n");
  const noted = (first.replace(/^#+\s*/, "").trim() === request.title.trim() ? rest.join("\n") : [first, ...rest].join("\n")).trim();
  const about = noted && noted !== request.share?.trim() ? noted : null;
  // The text comes first while Harper's offer waits for this side's go; afterwards the people do.
  const textFirst = standing === "offer";
  const text = request.share ? (
    <ConnBlock
      title={t("career.connections.request.show_share", "받는 분이 읽는 글")}
      aside={canAct && !request.closed ? (
        <DotsSegment
          label={t("career.connections.request.reach", "누구에게 보일지")}
          value={request.started ? request.reach : null}
          onChange={value => (value === "open" ? setConfirming("open") : set("asking"))}
          items={[
            { value: "asked", label: t("career.connections.request.reach_asked", "고른 분에게만") },
            { value: "open", label: t("career.connections.request.reach_open", "모두에게 공개") },
          ]}
        />
      ) : undefined}
    >
      <ConnCard className={cn("p-5", standing === "offer" && cn(PROGRESS_TONE.attention, "border-(--tone)/40 bg-(--tone)/5"))}>
        <div className="[&>*:first-child]:mt-0"><ConnText>{request.share}</ConnText></div>
        {standing === "offer" && canAct ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <ConnButton tone="primary" pending={action.isPending} onClick={() => set(request.reach === "open" ? "open" : "asking")}>
              {t("career.connections.request.start", "찾기 시작")}
            </ConnButton>
            <p className={dotsText("description")}>{t("career.connections.request.start_note", "Harper가 맞는 분을 찾아 이 글을 보여 드리고 관심 있는지 여쭤봐요.")}</p>
          </div>
        ) : null}
      </ConnCard>
    </ConnBlock>
  ) : null;
  const people = (
    <div className="flex min-w-0 flex-col gap-6">
      {groups.length ? groups.map(group => (
        <ConnBlock key={group.title} title={group.title} count={group.people.length}>
          {group.note ? <p className={dotsText("description", "-mt-1.5 mb-2.5 break-keep")}>{group.note}</p> : null}
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {group.people.map(person => <PersonCard key={person.ref} request={request} person={person} canAct={canAct} onOpen={() => setProfile(person.ref)} />)}
          </ul>
        </ConnBlock>
      )) : (
        <ConnBlock title={t("career.connections.people.title", "좋다고 답한 분")} count={0}>
          <ConnCard className="px-5 py-6"><p className={dotsText("description")}>{t("career.connections.request.none_yes", "아직 좋다는 분이 없어요")}</p></ConnCard>
        </ConnBlock>
      )}
    </div>
  );
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <CareerPageBack label={listLabel} onBack={onBack} toParent>
        <div>
          <ConnButton tone="quiet" className="-ml-2.5" onClick={onBack}><DotsIcon icon={ArrowLeft01} variant="inline" />{listLabel}</ConnButton>
        </div>
      </CareerPageBack>
      <header className="min-w-0">
        <div className="flex items-start justify-between gap-x-4">
          <h1 className={dotsText("heading", "min-w-0 flex-1 break-keep wrap-anywhere")}>{request.title}</h1>
          {canAct ? request.closed ? (
            <DotsButton variant="primary" disabled={action.isPending} onClick={() => set("asking")}>{t("career.connections.request.reopen", "다시 열기")}</DotsButton>
          ) : (
            <DotsButton disabled={action.isPending} onClick={() => (waiting.length ? setConfirming("closed") : set("closed"))}>{t("career.connections.request.close_confirm", "요청 닫기")}</DotsButton>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <ConnTag tone={STANDING_TONE[standing]} live={standingLive(standing)}>{words.standing(standing)}</ConnTag>
          {request.connected ? <ConnTag tone="positive">{t("career.connections.request.connected_tag", "이어짐 {count}명", { values: { count: request.connected } })}</ConnTag> : null}
          {request.hiring ? <ConnTag dot={false}>{t("career.connections.request.hiring", "정규직 채용 · {company}", { values: { company: request.hiring } })}</ConnTag> : null}
          <span className={dotsText("meta")}>
            {[request.madeBy, t("career.connections.request.made_on", "{day}에 만듦", { values: { day: day(request.madeAt) } })].filter(Boolean).join(" · ")}
          </span>
        </div>
        {action.isError ? <ConnNote className="text-critical">{failed(t)}</ConnNote> : null}
      </header>
      <Track request={request} />
      {textFirst ? text : null}
      {people}
      {textFirst ? null : text}
      {about ? (
        <ConnBlock title={t("career.connections.request.about", "요청 내용")}>
          <ConnCard className="p-5"><div className="[&>*:first-child]:mt-0"><ConnText>{about}</ConnText></div></ConnCard>
        </ConnBlock>
      ) : null}
      {request.found ? (
        <ConnBlock title={[t("career.connections.request.found", "Harper가 더 찾은 것"), request.foundAt ? day(request.foundAt) : ""].filter(Boolean).join(" · ")}>
          <ConnCard className="p-5"><div className="[&>*:first-child]:mt-0"><ConnText>{request.found}</ConnText></div></ConnCard>
        </ConnBlock>
      ) : null}
      <ConnBlock title={t("career.connections.request.log", "기록")}><Log events={request.events} /></ConnBlock>

      <PersonProfile request={request} person={request.people.find(person => person.ref === profile) ?? null} canAct={canAct} onClose={() => setProfile(null)} />
      <TalentCareerModal
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title={confirming === "open" ? t("career.connections.request.open_title", "모두에게 공개할까요?") : t("career.connections.request.close_title", "요청을 닫을까요?")}
        panelClassName="sm:max-w-[440px]"
        bodyClassName={CONN_MODAL_BODY}
        footer={
          <div className="flex w-full justify-end gap-2">
            <DotsButton onClick={() => setConfirming(null)}>{t("career.connections.cancel", "취소")}</DotsButton>
            <DotsButton variant="primary" onClick={() => confirming && set(confirming)}>
              {confirming === "open" ? t("career.connections.request.open_confirm", "모두에게 열기") : t("career.connections.request.close_confirm", "요청 닫기")}
            </DotsButton>
          </div>
        }
      >
        <p className={dotsText("body", "break-keep")}>
          {confirming === "open"
            ? t("career.connections.request.open_note", "Harper를 쓰는 누구나 이 글을 보고 관심 있다고 할 수 있어요.")
            : t("career.connections.request.close_waiting_note", "좋다고 답하고 기다리는 {count}명에게 요청이 닫혔다고 알려요.", { values: { count: waiting.length } })}
        </p>
      </TalentCareerModal>
    </div>
  );
}
