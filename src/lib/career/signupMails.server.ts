/**
 * Harper's fixed emails around signup (Shaun 12/09; the 정답지 row "랜딩에서 회원가입, /career/onboarding 자료 제출 안하고
 * 이탈"). Only the name changes from person to person, so no model writes them:
 *
 * - The welcome, as soon as the signup form is finished (/api/talent/onboarding/start). A signup finished by an email
 *   reply gets no welcome email: Harper's reply to that email carries it (welcomeFacts).
 * - Two emails to someone who made an account and left the signup form unfinished: the next morning, and three days
 *   later. They are the two default runs such a person gets (career_signup_contact_runs); a run whose person came
 *   through a Harper email is written by Harper instead, from that email (background/signupMailRun.ts). Someone who
 *   started on a /jobs posting's card gets their /jobs version (Shaun 12/10): it names the posting and links back to
 *   its card, where /jobs sign-ups finish (signupDestination.ts).
 *
 * Each email is sent once per key (the provider's idempotency key) and recorded in career_email_messages, so Harper
 * reads what it sent when they reply.
 */
import { createHash } from "node:crypto";
import { careerEmailChoiceHref } from "@/lib/email/choiceLinks";
import { mailCallName } from "@/lib/email/callName";
import { normalizeEmailAddress } from "@/lib/email/parse";
import { renderReplyEmail } from "@/lib/email/runtime/format";
import { emailLocale, ensureReplyAlias, recordEmailAudit } from "@/lib/email/runtime/store";
import { EmailPermanentError } from "@/lib/email/runtime/types";
import { getDefaultResendFromEmail, sendResendEmail } from "@/lib/email/send";
import { opensReplyComposeFor } from "@/lib/email/replyComposeMx";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";
import { isTestTalentAccount } from "@/lib/testAccounts";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { postingCardDestination } from "./signupDestination";
import {
  careerEmailUnsubscribeHeaders,
  careerEmailUnsubscribeUrl,
  fetchCareerEmailSubscribed,
} from "./careerEmailSubscription.server";

type Locale = "ko" | "en";
export type FixedMail = { subject: string; body: string };

const site = (path: string) => new URL(path, getConfiguredPublicSiteUrl()).href;

const choices = (values: string[]) =>
  `[[CAREER_CHOICE_BUTTONS]]\n${JSON.stringify({ choices: values })}\n[[/CAREER_CHOICE_BUTTONS]]`;

const CAPABILITIES: Record<Locale, (name: string) => string> = {
  ko: (name) => `저는 ${name}님께 관심을 가지실만한 기회를 찾고, 일에만 집중하실 수 있게 회사 조사와 설명, 그리고 지원까지 대신 해드릴 수 있어요.`,
  en: () => "I look for opportunities you'd care about and, so you can stay focused on your work, research and explain the companies and even apply for you.",
};

const MORE: Record<Locale, string> = {
  ko: [
    "혹은 원하신다면 이런 것들도 할 수 있어요!",
    "",
    "- 관심있으신 도메인 혹은 회사들에서 좋은 기회가 보이면 바로 알려드려요.",
    "- 저와 직접 소통하는 회사들 중 맞는 곳이 있으면 바로 서로를 소개하고 연결해드릴 수도 있어요.",
  ].join("\n"),
  en: [
    "If you'd like, I can also:",
    "",
    "- Tell you right away when a good opportunity opens in the fields or companies you care about.",
    "- Introduce you directly to a company I talk with, when it's a good fit for both of you.",
  ].join("\n"),
};

/** The welcome email, and what Harper's reply carries when an email reply finished the signup instead. */
export function welcomeMail(locale: Locale, name: string): FixedMail {
  const career = site("/career");
  if (locale === "en")
    return {
      subject: `Welcome, ${name}! I'm Harper, the agent for your career`,
      body: [
        `Welcome! I'm Harper, the agent for your career, and I'm glad to be working with you, ${name}.`,
        CAPABILITIES.en(name),
        MORE.en,
        `I'm sending you my first message separately in Harper. [Open Harper](${career})`,
        "When I find a good opportunity, I'll email you about it. Reply to any of my emails to talk with me directly.",
        "Harper",
      ].join("\n\n"),
    };
  return {
    subject: `${name}님, 함께 하시게 된 걸 환영해요`,
    body: [
      `${name}님, 함께 하시게 된 걸 환영해요. 앞으로 함께 ${name}님 커리어를 챙길 Harper예요.`,
      CAPABILITIES.ko(name),
      MORE.ko,
      `첫 메시지는 Harper 화면에 따로 보내 드려요. [Harper에서 보기](${career})`,
      "좋은 기회가 보이면 이 메일로 알려 드릴게요. 받으신 메일에 답장하시면 저와 바로 이야기하실 수 있어요.",
      "Harper",
    ].join("\n\n"),
  };
}

