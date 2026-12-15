import type { User } from "@supabase/supabase-js";
import { ensureStoredTalentProfilePhoto, isStoredTalentProfilePhoto, resolveTalentProfilePhoto } from "./profilePhoto";
import type { Database } from "@/types/database.types";
import { getCareerFirstVisitText } from "@/lib/career/prompts";
import {
  getTalentSupabaseAdmin,
  toTalentDisplayName,
  type TalentAdminClient,
} from "@/lib/talentOnboarding/admin";
import {
  buildTalentProfileContext,
  fetchTalentStructuredProfile,
  fetchTalentUserProfile,
  markTalentUserLoggedIn,
} from "@/lib/talentOnboarding/profileStore";
import {
  fetchTalentSetting,
  getEmptyInsightKeys,
  getMergedChecklist,
  getTalentProfileVisibilityLabel,
  getTalentResumeSignedUrl,
  mergeTalentInsightContent,
  mergeTalentSettingSeed,
  normalizeTalentBlockedCompanies,
  normalizeTalentEngagementTypes,
  normalizeTalentInsightContent,
  normalizeTalentInsightKey,
  refreshTalentPreferredLocale,
  sanitizeTalentProfileVisibility,
  setTalentOnboardingDone,
  upsertTalentSetting,
  type MergedChecklistItem,
} from "@/lib/talentOnboarding/stateStore";
import {
  countUserChatTurns,
  fetchMessages,
  fetchRecentMessages,
  fetchVisibleMessagesPage,
} from "@/lib/talentOnboarding/messageStore";
import {
  fetchTalentDocument,
  fetchActiveTalentDocumentByOrigin,
  fetchTalentDocuments,
  fetchTalentDocumentsByIds,
  pickLatestResumeDocument,
  serializeTalentDocuments,
  syncLegacyResumeFromDocuments,
  updateTalentDocumentExtractedText,
} from "@/lib/talentOnboarding/documentStore";
import {
  completeActiveCareerOnboardingCall,
  getCareerOnboardingChecklistCoverage,
  getCareerOnboardingChecklistProgress,
  getOnboardingChecklistCoverageStats,
  getOrCreateCareerOnboardingCall,
  mergeCareerOnboardingChecklistCoverage,
  serializeOnboardingChecklistProgress,
} from "@/lib/talentOnboarding/calls";
import {
  TALENT_PENDING_QUESTION_PREFIX,
  TALENT_RESUME_BUCKET,
  TALENT_SETTING_SELECT_QUERY,
  type TalentConversationRow,
  type TalentEducationRow,
  type TalentExperienceRow,
  type TalentExtraItem,
  type TalentExtraRow,
  type TalentInsightContent,
  type TalentMessageRow,
  type TalentProfileVisibility,
  type TalentSettingRow,
  type TalentStructuredProfile,
  type TalentUserProfileRow,
  DEFAULT_TALENT_PROFILE_VISIBILITY,
  toTalentMessageResponse,
} from "@/lib/talentOnboarding/models";
import {
  buildTalentMemoryRetrievalQuery,
  createTalentContextMutationRequestId,
  fetchAllTalentContexts,
  fetchTalentContextPromptSnapshot,
  fetchTalentContexts,
  fetchTalentContextsByRefs,
  findTalentContextKeyConflicts,
  fetchTalentContextsUpdatedAt,
  getTalentContextsUpdatedAt,
  mutateTalentContexts,
  mutateTalentContextsFromAgent,
  projectBriefsToLegacyInsights,
  readTalentContextsForAgent,
  refreshTalentContextEmbeddings,
  renderTalentContextPrompt,
  TALENT_CONTEXT_EMBEDDING_MODEL,
  TALENT_CONTEXT_READ_TOOL_PARAMETERS,
  TALENT_CONTEXT_WRITE_TOOL_PARAMETERS,
  toTalentContextResponse,
} from "@/lib/talentOnboarding/talentContexts";

