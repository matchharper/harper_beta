import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { cx, opsTheme } from "@/components/ops/theme";
import type { ThreadDetail as ThreadDetailView } from "@/lib/network/outreach/ops.server";
import { mailOutState, unansweredInbound, type NetworkEvent } from "@/lib/network/outreach/types";
import { networkRequestKind } from "@/lib/network/requests";
import { gtmCall } from "../api";
import { Badge, Button, ErrorNotice, TextArea } from "../ui";
import { DetailFrame, NETWORK_KEY, errorText, when } from "./shared";

const STEPS = [
  ["firstSentAt", "보냄"], ["openedAt", "열람"], ["visitedAt", "링크"], ["ctaAt", "CTA"], ["submittedAt", "제출"], ["repliedAt", "답장"],
] as const;

/** 대화가 아닌 일(열람·방문·버튼·반송·오류)은 한 줄로만 보인다. */
const MARKS: Partial<Record<NetworkEvent["type"], string>> = {
  open: "열람", visit: "링크 방문", cta: "CTA 클릭", bounce: "반송", stop: "수신거부", error: "오류",
};

/** 답장마다 되풀이되는 제목(Re: …)은 처음 한 번만 보인다. */
const bareSubject = (subject: string | null) => (subject ?? "").replace(/^(\s*(re|fwd?)\s*:\s*)+/i, "").trim();

function FeedItem({ event, showSubject }: { event: NetworkEvent; showSubject: boolean }) {
  const mark = MARKS[event.type];
  if (mark) {
    const problem = event.type === "bounce" || event.type === "error" || event.type === "stop";
    return (
      <li className={cx("flex items-baseline gap-2 text-[12px]", problem && "text-critical")}>
        <span className="font-medium">{mark}</span>
        <span className="tabular-nums text-neutral-muted">{when(event.createdAt)}</span>
        {problem && event.body ? <span className="min-w-0 break-words">{event.body}</span> : null}
      </li>
    );
  }
  const fromHarper = event.type === "mail_out";
  const state = mailOutState(event);
  const kind = event.type === "form" ? networkRequestKind(event.meta.kind)?.label : null;
  const who = fromHarper ? (event.meta.by === "team" ? "팀" : "Harper") : event.type === "form" ? `/network 제출${kind ? ` · ${kind}` : ""}` : "답장";
  // 회사에서 여러 사람이 쓰면 누가 썼고 누가 함께 받았는지가 보여야 한다.
  const from = event.type === "mail_in" && typeof event.meta.from === "string" ? event.meta.from : null;
  const cc = Array.isArray(event.meta.cc) ? event.meta.cc.filter((item): item is string => typeof item === "string") : [];
  return (
    <li className={cx("rounded-lg p-3", fromHarper ? "bg-bg-weak" : "border border-neutral-1000-a10")}>
      <p className="flex flex-wrap items-baseline gap-2 text-[12px]">
        <span className="font-semibold">{who}</span>
        {from ? <span className="text-neutral-muted">{from}</span> : null}
        {cc.length ? <span className="text-neutral-muted">참조 {cc.join(", ")}</span> : null}
        <span className="tabular-nums text-neutral-muted">{when(event.createdAt)}</span>
        {state === "sending" ? <Badge>보내는 중</Badge> : null}
        {state === "failed" ? <Badge tone="critical">실패</Badge> : null}
      </p>
      {showSubject && event.subject ? <p className="mt-1.5 text-[13px] font-medium">{event.subject}</p> : null}
      <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-6">{event.body}</p>
    </li>
  );
}

