"use client";

import { useState } from "react";
import { UserRound } from "@/components/animate-ui/icons/hugeicons/user-round";
import { useCareerConnections, useConnectionAction } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { ScreenAsk, ScreenOpen } from "@/lib/connections/screens";
import type { TurnDown } from "@/lib/connections/types";
import { formatRelativeTime } from "@/lib/utils";
import { DotsFact, DotsFacts, DotsFeedActions, DotsFeedItem } from "../dots/opportunities/DotsFeed";
import { DotsLogo } from "../dots/opportunities/DotsLogo";
import { ConnButton, ConnContact, ConnItem, ConnNote, ConnPage, ConnSection, ConnTag, ConnText } from "./parts";

/** Requests they said yes to. One closed before anyone decided stays with those who said yes, or who asked something and wait for an answer. */
const saidYes = (asks: ScreenAsk[]) =>
  asks.filter(ask => ["waiting_for_requester", "connected", "passed", "closed_after_yes"].includes(ask.stage) || (ask.stage === "closed" && ask.notes.length > 0));

function useAnswer() {
  const t = useCareerT();
  const action = useConnectionAction();
  const [failed, setFailed] = useState<string | null>(null);
  const answer = (name: string, value: "yes" | "no", reason?: TurnDown) => {
    setFailed(null);
    action.mutate({ action: "answer_ask", name, answer: value, reason }, { onError: () => setFailed(name) });
  };
  const failure = (name: string) => failed === name
    ? <ConnNote className="text-critical">{t("career.connections.failed", "처리하지 못했어요. 잠시 뒤 다시 해 주세요.")}</ConnNote>
    : null;
  return { answer, failure, pending: action.isPending };
}

function ChangedNote({ ask }: { ask: ScreenAsk }) {
  const t = useCareerT();
  return ask.changed
    ? <ConnNote>{t("career.connections.ask.changed", "처음 전해 드린 뒤에 요청한 쪽에서 내용을 바꿨어요. 위에 있는 글이 지금 내용이에요.")}</ConnNote>
    : null;
}

/**
 * Another person's request among the recommendations of 기회: one that Harper brought to this person (`ask`), or one
 * open to anyone. It is drawn like the posting beside it, and its facts line says which of the two it is.
 */
