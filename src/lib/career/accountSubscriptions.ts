import type { TalentProfileVisibility } from "@/lib/talentOnboarding/server";

/**
 * Who reaches out to the person (2026-12-17). Harper contacts them on its own only through its default periodic run;
 * companies propose through Harper only while the profile is shared (profile_visibility other than dont_share).
 */
export type CareerContactSettings = {
  periodicContact: { on: boolean; everyDays: number | null };
  profileVisibility: TalentProfileVisibility;
};

/**
 * Stopping all contact pauses the periodic run and stops sharing the profile. Turning it back on resumes the run, and a
 * profile that was not shared at all goes to exceptional_only: Harper asks before introducing them to a company.
 */
export function resolveAllContact(args: {
  on: boolean;
  currentProfileVisibility: TalentProfileVisibility;
}): { periodicOn: boolean; profileVisibility: TalentProfileVisibility } {
  if (!args.on) return { periodicOn: false, profileVisibility: "dont_share" };
  return {
    periodicOn: true,
    profileVisibility:
      args.currentProfileVisibility === "dont_share"
        ? "exceptional_only"
        : args.currentProfileVisibility,
  };
}