/** 팀원이 이 대화에 직접 쓰는 메일. Harper의 메일과 같은 주소로 나가고 같은 대화에 이어진다. */
function TeamMail({ id, writes }: { id: string; writes: boolean }) {
  const client = useQueryClient();
  const [body, setBody] = useState("");
  // 글 하나에 한 번 만든다: 같은 글을 두 번 눌러도 서버가 한 통만 보낸다.
  const [sendId, setSendId] = useState(() => crypto.randomUUID());
  const send = useMutation({
    mutationFn: () => gtmCall<{ ok: true }>("network.teamMail", { threadId: id, body, sendId }),
    onSuccess: () => {
      setBody("");
      setSendId(crypto.randomUUID());
    },
    onSettled: () => client.invalidateQueries({ queryKey: [NETWORK_KEY] }),
  });
  return (
    <div className="mt-4">
      <TextArea aria-label="직접 답하기" placeholder="직접 답하기" rows={4} value={body} onChange={(event) => setBody(event.target.value)} />
      <div className="mt-2 flex items-center gap-3">
        <Button loading={send.isPending} disabled={!writes || !body.trim()} onClick={() => send.mutate()}>보내기</Button>
        <ErrorNotice message={errorText(send.error)} />
      </div>
    </div>
  );
}

/** 보낸 연락 하나: 위는 요약(어디까지 갔는지, Harper의 메모), 아래는 오간 것을 시간순으로. */
export function ThreadDetail({ id, writes, onClose }: { id: string; writes: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const load = useQuery({
    queryKey: [NETWORK_KEY, "thread", id],
    queryFn: () => gtmCall<{ detail: ThreadDetailView | null }>("network.thread", { id }),
    refetchInterval: 30_000,
  });
  const reply = useMutation({
    mutationFn: () => gtmCall<{ result: string }>("network.reply", { id }),
    onSettled: () => client.invalidateQueries({ queryKey: [NETWORK_KEY] }),
  });
  const detail = load.data?.detail;
  if (!detail) {
    return (
      <DetailFrame title={load.isLoading ? "…" : "찾지 못했어요"} onClose={onClose}>
        <ErrorNotice message={errorText(load.error)} />
      </DetailFrame>
    );
  }
  const { thread, post, events, link } = detail;
  const title = thread.company || thread.name || thread.email;
  const waiting = thread.status === "active" && unansweredInbound(events).length > 0;
  return (
    <DetailFrame
      title={title}
      sub={title === thread.email ? null : [thread.name, thread.email].filter((part) => part && part !== title).join(" · ")}
      badge={thread.status === "stopped" ? <Badge tone="critical">수신거부</Badge> : thread.status === "bounced" ? <Badge tone="critical">반송</Badge> : null}
      onClose={onClose}
      summary={(
        <>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
            {STEPS.filter(([key]) => thread[key]).map(([key, label]) => (
              <li key={key}><span className="font-medium">{label}</span> <span className="tabular-nums text-neutral-muted">{when(thread[key])}</span></li>
            ))}
          </ul>
          {thread.teamNext ? (
            <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px] font-medium">
              <Badge tone="strong">팀 차례</Badge>{thread.teamNext}
              <span className="font-normal tabular-nums text-[12px] text-neutral-muted">{when(thread.teamNextAt)}부터</span>
            </p>
          ) : null}
          {thread.note ? <p className="mt-3 whitespace-pre-wrap break-words text-[13px] leading-6">{thread.note}</p> : null}
          <p className="mt-3 flex flex-wrap items-center gap-3 text-[12px]">
            {post ? <a href={post.url} target="_blank" rel="noreferrer" className={opsTheme.link}>LinkedIn 글</a> : null}
            {link ? <a href={`${link}&preview=1`} target="_blank" rel="noreferrer" className={opsTheme.link}>요청 페이지</a> : null}
            {waiting ? <Button loading={reply.isPending} disabled={!writes} onClick={() => reply.mutate()}>다시 답하기</Button> : null}
          </p>
          <ErrorNotice message={errorText(reply.error)} />
        </>
      )}
    >
      <ul className="space-y-3">
        {events.map((event, index) => (
          <FeedItem key={event.id} event={event} showSubject={!events.slice(0, index).some((earlier) => bareSubject(earlier.subject) === bareSubject(event.subject))} />
        ))}
      </ul>
      {thread.status === "active" ? <TeamMail key={id} id={id} writes={writes} /> : null}
    </DetailFrame>
  );
}
