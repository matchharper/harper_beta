import type {
  AdminCareerFunnelStepKey,
  AdminCareerSignupFormFunnel,
  AdminCareerSignupFormStep,
} from "@/lib/adminCareerAnalytics/types";
import {
  CAREER_JOIN_MATERIAL_DONE_LOG,
  CAREER_JOIN_NAME_DONE_LOG,
  SIGNUP_PROGRESS_PAST_NAME_STEPS,
} from "@/lib/career/joinStepLogs";

/**
 * The sign-up form steps of the /admin/career funnels (Overview's Landing to Career Funnel, the UTM tab's Source
 * funnel), between Signup and Onboarding complete.
 *
 * Since 12/10 (KST) everyone signs up on /career/join (email → code → 이름 → 자료) or on a /jobs posting's card; the old
 * 5-step form (/career/onboarding) is gone, and with it its step logs (career_click_onboarding_next_step_1/2/3,
 * career_click_onboarding_submit*). So people who signed up from 12/10 are counted on the new screens' steps, 이름 and
 * 이력서·LinkedIn; people who signed up before keep the old four steps. A person who finished onboarding counts as having
 * passed every step before it (the funnels' correction, as before).
 *
 * The two groups' steps differ, so a selection that holds both does not put them in one line (Signup → 이름 would count
 * every earlier sign-up as a drop at 이름): the funnel then goes from Signup straight to Onboarding complete, and each
 * group's form steps are listed apart on that group's own sign-ups (buildSignupFormView).
 */

/** 12/10 00:00 KST: who signs up from here on is counted on the new screens' steps. */
export const NEW_SIGNUP_SCREENS_SINCE = "2026-12-09T15:00:00.000Z";
const NEW_SIGNUP_SCREENS_SINCE_MS = Date.parse(NEW_SIGNUP_SCREENS_SINCE);

/** The /jobs posting card's step rows (official_job_events), read as /ops/update-metrics reads them. */
export const JOBS_CARD_STEP_EVENT_TYPE = "job_onescreen_step";
/** The card's name step: typed, a Google account's name, or kept from an earlier visit (metadata.source). */
const JOBS_CARD_NAME_STEP = "name_done";
/** The card's material step: a résumé picked or a LinkedIn address entered. */
const JOBS_CARD_MATERIAL_STEP = "material_done";

export type LegacySignupFormStepKey = Extract<
  AdminCareerFunnelStepKey,
  "onboarding_basic" | "onboarding_role" | "onboarding_profile" | "onboarding_visibility"
>;

type StepText = { label: string; detail: string; tooltip: string };

const LEGACY_STEPS: Array<StepText & { key: LegacySignupFormStepKey; logTypes: string[] }> = [
  {
    key: "onboarding_basic",
    label: "기본 정보 통과",
    logTypes: ["career_click_onboarding_next_step_1"],
    detail: "career_click_onboarding_next_step_1 + 완료 보정",
    tooltip:
      "옛 가입 양식 1단계(이름·이메일)에서 다음을 누른 사람입니다(logs.type='career_click_onboarding_next_step_1'). 온보딩을 마친 사람은 로그가 없어도 지난 것으로 셉니다.",
  },
  {
    key: "onboarding_role",
    label: "찾는 역할 통과",
    logTypes: ["career_click_onboarding_next_step_2"],
    detail: "career_click_onboarding_next_step_2 + 완료 보정",
    tooltip:
      "옛 가입 양식 2단계(찾는 일의 형태)에서 다음을 누른 사람입니다(logs.type='career_click_onboarding_next_step_2'). 온보딩을 마친 사람은 로그가 없어도 지난 것으로 셉니다.",
  },
  {
    key: "onboarding_profile",
    label: "3단계 통과",
    logTypes: ["career_click_onboarding_next_step_3"],
    detail: "career_click_onboarding_next_step_3 + 완료 보정",
    tooltip:
      "옛 가입 양식 3단계에서 다음을 누른 사람입니다(logs.type='career_click_onboarding_next_step_3'). 실험군에 따라 3단계 화면이 달랐습니다. 온보딩을 마친 사람은 로그가 없어도 지난 것으로 셉니다.",
  },
  {
    key: "onboarding_visibility",
    label: "마지막 단계 제출",
    logTypes: ["career_click_onboarding_submit_button", "career_click_onboarding_submit"],
    detail: "career_click_onboarding_submit* + 완료 보정",
    tooltip:
      "옛 가입 양식 마지막 단계에서 제출을 누른 사람입니다(logs.type='career_click_onboarding_submit_button' 또는 'career_click_onboarding_submit'). 실험군에 따라 마지막 단계 화면이 달랐습니다. 온보딩을 마친 사람은 로그가 없어도 지난 것으로 셉니다.",
  },
];

