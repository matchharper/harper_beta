"use client";

import { useEffect, useRef, useState } from "react";
import { ChatMessageBubbleFrame } from "@/components/chat/ChatTimeline";
import { useCareerRoom, useCareerRoomMessages } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { parseCareerInlineUi } from "@/lib/career/inlineUi";
import type { ScreenRoomMessage } from "@/lib/connections/screens";
import { cn, formatRelativeTime } from "@/lib/utils";
import type { RoomPart } from "../CareerWorkspaceNav";
import { CareerComposerFrame, CareerSendButton } from "../chat/CareerComposerFrame";
import CareerMessageBubble from "../chat/CareerMessageBubble";
import { careerTimelineMessageTextClassName, useCareerTimelineTypography } from "../chat/careerTimelineTypography";
import { CareerPanelIdentity } from "../dots/CareerDotsPanelChrome";
import { DOTS_CHAT } from "../dots/dotsChat";
import type { CareerMessage } from "../types";
import { ConnectionRequestDetail } from "./ConnectionRequestDetail";
import { ConnectionRequestList } from "./ConnectionRequests";
import { RequestsEmpty, requestNamed } from "./ConnectionRequestsPage";
import { ConnectionRoomFiles } from "./ConnectionRoomFiles";
import { ConnectionRoomSettings } from "./ConnectionRoomSettings";
import { ConnectionShareText } from "./ConnectionShareText";
import { useRoomNavigation } from "./RoomRail";
import { ConnEmpty, ConnNote, ConnPage } from "./parts";

/**
 * One room: a place a few people share with Harper. Its pages are the conversation, the requests made in it, the
 * files Harper reads when working here, and the room's settings (its members and what each may do, what it is linked
 * to). They are the person's own screens' components (the chat's bubbles and composer, 자료's library and document page,
 * the request list); what differs is who is reading along. Nothing of a member's own conversation
 * or opportunities is here. A viewer reads every page and has no way to change one.
 */

const asMessage = (message: ScreenRoomMessage, content: string): CareerMessage => ({
  id: message.id,
  role: message.mine ? "user" : "assistant",
  content,
  messageType: "chat",
  createdAt: message.at,
});

/**
 * One message, in the bubbles of the person's own chat. Several people write here, so where the writer changes their
 * name stands above; another member's words are in an outline, since the grey bubble is Harper's.
 */
function RoomMessage({ message, named }: { message: ScreenRoomMessage; named: boolean }) {
  const { locale } = useMessages();
  const harper = message.author === null;
  return (
    <div className={cn("flex min-w-0 flex-col", DOTS_CHAT.messageRow, message.mine && "career-user-message", named && "mt-3")}>
      {named ? (
        <ConnNote className={cn("mt-0 mb-1 px-1", message.mine && "self-end")}>
          {message.mine ? null : <>{message.author ?? "Harper"} · </>}
          {formatRelativeTime(message.at, locale === "en" ? "en" : "ko")}
        </ConnNote>
      ) : null}
      {message.mine ? (
        <CareerMessageBubble isUser message={asMessage(message, message.body)} />
      ) : harper ? (
        <div className="flex min-w-0 flex-col gap-2">
          {parseCareerInlineUi(message.body).map(part => (part.kind === "text"
            ? part.content.trim() ? <CareerMessageBubble key={part.key} isUser={false} message={asMessage(message, part.content)} /> : null
            // A room has one view of its own, the text of one of its requests: any other would show each reader their own things.
            : part.kind === "ui" && part.reference.type === "share"
              ? <div key={part.key} className={DOTS_CHAT.carried}><ConnectionShareText request={part.reference.request} /></div>
              : null))}
        </div>
      ) : (
        <ChatMessageBubbleFrame
          isUser={false}
          fitToLines
          className={cn("my-0 self-start rounded-message border border-dots-border bg-white text-message-assistant-foreground", DOTS_CHAT.bubble)}
          typographyClassName={careerTimelineMessageTextClassName}
        >
          <div className="whitespace-pre-wrap wrap-break-word">{message.body}</div>
        </ChatMessageBubbleFrame>
      )}
    </div>
  );
}

const THINKING: CareerMessage = { id: "room-thinking", role: "assistant", content: "", messageType: "chat", createdAt: "", typing: true };

