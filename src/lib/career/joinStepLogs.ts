/**
 * Step logs of the /career/join sign-up (12/10). The logs table, written like every other career_* client log
 * (useCareerLogEvent: the signed-in account is the log's user). The /admin/career sign-up funnels read them
 * (adminCareerAnalytics/signupFormSteps.ts) beside the /jobs posting card's own steps (official_job_events
 * job_onescreen_step). Each is written once per account, after the account exists: the screens before it (email, code)
 * have no user to log for, and the sign-up itself is career_signup_completed.
 *
 * Client-safe: the join page imports this, so nothing here may reach a server module.
 */

/** 이름 saved on /career/join (the name step's 다음 went through). */
export const CAREER_JOIN_NAME_DONE_LOG = "career_join_name_done";
/** 자료 submitted with something in it (a résumé, a LinkedIn address or an AI's answer), when 다음 is pressed. */
export const CAREER_JOIN_MATERIAL_DONE_LOG = "career_join_material_done";
/** 시작하기 on the loading screen after the profile read (it opens Career). */
export const CAREER_JOIN_START_CLICK_LOG = "career_click_join_start";

export type CareerJoinStepLog =
  | typeof CAREER_JOIN_NAME_DONE_LOG
  | typeof CAREER_JOIN_MATERIAL_DONE_LOG
  | typeof CAREER_JOIN_START_CLICK_LOG;

/**
 * Sign-up progress steps (talent_setting.onboarding_progress, signupProgress.ts) that come after the name: /career/join
 * reopens someone back at one of them on 자료, and the funnels read them as the name step passed when no step log says
 * so (sign-ups before these logs).
 */
export const SIGNUP_PROGRESS_PAST_NAME_STEPS: ReadonlySet<string> = new Set([
  "engagement",
  "visibility",
  "profile",
  "profile_manual",
]);

type MarkStorage = Pick<Storage, "getItem" | "setItem">;

const loggedKey = (userId: string, type: CareerJoinStepLog) => `harper.careerJoinStepLogged.${type}.${userId}`;

/**
 * Whether this step may be logged now for the account, marking it logged in this browser (so a reload or a second try
 * of the same step does not log it again). Storage that is blocked or missing lets it through: the page's own guard
 * still keeps it to once per visit.
 */
export function claimCareerJoinStepLog(storage: MarkStorage | null, userId: string, type: CareerJoinStepLog) {
  if (!userId) return false;
  if (!storage) return true;
  const key = loggedKey(userId, type);
  try {
    if (storage.getItem(key)) return false;
    storage.setItem(key, "1");
  } catch {
    // Blocked storage: logged without the mark.
  }
  return true;
}