const LEGACY_STEP_BY_LOG_TYPE = new Map(
  LEGACY_STEPS.flatMap((step) => step.logTypes.map((type) => [type, step.key] as const))
);

const NAME_STEP: StepText = {
  label: "이름",
  detail: "career_join_name_done · 공고 카드 name_done + 완료 보정",
  tooltip:
    "12/10부터 가입한 사람 중 이름 단계를 지난 사람입니다. /career/join에서 이름을 저장했거나(logs.type='career_join_name_done'), /jobs 공고 카드에서 이름을 넣었거나 Google 계정 이름을 받았으면(official_job_events의 job_onescreen_step name_done) 셉니다. /career/join은 Google로 가입해도 이름을 묻습니다. 이 로그를 남기기 전의 12/10 가입자는 가입 진행 기록(talent_setting.onboarding_progress)이 이름 다음 단계에 있거나 계정에 이력서·링크가 저장돼 있으면 셉니다. 다만 12/10 04:00~20:36에 /career/join으로 가입해 자료를 내기 전에 떠난 사람은 진행 기록이 없어, 이름을 넣었어도 세지 못합니다. 계정 이름(talent_users.name)은 가입할 때 Google 이름이나 이메일 앞부분으로 채워져 근거로 쓰지 않습니다. 온보딩을 마친 사람은 이 기록이 없어도 지난 것으로 셉니다.",
};

const MATERIAL_STEP: StepText = {
  label: "이력서·LinkedIn",
  detail: "career_join_material_done · 공고 카드 material_done + 완료 보정",
  tooltip:
    "12/10부터 가입한 사람 중 이력서나 LinkedIn을 낸 사람입니다. /career/join 자료 단계에서 이력서·LinkedIn·AI 답을 넣고 다음을 눌렀거나(logs.type='career_join_material_done'), /jobs 공고 카드에서 이력서를 올리거나 LinkedIn 주소를 넣었으면(job_onescreen_step material_done) 셉니다. 읽지 못한 자료도 셉니다. 이 로그를 남기기 전의 12/10 가입자는 계정에 이력서 파일이나 링크가 저장돼 있으면(talent_users.resume_file_name·resume_links: 자료를 내면 읽기 전에 저장됩니다) 셉니다. 온보딩을 마친 사람은 '나중에'로 자료 없이 넘어갔어도 지난 것으로 셉니다.",
};

const COMPLETED_STEP: StepText = {
  label: "Onboarding complete",
  detail: "onboarding_completed event + 설정 보정",
  tooltip:
    "talent_activity_events.event_type='onboarding_completed' 첫 발생 기준입니다. 과거 이벤트가 없으면 talent_setting.is_onboarding_done=true 및 updated_at으로 보정합니다.",
};

const JOIN_FORM_TEXT = {
  label: "12/10부터 새 가입 화면",
  tooltip:
    "2026-12-10(KST)부터 가입한 사람입니다. 이때부터 가입은 /career/join(이메일·인증번호 → 이름 → 이력서·LinkedIn)과 /jobs 공고 카드로 합니다. 12/10 20:36 전에는 옛 양식으로 가입한 사람도 있었고, 그들도 가입 진행 기록과 저장된 이력서·링크로 이 단계를 셉니다. 비율은 이 그룹의 가입자 수를 기준으로 합니다.",
};

const LEGACY_FORM_TEXT = {
  label: "12/10 전 옛 가입 양식",
  tooltip:
    "2026-12-10(KST) 전에 가입한 사람이 거친 옛 5단계 가입 양식(/career/onboarding)의 단계입니다. 이 양식은 12/10에 없어져 새 기록은 쌓이지 않습니다. 비율은 이 그룹의 가입자 수를 기준으로 합니다.",
};

/** What one person left behind on the way from Signup to Onboarding complete. */
export type SignupFormEvidence = {
  /** First sign-up: career_signup_completed, or talent_users.created_at without it. */
  signupAt: string | null;
  /** First onboarding completion. */
  completedAt: string | null;
  /** The name step on the new screens: /career/join's log, the card's name_done. */
  nameAt: string[];
  /** A résumé or LinkedIn handed over on the new screens: /career/join's log, the card's material_done. */
  materialAt: string[];
  /** talent_setting.onboarding_progress is past the name (as /career/join reads it to reopen on 자료). */
  progressPastName: boolean;
  /** A résumé file or a link saved on the account (talent_users.resume_file_name, resume_links). */
  savedMaterial: boolean;
  /** The old 5-step form's step logs. */
  legacyAt: Partial<Record<LegacySignupFormStepKey, string[]>>;
};

