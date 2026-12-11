import "server-only";

import { parseGtmResendDeliveryEvent, type ResendDeliveryEventPayload } from "@/lib/contentsEngine/resendDelivery";
import { parseResendEmailOpenedEvent, type ResendEmailOpenedEventPayload } from "@/lib/email/openTracking";
import { networkSlackLog, slackPlain } from "./slack.server";
import { addEvent, findSentMail, getThread, getThreadByCode, hasRecentEvent, stampThread, updateThread } from "./store.server";
import { suppressAddress } from "./turn.server";

/**
 * 보낸 연락이 어디까지 갔는지: 메일을 열었는지(Resend webhook), 메일 속 링크로 /network에 들어왔는지, 요청 버튼을
 * 눌렀는지(/api/network/track), 메일이 닿지 않았는지(Resend webhook). 제출과 답장은 turn.server.ts가 적는다.
 * 처음 일어난 때는 대화의 칸(opened_at …)에, 일어난 일은 대화 기록에 한 줄로 남기고 Slack에도 남긴다.
 */

/** 같은 사람이 새로고침하거나 다시 눌러도 이 시간 안에는 한 줄만 남긴다. */
const PAGE_EVENT_WINDOW_MS = 30 * 60_000;

const PAGE_EVENTS = {
  visit: { stamp: "visited_at", log: ":link: 메일 속 링크로 /network에 들어옴" },
  cta: { stamp: "cta_at", log: ":point_up_2: 요청 쓰기 버튼을 누름" },
} as const;
export type PageEvent = keyof typeof PAGE_EVENTS;

/** 메일 속 링크(/network?d=<코드>)로 들어온 사람의 방문·버튼. 코드가 가리키는 대화가 없으면 아무것도 하지 않는다. */
export async function recordPageEvent(code: string, type: PageEvent): Promise<boolean> {
  const thread = await getThreadByCode(code);
  if (!thread) return false;
  if (await hasRecentEvent(thread.id, type, new Date(Date.now() - PAGE_EVENT_WINDOW_MS).toISOString())) return true;
  const { event } = await addEvent({ threadId: thread.id, type });
  await stampThread(thread.id, PAGE_EVENTS[type].stamp, event.createdAt);
  const slack = networkSlackLog(thread.id);
  slack.say(PAGE_EVENTS[type].log);
  await slack.done();
  return true;
}

/** Resend의 email.opened. /network 메일이 아니면 handled: false(다른 처리기가 본다). 메일 한 통에 한 줄만 남긴다. */
export async function recordMailOpened(payload: ResendEmailOpenedEventPayload): Promise<{ handled: boolean }> {
  const parsed = parseResendEmailOpenedEvent(payload);
  const mail = await findSentMail(parsed.resendEmailId);
  if (!mail) return { handled: false };
  const { inserted } = await addEvent({
    threadId: mail.threadId, type: "open", subject: mail.subject, meta: { resendId: parsed.resendEmailId, openedAt: parsed.openedAt },
    dedupeKey: `open:${parsed.resendEmailId}`,
  });
  if (inserted) {
    await stampThread(mail.threadId, "opened_at", parsed.openedAt);
    const slack = networkSlackLog(mail.threadId);
    slack.say(`:eyes: 메일을 엶${mail.subject ? ` · ${slackPlain(mail.subject)}` : ""}`);
    await slack.done();
  }
  return { handled: true };
}

/**
 * Resend의 반송·신고·실패. 끝난 결과(영구 반송, 신고, 실패)만 적는다. 반송·신고된 주소에는 더 보내지 않고,
 * Harper의 다른 연락도 가지 않게 공용 목록에 올린다. 실패는 주소 탓이 아니라 대화를 닫지 않는다.
 */
export async function recordMailDelivery(payload: ResendDeliveryEventPayload): Promise<{ handled: boolean }> {
  const parsed = parseGtmResendDeliveryEvent(payload);
  const mail = await findSentMail(parsed.providerMessageId);
  if (!mail) return { handled: false };
  if (parsed.eventType === "email.delivery_delayed" || !parsed.permanent) return { handled: true };
  const status = parsed.eventType === "email.complained" ? "complained" : parsed.eventType === "email.failed" ? "failed" : "bounced";
  const { inserted } = await addEvent({
    threadId: mail.threadId, type: "bounce", subject: mail.subject, body: parsed.diagnosticCode.slice(0, 500),
    meta: { status, resendId: parsed.providerMessageId }, dedupeKey: `bounce:${parsed.providerMessageId}:${status}`,
  });
  if (!inserted) return { handled: true };
  const thread = await getThread(mail.threadId);
  if (thread && status !== "failed") {
    await updateThread(thread.id, { status: status === "complained" ? "stopped" : "bounced", stopped_at: parsed.occurredAt });
    await suppressAddress(parsed.recipientEmail || thread.email, status);
  }
  const label = status === "complained" ? "스팸으로 신고됨" : status === "failed" ? "메일 발송 실패" : "메일이 반송됨";
  const slack = networkSlackLog(mail.threadId);
  slack.say(`:warning: ${label} · ${slackPlain(parsed.diagnosticCode.slice(0, 300))}`);
  await slack.done();
  return { handled: true };
}
