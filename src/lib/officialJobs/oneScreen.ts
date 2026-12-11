/**
 * The job page's one screen: sign-up on one card (the 12/8 design in the work doc's '공고 카드 시안' tab, with the
 * 12/10 change). Nothing goes to a company from the card. Sign-up saves the posting's Role, or for a posting without
 * an open Role the similar roles prepared for it, to the person's Career opportunities, and Harper's first message in
 * chat asks them to approve the application (Shaun 12/10: 1:N mixes Harper-connected and public postings, so every
 * posting is applied to from Harper once the person approves).
 *
 * What is switched on lives here. The one-screen A/B (official_jobs_onescreen_v1, 11/25~12/10) is over: no posting
 * splits its visitors any more (Shaun 12/10: obsolete after this deploy). What it recorded is read on /ops
 * (src/lib/ops/jobsOneScreenExperiment.ts).
 */
export type OfficialJobsOneScreenRollout = {
  /** Every open role posting shows the one screen. */
  allRolePostings: boolean;
  /** Multi-company postings (no role) show their one screen. */
  bundlePostings: boolean;
  /** A posting whose Role is paused or closed shows its card (similar roles) instead of none or "not found". */
  closedRoleCard: boolean;
};

export const OFFICIAL_JOBS_ONESCREEN_ROLLOUT: OfficialJobsOneScreenRollout = {
  // 12/10 (Shaun): with this deploy every /jobs sign-up takes the card, not /career/join: an open Role's posting under
  // the company's real name or an alias (an anonymous Role's too), a multi-company posting, and a paused or closed
  // Role's posting. The A/B ends.
  allRolePostings: true,
  bundlePostings: true,
  closedRoleCard: true,
};

/**
 * Marks the entry record (talent_activity_events official_jobs_signup_intent)
 * of a one-screen entry, whose summary says what the person agreed to on the
 * card and what was sent. Career reads it after onboarding too.
 */
export const OFFICIAL_JOBS_ONESCREEN_ENTRY_DOMAIN = "official_job_onescreen";

/**
 * role: an open, active Role (1:1, under the company's real name or an alias). bundle: a posting with no Role (1:N).
 * paused, closed: the Role takes no application now; like a bundle, sign-up saves the similar roles.
 */
export type OfficialJobsOneScreenKind = "role" | "bundle" | "paused" | "closed";

/** The card signs up and saves similar roles (no single Role to apply to). */
export function isOfficialJobsOneScreenSimilarKind(kind: OfficialJobsOneScreenKind) {
  return kind !== "role";
}

/**
 * Which words the card's main button takes (oneScreenCopy `submit` / `memberSubmit`): a 1:1 posting's, a posting whose
 * similar roles sign-up saves, or one with none ready (`similarPlaces` 0). The card and the posting page's other
 * buttons choose with this one function, so they say the same thing (12/10).
 */
export type OfficialJobsOneScreenButton = "role" | "similar" | "noSimilar";

export function officialJobsOneScreenButton(
  kind: OfficialJobsOneScreenKind,
  similarPlaces: number | null
): OfficialJobsOneScreenButton {
  if (!isOfficialJobsOneScreenSimilarKind(kind)) return "role";
  return similarPlaces === 0 ? "noSimilar" : "similar";
}

export type OfficialJobsOneScreenScope = {
  kind: OfficialJobsOneScreenKind;
};

/** The linked role as the page loader read it; null for a posting without a role. */
export type OfficialJobsLinkedRoleState = {
  workspaceId: string | null;
  open: boolean;
  /** company_roles.status; read for JobPosting markup (jobPosting.ts). */
  status?: string | null;
  /** company_internal_roles.is_anonymous; read for JobPosting markup (jobPosting.ts). */
  isAnonymous?: boolean;
};

export function decideOfficialJobsOneScreenScope(args: {
  roleId: string | null;
  linkedRole: OfficialJobsLinkedRoleState | null;
  rollout?: OfficialJobsOneScreenRollout;
}): OfficialJobsOneScreenScope | null {
  const rollout = args.rollout ?? OFFICIAL_JOBS_ONESCREEN_ROLLOUT;
  if (!args.roleId) {
    return rollout.bundlePostings ? { kind: "bundle" } : null;
  }
  const role = args.linkedRole;
  if (!role) return null;
  if (!role.open) {
    return rollout.closedRoleCard ? { kind: "closed" } : null;
  }
  // A paused Role takes no application: its card saves similar roles, like a closed one's (Shaun 12/10).
  if (role.status && role.status !== "active") {
    return rollout.closedRoleCard ? { kind: "paused" } : null;
  }
  return rollout.allRolePostings ? { kind: "role" } : null;
}

export function parseOfficialJobsOneScreenKind(
  value: unknown
): OfficialJobsOneScreenKind | null {
  return value === "role" || value === "bundle" || value === "paused" || value === "closed"
    ? value
    : null;
}

/** One step on the one screen; `metadata.step` of a `job_onescreen_step` event. */
export type OfficialJobsOneScreenStep =
  | "view"
  | "open"
  | "google_click"
  | "safari_click"
  | "safari_left"
  | "safari_stayed"
  | "copy_link"
  | "email_code_sent"
  | "email_code_error"
  | "email_verified"
  | "name_done"
  | "material_done"
  | "consent_checked"
  | "submit_click"
  | "submit_ok"
  | "submit_error"
  | "member_continue"
  | "member_card"
  | "join_open"
  | "similar_open"
  | "similar_submit"
  | "similar_error";

/**
 * The one screen's box. Only the sign-up box is left: the "비슷한 공고 추천받기" mail box is gone from every posting
 * (12/8 design), and an old link to it (?onescreen=1&mode=similar) opens the sign-up box.
 */
export type OfficialJobsOneScreenPanel = "join";