export {
  DEFAULT_TALENT_PROFILE_VISIBILITY,
  TALENT_PENDING_QUESTION_PREFIX,
  TALENT_RESUME_BUCKET,
  TALENT_SETTING_SELECT_QUERY,
  buildTalentProfileContext,
  countUserChatTurns,
  fetchMessages,
  fetchRecentMessages,
  fetchTalentDocument,
  fetchActiveTalentDocumentByOrigin,
  fetchTalentDocuments,
  fetchTalentDocumentsByIds,
  fetchTalentSetting,
  fetchTalentStructuredProfile,
  fetchTalentUserProfile,
  fetchVisibleMessagesPage,
  completeActiveCareerOnboardingCall,
  getEmptyInsightKeys,
  getCareerOnboardingChecklistCoverage,
  getCareerOnboardingChecklistProgress,
  getMergedChecklist,
  getOnboardingChecklistCoverageStats,
  getOrCreateCareerOnboardingCall,
  getTalentProfileVisibilityLabel,
  getTalentResumeSignedUrl,
  getTalentSupabaseAdmin,
  markTalentUserLoggedIn,
  mergeTalentInsightContent,
  mergeTalentSettingSeed,
  normalizeTalentBlockedCompanies,
  normalizeTalentEngagementTypes,
  normalizeTalentInsightContent,
  normalizeTalentInsightKey,
  pickLatestResumeDocument,
  refreshTalentPreferredLocale,
  sanitizeTalentProfileVisibility,
  setTalentOnboardingDone,
  serializeTalentDocuments,
  syncLegacyResumeFromDocuments,
  toTalentMessageResponse,
  toTalentDisplayName,
  mergeCareerOnboardingChecklistCoverage,
  serializeOnboardingChecklistProgress,
  upsertTalentSetting,
  updateTalentDocumentExtractedText,
  buildTalentMemoryRetrievalQuery,
  createTalentContextMutationRequestId,
  fetchAllTalentContexts,
  fetchTalentContextPromptSnapshot,
  fetchTalentContexts,
  fetchTalentContextsByRefs,
  findTalentContextKeyConflicts,
  fetchTalentContextsUpdatedAt,
  getTalentContextsUpdatedAt,
  mutateTalentContexts,
  mutateTalentContextsFromAgent,
  projectBriefsToLegacyInsights,
  readTalentContextsForAgent,
  refreshTalentContextEmbeddings,
  renderTalentContextPrompt,
  TALENT_CONTEXT_EMBEDDING_MODEL,
  TALENT_CONTEXT_READ_TOOL_PARAMETERS,
  TALENT_CONTEXT_WRITE_TOOL_PARAMETERS,
  toTalentContextResponse,
};

export type {
  MergedChecklistItem,
  TalentAdminClient,
  TalentConversationRow,
  TalentEducationRow,
  TalentExperienceRow,
  TalentExtraItem,
  TalentExtraRow,
  TalentInsightContent,
  TalentMessageRow,
  TalentProfileVisibility,
  TalentSettingRow,
  TalentStructuredProfile,
  TalentUserProfileRow,
};

export type {
  TalentContextAgentChange,
  TalentContextCollection,
  TalentContextDirectChange,
  TalentContextPromptSnapshot,
  TalentContextResponse,
  TalentContextRow,
  TalentMemoryImportance,
} from "@/lib/talentOnboarding/talentContexts";

/** Get first-visit text from the career prompt constants. */
export function getTalentFirstVisitText(
  preferredLocale?: string | null
): string {
  return getCareerFirstVisitText(preferredLocale);
}

export function isPendingQuestionContent(content: string | null | undefined) {
  if (!content) return false;
  return content.startsWith(TALENT_PENDING_QUESTION_PREFIX);
}

export function stripPendingQuestionPrefix(content: string) {
  if (!isPendingQuestionContent(content)) return content;
  return content.slice(TALENT_PENDING_QUESTION_PREFIX.length).trim();
}

function normalizeComparableString(value: string | null | undefined) {
  const normalized = String(value ?? "").trim();
  return normalized.length > 0 ? normalized : null;
}

function normalizeComparableEmail(value: string | null | undefined) {
  const normalized = normalizeComparableString(value);
  return normalized ? normalized.toLowerCase() : null;
}

function isUniqueViolation(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return (
    error.code === "23505" ||
    /duplicate key value violates unique constraint/i.test(error.message ?? "")
  );
}

function isTargetTalentUserAlreadyClaimed(
  error: {
    message?: string;
  } | null
) {
  return /talent_users row already exists for target user/i.test(
    error?.message ?? ""
  );
}

async function claimTalentUserFromMailAlias(args: {
  admin: TalentAdminClient;
  user: User;
  mail: string | null | undefined;
}) {
  const mail = normalizeComparableEmail(args.mail);
  if (!mail) {
    return false;
  }

  const { data: matches, error: matchesError } = await args.admin
    .from("talent_users")
    .select("user_id")
    .ilike("email", mail)
    .is("deleted_at", null)
    .limit(2);

  if (matchesError) {
    throw new Error(matchesError.message ?? "Failed to read talent_users");
  }

  if (!matches || matches.length === 0) {
    return false;
  }

  if (matches.length > 1) {
    throw new Error(
      "Multiple talent_users rows matched the provided mail value"
    );
  }

  await ensureStoredTalentProfilePhoto({ admin: args.admin, userId: matches[0].user_id });
  const picture = await resolveTalentProfilePhoto({
    admin: args.admin, userId: args.user.id, url: args.user.user_metadata?.avatar_url,
  });
  const { data, error } = await args.admin.rpc(
    "claim_talent_user_email_alias",
    {
      source_email: mail,
      target_email: normalizeComparableString(args.user.email) ?? undefined,
      target_name:
        normalizeComparableString(toTalentDisplayName(args.user)) ?? undefined,
      target_profile_picture: picture ?? undefined,
      target_user_id: args.user.id,
    }
  );

  if (error) {
    if (isTargetTalentUserAlreadyClaimed(error)) {
      return true;
    }

    throw new Error(
      error.message ?? "Failed to claim existing talent_users profile"
    );
  }

  return Boolean(data);
}