/**
 * The /jobs posting someone started signing up on, named as its page shows it: the public title and the company name
 * the posting carries (an alias or an anonymous posting's alias, never the Role's real company).
 */
export type SignupPosting = { slug: string; title: string; company: string };

/**
 * The two emails to an unfinished signup. signedUp says when they made the account, relative to the send: the first
 * email thanks them for signing up "yesterday" only when it was. With a posting, the /jobs version: the first email
 * opens with the posting their signup started on, both send them back to its card, and the second leaves out the text
 * for an AI (the card takes a resume or LinkedIn, not an AI's summary).
 */
export function signupMail(
  locale: Locale, n: 1 | 2, name: string, signedUp: "today" | "yesterday" | "earlier", posting?: SignupPosting | null,
): FixedMail {
  const card = posting ? postingCardDestination(posting.slug) : null;
  const join = card ? site(`${card.pathname}?${new URLSearchParams(card.query)}`) : site("/career/join");
  const aiImport = site("/career/join?materials=ai");
  if (locale === "en") {
    const buttons = choices(["I'll tell you what I do now and what I'd like to do next", "I'll send my LinkedIn"]);
    const when = signedUp === "yesterday" ? " yesterday" : signedUp === "today" ? " today" : "";
    if (n === 1)
      return {
        subject: `[1/2] Hi ${name}, I'm Harper, here to work on your career with you`,
        body: [
          posting
            ? `Hi ${name}, you started signing up from the ${posting.title} posting${posting.company ? ` at ${posting.company}` : ""}${when}, but it isn't finished yet. A resume or LinkedIn is all you need to continue.`
            : `Hi ${name}, thank you for signing up for Harper${when}. I don't know enough about you yet to pick roles worth recommending, and sending a few without a reason would only take your time, so I'm writing to ask first.`,
          CAPABILITIES.en(name),
          "Just reply to this email with your LinkedIn URL or your resume, and I'll let you know whenever a good opportunity comes up.",
          MORE.en,
          `You can pick up where you left off with [Continue signing up](${join}), but a reply works just as well.`,
          "Whichever is easier for you.",
          "Harper",
          buttons,
        ].join("\n\n"),
      };
    return {
      subject: `[2/2] ${name}, here is all your background is used for`,
      body: [
        "Maybe you hesitated to send your background, or had nothing to share right then, so I'm writing once more.",
        `What you send is used only to find roles that fit you. It goes to a company only if you pick that company, and only after you say yes.`,
        "If a link or a file is a hassle, a line or two about what you do now and what you'd like to do next is enough. For example: \"I work in ○○ as a ○○, and next I'd like to take on something bigger.\"",
        ...(posting ? [] : [
          "If you use an AI assistant, you can paste the text at the link below into it and reply with its answer as it is. It asks the AI to leave out your phone number and email.",
          `[See the text for your AI](${aiImport})`,
        ]),
        "You're busy, so I won't email you about this again until you reply.",
        "I'll help as soon as you answer.",
        "Thank you,\nHarper",
        buttons,
      ].join("\n\n"),
    };
  }
  const buttons = choices(["지금 하는 일, 다음에 해보고 싶은일 알려드릴게요", "링크드인 링크 보낼게요"]);
  const when = signedUp === "yesterday" ? "어제 " : signedUp === "today" ? "오늘 " : "";
  if (n === 1)
    return {
      subject: `[1/2] 안녕하세요, ${name}님. 앞으로 ${name}님 커리어를 맡아 함께 일할 Harper예요.`,
      body: [
        posting
          ? `${name}님, ${when}${[posting.company, posting.title].filter(Boolean).join(" ")} 공고에서 가입을 시작하셨는데 아직 마무리되지 않았어요. 이력서나 링크드인만 있으면 이어서 진행할 수 있어요.`
          : `${name}님, ${when}Harper에 가입해주셔서 감사합니다. 다만 지금 제가 아는 정보가 부족해서, 아직 추천을 드릴 만한 자리를 고르지 못했어요. 근거 없이 몇 개 보내 드리면 ${name}님 시간만 뺏을 것 같아서 먼저 여쭤보려고 메일 드려요.`,
        CAPABILITIES.ko(name),
        "이 메일에 링크드인 주소 혹은 이력서만 답장으로 보내 주세요. 바로 좋은 기회가 보일 때마다 알려 드릴게요.",
        MORE.ko,
        `[가입 이어 하기](${join}) 링크로 이어 하셔도 되지만, 답장만 보내셔도 괜찮아요.`,
        "편하신 방법으로 진행해주세요.",
        "Harper",
        buttons,
      ].join("\n\n"),
    };
  return {
    subject: `[2/2] ${name}님, 보내 주신 이력은 이렇게만 써요`,
    body: [
      "이력을 보내기가 망설여지셨거나, 당장 공유할 자료가 없었을 수 있을 것 같아서 다시 연락드려요.",
      `보내 주신 이력은 ${name}님께 맞는 자리를 찾는 데만 써요. 회사에는 ${name}님이 고른 곳에만, 허락하신 뒤에 보내요.`,
      "링크나 파일이 번거로우시면 지금 하시는 일과 다음에 해 보고 싶은 일을 한두 줄로만 적어 주셔도 충분해요. 예를 들면 \"지금 ○○ 분야에서 ○○ 역할을 맡고 있고, 다음엔 더 큰 범위의 일을 해 보고 싶어요\"처럼요.",
      ...(posting ? [] : [
        "쓰시는 AI가 있으면 아래 링크의 글을 붙여 넣고, 받은 답을 그대로 답장에 붙여 주셔도 돼요. 전화번호나 메일은 빼 달라고 적어 두었어요.",
        `[AI에 붙여 넣을 글 보기](${aiImport})`,
      ]),
      "바쁘실테니, 답장하시기 전까지는 더이상 메일 보내지 않을게요.",
      "답해 주시는 대로 바로 도와드릴게요.",
      "감사합니다.\nHarper",
      buttons,
    ].join("\n\n"),
  };
}

