"use client";

import { useRouter } from "next/router";
import { useState, type ReactNode } from "react";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { ScreenPerson, ScreenRequest } from "@/lib/connections/screens";
import { cn, formatRelativeTime } from "@/lib/utils";
import { getRequestHref } from "../CareerWorkspaceNav";
import { BareButton } from "@/components/ui/button";
import { dotsText } from "../dots/DotsText";
import { PROGRESS_TONE } from "../dots/opportunities/DotsFeed";
import { ConnAvatars, ConnButton, ConnCard, ConnTag, ConnTiles } from "./parts";
import { STANDING_TONE, requestGroup, requestName, requestStanding, requestStep, waitingPeople, type RequestGroup, type RequestStanding, waitedDays } from "./requestStatus";

/**
 * Requests as the asking side sees them, a person's own or a room's, as a list: how many wait for this side, each
 * request's state as a tag, and who said yes. A request opens on its own page (ConnectionRequestDetail). A person is
 * shown only once they said yes; before that the asking side knows nothing that identifies them (views.ts).
 */

/** The words a request's and a person's state are said in. */
export function useRequestWords() {
  const t = useCareerT();
  const standing = (value: RequestStanding) => ({
    decide: t("career.connections.standing.decide", "답할 차례"),
    offer: t("career.connections.standing.offer", "Harper 제안"),
    drafting: t("career.connections.standing.drafting", "준비 중"),
    looking: t("career.connections.standing.looking", "찾는 중"),
    open: t("career.connections.standing.open", "공개 모집 중"),
    closed: t("career.connections.standing.closed", "닫음"),
  })[value];
  const person = (stage: ScreenPerson["stage"]) => stage === "connected" ? t("career.connections.person.connected_tag", "이어짐")
    : stage === "waiting_for_requester" ? t("career.connections.person.waiting_tag", "답 기다리는 중")
      : stage === "passed" ? t("career.connections.person.passed_tag", "넘김")
        : t("career.connections.person.closed_tag", "요청 닫힘");
  const group = (value: RequestGroup) => ({
    mine: t("career.connections.group.mine", "내 차례"),
    going: t("career.connections.group.going", "진행 중"),
    closed: t("career.connections.group.closed", "닫음"),
  })[value];
  return { standing, person, group };
}

/** Whether Harper is at work on it now: the tag's dot breathes. */
export const standingLive = (standing: RequestStanding) => standing === "looking" || standing === "open";

/** How far a request has come, as four short bars: the text, looking, a yes, a connection (ConnectionRequestDetail's steps). */
function Meter({ step, done, closed }: { step: number; done: boolean; closed: boolean }) {
  return (
    <span aria-hidden className={cn("flex flex-none items-center gap-[3px]", closed && "opacity-40")}>
      {[0, 1, 2, 3].map(index => (
        <span key={index} className={cn("h-1 w-3.5 rounded-full", index > step ? "bg-dots-border-heavy" : done ? "bg-dots-positive" : "bg-dots-ink")} />
      ))}
    </span>
  );
}

