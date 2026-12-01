/**
 * What Harper needs to recommend from (Shaun 12/01), the same minimum the signup form finishes with: a resume Harper
 * could read, a profile it read in (a LinkedIn profile brings a headline, a self-introduction and experience), or a few
 * lines the person wrote about their work. A resume file whose text couldn't be read, or a link that was never read in,
 * gives Harper nothing to search from, and the signup form refuses both (onboarding/start: resume_text_required,
 * profile_ingestion_failed).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";

export type RecommendableMaterial = {
  /** A resume whose text Harper could read. */
  resume: boolean;
  /** Profile links they gave; named in the signup receipt, but a link alone is not something Harper read. */
  links: string[];
  /** What Harper has about their work besides a resume: a headline, a self-introduction or experience rows. */
  description: boolean;
};

type MaterialProfile = {
  resume_text?: string | null;
  resume_links?: string[] | null;
  headline?: string | null;
  bio?: string | null;
} | null;

const filled = (value: unknown) => String(value ?? "").trim().length > 0;

export function readRecommendableMaterial(profile: MaterialProfile, experienceCount = 0): RecommendableMaterial {
  return {
    resume: filled(profile?.resume_text),
    links: (profile?.resume_links ?? []).map((link) => String(link ?? "").trim()).filter(Boolean),
    description: filled(profile?.bio) || filled(profile?.headline) || experienceCount > 0,
  };
}

export function hasRecommendableMaterial(material: RecommendableMaterial) {
  return material.resume || material.description;
}

/** Their material as Harper can read it now; null when the account is gone. */
export async function readRecommendableMaterialFor(admin: TalentAdminClient, userId: string) {
  const db = admin as any;
  const [{ data: profile, error }, { count, error: countError }] = await Promise.all([
    db.from("talent_users").select("resume_text,resume_links,headline,bio,deleted_at").eq("user_id", userId).maybeSingle(),
    db.from("talent_experiences").select("id", { count: "exact", head: true }).eq("talent_id", userId),
  ]);
  if (error) throw new Error(error.message);
  if (countError) throw new Error(countError.message);
  if (!profile || profile.deleted_at) return null;
  return readRecommendableMaterial(profile, Number(count ?? 0));
}
