import type { User } from "@supabase/supabase-js";
import {
  buildCareerKickoffOpeningMessage,
  buildCareerKickoffSystemPrompt,
  buildCareerKickoffUserPrompt,
  getCareerKickoffFallback,
} from "@/lib/career/prompts";
import { runCareerKickoff } from "@/lib/career/llm";
import type { CareerTextChatModelId } from "@/lib/career/textChatModelConfig";
import type {
  TalentConversationRow,
  TalentMessageRow,
  TalentStructuredProfile,
  TalentUserProfileRow,
} from "@/lib/talentOnboarding/server";
import {
  buildTalentProfileContext,
  fetchTalentContextPromptSnapshot,
  fetchTalentSetting,
  fetchTalentStructuredProfile,
  getTalentProfileVisibilityLabel,
  TALENT_PENDING_QUESTION_PREFIX,
  normalizeTalentBlockedCompanies,
  getTalentSupabaseAdmin,
  renderTalentContextPrompt,
  toTalentDisplayName,
} from "@/lib/talentOnboarding/server";
import { withIsMobile } from "@/lib/requestDevice";
import { careerT } from "@/lib/career/translatedCareerMessage";
import { buildFirstContactEvent } from "@/lib/career/events";
import { runHarperEventTurn } from "@/lib/career/harper/turn";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";

type AdminClient = ReturnType<typeof getTalentSupabaseAdmin>;


type LlmKickoff = {
  acknowledgement: string;
  insight: string;
};

type TalentKickoffPreferences = {
  profileVisibilityLabel: string;
  blockedCompanies: string[];
  careerContext: string;
};

const CAREER_KICKOFF_TIMEOUT_MS = Number(
  process.env.CAREER_KICKOFF_TIMEOUT_MS ?? 3500
);

export const buildTalentKickoffOpeningMessage =
  buildCareerKickoffOpeningMessage;

function parseKickoffPayload(raw: string): LlmKickoff | null {
  const normalized = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(normalized) as Partial<LlmKickoff>;
    const acknowledgement =
      typeof parsed.acknowledgement === "string"
        ? parsed.acknowledgement.trim()
        : "";
    const insight =
      typeof parsed.insight === "string" ? parsed.insight.trim() : "";

    if (!acknowledgement || !insight) return null;
    return { acknowledgement, insight };
  } catch {
    return null;
  }
}

function normalizeText(value: string | null | undefined, maxLength = 8000) {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";
  return normalized.slice(0, maxLength);
}

function dedupeLinks(values: Array<string | null | undefined>) {
  const unique = new Set<string>();
  const normalized: string[] = [];

  for (const raw of values) {
    const value = String(raw ?? "").trim();
    if (!value) continue;
    if (unique.has(value)) continue;
    unique.add(value);
    normalized.push(value);
  }

  return normalized;
}

function hasText(value: string | null | undefined) {
  return String(value ?? "").trim().length > 0;
}

function hasStoredProfileSeed(profile: TalentUserProfileRow | null) {
  if (!profile) return false;

  return Boolean(
    hasText(profile.resume_file_name) ||
    hasText(profile.resume_storage_path) ||
    hasText(profile.resume_text) ||
    hasText(profile.headline) ||
    hasText(profile.bio) ||
    hasText(profile.location) ||
    (profile.resume_links ?? []).some((link) => hasText(link))
  );
}

function hasStructuredProfileSeed(profile: TalentStructuredProfile | null) {
  if (!profile) return false;
  return (
    profile.talentExperiences.length > 0 ||
    profile.talentEducations.length > 0 ||
    profile.talentExtras.length > 0
  );
}

