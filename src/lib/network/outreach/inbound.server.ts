import "server-only";

import { updateEmailJob } from "@/lib/email/runtime/store";
import { HARPER_EMAIL_FROM } from "@/lib/email/send";
import { EmailPermanentError, nowIso, type EmailAdmin, type EmailRow, type ReceivedEmail } from "@/lib/email/runtime/types";
import { UNSUBSCRIBE_SUBJECT, networkReplyAddresses, networkReplyToken, otherRecipients } from "./address";
import { networkSlackLog } from "./slack.server";
import { getThreadByReplyToken } from "./store.server";
import { handleInboundMail, stopThread } from "./turn.server";

type NetworkReplyContext = {
  admin: EmailAdmin; job: EmailRow; owner: string; inbound: EmailRow; received: ReceivedEmail;
  body: string; subject: string; sender: string; recipients: string[];
  /** 자동으로 보내진 메일이면 그 이유(email/runtime/transport.ts automaticEmailReason). */
  automated: string | null;
};

/**
 * /network 대화의 답장 주소(network+<토큰>@답장 도메인)로 온 메일. src/lib/email/runtime/reply.ts가 받는 주소를
 * 보고 여기로 넘긴다. Career의 사람 찾기·온보딩을 거치지 않는다: 토큰이 대화를 가리키고, 답은 /network의 Harper가 쓴다.
 * 끝난 job은 email_reply_jobs에 skipped(network_reply_handled)로 남는다. 답장 메일의 기록은 network_events에 있다.
 * 자동 메일은 다른 답장과 달리 여기까지 온다: 수신거부 버튼이 보내는 메일을 놓치지 않으려는 것이다.
 */
export async function processNetworkEmailReply(ctx: NetworkReplyContext): Promise<void> {
  const finish = (reason: string) => updateEmailJob(ctx.admin, "reply", ctx.job.id, ctx.owner, {
    status: "skipped", skip_reason: reason, processed_at: nowIso(), locked_at: null, locked_by: null,
  });
  const addresses = networkReplyAddresses(ctx.recipients);
  if (addresses.length !== 1) throw new EmailPermanentError(addresses.length ? "ambiguous_network_reply_alias" : "network_reply_alias_required");
  const token = networkReplyToken(addresses[0]);
  if (!token) throw new EmailPermanentError("invalid_network_reply_alias");
  const thread = await getThreadByReplyToken(token);
  if (!thread) return finish("network_reply_alias_not_found");
  // 메일 프로그램의 수신거부 버튼이 보내는 메일(첫 메일의 List-Unsubscribe mailto, 제목 unsubscribe). Harper가 읽지 않고 바로 닫는다.
  if (ctx.subject.trim().toLowerCase() === UNSUBSCRIBE_SUBJECT) {
    const slack = networkSlackLog(thread.id);
    await stopThread(thread.id, "mail_app", slack);
    await slack.done();
    return finish("network_unsubscribed");
  }
  // 그 밖의 자동 메일(부재중 응답 등)에는 답하지 않는다. 다른 답장과 같은 이유로 끝낸다.
  if (ctx.automated) throw new EmailPermanentError(ctx.automated);
  const attachments = (ctx.received.attachments ?? []).map((item) => item.filename.trim()).filter(Boolean);
  if (!ctx.body && !attachments.length) return finish("empty_body");

  await handleInboundMail({
    thread, jobId: String(ctx.job.id), from: ctx.sender, subject: ctx.subject.slice(0, 500), body: ctx.body.slice(0, 20_000),
    messageId: String(ctx.received.message_id ?? ctx.inbound.message_id ?? "").trim() || null, attachments,
    cc: otherRecipients(ctx.recipients, { sender: ctx.sender, harper: HARPER_EMAIL_FROM }),
  });
  await finish("network_reply_handled");
}