function RequestRow({ request, room }: { request: ScreenRequest; room?: string }) {
  const t = useCareerT();
  const { locale } = useMessages();
  const router = useRouter();
  const words = useRequestWords();
  const standing = requestStanding(request);
  const waiting = waitingPeople(request);
  const waited = waitedDays(request);
  const mine = requestGroup(standing) === "mine";
  const open = () => void router.push(getRequestHref(requestName(request.path), room), undefined, { shallow: true, scroll: false });
  // The people shown beside the state: those waiting for an answer first, then those connected.
  const faces = [...waiting, ...request.people.filter(person => person.stage === "connected")].map(person => person.name);
  const facts = [
    request.asked !== null && !waiting.length && !request.connected && standing !== "closed"
      ? t("career.connections.request.asked", "{count}명에게 물었어요", { values: { count: request.asked } })
      : request.started && !request.reached && !request.hiring && standing !== "closed"
        ? t("career.connections.request.asked_none", "아직 물어본 사람이 없어요") : "",
    request.madeBy ?? "",
  ].filter(Boolean);
  return (
    <li className="flex min-w-0">
      <ConnCard
        className={cn(
          "relative min-w-0 flex-1 p-4 !transition-colors !duration-(--career-dots-fast) !ease-dots hover:border-dots-border-heavy",
          mine && cn(PROGRESS_TONE.attention, "border-(--tone)/45 hover:border-(--tone)/70"),
          standing === "closed" && "bg-transparent"
        )}
      >
        {/* The time and the meter sit beside the name and the tags; on a phone beside the name only, so the tags get the whole width. */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4">
          <BareButton
            type="button"
            className={dotsText("item", cn("col-start-1 row-start-1 line-clamp-2 text-left break-keep wrap-anywhere after:absolute after:inset-0 after:content-['']", standing === "closed" && "text-dots-secondary"))}
            onClick={open}
          >
            {request.title}
          </BareButton>
          <div className="col-span-2 row-start-2 mt-2.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 sm:col-span-1">
            <ConnTag tone={STANDING_TONE[standing]} live={standingLive(standing)}>{words.standing(standing)}</ConnTag>
            {waiting.length ? (
              <ConnTag tone="attention" dot={false}>
                {waited
                  ? t("career.connections.request.waiting_days", "{count}명이 {days}일째 기다려요", { values: { count: waiting.length, days: waited } })
                  : t("career.connections.request.waiting", "{count}명이 좋다고 했어요", { values: { count: waiting.length } })}
              </ConnTag>
            ) : null}
            {request.connected ? (
              <ConnTag tone="positive">{t("career.connections.request.connected_tag", "이어짐 {count}명", { values: { count: request.connected } })}</ConnTag>
            ) : null}
            <ConnAvatars names={faces} />
            {facts.length ? <span className={dotsText("meta")}>{facts.join(" · ")}</span> : null}
          </div>
          <div className="col-start-2 row-start-1 flex flex-none flex-col items-end gap-2.5 pt-0.5 sm:row-span-2">
            <span className={dotsText("caption", "text-dots-xs whitespace-nowrap")}>{formatRelativeTime(request.movedAt, locale === "en" ? "en" : "ko")}</span>
            <Meter step={requestStep(request)} done={request.connected > 0} closed={standing === "closed"} />
          </div>
        </div>
        {mine ? (
          <div className="relative z-1 mt-3.5">
            <ConnButton tone="primary" onClick={open}>
              {standing === "decide"
                ? t("career.connections.request.answer", "답하기")
                : t("career.connections.request.see_offer", "살펴보기")}
            </ConnButton>
          </div>
        ) : null}
      </ConnCard>
    </li>
  );
}

const GROUPS: readonly RequestGroup[] = ["mine", "going", "closed"];

export function ConnectionRequestList({ requests, empty, room }: {
  requests: ScreenRequest[];
  /** What stands in the list's place while there is no request. */
  empty: ReactNode;
  /** The room whose requests these are; a person's own without it. */
  room?: string;
}) {
  const t = useCareerT();
  const words = useRequestWords();
  const [filter, setFilter] = useState<RequestGroup | null>(null);
  if (!requests.length) return <>{empty}</>;
  const grouped = new Map<RequestGroup, ScreenRequest[]>(GROUPS.map(group => [group, []]));
  for (const request of requests) grouped.get(requestGroup(requestStanding(request)))!.push(request);
  const shown = GROUPS.filter(group => (filter ? group === filter : grouped.get(group)!.length));
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <ConnTiles
        label={t("career.connections.requests.filter", "상태별로 보기")}
        value={filter}
        onChange={setFilter}
        items={GROUPS.map(group => ({ value: group, label: words.group(group), count: grouped.get(group)!.length, tone: group === "mine" ? "attention" as const : undefined }))}
      />
      {shown.map(group => (
        <section key={group} className="min-w-0">
          <h2 className={dotsText("list-heading", "mb-2.5")}>{words.group(group)}</h2>
          {grouped.get(group)!.length ? (
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
              {grouped.get(group)!.map(request => <RequestRow key={request.path} request={request} room={room} />)}
            </ul>
          ) : (
            <p className={dotsText("description", "py-3")}>{t("career.connections.requests.none_here", "여기 해당하는 요청이 없어요.")}</p>
          )}
        </section>
      ))}
    </div>
  );
}
