import {
  readPeriodicContact,
  setPeriodicContact,
} from "@/lib/career/schedules/server";
import {
  resolveAllContact,
  type CareerContactSettings,
} from "@/lib/career/accountSubscriptions";
import type { TalentAdminClient } from "./admin";
import {
  DEFAULT_TALENT_PROFILE_VISIBILITY,
  fetchTalentSetting,
  sanitizeTalentProfileVisibility,
  upsertTalentSetting,
} from "./server";

export async function readCareerContactSettings(
  admin: TalentAdminClient,
  userId: string
): Promise<CareerContactSettings> {
  const [periodic, setting] = await Promise.all([
    readPeriodicContact(admin, userId),
    fetchTalentSetting({ admin, userId }),
  ]);
  return {
    periodicContact: { on: periodic.on, everyDays: periodic.everyDays },
    profileVisibility: sanitizeTalentProfileVisibility(
      setting?.profile_visibility ?? DEFAULT_TALENT_PROFILE_VISIBILITY
    ),
  };
}

/** Stops or restarts all contact (accountSubscriptions.resolveAllContact). Returns the state before and after. */
export async function setAllCareerContact(args: {
  admin: TalentAdminClient;
  userId: string;
  on: boolean;
  requestId: string;
  conversationId?: string | null;
  sourceMessageId?: number;
  actor?: "user" | "career_agent";
  reason?: string;
}) {
  const before = await readCareerContactSettings(args.admin, args.userId);
  const next = resolveAllContact({
    on: args.on,
    currentProfileVisibility: before.profileVisibility,
  });
  await setPeriodicContact({
    admin: args.admin,
    userId: args.userId,
    on: next.periodicOn,
    requestId: args.requestId,
    conversationId: args.conversationId,
    sourceMessageId: args.sourceMessageId,
    actor: args.actor ?? "user",
    reason: args.reason,
  });
  if (next.profileVisibility !== before.profileVisibility)
    await upsertTalentSetting({
      admin: args.admin,
      userId: args.userId,
      profileVisibility: next.profileVisibility,
    });
  return {
    before,
    after: await readCareerContactSettings(args.admin, args.userId),
  };
}
