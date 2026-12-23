import { hasDeliveredCareerContact } from "@/lib/career/background/contactHistory";
import { companyReplyAddresses } from "../companyAlias";
import {
  finishCompanyEmailReply,
  processCompanyEmailReply,
} from "./companyReply";
import { processExternalCandidateReply } from "./externalReply";
import { externalCandidateReplyAddresses } from "@/lib/org/agent/externalInvite";
import { networkReplyAddresses } from "@/lib/network/outreach/address";
import { headhunterReplyAddresses } from "@/lib/headhunter/address";
import { guestReplyAddresses } from "@/lib/connections/guestAddress";
import { runCareerChatTurn } from "@/lib/career/chatTurn";
import { dispatchCareerCheckpoint } from "@/lib/career/agentContinuation";
import { emailAssistantModel } from "./model";
import { isOpsEmailTest, keepOwnConversationNewest, opsEmailTestInput } from "./opsTest";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { loadEmailReferenceContext, threadSubject } from "./context";
import {
  buildReplySubject,
  htmlToPlainText,
  normalizeAddressList,
  normalizeEmailAddress,
  stripQuotedEmailText,
} from "@/lib/email/parse";
import { getDefaultResendFromEmail, getResendEmail } from "@/lib/email/send";
import { careerEmailChoiceHref } from "@/lib/email/choiceLinks";
import { opensReplyComposeFor } from "@/lib/email/replyComposeMx";
import { getCareerOnboardingChecklistCoverage } from "@/lib/talentOnboarding/calls";
import { buildOnboardingRuntimeStateSection } from "@/lib/career/prompts/conversationSections";
import { commitDeliveredProcessClosureNotices } from "@/lib/talentOnboarding/processClosureNotice";
import {
  getReceivedEmail,
  getReceivedAttachments,
  normalizeAttachments,
  automaticEmailReason,
  namesNoEarlierMessage,
  replyHeaders,
  deliverEmail,
  type EmailDelivery,
} from "./transport";
import { adaptEmailPromptBlocks } from "./prompt";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";
import { buildEmailReplyEvent } from "@/lib/career/events/builders";
import { storeEmailImageInputs } from "./images";
import {
  EMAIL_SHARED_TOOL_NAMES,
  emailToolSelection,
  executeEmailTool,
  emailCoachingContext,
} from "./tools";
import { renderReplyEmail } from "./format";
import {
  processEmailFirstOnboarding,
  processSignupFollowup,
  signupFollowupContext,
  startCareerFromEmailReply,
} from "./onboarding";
import {
  emailAuditId,
  processIntroCapture,
  processReferralIntro,
  deliverSavedReferral,
} from "./special";
import {
  assertEmailLease,
  ensureEmailConversation,
  ensureReplyAlias,
  persistReplyMessage,
  readRow,
  recordEmailAudit,
  resolveEmailIdentity,
  updateEmailJob,
  updateRow,
} from "./store";
import {
  EmailPermanentError,
  asObject,
  nowIso,
  type EmailAdmin,
  type EmailJobContext,
  type EmailRow,
  type ReceivedEmail,
} from "./types";

