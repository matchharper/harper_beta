import "server-only";

import type { MailKind } from "@/lib/email/feedbackId";
import { SEND_HOURS_LIMIT, withinSendHours } from "@/lib/gtmPlays/agent/people";
import { networkRequestKind, type NetworkRequestKind } from "@/lib/network/requests";
import { externalEmailHash } from "@/lib/org/agent/externalInvite.server";
import { getSupabaseAdmin } from "@/lib/server/candidateAccess";
import { isThreadCode } from "./address";
import { writeReply } from "./agent.server";
import { threadSubject, threadingHeaders } from "./mail";
import { sendThreadMail } from "./mail.server";
import { networkSlackLog, slackPlain, slackQuote, type NetworkSlackLog } from "./slack.server";
import {
  addEvent, createThread, getPost, getThread, getThreadByCode, latestThreadByEmail, listEvents, setEventMeta, stampThread,
  threadsForPosts, updateThread,
} from "./store.server";
import {
  SENDING_FRESH_MS, mailOutLive, mailOutState, unansweredInbound, type NetworkEvent, type NetworkPost, type NetworkThread, type ThreadDraft,
} from "./types";

/**
 * /network 대화의 진행: 첫 메일 보내기, 상대의 답장·제출을 기록하기, Harper가 답하기.
 *
 * 메일 한 통은 대화 기록의 한 줄(mail_out)이다. 쓴 글을 먼저 '보내는 중'으로 적고 그다음에 보낸다. 그래서
 * 중간에 끊겨 다시 돌아도 같은 글을 같은 키로 보내고(Resend가 한 번만 보낸다), Harper가 두 번 쓰지 않는다.
 * 한 줄을 두 실행이 함께 만들지 못하게 하는 경계는 network_events.dedupe_key다.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/**
 * 한 대화에서 Harper가 한 시간에 스스로 보내는 답장의 한도. 표시(Auto-Submitted 등) 없이 모든 메일에 답하는
 * 자동 응답기와 끝없이 주고받는 일을 끊는다. 넘으면 답하지 않고 팀에 알린다('다시 답하기'는 그대로 된다).
 */
const AUTO_REPLIES_PER_HOUR = 12;

/** 사람이 고칠 수 있는 이유로 보내지 않은 것(이미 보냄, 그만 받겠다고 함). 화면에 그대로 보인다. */
export class NetworkSendRefused extends Error {}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const cleanEmail = (value: string) => value.trim().toLowerCase();

async function isSuppressed(email: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().from("external_contact_suppressions").select("email_hash")
    .eq("email_hash", externalEmailHash(email)).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

/** Harper가 보내는 다른 메일(GTM, 외부 초대)과 함께 쓰는 목록에 올린다: 이 주소에는 먼저 연락하지 않는다. */
export async function suppressAddress(email: string, reason: "unsubscribed" | "bounced" | "complained") {
  const { error } = await getSupabaseAdmin().from("external_contact_suppressions")
    .upsert({ email_hash: externalEmailHash(email), reason, external_intro_request_id: null }, { onConflict: "email_hash", ignoreDuplicates: true });
  if (error) throw error;
}

type MailMeta = {
  state: "sending" | "sent" | "failed"; to: string; kind: MailKind; headers: Record<string, string>; unsolicited?: boolean;
  /** 이 메일이 읽고 답한 상대의 메일·제출(types.ts unansweredInbound). */
  covers?: string[];
  /** 팀원이 직접 쓴 메일. */
  by?: "team"; sentBy?: string | null;
  /** 이 메일을 쓰게 한 메일·제출. 끊겼다 다시 돌 때 같은 글을 찾는 키. */
  answers?: string;
  /** 함께 받는 사람. */
  cc?: string[];
};

const addressList = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.includes("@")) : []);

/** 답은 상대의 마지막 메일에 함께 있던 사람에게도 간다(전체 답장). 상대가 빼고 보냈으면 빠진다. */
function replyCc(events: readonly NetworkEvent[], to: string): Pick<MailMeta, "cc"> {
  const cc = addressList(events.filter((event) => event.type === "mail_in").at(-1)?.meta.cc).filter((address) => address !== to);
  return cc.length ? { cc } : {};
}

