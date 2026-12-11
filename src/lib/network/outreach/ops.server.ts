import "server-only";

import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { writeOutreach } from "./agent.server";
import { networkSlackLog } from "./slack.server";
import {
  countTeamTurn, getPost, getThread, listEvents, listPosts, listThreads, newThreadCode, threadsForPosts, type PostFilter,
} from "./store.server";
import { outreachTarget, runReplyTurn, sendOutreach, sendTeamMail, type ReplyTurnResult } from "./turn.server";
import type { NetworkEvent, NetworkPost, NetworkThread, ThreadDraft } from "./types";

/** /ops GTM의 'Part-time 테스트' 탭이 읽고 누르는 것. 화면(src/components/ops/gtmPlays/network)은 여기의 타입을 그대로 쓴다. */

export type ThreadRow = Pick<NetworkThread,
  "id" | "email" | "name" | "company" | "origin" | "status" | "firstSentAt" | "openedAt" | "visitedAt" | "ctaAt" | "submittedAt" | "repliedAt" | "lastEventAt"
  | "teamNext" | "teamNextAt">;

const threadRow = (thread: NetworkThread): ThreadRow => ({
  id: thread.id, email: thread.email, name: thread.name, company: thread.company, origin: thread.origin, status: thread.status,
  firstSentAt: thread.firstSentAt, openedAt: thread.openedAt, visitedAt: thread.visitedAt, ctaAt: thread.ctaAt,
  submittedAt: thread.submittedAt, repliedAt: thread.repliedAt, lastEventAt: thread.lastEventAt,
  teamNext: thread.teamNext, teamNextAt: thread.teamNextAt,
});

/** teamTurn: 팀이 답할 차례인 대화만. teamTurnCount는 거르지 않았을 때도 함께 준다(탭의 '팀 차례 N'). */
export async function threadList(args: { limit: number; offset: number; teamTurn?: boolean }): Promise<{ threads: ThreadRow[]; total: number; teamTurnCount: number }> {
  const [{ threads, total }, teamTurnCount] = await Promise.all([listThreads(args), countTeamTurn()]);
  return { threads: threads.map(threadRow), total, teamTurnCount };
}

export type ThreadDetail = {
  thread: Omit<NetworkThread, "replyToken" | "slackTs">; post: NetworkPost | null; events: NetworkEvent[];
  /** 메일 속 링크가 여는 페이지(미리 보기로 열면 방문으로 세지 않는다). */
  link: string | null;
};

const pageLink = (code: string) => `${getConfiguredPublicSiteUrl()}/network?d=${code}`;

export async function threadDetail(id: string): Promise<ThreadDetail | null> {
  const thread = await getThread(id);
  if (!thread) return null;
  const [events, post] = await Promise.all([listEvents(id), thread.postId ? getPost(thread.postId) : null]);
  const { replyToken: _replyToken, slackTs: _slackTs, ...shown } = thread;
  return { thread: shown, post, events, link: thread.code ? pageLink(thread.code) : null };
}

export type PostRow = Pick<NetworkPost,
  "id" | "url" | "authorName" | "authorHeadline" | "postedAt" | "category" | "poster" | "organization" | "roles" | "location" | "korea" | "summary" | "emails"> & {
  /** 이 글로 보낸 연락(가장 최근 것). 없으면 아직 보내지 않은 글이다. */
  sent: { threadId: string; email: string; at: string | null } | null;
};

export async function postList(filter: PostFilter): Promise<{ posts: PostRow[]; total: number }> {
  const { posts, total } = await listPosts(filter);
  const threads = await threadsForPosts(posts.map((post) => post.id));
  const latest = new Map<string, NetworkThread>();
  for (const thread of threads) {
    const current = thread.postId ? latest.get(thread.postId) : undefined;
    if (thread.postId && (!current || current.createdAt < thread.createdAt)) latest.set(thread.postId, thread);
  }
  return {
    total,
    posts: posts.map((post) => {
      const thread = latest.get(post.id);
      return {
        id: post.id, url: post.url, authorName: post.authorName, authorHeadline: post.authorHeadline, postedAt: post.postedAt,
        category: post.category, poster: post.poster, organization: post.organization, roles: post.roles, location: post.location,
        korea: post.korea, summary: post.summary, emails: post.emails,
        sent: thread ? { threadId: thread.id, email: thread.email, at: thread.firstSentAt } : null,
      };
    }),
  };
}

export type PostDetail = { post: NetworkPost; threads: ThreadRow[] };

export async function postDetail(id: string): Promise<PostDetail | null> {
  const post = await getPost(id);
  if (!post) return null;
  return { post, threads: (await threadsForPosts([id])).map(threadRow) };
}

/** Harper가 쓴 첫 메일. 사람이 읽고 고친 뒤 그대로 sendDraft에 돌려준다(아직 아무것도 저장하지 않았다). */
export type OutreachDraft = {
  postId: string; toEmail: string; code: string; link: string; subject: string; body: string;
  name: string | null; company: string | null; note: string | null; request: ThreadDraft;
};

export async function draftOutreach(args: { postId: string; toEmail: string }): Promise<OutreachDraft> {
  // 보낼 수 없는 주소면 쓰기 전에 알린다(이미 보냄, 그만 받겠다고 함).
  const { post, email: toEmail } = await outreachTarget(args.postId, args.toEmail);
  const code = newThreadCode();
  const link = pageLink(code);
  const written = await writeOutreach({ post, toEmail, link, now: new Date() });
  return {
    postId: post.id, toEmail, code, link, subject: written.subject, body: written.body,
    name: written.recipientName || post.authorName, company: written.company || post.organization, note: written.note || null,
    request: {
      company: written.company || post.organization || "", postUrl: post.url, postLabel: written.postLabel,
      kind: written.requestKind, subject: written.requestSubject, body: written.requestBody,
    },
  };
}

export async function sendDraft(draft: OutreachDraft, sentBy: string): Promise<ThreadRow> {
  return threadRow(await sendOutreach({
    postId: draft.postId, toEmail: draft.toEmail, subject: draft.subject, body: draft.body, code: draft.code, draft: draft.request,
    name: draft.name, company: draft.company, note: draft.note, sentBy,
  }));
}

/** 답하지 못한 메일·제출에 Harper가 다시 답한다(오류나 자동 답장 한도 뒤에 사람이 누르는 버튼). */
export async function replyNow(threadId: string): Promise<{ result: ReplyTurnResult }> {
  const slack = networkSlackLog(threadId);
  try {
    return { result: await runReplyTurn(threadId, slack, { manual: true }) };
  } finally {
    await slack.done();
  }
}

/** 팀원이 이 대화에 직접 쓴 메일을 보낸다. */
export async function teamMail(args: { threadId: string; body: string; sendId: string }, sentBy: string): Promise<{ ok: true }> {
  await sendTeamMail({ ...args, sentBy });
  return { ok: true };
}