export async function processEmailReply(
  admin: EmailAdmin,
  job: EmailRow,
  owner: string
) {
  const opsTest = opsEmailTestInput(job);
  if (
    !opsTest &&
    job.resend_email_id &&
    asObject(asObject(job.metadata).delivery).to
  ) {
    if (asObject(job.metadata).companyEmail)
      await finishCompanyEmailReply(admin, job, owner);
    else await finishEmailReply(admin, job, owner);
    return;
  }
  if (
    job.kind === "referral_intro" &&
    Array.isArray(asObject(asObject(job.metadata).referralDeliveries).items)
  ) {
    await deliverSavedReferral(admin, job, owner);
    return;
  }
  const inbound = await readRow(
    admin,
    "email_inbound_events",
    job.inbound_event_id
  );
  if (!inbound) throw new EmailPermanentError("inbound_event_not_found");
  const metadata = asObject(job.metadata);
  const testEmail =
    opsTest ??
    (job.kind === "referral_intro"
      ? asObject(asObject(metadata.referralIntro).email)
      : {});
  const received = Object.keys(testEmail).length
    ? { ...testEmail, attachments: normalizeAttachments(testEmail.attachments) }
    : await getReceivedEmail(inbound.provider_email_id);
  const sender = normalizeEmailAddress(
    String(received.from ?? inbound.from_email ?? "")
  );
  if (!sender) throw new EmailPermanentError("missing_sender");
  const fullBody =
    String(received.text ?? "").trim() ||
    htmlToPlainText(String(received.html ?? ""));
  const body = stripQuotedEmailText(fullBody);
  const subject = String(received.subject ?? inbound.subject ?? "");
  const recipients = [
    ...normalizeAddressList(received.to),
    ...normalizeAddressList(received.cc),
    ...normalizeAddressList(inbound.to_addresses),
    ...normalizeAddressList(inbound.cc_addresses),
  ];
  // A /network thread takes its own automatic mail: the mail app's unsubscribe button sends one to the thread's address.
  const toNetworkThread =
    (networkReplyAddresses(recipients).length > 0 || Boolean(metadata.networkEmail)) &&
    !companyReplyAddresses(recipients).length && !metadata.companyEmail &&
    !externalCandidateReplyAddresses(recipients).length && !metadata.externalCandidateEmail;
  // AI 헤드헌터(headhunter/)의 대화: 수신거부 버튼 메일까지 그쪽에서 받는다.
  const toHeadhunter =
    (headhunterReplyAddresses(recipients).length > 0 || Boolean(metadata.headhunterEmail)) && !toNetworkThread &&
    !companyReplyAddresses(recipients).length && !metadata.companyEmail &&
    !externalCandidateReplyAddresses(recipients).length && !metadata.externalCandidateEmail;
  // Someone who is not a member, answering a request that reached them (src/lib/connections/guests.ts). Takes its own
  // automatic mail too: the mail app's unsubscribe button sends one to this address.
  const toGuest =
    (guestReplyAddresses(recipients).length > 0 || Boolean(metadata.guestEmail)) && !toNetworkThread && !toHeadhunter &&
    !companyReplyAddresses(recipients).length && !metadata.companyEmail &&
    !externalCandidateReplyAddresses(recipients).length && !metadata.externalCandidateEmail;
  const automated = automaticEmailReason(received, getDefaultResendFromEmail());
  if (automated && !toNetworkThread && !toHeadhunter && !toGuest) throw new EmailPermanentError(automated);
  const special = {
    admin,
    job,
    owner,
    inbound,
    received,
    body,
    subject,
    sender,
    recipients,
  };
  if (companyReplyAddresses(recipients).length || metadata.companyEmail)
    return processCompanyEmailReply({ ...special, fullBody });
  if (externalCandidateReplyAddresses(recipients).length || metadata.externalCandidateEmail)
    return processExternalCandidateReply(special);
  if (toHeadhunter) {
    const { processHeadhunterEmailReply } = await import("@/lib/headhunter/inbound.server");
    return processHeadhunterEmailReply({ ...special, automated });
  }
  if (toGuest) {
    const { processGuestEmailReply } = await import("@/lib/career/harper/guestInbound");
    return processGuestEmailReply({ ...special, automated });
  }
  if (toNetworkThread) {
    // Loaded only for a /network reply: its modules are server-only, and the rest of this runtime stays importable without them.
    const { processNetworkEmailReply } = await import("@/lib/network/outreach/inbound.server");
    return processNetworkEmailReply({ ...special, automated });
  }
  if (job.kind === "org_intro_capture") return processIntroCapture(special);
  if (job.kind === "referral_intro") return processReferralIntro(special);
  const identity = opsTest
    ? {
        talentId: String(job.talent_id),
        conversationId: String(job.conversation_id),
        companyRequestId: null,
        alias: null,
        lead: null,
      }
    : await resolveEmailIdentity({
        admin,
        job,
        sender,
        recipients,
      });
  const profile = await readRow(
    admin,
    "talent_users",
    identity.talentId,
    "user_id"
  );
  if (!profile || profile.deleted_at)
    throw new EmailPermanentError("talent_account_deleted");
  const conversationId = await ensureEmailConversation(
    admin,
    identity.talentId,
    identity.conversationId
  );
  const replyAlias = opsTest
    ? "ops-test@reply.matchharper.com"
    : await ensureReplyAlias(
        admin,
        identity.talentId,
        conversationId,
        identity.alias ?? asObject(metadata.delivery).replyTo
      );
  let attachments = received.attachments ?? [];
  if (!Object.keys(testEmail).length && (!body || attachments.length > 0))
    attachments = await getReceivedAttachments(inbound.provider_email_id);
  if (!body && !attachments.length) throw new EmailPermanentError("empty_body");
  const attachmentText = attachments.length
    ? `\n\nEmail attachments:\n${attachments.map((a, index) => `${index + 1}. ${a.filename} (${a.contentType})`).join("\n")}`
    : "";
  const sourceMessage = await persistReplyMessage({
    admin,
    jobId: job.id,
    owner,
    talentId: identity.talentId,
    conversationId,
    role: "user",
    content: `${body}${attachmentText}`,
  });
  if (identity.companyRequestId) {
    const request = await readRow(
      admin,
      "company_talent_requests",
      identity.companyRequestId
    );
    if (request?.ops_only) {
      const { error } = await (admin.rpc as any)(
        "bind_ops_candidate_reply_v1",
        {
          p_request_id: request.id,
          p_talent_id: identity.talentId,
          p_source_message_id: sourceMessage.id,
        }
      );
      if (error) throw error;
    }
  }
  const ctx: EmailJobContext = {
    ...special,
    attachments,
    talentId: identity.talentId,
    conversationId,
    replyAlias,
    companyRequestId: identity.companyRequestId,
    sourceMessage,
    thread: fullBody === body ? "" : fullBody.slice(0, 16_000),
  };
  if (!opsTest)
    await recordEmailAudit(admin, {
      id: emailAuditId(job.id, "inbound"),
      talent_id: ctx.talentId,
      talent_message_id: sourceMessage.id,
      inbound_event_id: inbound.id,
      reply_job_id: job.id,
      direction: "inbound",
      mail_type: identity.companyRequestId
        ? "company_talent_request"
        : "inbound_reply",
      status: "received",
      from_email: sender,
      to_email: recipients.map(normalizeEmailAddress).find(Boolean),
      subject,
      body_text: body,
      metadata: {
        replyTo: replyAlias,
        ...(identity.companyRequestId
          ? { companyTalentRequestId: identity.companyRequestId }
          : {}),
        attachments,
      },
    });
  let current = await readRow(admin, "email_reply_jobs", job.id);
  if (!current?.assistant_message_id) {
    const references = await loadEmailReferenceContext(ctx);
    const setting = await readRow(admin, "talent_setting", ctx.talentId, "user_id");
    const continuingCareer = setting?.is_onboarding_done !== true && !identity.lead && await hasDeliveredCareerContact({
      admin, userId: ctx.talentId, replyAlias,
    });
    // Harper runtime: a reply from someone with an unfinished signup reads a LinkedIn profile or resume in it, and once
    // it was read, finishes their signup and brings recommendations (Shaun 12/01). Older accounts that are not marked
    // done but submitted a profile long ago are not unfinished signups. A retry of the reply that finished it answers
    // as that reply.
    const signupStart = isHarperRuntime() && !opsTest && !identity.lead && !identity.companyRequestId &&
      !references.internalConnectionReply &&
      (asObject(asObject(current?.metadata).signupCompletion).facts ||
        (setting?.is_onboarding_done !== true &&
          await (await import("@/lib/talentOnboarding/signupProgress")).isSignupUnfinished(admin as never, ctx.talentId)))
      ? await startCareerFromEmailReply(ctx)
      : null;
    const signupBody =
      opsTest || identity.lead || references.internalConnectionReply || continuingCareer || signupStart
        ? null
        : await processSignupFollowup(ctx);
    const intake = identity.lead
      ? await processEmailFirstOnboarding(ctx, identity.lead)
      : signupBody
        ? { body: signupBody }
        : null;
    if (intake?.deferred) {
      await updateEmailJob(admin, "reply", job.id, owner, {
        status: "skipped",
        skip_reason: "email_onboarding_deferred",
        processed_at: nowIso(),
        locked_at: null,
        locked_by: null,
      });
      return;
    }
    if (intake?.body)
      await persistReplyMessage({
        admin,
        jobId: job.id,
        owner,
        talentId: ctx.talentId,
        conversationId,
        role: "assistant",
        content: intake.body,
      });
    else {
      const onboarding = setting?.is_onboarding_done !== true && !continuingCareer && !signupStart?.completed;
      const coverage = onboarding
        ? await getCareerOnboardingChecklistCoverage({
            admin,
            conversationId,
            userId: ctx.talentId,
          })
        : null;
      const { data: history, error: historyError } = await (admin as any)
        .from("career_email_messages")
        .select("subject,body_text,occurred_at,mail_type")
        .eq("talent_id", ctx.talentId)
        .eq("direction", "outbound")
        .contains("metadata", { replyTo: replyAlias })
        .order("occurred_at", { ascending: false })
        .limit(3);
      if (historyError) throw historyError;
      const historyText = history
        .map(
          (row: EmailRow) =>
            `- ${formatLlmDateTime(row.occurred_at)} | ${row.subject || "(no subject)"}\n${String(row.body_text ?? "").slice(0, 6000)}`
        )
        .join("\n\n");
      const extra = [
        references.text,
        ...(onboarding ? [] : [await emailCoachingContext(ctx)]),
        opsTest
          ? "Ops email test: treat the supplied input as the candidate's message and write to the candidate in the usual email voice. Reads, owned document changes and application preparation are real; email delivery, company contact, application submission and mutations that schedule future matching/contact are disabled. Describe only verified actions."
          : continuingCareer ? "" : await signupFollowupContext(ctx),
        onboarding
          ? buildOnboardingRuntimeStateSection({
              checklistCoverage: coverage,
              checklistContext: profile,
            })
          : "",
        `Candidate-visible outbound emails for this alias (history, not new consent; times Asia/Seoul):\n${historyText || "None."}`,
      ]
        .filter(Boolean)
        .join("\n\n");
      // Harper runtime: the email is an event of facts; the email channel rules come with the
      // Harper input, so the legacy email blocks are not added on top.
      const signupFacts = signupStart
        ? signupStart.facts.join("\n")
        : isHarperRuntime() && !opsTest && !continuingCareer ? await signupFollowupContext(ctx) : "";
      const harperEvent = isHarperRuntime() ? buildEmailReplyEvent({
        subject: subject ?? "",
        attachments: ctx.attachments.map(file => ({ filename: file.filename, contentType: file.contentType, size: file.size ?? null })),
        thread: ctx.thread,
        earlierEmails: (history ?? []).map((row: EmailRow) => ({
          sentAt: String(row.occurred_at ?? ""),
          subject: String(row.subject ?? ""),
          body: String(row.body_text ?? "").slice(0, 6000),
        })),
        signupReply: Boolean(signupFacts),
        companyRequestId: identity.companyRequestId ?? null,
        referenceFacts: [
          references.text,
          ...(onboarding ? [] : [await emailCoachingContext(ctx)]),
          signupFacts,
        ].filter(Boolean),
        opsTest: Boolean(opsTest),
        messageId: sourceMessage.id,
      }) : undefined;
      ctx.images = await storeEmailImageInputs({
        admin,
        talentId: ctx.talentId,
        inboundId: String(inbound.id),
        attachments: ctx.attachments,
      });
      const model = emailAssistantModel(job);
      await runCareerChatTurn({
        admin,
        conversationId,
        userId: ctx.talentId,
        userMessage: body,
        allowedToolNames: EMAIL_SHARED_TOOL_NAMES,
        suppressOnboarding: true,
        skipConversationWrites: true,
        assistantMessageType: "mail",
        usageLabel: "email-reply:career",
        ...(harperEvent ? { harper: {
          event: harperEvent,
          emailMode: "reply" as const,
          // Their first search, when this reply finished their signup: the reply brings recommendations first.
          ...(signupStart?.workBundle.length ? { workBundle: signupStart.workBundle, skillExtras: ["search_internal", "email_profile"] } : {}),
        } } : {}),
        assistantModel: model.primaryModel,
        assistantAnthropicEffort: model.anthropicEffort,
        assistantChatCompletionReasoningEffort:
          model.chatCompletionReasoningEffort,
        assistantOpenAIResponsesReasoningEffort:
          model.openAIResponsesReasoningEffort,
        onAgentCheckpoint: async checkpoint => {
          await updateEmailJob(admin, "reply", job.id, owner, { status: "waiting_career", locked_at: null, locked_by: null,
            attempts: Math.max(0, Number(job.attempts ?? 1) - 1), queue_dispatched_at: null });
          await dispatchCareerCheckpoint({ admin, userId: ctx.talentId, conversationId, checkpoint });
        },
        adapter: {
          replyJobId: job.id,
          onboardingActive: onboarding,
          sourceMessage,
          sourceImages: ctx.images,
          adaptPromptBlocks: (blocks) =>
            harperEvent ? blocks : adaptEmailPromptBlocks(blocks, ctx, extra),
          adaptTools: (selection) => emailToolSelection(selection, onboarding),
          executeTool: (args) => executeEmailTool(ctx, args),
          persistAssistant: async ({ content, notices, agentTurn }) => {
            return persistReplyMessage({
              admin,
              jobId: job.id,
              owner,
              talentId: ctx.talentId,
              conversationId,
              role: "assistant",
              content,
              metadata: {
                pendingProcessClosureNotices: notices,
                ...(agentTurn ? { agentTurn } : {}),
              },
            });
          },
        },
      });
    }
    current = await readRow(admin, "email_reply_jobs", job.id);
  }
  const assistant = await readRow(
    admin,
    "talent_messages",
    String(current?.assistant_message_id)
  );
  if (
    !assistant ||
    assistant.user_id !== ctx.talentId ||
    assistant.conversation_id !== conversationId
  )
    throw new Error("Saved email response is not owned by this conversation");
  // A reply that ended with no words is not sent: an email with an empty body reached 14 people (harper_incidents#156).
  if (!current?.resend_email_id && !String(assistant.content ?? "").trim()) {
    console.warn("[email-reply] Empty reply not sent", { jobId: job.id, assistantMessageId: assistant.id });
    await updateEmailJob(admin, "reply", job.id, owner, {
      status: "skipped",
      skip_reason: "empty_reply",
      processed_at: nowIso(),
      locked_at: null,
      locked_by: null,
    });
    return;
  }
  let delivery = asObject(
    asObject(current?.metadata).delivery
  ) as EmailDelivery;
  if (!delivery.to) {
    const replyTo =
      normalizeAddressList(received.reply_to)
        .map(normalizeEmailAddress)
        .find(Boolean) || sender;
    delivery = {
      from: getDefaultResendFromEmail(),
      to: replyTo,
      subject: buildReplySubject(subject),
      ...renderReplyEmail(assistant.content, {
        choiceHref: careerEmailChoiceHref({
          talentId: ctx.talentId, recipient: replyTo, replyTo: replyAlias, subject,
          opensCompose: await opensReplyComposeFor(replyTo),
        }),
      }),
      headers: await careerReplyHeaders(admin, {
        received,
        fallbackMessageId: inbound.message_id,
        talentId: ctx.talentId,
        replyAlias,
        subject,
      }),
      replyTo: replyAlias,
      idempotencyKey: `email-reply/${job.id}`,
      mailKind: ctx.companyRequestId ? "reply-company-request" : "reply-auto",
    };
    await updateEmailJob(admin, "reply", job.id, owner, {
      metadata: {
        ...asObject(current?.metadata),
        delivery,
        companyTalentRequestId: ctx.companyRequestId,
        mailType: ctx.companyRequestId
          ? "company_talent_request"
          : ctx.job.kind === "signup_followup_reply"
            ? "sign_up_followup_reply"
            : "auto_reply",
      },
    });
  }
  if (isOpsEmailTest(job) || process.env.EMAIL_REPLY_DRY_RUN === "true") {
    if (isOpsEmailTest(job) && job.talent_id)
      await keepOwnConversationNewest(admin, String(job.talent_id));
    await updateEmailJob(admin, "reply", job.id, owner, {
      status: "skipped",
      skip_reason: isOpsEmailTest(job) ? "ops_email_test" : "dry_run",
      last_error: null,
      processed_at: nowIso(),
      locked_at: null,
      locked_by: null,
    });
    return;
  }
  await assertEmailLease(admin, "reply", job.id, owner);
  const providerId = current?.resend_email_id || (await deliverEmail(delivery));
  await updateEmailJob(admin, "reply", job.id, owner, {
    resend_email_id: providerId,
  });
  const saved = await readRow(admin, "email_reply_jobs", job.id);
  if (!saved) throw new Error("Email reply job disappeared after delivery");
  await finishEmailReply(admin, saved, owner);
}