/**
 * The /jobs posting their first signup record points to (the one signupDestination sends them back to), named as its
 * page shows it. Null for a signup that didn't start on a posting, and when the posting's row is gone: they get the
 * emails everyone else gets.
 */
export async function readSignupPosting(admin: TalentAdminClient, userId: string): Promise<SignupPosting | null> {
  const db = admin as any;
  const first = await db.from("logs").select("meta_data").eq("user_id", userId).eq("type", "career_signup_completed")
    .order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (first.error) throw new Error(first.error.message);
  const { parseOfficialJobSignupLandingSlug } = await import("./postOnboardingContext");
  const slug = parseOfficialJobSignupLandingSlug(first.data?.meta_data?.landingPath);
  if (!slug) return null;
  // The posting row as /jobs shows it, published or not: a posting taken down since keeps the name they saw.
  const job = await db.from("official_jobs").select("slug,role_title,company_name").eq("slug", slug).maybeSingle();
  if (job.error) throw new Error(job.error.message);
  const title = String(job.data?.role_title ?? "").trim();
  return title ? { slug: String(job.data.slug), title, company: String(job.data.company_name ?? "").trim() } : null;
}

/** How the emails call them: the name they gave, else the part of their address before the @. */
export function signupCallName(name: string | null | undefined, email: string | null | undefined) {
  const called = mailCallName(name);
  if (called) return called;
  return String(email ?? "").split("@")[0]?.trim() || "";
}

const KST_DAY = (at: number) => new Date(at + 9 * 3600_000).toISOString().slice(0, 10);
/** When they signed up, relative to now, in Asia/Seoul days. */
export function signedUpWhen(signedUpAt: string | null | undefined, now = Date.now()): "today" | "yesterday" | "earlier" {
  const at = Date.parse(String(signedUpAt ?? ""));
  if (!Number.isFinite(at)) return "earlier";
  if (KST_DAY(at) === KST_DAY(now)) return "today";
  return KST_DAY(at) === KST_DAY(now - 86_400_000) ? "yesterday" : "earlier";
}

export type FixedMailRecipient = { to: string; locale: Locale; name: string; signedUpAt: string | null };