export function createSignupFormEvidence(
  values: Partial<SignupFormEvidence> = {}
): SignupFormEvidence {
  return {
    signupAt: values.signupAt ?? null,
    completedAt: values.completedAt ?? null,
    nameAt: values.nameAt ?? [],
    materialAt: values.materialAt ?? [],
    progressPastName: values.progressPastName ?? false,
    savedMaterial: values.savedMaterial ?? false,
    legacyAt: values.legacyAt ?? {},
  };
}

/** Whether a sign-up at this time is counted on the new screens' steps (12/10 KST on). */
export function isNewSignupScreensSignup(signupAt: string | null | undefined) {
  if (!signupAt) return false;
  const time = Date.parse(signupAt);
  return Number.isFinite(time) && time >= NEW_SIGNUP_SCREENS_SINCE_MS;
}

/** Keeps a logs row of a sign-up form step (/career/join's or the old form's); any other type is ignored. */
export function addSignupFormLog(
  evidence: SignupFormEvidence,
  type: string | null | undefined,
  createdAt: string | null | undefined
) {
  if (!type || !createdAt) return;
  if (type === CAREER_JOIN_NAME_DONE_LOG) {
    evidence.nameAt.push(createdAt);
    return;
  }
  if (type === CAREER_JOIN_MATERIAL_DONE_LOG) {
    evidence.materialAt.push(createdAt);
    return;
  }
  const legacyKey = LEGACY_STEP_BY_LOG_TYPE.get(type);
  if (legacyKey) (evidence.legacyAt[legacyKey] ??= []).push(createdAt);
}

/** Keeps a /jobs posting card step (official_job_events job_onescreen_step, its metadata.step). */
export function addJobsCardStep(
  evidence: SignupFormEvidence,
  metadata: unknown,
  createdAt: string | null | undefined
) {
  if (!createdAt || !metadata || typeof metadata !== "object" || Array.isArray(metadata)) return;
  const step = "step" in metadata ? metadata.step : null;
  if (step === JOBS_CARD_NAME_STEP) evidence.nameAt.push(createdAt);
  else if (step === JOBS_CARD_MATERIAL_STEP) evidence.materialAt.push(createdAt);
}

/** talent_setting.onboarding_progress (not in the generated types yet) is at a step after the name. */
export function isSignupProgressPastName(progress: unknown) {
  if (!progress || typeof progress !== "object" || Array.isArray(progress)) return false;
  const step = "step" in progress ? progress.step : null;
  return typeof step === "string" && SIGNUP_PROGRESS_PAST_NAME_STEPS.has(step);
}

/** A résumé file or a link saved on the account. */
export function hasSavedSignupMaterial(user: {
  resume_file_name?: string | null;
  resume_links?: string[] | null;
}) {
  return (
    Boolean(user.resume_file_name?.trim()) ||
    (user.resume_links ?? []).some((link) => Boolean(link?.trim()))
  );
}

export type SignupFormCounts = {
  /** Sign-ups in the selection counted on the new screens' steps (from 12/10). */
  joinSignups: number;
  /** Sign-ups in the selection from before 12/10 (the old form). */
  legacySignups: number;
  /** Everyone on the new screens' steps: the funnel's own rows when the selection has no sign-up before 12/10. */
  all: { name: number; materials: number };
  /** Sign-ups from 12/10 only, on their own base. */
  join: { name: number; materials: number; completed: number };
  /** Sign-ups before 12/10 only, on their own base. */
  legacy: Record<LegacySignupFormStepKey, number> & { completed: number };
};

/**
 * Counts the people per step. `within` is the selection: an event counts when its time is in it (Overview's period),
 * or always (a UTM source's people, whatever their dates). Each step is a person who did it in the selection, or who
 * finished onboarding in it (the correction). Saved state (the progress record, a saved résumé or link) has no time:
 * it counts for a person who signed up in the selection, and only for sign-ups from 12/10 (before, those records came
 * from the old form, which has its own steps).
 */