/**
 * Gmail threads a message by the IDs its References name. Mail sent from an
 * email button names none, so answering it by its own ID would leave the
 * conversation apart from the email the person answered. When such a mail
 * answers that email (same subject), naming only that email keeps Harper's
 * answer in its thread (checked in Gmail 2026-11-23). A new subject is a new
 * conversation and keeps the ordinary reply headers.
 */
async function careerReplyHeaders(
  admin: EmailAdmin,
  args: {
    received: ReceivedEmail;
    fallbackMessageId: string;
    talentId: string;
    replyAlias: string;
    subject: string;
  }
) {
  if (!namesNoEarlierMessage(args.received))
    return replyHeaders(args.received, args.fallbackMessageId);
  const { data, error } = await (admin as any)
    .from("career_email_messages")
    .select("subject,metadata")
    .eq("talent_id", args.talentId)
    .eq("direction", "outbound")
    .eq("status", "sent")
    .contains("metadata", { replyTo: args.replyAlias })
    .order("occurred_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const resendEmailId = String(asObject(data?.metadata).resendEmailId ?? "");
  if (!resendEmailId || threadSubject(String(data?.subject ?? "")) !== threadSubject(args.subject))
    return replyHeaders(args.received, args.fallbackMessageId);
  // Threading is presentation only; a provider lookup failure must not hold the reply.
  const original = await getResendEmail(resendEmailId)
    .then((email) => email.message_id?.trim() || null)
    .catch(() => null);
  return original
    ? { "In-Reply-To": original, References: original }
    : replyHeaders(args.received, args.fallbackMessageId);
}

async function finishEmailReply(
  admin: EmailAdmin,
  job: EmailRow,
  owner: string
) {
  await assertEmailLease(admin, "reply", job.id, owner);
  const metadata = asObject(job.metadata),
    delivery = asObject(metadata.delivery) as EmailDelivery;
  const assistant = await readRow(
    admin,
    "talent_messages",
    String(job.assistant_message_id)
  );
  if (
    !job.resend_email_id ||
    !delivery.to ||
    !assistant ||
    assistant.user_id !== job.talent_id ||
    assistant.conversation_id !== job.conversation_id
  )
    throw new Error("Delivered email has no owned saved response");
  await recordEmailAudit(admin, {
    id: emailAuditId(job.id, "outbound"),
    talent_id: job.talent_id,
    talent_message_id: assistant.id,
    reply_job_id: job.id,
    direction: "outbound",
    mail_type: metadata.mailType ?? "auto_reply",
    status: "sent",
    from_email: delivery.from,
    to_email: delivery.to,
    subject: delivery.subject,
    body_text: assistant.content,
    metadata: {
      replyTo: delivery.replyTo,
      resendEmailId: job.resend_email_id,
      ...(metadata.companyTalentRequestId
        ? { companyTalentRequestId: metadata.companyTalentRequestId }
        : {}),
    },
  });
  const notices = metadata.pendingProcessClosureNotices;
  if (Array.isArray(notices) && notices.length)
    await commitDeliveredProcessClosureNotices({
      admin,
      notices,
      talentId: job.talent_id,
    });
  await updateRow(admin, "talent_conversations", job.conversation_id, {
    updated_at: nowIso(),
  });
  await updateEmailJob(admin, "reply", job.id, owner, {
    status: "sent",
    processed_at: nowIso(),
    skip_reason: null,
    last_error: null,
    locked_at: null,
    locked_by: null,
  });
}