/** The talent_users columns ensureTalentUserRecord reads; a caller that read them already passes the row. */
export const TALENT_USER_RECORD_COLUMNS =
  "user_id, email, name, profile_picture, current_location";

export async function ensureTalentUserRecord(args: {
  admin: TalentAdminClient;
  user: User;
  mail?: string | null;
  currentLocation?: string | null;
  /** The row as the caller just read it with TALENT_USER_RECORD_COLUMNS (null: there is none). Omitted: read here. */
  existing?: {
    user_id: string;
    email: string | null;
    name: string | null;
    profile_picture: string | null;
    current_location: string | null;
  } | null;
}) {
  const { admin, user, mail, currentLocation } = args;
  const email = normalizeComparableString(user.email);
  const name = normalizeComparableString(toTalentDisplayName(user));
  const profilePicture = normalizeComparableString(
    user.user_metadata?.avatar_url
  );
  const normalizedCurrentLocation =
    normalizeComparableString(currentLocation)?.slice(0, 200) ?? null;
  const existing =
    args.existing !== undefined
      ? args.existing
      : await (async () => {
          const { data, error } = await admin
            .from("talent_users")
            .select(TALENT_USER_RECORD_COLUMNS)
            .eq("user_id", user.id)
            .maybeSingle();
          if (error) {
            throw new Error(error.message ?? "Failed to read talent_users");
          }
          return data;
        })();

  if (!existing) {
    const claimed = await claimTalentUserFromMailAlias({
      admin,
      user,
      mail,
    });
    if (claimed) {
      if (normalizedCurrentLocation) {
        const { error: claimLocationError } = await admin
          .from("talent_users")
          .update({
            current_location: normalizedCurrentLocation,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", user.id)
          .is("current_location", null);

        if (claimLocationError) {
          throw new Error(
            claimLocationError.message ??
              "Failed to update talent current location"
          );
        }

        await refreshTalentPreferredLocale({ admin, userId: user.id });
      }
      return;
    }

    const { error: insertError } = await admin.from("talent_users").insert({
      user_id: user.id,
      current_location: normalizedCurrentLocation,
      email,
      name,
      profile_picture: await resolveTalentProfilePhoto({ admin, userId: user.id, url: profilePicture }),
      updated_at: new Date().toISOString(),
    });

    if (insertError) {
      if (isUniqueViolation(insertError)) {
        return;
      }

      throw new Error(insertError.message ?? "Failed to insert talent_users");
    }
    return;
  }

  const nextPayload: Database["public"]["Tables"]["talent_users"]["Update"] =
    {};

  if (!normalizeComparableString(existing.email) && email) {
    nextPayload.email = email;
  }
  if (!normalizeComparableString(existing.name) && name) {
    nextPayload.name = name;
  }
  if (
    !isStoredTalentProfilePhoto(existing.profile_picture) &&
    (normalizeComparableString(existing.profile_picture) || normalizeComparableString(profilePicture))
  ) {
    nextPayload.profile_picture = await resolveTalentProfilePhoto({
      admin, userId: user.id, url: existing.profile_picture || profilePicture,
    });
    if (!nextPayload.profile_picture && profilePicture && profilePicture !== existing.profile_picture) {
      nextPayload.profile_picture = await resolveTalentProfilePhoto({ admin, userId: user.id, url: profilePicture });
    }
  }
  if (
    !normalizeComparableString(existing.current_location) &&
    normalizedCurrentLocation
  ) {
    nextPayload.current_location = normalizedCurrentLocation;
  }

  if (Object.keys(nextPayload).length === 0) {
    return;
  }

  nextPayload.updated_at = new Date().toISOString();

  let update = admin
    .from("talent_users")
    .update(nextPayload)
    .eq("user_id", user.id);
  if (Object.hasOwn(nextPayload, "profile_picture")) {
    update = existing.profile_picture
      ? update.eq("profile_picture", existing.profile_picture)
      : update.is("profile_picture", null);
  }
  const { error: updateError } = await update;

  if (updateError) {
    throw new Error(updateError.message ?? "Failed to update talent_users");
  }

  if (nextPayload.current_location !== undefined) {
    await refreshTalentPreferredLocale({ admin, userId: user.id });
  }
}