export function RequestCard({ ask, open, why, phone }: {
  ask?: ScreenAsk;
  open?: ScreenOpen;
  /** Why Harper put it in the category they are looking at. */
  why?: string;
  phone: boolean;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const { answer, failure, pending } = useAnswer();
  // Turning it down asks why, in one more tap that can be skipped: the next requests are chosen by it.
  const [declining, setDeclining] = useState(false);
  const request = ask ?? open;
  if (!request) return null;
  const reasons: { reason: TurnDown; label: string }[] = [
    { reason: "busy", label: t("career.connections.ask.reason_busy", "지금은 바빠요") },
    { reason: "topic", label: t("career.connections.ask.reason_topic", "하는 일이 달라요") },
    { reason: "terms", label: t("career.connections.ask.reason_terms", "조건이 안 맞아요") },
    { reason: "stop", label: t("career.connections.ask.reason_stop", "이런 연락은 그만 받을게요") },
  ];
  const kind = ask
    ? t("career.connections.ask.kind", "받은 제안")
    : t("career.connections.open.kind", "누구나 손들 수 있는 요청");
  return (
    <DotsFeedItem
      logo={<DotsLogo url={null} icon={UserRound} size={phone ? "bar" : "card"} />}
      byline={phone ? kind : null}
      title={request.title}
      time={phone ? null : formatRelativeTime(request.at, locale === "en" ? "en" : "ko")}
    >
      {phone ? null : <DotsFacts><DotsFact tone="harper">{kind}</DotsFact></DotsFacts>}
      <ConnText>{request.text}</ConnText>
      {ask ? <ChangedNote ask={ask} /> : null}
      {/* In a category Harper wrote why it belongs there; elsewhere, why it was this person that came to mind. */}
      {why || ask?.why ? <ConnText quiet>{why || ask!.why}</ConnText> : null}
      <ConnNote>
        {ask && declining
          ? t("career.connections.ask.reason_note", "이유를 골라 주시면 다음에 전해 드릴 일을 고를 때 참고할게요. 요청한 분은 누가 왜 넘겼는지 알 수 없어요.")
          : ask
          ? t("career.connections.ask.yes_note", "좋다고 하면 요청한 쪽에 이름과 프로필이 전달돼요. 연락처는 서로 만나기로 한 뒤에 전달돼요.")
          : t("career.connections.open.raise_note", "관심 있다고 하면 요청한 쪽에 이름과 프로필이 전달돼요. 연락처는 서로 만나기로 한 뒤에 전달돼요.")}
      </ConnNote>
      {failure(request.name)}
      <DotsFeedActions>
        {ask && declining ? (
          <>
            {reasons.map(({ reason, label }) => (
              <ConnButton key={reason} pending={pending} onClick={() => answer(ask.name, "no", reason)}>{label}</ConnButton>
            ))}
            <ConnButton tone="quiet" pending={pending} onClick={() => answer(ask.name, "no")}>
              {t("career.connections.ask.reason_skip", "그냥 넘기기")}
            </ConnButton>
            <ConnButton tone="quiet" onClick={() => setDeclining(false)}>{t("career.connections.cancel", "취소")}</ConnButton>
          </>
        ) : ask ? (
          <>
            <ConnButton tone="primary" pending={pending} onClick={() => answer(ask.name, "yes")}>
              {t("career.connections.ask.yes", "좋아요, 이어 주세요")}
            </ConnButton>
            <ConnButton tone="quiet" pending={pending} onClick={() => setDeclining(true)}>
              {t("career.connections.ask.no", "이번엔 괜찮아요")}
            </ConnButton>
          </>
        ) : (
          <ConnButton tone="primary" pending={pending} onClick={() => answer(request.name, "yes")}>
            {t("career.connections.open.raise", "관심 있어요")}
          </ConnButton>
        )}
      </DotsFeedActions>
    </DotsFeedItem>
  );
}

/**
 * Above the applications of 진행 상황: the requests they said yes to, and how each went. Nothing is drawn for a person
 * without connections, or when there are none.
 */
export function ConnectionProgress() {
  const t = useCareerT();
  const { locale } = useMessages();
  const { data } = useCareerConnections();
  const { answer, failure, pending } = useAnswer();
  const going = data ? saidYes(data.asks) : [];
  if (!going.length) return null;
  const standing = (ask: ScreenAsk) => ask.stage === "connected"
    ? <ConnTag tone="positive">{t("career.connections.ask.connected", "이어졌어요")}</ConnTag>
    : ask.stage === "waiting_for_requester"
      ? <ConnTag tone="working" live>{t("career.connections.ask.waiting", "답을 기다리는 중")}</ConnTag>
      : ask.stage === "passed"
        ? <ConnTag>{t("career.connections.ask.passed", "이번에는 이어지지 않았어요")}</ConnTag>
        : <ConnTag>{t("career.connections.ask.closed", "요청이 닫혔어요")}</ConnTag>;
  return (
    <ConnPage className="pb-2">
      <ConnSection title={t("career.connections.ask.progress_title", "좋다고 답한 요청")}>
        {going.map(ask => (
          <ConnItem
            key={ask.name}
            title={ask.title}
            time={formatRelativeTime(ask.at, locale === "en" ? "en" : "ko")}
            facts={ask.other ? [ask.other.name] : undefined}
            actions={ask.stage === "waiting_for_requester" ? (
              <ConnButton tone="quiet" pending={pending} onClick={() => answer(ask.name, "no")}>
                {t("career.connections.ask.take_back", "마음이 바뀌었어요")}
              </ConnButton>
            ) : undefined}
          >
            <div className="mt-2">{standing(ask)}</div>
            <ConnContact email={ask.other?.email} />
            <ConnText quiet>{ask.text}</ConnText>
            {ask.stage === "waiting_for_requester" ? <ChangedNote ask={ask} /> : null}
            {ask.notes.filter(note => !note.mine).map(note => <ConnText key={note.at}>{note.text}</ConnText>)}
            {ask.stage !== "connected" && ask.closedWhy ? <ConnText>{ask.closedWhy}</ConnText> : null}
            {ask.stage !== "connected" && ask.closedUnanswered ? <ConnText quiet>{t("career.connections.ask.closed_unanswered", "요청한 쪽에서 답이 없어 닫혔어요.")}</ConnText> : null}
            {ask.introduced ? <ConnNote>{t("career.connections.introduced", "두 분께 소개 메일을 보냈어요. 그 메일에 답장하면 서로에게 전해져요.")}</ConnNote> : null}
            {failure(ask.name)}
          </ConnItem>
        ))}
      </ConnSection>
    </ConnPage>
  );
}