function mailMeta(event: NetworkEvent): MailMeta {
  const meta = event.meta as Partial<MailMeta>;
  const headers = meta.headers && typeof meta.headers === "object" ? meta.headers : {};
  return {
    state: mailOutState(event) ?? "sent", to: String(meta.to ?? ""), kind: (meta.kind ?? "reply-network") as MailKind,
    headers: Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
    unsolicited: meta.unsolicited === true, cc: addressList(meta.cc),
  };
}

/** 적어 둔 메일 한 줄을 보낸다. 결과(보냄·실패)는 그 줄에 적는다. */
async function deliver(thread: NetworkThread, event: NetworkEvent): Promise<void> {
  const meta = mailMeta(event);
  try {
    const sent = await sendThreadMail({
      to: meta.to || thread.email, subject: event.subject ?? "Harper", body: event.body ?? "", replyToken: thread.replyToken,
      eventId: event.id, kind: meta.kind, headers: meta.headers, unsolicited: meta.unsolicited, cc: meta.cc,
    });
    await setEventMeta(event.id, { ...event.meta, state: "sent", resendId: sent.resendId, messageId: sent.messageId, sentAt: new Date().toISOString() });
    await stampThread(thread.id, "first_sent_at");
  } catch (error) {
    await setEventMeta(event.id, { ...event.meta, state: "failed", error: errorText(error).slice(0, 500) }).catch(() => undefined);
    throw error;
  }
}

const mailLog = (title: string, event: Pick<NetworkEvent, "subject" | "body">) =>
  `${title}${event.subject ? ` · ${slackPlain(event.subject)}` : ""}\n${slackQuote(event.body ?? "")}`;

// ---------------------------------------------------------------------------------------------------------------
// Harper가 먼저 보내는 첫 메일

export type OutreachInput = {
  postId: string; toEmail: string; subject: string; body: string; code: string; draft: ThreadDraft;
  name: string | null; company: string | null; note: string | null; sentBy: string | null;
};

/**
 * 이 글로 이 주소에 첫 메일을 보내도 되는지. 안 되면 이유를 던진다(메일을 쓰기 전과 보내기 전에 같은 기준으로 본다):
 * 같은 글로 같은 주소에 이미 보냈거나, 그 주소가 그만 받겠다고 했거나 닿지 않았으면 보내지 않는다.
 */
export async function outreachTarget(postId: string, toEmail: string): Promise<{ post: NetworkPost; email: string }> {
  const email = cleanEmail(toEmail);
  if (!EMAIL.test(email)) throw new NetworkSendRefused("받는 주소가 메일 주소가 아니에요.");
  const post = await getPost(postId);
  if (!post) throw new NetworkSendRefused("글을 찾지 못했어요.");
  if ((await threadsForPosts([post.id])).some((existing) => existing.email === email && existing.firstSentAt)) {
    throw new NetworkSendRefused("이 글로 이 주소에 이미 보냈어요.");
  }
  const earlier = await latestThreadByEmail(email);
  if (earlier && earlier.status !== "active") throw new NetworkSendRefused("이 주소는 그만 받겠다고 했거나 메일이 닿지 않았어요.");
  if (await isSuppressed(email)) throw new NetworkSendRefused("이 주소는 Harper의 연락을 받지 않기로 한 주소예요.");
  return { post, email };
}

/**
 * 글 하나를 보고 쓴 첫 메일을 보낸다. 같은 코드로 다시 불려도(두 번 누름, 다시 시도) 대화와 메일은 하나다.
 * 상대가 요청하지 않은 메일이라 한국 시간 밤 9시~아침 8시에는 보내지 않는다(정보통신망법 제50조, GTM 메일과 같은 기준).
 */