function describeTalentPreferences(
  preferences: TalentKickoffPreferences | null
) {
  if (!preferences) return "(없음)";

  return [
    `프로필 공개: ${preferences.profileVisibilityLabel}`,
    `차단 기업: ${
      preferences.blockedCompanies.length > 0
        ? preferences.blockedCompanies.join(", ")
        : "(없음)"
    }`,
    preferences.careerContext,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function generateTalentKickoff(args: {
  textChatModel?: CareerTextChatModelId;
  displayName: string;
  links: string[];
  preferredLocale?: string | null;
  talentPreferences?: TalentKickoffPreferences | null;
  resumeFileName?: string | null;
  resumeText?: string | null;
}) {
  const llmPromise = runCareerKickoff({
    textChatModel: args.textChatModel,
    messages: [
      {
        role: "system",
        content: buildCareerKickoffSystemPrompt({
          preferredLocale: args.preferredLocale,
        }),
      },
      {
        role: "user",
        content: buildCareerKickoffUserPrompt({
          displayName: args.displayName,
          links: args.links,
          preferencesDescription: describeTalentPreferences(
            args.talentPreferences ?? null
          ),
          resumeFileName: args.resumeFileName,
          resumeTextPreview: normalizeText(args.resumeText, 8000),
        }),
      },
    ],
  }).catch((error) => {
    console.warn("[TalentKickoff] LLM kickoff failed", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return null;
  });

  const timeoutMs = Number.isFinite(CAREER_KICKOFF_TIMEOUT_MS)
    ? Math.max(1000, CAREER_KICKOFF_TIMEOUT_MS)
    : 3500;

  const timeoutPromise = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), timeoutMs);
  });
  const llmRaw = await Promise.race([llmPromise, timeoutPromise]);
  const fallback = getCareerKickoffFallback({
    preferredLocale: args.preferredLocale,
  });
  if (!llmRaw) return fallback;

  return parseKickoffPayload(llmRaw) ?? fallback;
}

