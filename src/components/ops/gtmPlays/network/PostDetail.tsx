import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cx, opsTheme } from "@/components/ops/theme";
import type { OutreachDraft, PostDetail as PostDetailView, ThreadRow } from "@/lib/network/outreach/ops.server";
import { isPersonProfile } from "@/lib/network/outreach/posts";
import { gtmCall } from "../api";
import { Badge, Button, ErrorNotice, TextArea, TextInput } from "../ui";
import { DetailFrame, NETWORK_KEY, errorText, when } from "./shared";

/**
 * 연락할 글 하나: 위는 요약(누가 누구를 찾는지), 아래는 받는 주소 → Harper가 쓴 메일 → 보내기, 그리고 글 원문.
 * 메일은 Harper가 쓰고, 사람이 읽고 고친 뒤 보낸다.
 */
export function PostDetail({ id, writes, onClose, onOpenThread }: {
  id: string; writes: boolean; onClose: () => void; onOpenThread: (threadId: string) => void;
}) {
  const client = useQueryClient();
  const key = [NETWORK_KEY, "post", id];
  const load = useQuery({ queryKey: key, queryFn: () => gtmCall<{ detail: PostDetailView | null }>("network.post", { id }) });
  const [typed, setTyped] = useState<string | null>(null);
  const [draft, setDraft] = useState<OutreachDraft | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: [NETWORK_KEY] });

  const find = useMutation({
    mutationFn: () => gtmCall<{ email: string | null; costUsd: number }>("network.findEmail", { postId: id }),
    onSuccess: (found) => { if (found.email) setTyped(found.email); return refresh(); },
  });
  const write = useMutation({
    mutationFn: (toEmail: string) => gtmCall<{ draft: OutreachDraft }>("network.draft", { postId: id, toEmail }),
    onSuccess: (written) => setDraft(written.draft),
  });
  const send = useMutation({
    mutationFn: (mail: OutreachDraft) => gtmCall<{ thread: ThreadRow }>("network.send", mail),
    onSuccess: () => { setDraft(null); return refresh(); },
  });

  const detail = load.data?.detail;
  if (!detail) {
    return (
      <DetailFrame title={load.isLoading ? "…" : "찾지 못했어요"} onClose={onClose}>
        <ErrorNotice message={errorText(load.error)} />
      </DetailFrame>
    );
  }
  const { post, threads } = detail;
  const toEmail = (typed ?? post.emails[0] ?? "").trim();
  const author = [post.authorName, post.authorHeadline].filter(Boolean).join(" · ");
  return (
    <DetailFrame
      title={post.organization || post.authorName || "LinkedIn 글"}
      badge={post.category ? <Badge>{post.category}</Badge> : null}
      sub={[post.roles, post.location].filter(Boolean).join(" · ")}
      onClose={onClose}
      summary={(
        <>
          {post.summary ? <p className="mt-3 text-[13px] leading-6">{post.summary}</p> : null}
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
            <a href={post.url} target="_blank" rel="noreferrer" className={opsTheme.link}>글 열기</a>
            {post.authorUrl ? <a href={post.authorUrl} target="_blank" rel="noreferrer" className={opsTheme.link}>{author || "글쓴이"}</a> : author}
            <span className="tabular-nums text-neutral-muted">{when(post.postedAt)}</span>
          </p>
          {threads.length ? (
            <ul className="mt-2 space-y-1 text-[12px]">
              {threads.map((thread) => (
                <li key={thread.id}>
                  <button type="button" className={opsTheme.link} onClick={() => onOpenThread(thread.id)}>
                    보냄 · {thread.email} · {when(thread.firstSentAt)}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <TextInput
            type="email" aria-label="받는 주소" placeholder="받는 주소" className="min-w-0 flex-1"
            value={typed ?? post.emails[0] ?? ""} onChange={(event) => { setTyped(event.target.value); setDraft(null); }}
          />
          {isPersonProfile(post.authorUrl) ? (
            <Button loading={find.isPending} disabled={!writes} title="글쓴이의 메일을 treg로 찾아요 (최대 $0.17)" onClick={() => find.mutate()}>찾기</Button>
          ) : null}
          <Button variant="primary" loading={write.isPending} disabled={!toEmail.includes("@")} onClick={() => write.mutate(toEmail)}>
            {draft ? "다시 쓰기" : "메일 쓰기"}
          </Button>
        </div>
        {post.emails.length > 1 ? (
          <p className="flex flex-wrap gap-1.5">
            {post.emails.map((email) => (
              <button
                key={email} type="button" onClick={() => { setTyped(email); setDraft(null); }}
                className={cx("rounded-md px-2 py-1 text-[12px]", email === toEmail ? "bg-surface-inverse text-neutral-00" : "bg-bg-weak hover:bg-neutral-1000-a10")}
              >
                {email}
              </button>
            ))}
          </p>
        ) : null}
        {find.data && !find.data.email ? <p className="text-[12px]">메일을 찾지 못했어요.</p> : null}
        <ErrorNotice message={errorText(find.error) ?? errorText(write.error) ?? errorText(send.error)} />

        {draft ? (
          <div className="space-y-2">
            <TextInput aria-label="제목" value={draft.subject} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} />
            <TextArea aria-label="본문" rows={16} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
            <details className="text-[12px]">
              <summary className="cursor-pointer">링크가 여는 요청</summary>
              <p className="mt-2 font-medium">{draft.request.subject}</p>
              <p className="mt-1 whitespace-pre-wrap break-words leading-5">{draft.request.body}</p>
            </details>
            <div className="flex justify-end">
              <Button variant="primary" loading={send.isPending} disabled={!writes} onClick={() => send.mutate(draft)}>보내기</Button>
            </div>
          </div>
        ) : null}

        <p className="whitespace-pre-wrap break-words border-t border-neutral-1000-a10 pt-3 text-[13px] leading-6">{post.content}</p>
      </div>
    </DetailFrame>
  );
}