function Talk({ slug, canWrite }: { slug: string; canWrite: boolean }) {
  const t = useCareerT();
  const typography = useCareerTimelineTypography();
  const { messages, loading, say } = useCareerRoomMessages(slug, true);
  const [draft, setDraft] = useState("");
  // Only the conversation scrolls: the box to write in stays where it is.
  const list = useRef<HTMLDivElement>(null);
  const last = messages[messages.length - 1];
  // Harper answers after the message is stored, and may also stay silent: the wait is shown until an answer
  // arrives, for a minute and a half at most.
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!sent) return;
    const timer = window.setTimeout(() => setSent(false), 90_000);
    return () => window.clearTimeout(timer);
  }, [sent, last?.id]);
  const waiting = sent && Boolean(last?.mine);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [last?.id, waiting]);
  const send = () => {
    const body = draft.trim();
    if (!body || say.isPending) return;
    setDraft("");
    say.mutate(body, { onSuccess: () => setSent(true), onError: () => setDraft(body) });
  };
  return (
    <div
      className={cn("career-room-talk flex min-w-0 flex-col gap-3", typography.className)}
      style={typography.style}
    >
      <div ref={list} className={cn("no-scrollbar flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain", DOTS_CHAT.rows)}>
        {/* A short conversation stands just above the box, as the person's own does. */}
        <div className="flex-1" />
        {!loading && !messages.length ? (
          <ConnEmpty>{t("career.connections.room.talk_empty", "필요한 사람을 말하면 Harper가 찾기 시작해요.")}</ConnEmpty>
        ) : null}
        {messages.map((message, index) => {
          const before = messages[index - 1];
          // The writer is named where the writer changes, and again after a long pause.
          const named = !before || before.author !== message.author || before.mine !== message.mine
            || Date.parse(message.at) - Date.parse(before.at) > 30 * 60_000;
          return <RoomMessage key={message.id} message={message} named={named} />;
        })}
        {waiting ? <div className="mt-3"><CareerMessageBubble isUser={false} message={THINKING} /></div> : null}
      </div>
      {say.isError ? <ConnNote className="mt-0 text-critical">{t("career.connections.failed", "처리하지 못했어요. 잠시 뒤 다시 해 주세요.")}</ConnNote> : null}
      {canWrite ? null : <ConnNote className="mt-0 pb-2 text-center">{t("career.connections.room.viewer_talk", "조회자는 대화를 읽을 수만 있어요.")}</ConnNote>}
      {canWrite ? (
        <CareerComposerFrame
          value={draft}
          maxRows={8}
          aria-label={t("career.connections.room.message", "방에 보낼 메시지")}
          placeholder={t("career.connections.room.message_placeholder", "방에 메시지 보내기")}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          action={
            <div className="ml-auto flex items-center">
              {/* The press does not take the field's focus: on a phone the box would fold before the tap lands. */}
              <CareerSendButton onMouseDown={event => event.preventDefault()} onClick={send} disabled={!draft.trim() || say.isPending} />
            </div>
          }
        />
      ) : null}
    </div>
  );
}

export function ConnectionRoomPage({ slug, part, item = null }: { slug: string; part: RoomPart; /** The one request or file the page shows. */ item?: string | null }) {
  const t = useCareerT();
  const navigation = useRoomNavigation();
  const { data } = useCareerRoom(slug);
  if (!data) return null;
  const canWrite = data.role !== "viewer";
  const open = part === "requests" && item ? requestNamed(data.requests, item) : null;
  if (part === "files") return <ConnectionRoomFiles room={data} item={item} />;
  return (
    <ConnPage>
      {part === "chat" ? (
        <>
          {/* The conversation has no name of its own to show: the bar names the room. */}
          <CareerPanelIdentity shown logo={null} title={data.name} />
          <Talk slug={slug} canWrite={canWrite} />
        </>
      ) : null}
      {part === "requests" ? open ? (
        <ConnectionRequestDetail
          request={open}
          canAct={canWrite}
          listLabel={t("career.connections.requests.title", "요청")}
          onBack={() => navigation.open(slug, "requests")}
        />
      ) : (
        <ConnectionRequestList requests={data.requests} room={slug} empty={<RequestsEmpty room />} />
      ) : null}
      {part === "settings" ? <ConnectionRoomSettings room={data} /> : null}
    </ConnPage>
  );
}
