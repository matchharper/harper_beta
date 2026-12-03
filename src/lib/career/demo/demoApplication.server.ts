import "server-only";
import { after } from "next/server";
import { setTimeout as delay } from "node:timers/promises";
import { getCareerDevSqlClient } from "@/lib/career/devSql";
import { appendHarperEmailFooterText, renderEmailBodyHtmlWithHarperFooter } from "@/lib/email/harperFooter";
import { emailLocale } from "@/lib/email/runtime/store";
import { createEmailReplyAlias } from "@/lib/email/inbound";
import { getDefaultResendFromEmail, sendResendEmail } from "@/lib/email/send";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/server";
import type { CareerDemoAccount } from "./demoContract";
import { readDemoFixture, type ApplicationFixture, type DemoMessage } from "./demoFixtures.server";
import { insertReplyMessages, readLiveTurn, replaceFormIds, stopLiveTurn } from "./demoReplay.server";

// Time to close the window before the finished preparation appears.
const FINISH_DELAY_MS = 12_000;

/** After the person closes the window: the live application work ends, the
 * completed preparation of a real run appears with its approval form, and
 * Harper's "ready" email goes out. Nothing is sent to the company. */
export async function finishCareerDemoApplication(account: CareerDemoAccount, origin: string) {
  const fixture = await readDemoFixture<ApplicationFixture>("application");
  if (!fixture) throw new Error("지원 결과 데이터가 없습니다.");
  const turn = await readLiveTurn(getCareerDevSqlClient(), account.id);
  after(async () => {
    try {
      await delay(FINISH_DELAY_MS);
      await completeApplication(fixture, turn, account, origin);
    } catch (error) {
      console.error("[career-demo] finish application failed", error);
    }
  });
  return { replyId: turn.replyId, finishesInSeconds: FINISH_DELAY_MS / 1000, company: fixture.companyName };
}

export async function completeApplication(
  fixture: ApplicationFixture,
  turn: Awaited<ReturnType<typeof readLiveTurn>>,
  account: CareerDemoAccount,
  origin: string
) {
  const sql = getCareerDevSqlClient();
  const userId = turn.userId;
  await stopLiveTurn(turn, sql);
  // The notice sits above the prepared forms in the chat, as the first thing the person sees on return.
  const mail = await insertReadyMailMessage(fixture, account, turn.conversationId, origin);
  const [document] = await sql`select id, revision, file_name from public.talent_documents
    where talent_id = ${userId}::uuid and not coalesce(is_deleted, false) order by created_at desc limit 1`.catch(() => []);
  await insertReplyMessages({
    turn,
    messages: fixture.messages,
    sql,
    prepare: (message: DemoMessage, idMap) => {
      if (fixture.sourceEmail) {
        message = JSON.parse(JSON.stringify(message).replaceAll(fixture.sourceEmail, account.email));
      }
      if (message.message_type === "career_form") {
        const payload = { ...message.payload };
        // The form belongs to this conversation only: no links to the captured
        // account's work or browser, and its résumé is this account's own.
        payload.relatedRefs = (payload.relatedRefs ?? []).filter((ref: { type: string }) => ref.type === "role" || ref.type === "url");
        payload.items = (payload.items ?? []).flatMap((item: Record<string, any>) => {
          if (item.type !== "document") return [item];
          if (!document) return [];
          return [{ ...item, content: { documentId: document.id, revision: document.revision ?? 1, fileName: document.file_name } }];
        });
        return { ...message, payload };
      }
      // Documents Harper drafted belong to the captured account; name them without a link.
      const content = replaceFormIds(message.content, idMap).replace(/\[([^\]]+)\]\(documentId:[^)]+\)/g, "**$1**");
      return { ...message, content };
    },
  });
  if (fixture.roleId) {
    await sql`update public.talent_opportunity_recommendation set feedback = coalesce(feedback, 'positive'),
        saved_stage = coalesce(saved_stage, 'saved'), updated_at = now()
      where talent_id = ${userId}::uuid and role_id = ${fixture.roleId}::uuid`;
  }
  await sendReadyEmail(fixture, account, turn.conversationId, mail);
}

async function insertReadyMailMessage(
  fixture: ApplicationFixture,
  account: CareerDemoAccount,
  conversationId: string,
  origin: string
) {
  const body = fixture.email.body.replaceAll("{{link}}", `${origin}/career/chat`);
  const sentAt = new Date().toISOString();
  const { error } = await getTalentSupabaseAdmin().from("talent_messages").insert({
    user_id: account.id,
    conversation_id: conversationId,
    role: "assistant",
    message_type: "mail",
    content: body,
    payload: { subject: fixture.email.subject, sentAt },
  } as never);
  if (error) throw error;
  return { body, sentAt };
}

async function sendReadyEmail(
  fixture: ApplicationFixture,
  account: CareerDemoAccount,
  conversationId: string,
  { body, sentAt }: { body: string; sentAt: string }
) {
  const admin = getTalentSupabaseAdmin();
  const userId = account.id;
  const [replyAlias, setting] = await Promise.all([
    createEmailReplyAlias({ admin, conversationId, userId }),
    (admin.from as any)("talent_setting").select("setting_locale,preferred_locale").eq("user_id", userId).maybeSingle(),
  ]);
  if (setting.error) throw setting.error;
  const locale = emailLocale(setting.data);
  const text = appendHarperEmailFooterText(body, locale);
  const result = await sendResendEmail({
    headers: { "X-Harper-Mail-Type": "career_agent", "X-Harper-Talent-Id": userId },
    html: renderEmailBodyHtmlWithHarperFooter(body, locale),
    idempotencyKey: `career-demo-application:${conversationId}:${sentAt}`,
    replyTo: replyAlias.address,
    subject: fixture.email.subject,
    text,
    to: account.email,
  });
  await admin.from("career_email_messages").insert({
    body_text: body,
    direction: "outbound",
    from_email: getDefaultResendFromEmail(),
    mail_type: "career_agent",
    metadata: { demo: true, replyTo: replyAlias.address, resendEmailId: result.id ?? null },
    occurred_at: sentAt,
    status: "sent",
    subject: fixture.email.subject,
    talent_id: userId,
    to_email: account.email,
  } as never);
}
