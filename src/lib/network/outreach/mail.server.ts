import "server-only";

import { HARPER_EMAIL_FROM, getResendEmail, sendResendEmail } from "@/lib/email/send";
import type { MailKind } from "@/lib/email/feedbackId";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { UNSUBSCRIBE_SUBJECT, networkReplyAddress } from "./address";
import { mailHtml } from "./mail";

/** 메일 프로그램의 수신거부 버튼과 확인 페이지(src/app/api/email/network-unsubscribe). 토큰은 그 대화의 답장 주소 토큰이다. */
export function networkUnsubscribeUrl(replyToken: string): string {
  const url = new URL("/api/email/network-unsubscribe", getConfiguredPublicSiteUrl());
  url.searchParams.set("t", replyToken);
  return url.toString();
}

/**
 * /network 메일 한 통을 보낸다. 보내는 주소는 Harper의 주소 그대로(`Harper <hello@matchharper.com>`)이고,
 * 답장은 Reply-To(이 대화의 주소, ./address.ts)로 돌아온다. hello@ 메일함은 아무도 읽지 않아도 된다.
 *
 * idempotencyKey는 대화 기록의 그 메일 줄 id다. 같은 줄을 다시 보내도(다시 시도된 job) Resend가 24시간 동안
 * 같은 메일로 보고 한 번만 보낸다.
 */
export async function sendThreadMail(args: {
  to: string; subject: string; body: string; replyToken: string; eventId: string; kind: MailKind;
  headers?: Record<string, string>;
  /** 함께 받는 사람(상대가 마지막 메일에 함께 넣은 사람). */
  cc?: string[];
  /** 처음 보내는 메일(상대가 요청하지 않은 메일)에는 메일 프로그램의 수신거부 버튼이 쓸 주소를 붙인다(한 번 누르는 페이지와 mailto). */
  unsolicited?: boolean;
}): Promise<{ resendId: string; messageId: string | null }> {
  const replyTo = networkReplyAddress(args.replyToken);
  const sent = await sendResendEmail({
    from: HARPER_EMAIL_FROM,
    to: args.to,
    ...(args.cc?.length ? { cc: args.cc } : {}),
    subject: args.subject,
    text: args.body,
    html: mailHtml(args.body),
    replyTo,
    headers: {
      ...args.headers,
      ...(args.unsolicited ? {
        "List-Unsubscribe": `<${networkUnsubscribeUrl(args.replyToken)}>, <mailto:${replyTo}?subject=${UNSUBSCRIBE_SUBJECT}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      } : {}),
    },
    idempotencyKey: `network-mail:${args.eventId}`,
    mailKind: args.kind,
  });
  if (!sent.id) throw new Error("Resend가 메일 id 없이 답했어요.");
  // Message-ID는 다음 메일을 같은 대화로 묶는 데만 쓴다. 못 읽어도 메일은 이미 나갔다.
  const messageId = sent.message_id?.trim()
    || await getResendEmail(sent.id).then((email) => email.message_id?.trim() || null).catch(() => null);
  return { resendId: sent.id, messageId };
}