export async function sendOutreach(input: OutreachInput): Promise<NetworkThread> {
  const email = cleanEmail(input.toEmail);
  if (!EMAIL.test(email)) throw new NetworkSendRefused("받는 주소가 메일 주소가 아니에요.");
  if (!isThreadCode(input.code)) throw new NetworkSendRefused("링크 코드가 맞지 않아요. 메일을 다시 써 주세요.");
  if (!input.subject.trim() || !input.body.trim()) throw new NetworkSendRefused("제목과 본문이 있어야 해요.");
  if (!withinSendHours(new Date(), SEND_HOURS_LIMIT.start, SEND_HOURS_LIMIT.end)) {
    throw new NetworkSendRefused(`첫 메일은 한국 시간 ${SEND_HOURS_LIMIT.start}시~${SEND_HOURS_LIMIT.end}시에만 보내요.`);
  }

  let thread = await getThreadByCode(input.code);
  if (thread && thread.email !== email) throw new NetworkSendRefused("이 메일은 이미 다른 주소로 나갔어요. 메일을 다시 써 주세요.");
  if (!thread) {
    const { post } = await outreachTarget(input.postId, email);
    thread = await createThread({
      email, name: input.name, company: input.company, origin: "outreach", postId: post.id, code: input.code,
      draft: input.draft, note: input.note, sentBy: input.sentBy,
    }).catch(async (error: { code?: string }) => {
      // 같은 코드로 동시에 들어온 두 번째 요청: 먼저 만든 대화를 쓴다.
      const existing = error?.code === "23505" ? await getThreadByCode(input.code) : null;
      if (!existing) throw error;
      return existing;
    });
  }

  const meta: MailMeta = { state: "sending", to: email, kind: "gtm-network", headers: {}, unsolicited: true };
  const { event, inserted } = await addEvent({
    threadId: thread.id, type: "mail_out", subject: input.subject.replace(/\s+/g, " ").trim(), body: input.body.trim(), meta,
    dedupeKey: `out:first:${thread.id}`,
  });
  if (!inserted && mailOutLive(event)) return thread;

  const post = await getPost(input.postId);
  const slack = networkSlackLog(thread.id, post?.url ?? null);
  try {
    await deliver(thread, event);
    slack.say(mailLog(":email: 첫 메일 보냄", event));
  } catch (error) {
    slack.say(`:warning: 첫 메일을 보내지 못함 · ${slackPlain(errorText(error).slice(0, 300))}`);
    await slack.done();
    throw error;
  }
  await slack.done();
  return (await getThread(thread.id)) ?? thread;
}

// ---------------------------------------------------------------------------------------------------------------
// 상대가 /network에서 보낸 요청

export type FormRequestInput = {
  email: string; kind: NetworkRequestKind; subject: string; body: string; code: string | null; pagePath: string; visitorId: string | null;
  /** 접속지의 해시(제출 한도를 세는 데만 쓴다). */
  ip?: string | null;
  /** 직접 써 둔 초안(drafts.ts)의 링크로 들어온 경우 그 회사와 글. */
  company?: string | null; postUrl?: string | null;
};

/**
 * /network 제출을 대화에 적는다(빠른 DB 쓰기만: 페이지가 이 결과를 기다린다). 메일 속 링크로 들어왔으면 그
 * 대화에, 아니면 같은 주소와의 가장 최근 대화에 잇고, 처음이면 새 대화를 만든다. 답은 answerFormRequest가 쓴다.
 */
export async function recordFormRequest(input: FormRequestInput): Promise<{ threadId: string; eventId: string }> {
  const email = cleanEmail(input.email);
  let thread = isThreadCode(input.code) ? await getThreadByCode(input.code) : null;
  thread ??= await latestThreadByEmail(email);
  thread ??= await createThread({ email, origin: "request", company: input.company ?? null });
  // 답은 이번에 적어 준 주소로 간다. 그만 받겠다고 했던 사람도 스스로 다시 요청했으면 대화를 잇는다.
  if (thread.email !== email || thread.status !== "active") await updateThread(thread.id, { email, status: "active" });
  const { event } = await addEvent({
    threadId: thread.id, type: "form", subject: input.subject || null, body: input.body,
    meta: {
      kind: input.kind, email, pagePath: input.pagePath, ...(input.visitorId ? { visitorId: input.visitorId } : {}),
      ...(input.code ? { code: input.code } : {}), ...(input.postUrl ? { postUrl: input.postUrl } : {}), ...(input.ip ? { ip: input.ip } : {}),
    },
  });
  await stampThread(thread.id, "submitted_at", event.createdAt);
  return { threadId: thread.id, eventId: event.id };
}