export function countSignupFormSteps(
  people: Iterable<SignupFormEvidence>,
  within: (iso: string) => boolean = () => true
): SignupFormCounts {
  const inSelection = (iso: string | null) => iso !== null && within(iso);
  const counts: SignupFormCounts = {
    joinSignups: 0,
    legacySignups: 0,
    all: { name: 0, materials: 0 },
    join: { name: 0, materials: 0, completed: 0 },
    legacy: {
      onboarding_basic: 0,
      onboarding_role: 0,
      onboarding_profile: 0,
      onboarding_visibility: 0,
      completed: 0,
    },
  };

  for (const person of people) {
    const isNew = isNewSignupScreensSignup(person.signupAt);
    const signedUp = inSelection(person.signupAt);
    const completed = inSelection(person.completedAt);
    const savedState = isNew && signedUp;
    // On /career/join and the old form a résumé or link is only saved after the name.
    const named =
      completed ||
      person.nameAt.some(within) ||
      (savedState && (person.progressPastName || person.savedMaterial));
    const gaveMaterial =
      completed || person.materialAt.some(within) || (savedState && person.savedMaterial);

    if (named) counts.all.name += 1;
    if (gaveMaterial) counts.all.materials += 1;

    if (isNew) {
      if (signedUp) counts.joinSignups += 1;
      if (named) counts.join.name += 1;
      if (gaveMaterial) counts.join.materials += 1;
      if (completed) counts.join.completed += 1;
      continue;
    }

    if (signedUp) counts.legacySignups += 1;
    for (const step of LEGACY_STEPS) {
      if (completed || (person.legacyAt[step.key] ?? []).some(within)) {
        counts.legacy[step.key] += 1;
      }
    }
    if (completed) counts.legacy.completed += 1;
  }

  return counts;
}

export type SignupFormFunnelStepRow = StepText & {
  key: AdminCareerFunnelStepKey;
  count: number;
};

export type SignupFormView = {
  /** Rows for the funnel itself, between Signup and Onboarding complete (empty when the groups are listed apart). */
  funnelSteps: SignupFormFunnelStepRow[];
  /** Each group's form steps on its own sign-ups (empty when the funnel holds the new screens' steps). */
  separate: AdminCareerSignupFormFunnel[];
};

const rate = (numerator: number, denominator: number | null) =>
  denominator && denominator > 0 ? numerator / denominator : null;

function buildGroupFunnel(args: {
  key: AdminCareerSignupFormFunnel["key"];
  text: { label: string; tooltip: string };
  detail: string;
  signupCount: number;
  steps: SignupFormFunnelStepRow[];
}): AdminCareerSignupFormFunnel {
  let previous = args.signupCount;
  return {
    key: args.key,
    label: args.text.label,
    detail: args.detail,
    tooltip: args.text.tooltip,
    signupCount: args.signupCount,
    steps: args.steps.map((step): AdminCareerSignupFormStep => {
      const row = {
        ...step,
        rateFromSignup: rate(step.count, args.signupCount),
        rateFromPrevious: rate(step.count, previous),
      };
      previous = step.count;
      return row;
    }),
  };
}

/**
 * Where the form steps go. No sign-up before 12/10 in the selection: 이름 and 이력서·LinkedIn are funnel rows like
 * any other. Otherwise the funnel skips the form steps and the groups are listed apart: sign-ups from 12/10 (when there
 * are any) and sign-ups before it, each step's rates on that group's own sign-ups.
 */
export function buildSignupFormView(counts: SignupFormCounts): SignupFormView {
  if (counts.legacySignups === 0) {
    return {
      funnelSteps: [
        { ...NAME_STEP, key: "onboarding_name", count: counts.all.name },
        { ...MATERIAL_STEP, key: "onboarding_materials", count: counts.all.materials },
      ],
      separate: [],
    };
  }

  const separate: AdminCareerSignupFormFunnel[] = [];
  if (counts.joinSignups > 0) {
    separate.push(
      buildGroupFunnel({
        key: "join",
        text: JOIN_FORM_TEXT,
        detail: `/career/join·/jobs 공고 카드 · 가입 ${counts.joinSignups.toLocaleString("ko-KR")}명 기준`,
        signupCount: counts.joinSignups,
        steps: [
          { ...NAME_STEP, key: "onboarding_name", count: counts.join.name },
          { ...MATERIAL_STEP, key: "onboarding_materials", count: counts.join.materials },
          { ...COMPLETED_STEP, key: "onboarding_completed", count: counts.join.completed },
        ],
      })
    );
  }
  separate.push(
    buildGroupFunnel({
      key: "legacy",
      text: LEGACY_FORM_TEXT,
      detail: `/career/onboarding · 가입 ${counts.legacySignups.toLocaleString("ko-KR")}명 기준`,
      signupCount: counts.legacySignups,
      steps: [
        ...LEGACY_STEPS.map((step) => ({
          key: step.key,
          label: step.label,
          detail: step.detail,
          tooltip: step.tooltip,
          count: counts.legacy[step.key],
        })),
        { ...COMPLETED_STEP, key: "onboarding_completed", count: counts.legacy.completed },
      ],
    })
  );
  return { funnelSteps: [], separate };
}