export async function autoStartClaimedTalentConversation(args: {
  textChatModel?: CareerTextChatModelId;
  admin: AdminClient;
  conversation: TalentConversationRow;
  isMobile?: boolean | null;
  profile: TalentUserProfileRow | null;
  user: User;
}) {
  const { admin, conversation, profile, user } = args;
  if (!profile || conversation.stage !== "profile") {
    return null;
  }

  let structuredProfile: TalentStructuredProfile | null = null;
  const hasStoredSeed = hasStoredProfileSeed(profile);
  if (!hasStoredSeed) {
    structuredProfile = await fetchTalentStructuredProfile({
      admin,
      userId: user.id,
      talentUser: profile,
    });
    if (!hasStructuredProfileSeed(structuredProfile)) {
      return null;
    }
  }

  const { count, error: messageCountError } = await admin
    .from("talent_messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversation.id)
    .eq("message_type", "profile_submit");

  if (messageCountError) {
    throw new Error(
      messageCountError.message ?? "Failed to inspect onboarding messages"
    );
  }
  if ((count ?? 0) > 0) {
    return null;
  }

  if (isHarperRuntime()) {
    return startClaimedConversationWithHarper({
      admin,
      conversation,
      isMobile: args.isMobile,
      profile,
      user,
    });
  }

  const [talentSetting, talentContextSnapshot, promptProfile] =
    await Promise.all([
      fetchTalentSetting({
        admin,
        userId: user.id,
      }),
      fetchTalentContextPromptSnapshot({
        admin,
        query: [profile.headline, profile.bio, profile.resume_text]
          .filter(Boolean)
          .join("\n")
          .slice(0, 4_000),
        userId: user.id,
      }),
      structuredProfile
        ? Promise.resolve(structuredProfile)
        : fetchTalentStructuredProfile({
            admin,
            userId: user.id,
            talentUser: profile,
          }),
    ]);
  const profileVisibilityLabel = getTalentProfileVisibilityLabel(
    talentSetting?.profile_visibility
  );
  const blockedCompanies = normalizeTalentBlockedCompanies(
    talentSetting?.blocked_companies ?? []
  );

  const links = dedupeLinks([...(profile?.resume_links ?? [])]);
  const profileContext = buildTalentProfileContext({
    includeResumeText: false,
    profile,
    setting: talentSetting,
    structuredProfile: promptProfile,
  });
  const resumeTextForKickoff = [profile?.resume_text, profileContext]
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
  const kickoff = await generateTalentKickoff({
    textChatModel: args.textChatModel,
    displayName: toTalentDisplayName(user),
    links,
    preferredLocale: talentSetting?.preferred_locale ?? null,
    talentPreferences: {
      profileVisibilityLabel,
      blockedCompanies,
      careerContext: renderTalentContextPrompt(talentContextSnapshot),
    },
    resumeFileName: profile?.resume_file_name,
    resumeText: resumeTextForKickoff,
  });

  const now = new Date().toISOString();
  const preferredLocale = talentSetting?.preferred_locale ?? null;
  const messagePayloads = [
    withIsMobile(
      {
        conversation_id: conversation.id,
        user_id: user.id,
        role: "user",
        content: claimedProfileSubmitContent(preferredLocale),
        message_type: "profile_submit",
      },
      args.isMobile
    ),
    withIsMobile(
      {
        conversation_id: conversation.id,
        user_id: user.id,
        role: "assistant",
        content: `${kickoff.acknowledgement}\n\n${kickoff.insight}`,
        message_type: "system",
      },
      args.isMobile
    ),
    withIsMobile(
      {
        conversation_id: conversation.id,
        user_id: user.id,
        role: "assistant",
        content: `${TALENT_PENDING_QUESTION_PREFIX}${buildTalentKickoffOpeningMessage(
          toTalentDisplayName(user),
          preferredLocale
        )}`,
        message_type: "system",
      },
      args.isMobile
    ),
  ];

  const { data: insertedMessages, error: insertError } = await admin
    .from("talent_messages")
    .insert(messagePayloads)
    .select("*");

  if (insertError) {
    throw new Error(
      insertError.message ?? "Failed to seed onboarding messages"
    );
  }

  const { data: updatedConversation, error: updateError } = await admin
    .from("talent_conversations")
    .update({
      stage: "chat",
      updated_at: now,
    })
    .eq("id", conversation.id)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (updateError) {
    throw new Error(updateError.message ?? "Failed to update conversation");
  }

  return {
    conversation: updatedConversation as TalentConversationRow,
    insertedMessages: (insertedMessages ?? []) as TalentMessageRow[],
  };
}

function claimedProfileSubmitContent(preferredLocale: string | null) {
  return preferredLocale === "en"
    ? "Started the career workspace with previously submitted information."
    : careerT(
        "ko",
        "career.chat.career_timeline_section.0akm24y",
        "기존에 제출한 정보로 커리어 워크스페이스를 시작했습니다."
      );
}

/**
 * Harper runtime: the claimed conversation keeps its signup record, and Harper's
 * first-contact turn (first-conversation skill, redesign.json aux `kickoff`)
 * replaces the separate kickoff model and the scripted question.
 */
async function startClaimedConversationWithHarper(args: {
  admin: AdminClient;
  conversation: TalentConversationRow;
  isMobile?: boolean | null;
  profile: TalentUserProfileRow;
  user: User;
}) {
  const { admin, conversation, profile, user } = args;
  const talentSetting = await fetchTalentSetting({ admin, userId: user.id });
  const { data: insertedMessages, error: insertError } = await admin
    .from("talent_messages")
    .insert([
      withIsMobile(
        {
          conversation_id: conversation.id,
          user_id: user.id,
          role: "user",
          content: claimedProfileSubmitContent(
            talentSetting?.preferred_locale ?? null
          ),
          message_type: "profile_submit",
        },
        args.isMobile
      ),
    ])
    .select("*");
  if (insertError) {
    throw new Error(
      insertError.message ?? "Failed to seed onboarding messages"
    );
  }

  const { data: updatedConversation, error: updateError } = await admin
    .from("talent_conversations")
    .update({ stage: "chat", updated_at: new Date().toISOString() })
    .eq("id", conversation.id)
    .eq("user_id", user.id)
    .select("*")
    .single();
  if (updateError) {
    throw new Error(updateError.message ?? "Failed to update conversation");
  }

  const materials = {
    resume: hasText(profile.resume_file_name) || hasText(profile.resume_storage_path) || hasText(profile.resume_text),
    links: dedupeLinks(profile.resume_links ?? []).length,
    selfIntro: hasText(profile.bio),
  };
  const event = buildFirstContactEvent({
    channel: "web_chat",
    // The signup form is submitted (profile_submit, stage chat); the onboarding conversation starts now.
    signupFinished: true,
    hasWrittenBefore: false,
    // A profile seeded some other way (headline, saved experiences) is not "nothing submitted".
    materials: materials.resume || materials.links || materials.selfIntro ? materials : null,
  });
  try {
    await runHarperEventTurn({
      admin,
      userId: user.id,
      conversationId: conversation.id,
      event,
      // One first contact per conversation, however many times the page loads.
      idempotencyKey: `first_contact:${conversation.id}`,
      mode: "enqueue",
    });
  } catch (error) {
    // The workspace opens either way; the person can start the conversation.
    console.error("[TalentKickoff] Harper first contact did not start", {
      conversationId: conversation.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return {
    conversation: updatedConversation as TalentConversationRow,
    insertedMessages: (insertedMessages ?? []) as TalentMessageRow[],
  };
}