/** 제출을 Slack에 남기고 Harper가 답한다. 페이지 응답 뒤에 돈다(after()). 실패는 대화 기록과 Slack에 남는다. */
export async function answerFormRequest(threadId: string, eventId: string): Promise<void> {
  const slack = networkSlackLog(threadId);
  const event = (await listEvents(threadId)).find((item) => item.id === eventId);
  if (event) {
    const kind = networkRequestKind(event.meta.kind)?.label;
    slack.say(mailLog(`:memo: /network 요청${kind ? ` · ${kind}` : ""} · ${slackPlain(String(event.meta.email ?? ""))}`, event));
  }
  await runReplyTurn(threadId, slack).catch(() => undefined);
  await slack.done();
}

// ---------------------------------------------------------------------------------------------------------------
// 상대의 메일 답장

export type InboundMail = {
  thread: NetworkThread; jobId: string; from: string; subject: string; body: string; messageId: string | null; attachments: string[];
  /** 이 메일에 함께 있던 다른 사람(address.ts otherRecipients). */
  cc: string[];
};

/** 받은 답장을 대화에 적고(job 하나에 한 줄) Harper가 답한다. 다시 시도된 job은 적힌 줄을 그대로 쓴다. */
export async function handleInboundMail(mail: InboundMail): Promise<void> {
  const from = cleanEmail(mail.from);
  const slack = networkSlackLog(mail.thread.id);
  const { event, inserted } = await addEvent({
    threadId: mail.thread.id, type: "mail_in", subject: mail.subject || null, body: mail.body,
    meta: {
      from, jobId: mail.jobId, ...(mail.messageId ? { messageId: mail.messageId } : {}),
      ...(mail.cc.length ? { cc: mail.cc } : {}), ...(mail.attachments.length ? { attachments: mail.attachments } : {}),
    },
    dedupeKey: `in:${mail.jobId}`,
  });
  if (inserted) {
    // 답은 답장을 보낸 주소로 간다(동료에게 넘겨 그 사람이 답한 경우). 닫혔던 대화도 상대가 다시 쓰면 잇는다.
    if (mail.thread.email !== from || mail.thread.status !== "active") await updateThread(mail.thread.id, { email: from, status: "active" });
    await stampThread(mail.thread.id, "replied_at", event.createdAt);
    slack.say(mailLog(`:inbox_tray: 답장 받음 · ${slackPlain(from)}${mail.cc.length ? ` · 참조 ${slackPlain(mail.cc.join(", "))}` : ""}`, event));
  }
  try {
    await runReplyTurn(mail.thread.id, slack);
  } finally {
    await slack.done();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 그만 받겠다고 함

async function markNoReply(events: readonly NetworkEvent[]) {
  await Promise.all(events.map((event) => setEventMeta(event.id, { ...event.meta, noReply: true })));
}

export type StopHow = "reply" | "mail_app" | "page";
const STOP_LOG: Record<StopHow, string> = {
  reply: "답장으로 그만 받겠다고 함", mail_app: "메일 프로그램의 수신거부를 누름", page: "수신거부 페이지에서 확인함",
};

/**
 * 대화를 닫는다: 더 보내지 않고, Harper의 다른 연락도 가지 않게 공용 목록에 올린다. 여러 번 불려도 한 번만 적는다.
 * 답하지 않은 메일·제출은 답하지 않는 것으로 둔다. 상대가 스스로 다시 쓰면(답장, /network 제출) 대화는 다시 열린다.
 */
export async function stopThread(threadId: string, how: StopHow, slack: NetworkSlackLog = networkSlackLog(threadId)): Promise<boolean> {
  const thread = await getThread(threadId);
  if (!thread) return false;
  await suppressAddress(thread.email, "unsubscribed");
  await markNoReply(unansweredInbound(await listEvents(threadId)));
  if (thread.status === "stopped") return true;
  await updateThread(threadId, { status: "stopped", stopped_at: new Date().toISOString(), team_next: null, team_next_at: null });
  await addEvent({ threadId, type: "stop", meta: { how } });
  slack.say(`:no_entry_sign: ${STOP_LOG[how]} · 더 보내지 않음`);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Harper의 답

export type ReplyTurnResult = "sent" | "no_reply" | "stopped" | "nothing_to_answer" | "inactive" | "in_progress" | "held";

/**
 * Harper가 이번 답에서 판단한 '팀이 할 일'. 이미 팀 차례였으면 상대가 기다리기 시작한 때는 그대로 둔다.
 * 새로 생기거나 바뀐 일만 Slack 채널에 알린다.
 */
function teamNextUpdate(thread: NetworkThread, next: string) {
  if (!next) return { patch: { team_next: null, team_next_at: null }, announce: false };
  return { patch: { team_next: next, team_next_at: thread.teamNextAt ?? new Date().toISOString() }, announce: next !== thread.teamNext };
}

const teamTurnLog = (thread: NetworkThread, next: string) =>
  `:bell: *팀 차례* · ${slackPlain(thread.company || thread.name || thread.email)} · ${slackPlain(next)}`;

/**
 * 아직 답하지 않은 메일·제출이 있으면 Harper가 대화 전체를 읽고 답한다. 기다리게 하지 않는다: 부른 자리에서 바로
 * 쓰고 보낸다. 실패하면 대화에 오류 한 줄과 Slack 기록을 남기고 던진다(메일 job은 다시 시도되고, /ops의
 * '다시 답하기'로도 다시 돌릴 수 있다). `manual`은 사람이 누른 '다시 답하기'다: 자동 답장 한도를 보지 않는다.
 */
export async function runReplyTurn(
  threadId: string, slack: NetworkSlackLog = networkSlackLog(threadId), options: { manual?: boolean } = {},
): Promise<ReplyTurnResult> {
  let answering: NetworkEvent | undefined;
  try {
    for (let round = 0; ; round += 1) {
      const thread = await getThread(threadId);
      if (!thread) throw new Error("대화를 찾지 못했어요.");
      const events = await listEvents(threadId);
      const waiting = unansweredInbound(events);
      answering = waiting.at(-1);
      if (!answering) return "nothing_to_answer";
      if (thread.status !== "active") return "inactive";
      const answeringId = answering.id;

      // 이 메시지에 답하려고 적어 둔 메일이 가지 못했으면(실패, 끊김) 그 글을 보낸다. 새로 쓰지 않는다.
      const drafted = events.find((event) => event.type === "mail_out" && event.meta.answers === answeringId);
      if (drafted) {
        await deliver(thread, drafted);
        slack.say(mailLog(":email: Harper 답장", drafted));
        return "sent";
      }

      const hourAgo = Date.now() - 3_600_000;
      const recent = events.filter((event) => event.type === "mail_out" && event.meta.by !== "team" && mailOutLive(event) && Date.parse(event.createdAt) > hourAgo);
      if (!options.manual && recent.length >= AUTO_REPLIES_PER_HOUR) {
        const { inserted } = await addEvent({
          threadId, type: "error", body: `한 시간에 답장이 ${recent.length}통 나가 자동 답장을 멈췄어요. 자동 응답기인지 확인해 주세요.`,
          dedupeKey: `held:${answeringId}`,
        });
        if (inserted) slack.say(`:warning: 한 시간에 답장이 ${recent.length}통 나가 자동 답장을 멈춤 · 자동 응답기인지 확인 필요`);
        return "held";
      }

      const post = thread.postId ? await getPost(thread.postId) : null;
      const written = await writeReply({ thread, post, events, now: new Date() });
      // 쓰는 사이에 다른 실행이 이미 답했으면 보내지 않고, 상대가 또 보냈으면 그것까지 읽고 한 번 더 쓴다.
      // 두 번째에도 새 메일이 와 있으면 읽은 데까지 답한다: 그 메일은 그 메일의 실행이 답한다.
      const latest = unansweredInbound(await listEvents(threadId)).at(-1);
      if (!latest) return "in_progress";
      if (latest.id !== answeringId && round === 0) continue;

      const team = written.stop ? null : teamNextUpdate(thread, written.teamNext);
      await updateThread(threadId, { ...(written.note ? { note: written.note } : {}), ...team?.patch });
      if (written.stop) {
        await stopThread(threadId, "reply", slack);
        return "stopped";
      }
      if (!written.body) {
        await markNoReply(waiting);
        slack.say(`:zipper_mouth_face: Harper가 답하지 않기로 함${written.note ? `\n${slackQuote(written.note)}` : ""}`);
        if (team?.announce) slack.say(teamTurnLog(thread, written.teamNext), { broadcast: true });
        return "no_reply";
      }

      const firstMail = !events.some((event) => mailOutLive(event));
      const meta: MailMeta = {
        state: "sending", to: thread.email, ...replyCc(events, thread.email), kind: "reply-network", headers: threadingHeaders(events),
        answers: answeringId, covers: waiting.map((event) => event.id),
      };
      const { event, inserted } = await addEvent({
        threadId, type: "mail_out", subject: threadSubject(events, written.subject), body: written.body, meta, dedupeKey: `out:${answeringId}`,
      });
      // 다른 실행이 먼저 적었다: 그 실행이 보낸다.
      if (!inserted) return "in_progress";
      await deliver(thread, event);
      slack.say(`${mailLog(firstMail ? ":email: Harper 첫 답장" : ":email: Harper 답장", event)}${written.note ? `\n*메모*\n${slackQuote(written.note)}` : ""}`);
      if (team?.announce) slack.say(teamTurnLog(thread, written.teamNext), { broadcast: true });
      return "sent";
    }
  } catch (error) {
    const message = errorText(error).slice(0, 500);
    const { inserted } = await addEvent({
      threadId, type: "error", body: message, dedupeKey: answering ? `err:${answering.id}` : null,
    }).catch(() => ({ inserted: false }));
    if (inserted) slack.say(`:warning: Harper가 답하지 못함 · ${slackPlain(message)}`);
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 팀원이 직접 쓰는 메일

/**
 * 팀원이 이 대화에 직접 답한다(찾은 결과, 견적처럼 Harper가 모르는 것). 같은 주소(Harper <hello@>)와 같은 답장
 * 주소로 나가고, 대화 기록에 팀이 쓴 메일로 남아 Harper가 다음 답장에서 읽는다. 답하지 않은 메일·제출은 이 메일이
 * 답한 것으로 둔다. `sendId`는 화면이 글 하나에 한 번 만드는 값이다: 같은 글을 두 번 누르거나 다시 시도해도 한 통만 간다.
 */
export async function sendTeamMail(input: { threadId: string; body: string; sendId: string; sentBy: string | null }): Promise<void> {
  const body = input.body.replace(/\r\n/g, "\n").trim();
  if (!body) throw new NetworkSendRefused("보낼 글이 없어요.");
  const thread = await getThread(input.threadId);
  if (!thread) throw new NetworkSendRefused("대화를 찾지 못했어요.");
  if (thread.status !== "active") throw new NetworkSendRefused("그만 받겠다고 했거나 메일이 닿지 않는 주소예요.");
  const events = await listEvents(thread.id);
  const request = events.filter((event) => event.type === "form" && event.subject).at(-1);
  const meta: MailMeta = {
    state: "sending", to: thread.email, ...replyCc(events, thread.email), kind: "reply-network", headers: threadingHeaders(events),
    by: "team", sentBy: input.sentBy,
    covers: unansweredInbound(events).map((event) => event.id),
  };
  const { event, inserted } = await addEvent({
    threadId: thread.id, type: "mail_out", subject: threadSubject(events, request?.subject ?? ""), body, meta, dedupeKey: `team:${input.sendId}`,
  });
  if (!inserted && mailOutLive(event)) return;
  const slack = networkSlackLog(thread.id);
  try {
    await deliver(thread, event);
    // 팀이 답했으니 팀 차례는 끝난다. 상대가 다시 쓰면 Harper가 다음 차례를 다시 판단한다.
    if (thread.teamNext) await updateThread(thread.id, { team_next: null, team_next_at: null });
    slack.say(mailLog(":writing_hand: 팀이 직접 보냄", event));
  } catch (error) {
    slack.say(`:warning: 팀이 쓴 메일을 보내지 못함 · ${slackPlain(errorText(error).slice(0, 300))}`);
    throw error;
  } finally {
    await slack.done();
  }
}