/** Who the email goes to, or why it doesn't: no address, a deleted account, a test account, or unsubscribed. */
export async function readFixedMailRecipient(
  admin: TalentAdminClient, userId: string, options: { respectUnsubscribe: boolean },
  deps: { isTestAccount: typeof isTestTalentAccount } = { isTestAccount: isTestTalentAccount },
): Promise<FixedMailRecipient | { unavailable: string }> {
  const db = admin as any;
  const [talent, setting] = await Promise.all([
    db.from("talent_users").select("email,name,deleted_at,created_at").eq("user_id", userId).maybeSingle(),
    db.from("talent_setting").select("setting_locale,preferred_locale").eq("user_id", userId).maybeSingle(),
  ]);
  if (talent.error) throw talent.error;
  if (setting.error) throw setting.error;
  const to = normalizeEmailAddress(talent.data?.email);
  if (!to || talent.data?.deleted_at) return { unavailable: "no_recipient" };
  if (await deps.isTestAccount(userId)) return { unavailable: "test_account" };
  if (options.respectUnsubscribe && !(await fetchCareerEmailSubscribed({ admin, userId }))) return { unavailable: "unsubscribed" };
  return {
    to, locale: emailLocale(setting.data), name: signupCallName(talent.data?.name, to),
    signedUpAt: talent.data?.created_at ?? null,
  };
}

/**
 * Sends one fixed email from Harper's reply address, so a reply reaches Harper, and records it. key is stable for the
 * email (a retry sends nothing new); auditId is the UUID it is recorded under. With runId, the email also goes into
 * the conversation as Harper's mail from that run, as the emails Harper writes do (finish_career_agent_email), so
 * Harper's later turns and the reply routing see it.
 */
export async function sendFixedCareerMail(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  recipient: FixedMailRecipient;
  mail: FixedMail;
  mailType: string;
  key: string;
  auditId: string;
  runId?: string;
}, deps: { send: typeof sendResendEmail; replyAlias: typeof ensureReplyAlias; opensCompose: typeof opensReplyComposeFor } = {
  send: sendResendEmail, replyAlias: ensureReplyAlias, opensCompose: opensReplyComposeFor,
}) {
  const { admin, userId, recipient, mail } = args;
  const replyTo = await deps.replyAlias(admin, userId, args.conversationId);
  const unsubscribeUrl = careerEmailUnsubscribeUrl(userId);
  const from = getDefaultResendFromEmail();
  let sent: { id?: string };
  try {
    sent = await deps.send({
      from, to: recipient.to, replyTo, subject: mail.subject,
      ...renderReplyEmail(mail.body, {
        footer: recipient.locale,
        unsubscribeUrl,
        choiceHref: careerEmailChoiceHref({
          talentId: userId, recipient: recipient.to, replyTo, subject: mail.subject,
          opensCompose: await deps.opensCompose(recipient.to),
        }),
      }),
      headers: careerEmailUnsubscribeHeaders(unsubscribeUrl),
      idempotencyKey: args.key,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    if (error instanceof EmailPermanentError) return { status: "unavailable" as const, reason: error.message };
    throw error;
  }
  if (!sent.id) throw new Error("Email provider returned no receipt");
  const sentAt = new Date().toISOString();
  const messageId = args.runId
    ? await conversationMail(admin, { userId, conversationId: args.conversationId, runId: args.runId, key: args.key, mail, sentAt })
    : null;
  await recordEmailAudit(admin, {
    id: args.auditId, talent_id: userId, ...(messageId ? { talent_message_id: messageId } : {}),
    direction: "outbound", mail_type: args.mailType, status: "sent",
    from_email: from, to_email: recipient.to, subject: mail.subject, body_text: mail.body, occurred_at: sentAt,
    metadata: { replyTo, resendEmailId: sent.id, fixedMail: args.key, ...(args.runId ? { discoveryRunId: args.runId } : {}) },
  });
  return { status: "sent" as const, resendEmailId: sent.id };
}

/** Harper's mail in the conversation, once per email: a retry finds the one it wrote. */
async function conversationMail(admin: TalentAdminClient, args: {
  userId: string; conversationId: string; runId: string; key: string; mail: FixedMail; sentAt: string;
}) {
  const db = admin as any;
  const prior = await db.from("talent_messages").select("id").eq("user_id", args.userId)
    .eq("conversation_id", args.conversationId).eq("message_type", "mail").eq("payload->>fixedMail", args.key)
    .limit(1).maybeSingle();
  if (prior.error) throw prior.error;
  if (prior.data?.id) return Number(prior.data.id);
  const inserted = await db.from("talent_messages").insert({
    user_id: args.userId, conversation_id: args.conversationId, role: "assistant", message_type: "mail",
    content: args.mail.body,
    payload: { discoveryRunId: args.runId, subject: args.mail.subject, sentAt: args.sentAt, fixedMail: args.key },
  }).select("id").single();
  if (inserted.error) throw inserted.error;
  return Number(inserted.data.id);
}

/** A stable UUID for an email's record, from its key (career_email_messages ids are UUIDs). */
export function fixedMailAuditId(key: string) {
  const hex = createHash("sha256").update(`career-fixed-mail:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
