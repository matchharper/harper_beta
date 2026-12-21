import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/store/useAuthStore";
import { trackSignUp } from "@/lib/ga";
import type { FetchWithAuth } from "@/hooks/career/useCareerApi";
import { readPendingGtmInviteSignup } from "@/hooks/career/useGtmInviteClaim";
import { getCareerSignupAttributionPayload } from "@/lib/career/signupAttribution";
import {
  buildPrivacyPolicyAcknowledgement,
  recordLegalDocumentAcceptance,
} from "@/lib/legal/legalDocumentAcceptance";
import { uploadTalentDocument } from "@/lib/talentOnboarding/documentUploadClient";
import { OFFICIAL_JOBS_LANDING_SOURCE } from "@/lib/officialJobs/landingLogs";
import {
  getOfficialJobsAnonymousId,
  postOfficialJobEvent,
  type OfficialJobEventMetadata,
} from "@/lib/officialJobs/events";
import {
  CAREER_LANDING_LOCAL_ID_STORAGE_KEY,
  CAREER_UTM_SOURCE_STORAGE_KEY,
  readActiveCareerExplicitUtmSourceFromStorage,
} from "@/lib/career/utm";
import type {
  OfficialJobsOneScreenKind,
  OfficialJobsOneScreenStep,
} from "@/lib/officialJobs/oneScreen";

export type OneScreenLocale = "ko" | "en";

/**
 * One step on the one screen, for the A/B funnel (official_job_events).
 *
 * The code route, Google sign-in and the similar-postings request carry the
 * landing id rememberOfficialJobsLanding() gives, which is the career landing id
 * instead of this browser's /jobs id while an explicit UTM is active. Then the
 * step carries that id as `lid`, so the A/B ties those sign-ups and requests
 * back to this visit.
 */
export function logOneScreenStep(
  slug: string,
  step: OfficialJobsOneScreenStep,
  metadata?: OfficialJobEventMetadata
) {
  const lid = oneScreenStepLid(
    peekOfficialJobsLanding(),
    getOfficialJobsAnonymousId({ create: false })
  );
  return postOfficialJobEvent({
    eventType: "job_onescreen_step",
    jobSlug: slug,
    metadata: { ...(metadata ?? {}), ...(lid ? { lid } : {}), step },
  });
}

/** The landing id a step names: only one that is not the /jobs id the event already carries. */
export function oneScreenStepLid(
  landingId: string | null,
  anonymousId: string | null
): string | null {
  return landingId && landingId !== anonymousId ? landingId : null;
}

/**
 * What rememberOfficialJobsLanding() returns, read without writing anything
 * (no landing keys, no new /jobs id): the career landing id while an explicit
 * UTM is active and one is kept, otherwise this browser's /jobs id.
 */
export function peekOfficialJobsLanding(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const anonymousId = getOfficialJobsAnonymousId({ create: false });
    if (readActiveCareerExplicitUtmSourceFromStorage()) {
      return (
        window.localStorage.getItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY) ||
        anonymousId
      );
    }
    return anonymousId;
  } catch {
    return null;
  }
}

/**
 * The /jobs visitor id that sign-up attribution reads, kept the same way the
 * Talk to Harper button keeps it (OfficialJobsCtaLink), so a one-screen sign-up
 * is counted on this posting's visit. peekOfficialJobsLanding() reads the same
 * answer without writing.
 */
export function rememberOfficialJobsLanding(): string | null {
  if (typeof window === "undefined") return null;
  const anonymousId = getOfficialJobsAnonymousId();
  if (!anonymousId) return null;
  try {
    if (readActiveCareerExplicitUtmSourceFromStorage()) {
      return (
        window.localStorage.getItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY) ||
        anonymousId
      );
    }
    window.localStorage.setItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY, anonymousId);
    window.localStorage.setItem(
      CAREER_UTM_SOURCE_STORAGE_KEY,
      OFFICIAL_JOBS_LANDING_SOURCE
    );
  } catch {
    // Storage blocked: attribution falls back to the URL.
  }
  return anonymousId;
}

type ApiError = { code?: string; error?: string; retryAfterSeconds?: number };

export async function requestOneScreenCode(args: {
  email: string;
  slug: string;
  kind: OfficialJobsOneScreenKind;
  locale: OneScreenLocale;
  nextPath: string;
}): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
  const response = await fetch("/api/official-jobs/one-screen/code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...args, lid: rememberOfficialJobsLanding() }),
  });
  const payload = (await response.json().catch(() => ({}))) as ApiError & { ok?: boolean };
  if (!response.ok || payload.ok !== true) {
    return {
      ok: false,
      code: payload.code ?? "SEND_FAILED",
      error: payload.error ?? "",
    };
  }
  return { ok: true };
}

/**
 * Confirms the code from the mail and signs the person in, recording the
 * privacy notice the card showed (as the login page and /auths/callback do).
 * Member records are created right after, once the member check says the
 * account has not signed up (openOneScreenAccount), as on /career/join.
 */
export async function verifyOneScreenCode(args: {
  email: string;
  code: string;
  locale: OneScreenLocale;
}): Promise<{ ok: true; session: Session } | { ok: false }> {
  // "email" checks a new address's sign-up code and an existing account's login
  // code alike, so the code route never says which one the address is.
  const { data, error } = await supabase.auth.verifyOtp({
    email: args.email.trim().toLowerCase(),
    token: args.code.trim(),
    type: "email",
  });
  if (error || !data.session) return { ok: false };
  useAuthStore.getState().setLoginPersona(data.session, "talent");
  try {
    await recordLegalDocumentAcceptance({
      acceptance: buildPrivacyPolicyAcknowledgement(args.locale),
      accessToken: data.session.access_token,
    });
  } catch (error) {
    console.error("one-screen legal acceptance record error:", error);
  }
  return { ok: true, session: data.session };
}

export type OneScreenSubmitResult =
  | { status: "done" }
  | { status: "member" }
  | { status: "unavailable" }
  | {
      status: "error";
      message: string;
      field?: "material";
      /** Which material failed: the CV's text (upload or start), or reading the profile as a whole. */
      failedPart?: "resume" | "profile";
    };

async function readJson<T>(response: Response) {
  return (await response.json().catch(() => ({}))) as T;
}

/**
 * What someone who left signing up unfinished chose before (the member check reads it, official-job-entry GET): the
 * kinds of work and profile sharing on their signup progress (signupProgress.ts), and the name they gave.
 */
export type OneScreenEarlierChoices = {
  engagementTypes: string[];
  profileVisibility: "open_to_matches" | "exceptional_only" | null;
  name: string | null;
};

/** Earlier choices in an answer: the member check's `earlier`, or the session's onboardingProgress (which has no name). */
function parseOneScreenEarlierChoices(value: unknown): OneScreenEarlierChoices | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const visibility = raw.profileVisibility;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  return {
    engagementTypes: Array.isArray(raw.engagementTypes)
      ? raw.engagementTypes.filter((type): type is string => typeof type === "string" && type.length > 0)
      : [],
    profileVisibility: visibility === "open_to_matches" || visibility === "exceptional_only" ? visibility : null,
    name: name || null,
  };
}

/**
 * The two answers the card does not ask, kept from before as /career/join keeps them: the kinds of work chosen earlier,
 * else full-time; the profile sharing chosen earlier, else "Harper가 먼저 공유해요" (open_to_matches), the default
 * /career/join starts with too (Shaun 12/10; until then the card's own default was "ask me first", exceptional_only).
 */
export function oneScreenSignupChoices(
  earlier: Pick<OneScreenEarlierChoices, "engagementTypes" | "profileVisibility"> | null | undefined
): { engagementTypes: string[]; profileVisibility: "open_to_matches" | "exceptional_only" } {
  const visibility = earlier?.profileVisibility;
  return {
    engagementTypes: earlier?.engagementTypes.length ? earlier.engagementTypes : ["full_time"],
    profileVisibility:
      visibility === "open_to_matches" || visibility === "exceptional_only" ? visibility : "open_to_matches",
  };
}

export type OneScreenAccountResult =
  | {
      status: "ok";
      /** This bootstrap made the Harper account (the sign-up event went out with it). */
      created: boolean;
      conversationId: string;
      /** The conversation's stage: "profile" while signing up is unfinished. */
      stage: string | null;
      /** The signup's progress record (what an unfinished signup chose before), as the session read it. */
      onboardingProgress: unknown;
    }
  | { status: "error"; message: string };

/**
 * Makes the signed-in account a Harper account, as /career/join does right after its code (continueSignedIn):
 * POST /api/talent/auth/bootstrap, then the session's status. The card runs it as soon as its member check says the
 * account has not signed up, so someone who confirms the code and leaves before submitting is an unfinished sign-up
 * like a /career/join account (Shaun 12/10): their talent rows, the first-signup record with this posting as its
 * landing (path /jobs/<slug>, source official_jobs, as the Google callback records it), and the unfinished-signup
 * mail. The submit runs it again: a second bootstrap answers created=false, so the sign-up event (GA sign_up, the
 * signup log, the contact queue, the referral) happens once.
 */
export async function openOneScreenAccount(args: {
  fetchWithAuth: FetchWithAuth;
  locale: OneScreenLocale;
}): Promise<OneScreenAccountResult> {
  const { fetchWithAuth } = args;
  const localId = rememberOfficialJobsLanding();
  const bootstrap = await fetchWithAuth("/api/talent/auth/bootstrap", {
    method: "POST",
    body: JSON.stringify({
      ...getCareerSignupAttributionPayload({
        localId,
        source: OFFICIAL_JOBS_LANDING_SOURCE,
        path: window.location.pathname,
      }),
      ...readPendingGtmInviteSignup(),
      locale: args.locale,
    }),
  });
  const bootstrapPayload = await readJson<ApiError & { created?: boolean }>(bootstrap);
  if (!bootstrap.ok) {
    return { status: "error", message: bootstrapPayload.error ?? "" };
  }
  const created = bootstrapPayload.created === true;
  if (created) {
    trackSignUp({ flow: "official_jobs_onescreen", method: "one_screen" });
  }

  const sessionResponse = await fetchWithAuth(
    `/api/talent/session?${new URLSearchParams({ locale: args.locale, statusOnly: "1" })}`
  );
  const sessionPayload = await readJson<
    ApiError & {
      conversation?: { id?: string | number | null; stage?: string | null } | null;
      onboardingProgress?: unknown;
    }
  >(sessionResponse);
  const conversationId = String(sessionPayload.conversation?.id ?? "");
  if (!sessionResponse.ok || !conversationId) {
    return { status: "error", message: sessionPayload.error ?? "" };
  }
  return {
    status: "ok",
    created,
    conversationId,
    stage: sessionPayload.conversation?.stage ?? null,
    onboardingProgress: sessionPayload.onboardingProgress,
  };
}

/**
 * The one screen's submit for a signed-in person, in the same order as
 * /career/onboarding: bootstrap and session (openOneScreenAccount) → materials →
 * preferences and visibility → POST /api/talent/onboarding/start (with the one
 * screen's entry, which saves what the card saves before Harper's first turn).
 */
export async function submitOneScreenEntry(args: {
  fetchWithAuth: FetchWithAuth;
  slug: string;
  kind: OfficialJobsOneScreenKind;
  name: string;
  linkedinUrl: string | null;
  resumeFile: File | null;
  locale: OneScreenLocale;
  /** What the member check read for this account; null when it has not read it yet (a code confirmed just now). */
  earlier?: OneScreenEarlierChoices | null;
  onStage?: (stage: "account" | "materials" | "sending") => void;
}): Promise<OneScreenSubmitResult> {
  const { fetchWithAuth } = args;
  args.onStage?.("account");
  const account = await openOneScreenAccount({ fetchWithAuth, locale: args.locale });
  if (account.status === "error") {
    return { status: "error", message: account.message };
  }
  const { conversationId } = account;
  if (account.stage && account.stage !== "profile") {
    return { status: "member" };
  }

  args.onStage?.("materials");
  let resume: { resumeFileName?: string; resumeStoragePath?: string; resumeDocumentId?: string } = {};
  if (args.resumeFile) {
    try {
      const uploaded = await uploadTalentDocument({
        fetchWithAuth,
        file: args.resumeFile,
        kind: "resume",
        source: "profile",
      });
      if (uploaded.hasResumeText !== true) {
        return { status: "error", message: "", field: "material", failedPart: "resume" };
      }
      resume = {
        resumeFileName: String(uploaded.resumeFileName ?? "") || undefined,
        resumeStoragePath: String(uploaded.resumeStoragePath ?? "") || undefined,
        resumeDocumentId:
          typeof uploaded.document?.id === "string" ? uploaded.document.id : undefined,
      };
    } catch {
      return { status: "error", message: "", field: "material", failedPart: "resume" };
    }
  }

  // The one screen does not ask these two (decided 11/24): full-time, as the
  // GTM-mail short sign-up, and since 12/10 "Harper가 먼저 공유해요"
  // (open_to_matches), as /career/join. What someone coming back chose on the
  // signup form before is kept instead, as /career/join keeps it: read by the
  // member check, or, when that has not read this account yet (a code
  // confirmed just now), the session's same record.
  const earlier = args.earlier ?? parseOneScreenEarlierChoices(account.onboardingProgress);
  const choices = oneScreenSignupChoices(earlier);
  const preferences = await fetchWithAuth("/api/talent/preferences", {
    method: "POST",
    body: JSON.stringify({ engagementTypes: choices.engagementTypes }),
  });
  const settings = await fetchWithAuth("/api/talent/settings", {
    method: "POST",
    body: JSON.stringify({
      preferredLocale: args.locale,
      profileVisibility: choices.profileVisibility,
      // Their earlier choice is theirs; otherwise the activity record says sign-up set the default (12/10).
      profileVisibilitySource: earlier?.profileVisibility ? "onboarding" : "signup_default",
    }),
  });
  if (!preferences.ok || !settings.ok) {
    const payload = await readJson<ApiError>(preferences.ok ? settings : preferences);
    return { status: "error", message: payload.error ?? "" };
  }

  args.onStage?.("sending");
  const startBody = JSON.stringify({
    conversationId,
    applyProfileSources: true,
    ...readPendingGtmInviteSignup(),
    links: args.linkedinUrl ? [args.linkedinUrl] : [],
    locale: args.locale,
    name: args.name.trim(),
    ...resume,
    oneScreen: { slug: args.slug, kind: args.kind },
  });
  const start = await fetchWithAuth("/api/talent/onboarding/start", {
    method: "POST",
    body: startBody,
  });
  const startPayload = await readJson<ApiError>(start);
  if (start.status === 202) {
    return (await waitForEntry(fetchWithAuth, conversationId))
      ? { status: "done" }
      : { status: "error", message: "" };
  }
  if (!start.ok) {
    // Only this person's own earlier submit can finish the entry between the
    // session check above and here (a double click or a lost response).
    if (startPayload.code === "already_entered") return { status: "done" };
    if (startPayload.code === "one_screen_unavailable") return { status: "unavailable" };
    if (startPayload.code === "resume_text_required") {
      return { status: "error", message: "", field: "material", failedPart: "resume" };
    }
    // Reading the profile failed as a whole: with a LinkedIn address only, it was the LinkedIn.
    if (startPayload.code === "profile_ingestion_failed") {
      return { status: "error", message: "", field: "material", failedPart: "profile" };
    }
    return { status: "error", message: startPayload.error ?? "" };
  }
  return { status: "done" };
}

/** Another request holds this entry (a double submit): wait for it like /career/onboarding does. */
async function waitForEntry(fetchWithAuth: FetchWithAuth, conversationId: string) {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const response = await fetchWithAuth(
      `/api/talent/onboarding/start?${new URLSearchParams({ conversationId })}`
    );
    const payload = await readJson<{ profileIngestion?: { status?: string | null } }>(response);
    // finalize_career_entry marks the entry's ingestion completed in the same transaction.
    if (payload.profileIngestion?.status === "completed") return true;
    if (payload.profileIngestion?.status === "failed") return false;
  }
  return false;
}

/**
 * Where the card goes after it (12/10): Career chat, where Harper's first message asks to approve the application.
 * On a PC the opportunities panel beside the chat opens on 새 기회, which holds what the card saved (`start=chat`: theme B
 * would otherwise open the panel alone); on a phone the chat comes first and the opportunities are one swipe away.
 */
export function oneScreenCareerHref() {
  const phone = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
  return phone ? "/career?start=chat" : "/career/history?historyTab=new&start=chat";
}

/** A member's card (12/8 design B1–B4): signed up already, and for a 1:1 posting whether they already applied. */
export type OneScreenMemberStatus = {
  member: boolean;
  applied: { at: string | null } | null;
  roleId: string | null;
  /** Not a member yet (signing up unfinished): what they chose before, kept when the card signs them up. */
  earlier: OneScreenEarlierChoices | null;
};

export async function readOneScreenMemberStatus(args: {
  fetchWithAuth: FetchWithAuth;
  slug: string;
}): Promise<OneScreenMemberStatus | null> {
  const response = await args.fetchWithAuth(
    `/api/talent/official-job-entry?${new URLSearchParams({ slug: args.slug })}`
  );
  if (!response.ok) return null;
  const payload = await readJson<Partial<OneScreenMemberStatus>>(response);
  return {
    member: payload.member === true,
    applied: payload.applied ?? null,
    roleId: payload.roleId ?? null,
    earlier: parseOneScreenEarlierChoices(payload.earlier),
  };
}

export type OneScreenMemberApplyResult =
  | { status: "saved"; mentions: Array<{ label: string; roleId: string }>; roleId: string | null }
  | { status: "applied"; at: string | null; roleId: string | null }
  | { status: "not_member" }
  | { status: "unavailable" }
  | { status: "error" };

/** A member's button: saves the posting's Role (or similar roles) to their opportunities; nothing goes to a company. */
export async function applyOneScreenAsMember(args: {
  fetchWithAuth: FetchWithAuth;
  slug: string;
  locale: OneScreenLocale;
}): Promise<OneScreenMemberApplyResult> {
  const response = await args.fetchWithAuth("/api/talent/official-job-entry", {
    method: "POST",
    body: JSON.stringify({ slug: args.slug, locale: args.locale }),
  });
  const payload = await readJson<ApiError & {
    applied?: { at: string | null } | null;
    mentions?: Array<{ label: string; roleId: string }>;
    roleId?: string | null;
  }>(response);
  if (!response.ok) {
    if (payload.code === "not_member") return { status: "not_member" };
    if (payload.code === "one_screen_unavailable") return { status: "unavailable" };
    return { status: "error" };
  }
  if (payload.applied) return { status: "applied", at: payload.applied.at ?? null, roleId: payload.roleId ?? null };
  return { status: "saved", mentions: payload.mentions ?? [], roleId: payload.roleId ?? null };
}

/**
 * The message a member's button sends into Career chat for them, kept in this tab until Career is open and sends it
 * once (CareerWorkspacePage). For a 1:1 posting it names the posting's Role (Harper saves it, explains it and asks them
 * to approve what goes out); otherwise it names the similar roles. applyRequest stays available for an outside posting.
 */
export type OneScreenChatRequest = {
  key: string;
  text: string;
  opportunityMentions: Array<{ label: string; roleId: string }>;
  applyRequest: boolean;
};

const ONE_SCREEN_CHAT_REQUEST_KEY = "harper_onescreen_chat_request";
/** Older than this, the member left Career before it opened: the request is dropped, never sent late. */
const ONE_SCREEN_CHAT_REQUEST_MAX_MS = 10 * 60_000;

export function rememberOneScreenChatRequest(request: Omit<OneScreenChatRequest, "key">) {
  try {
    const key = `onescreen:${Date.now()}`;
    window.sessionStorage.setItem(ONE_SCREEN_CHAT_REQUEST_KEY, JSON.stringify({ ...request, key }));
  } catch {
    // Storage blocked: Career opens without the request, and the saved roles are in their opportunities.
  }
}

/** Takes the pending request (once): null when there is none or it is stale. */
export function takeOneScreenChatRequest(): OneScreenChatRequest | null {
  try {
    const raw = window.sessionStorage.getItem(ONE_SCREEN_CHAT_REQUEST_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(ONE_SCREEN_CHAT_REQUEST_KEY);
    const value = JSON.parse(raw) as Partial<OneScreenChatRequest>;
    const savedAt = Number(String(value.key ?? "").split(":")[1]);
    if (!value.text || !Number.isFinite(savedAt) || Date.now() - savedAt > ONE_SCREEN_CHAT_REQUEST_MAX_MS) return null;
    return {
      key: String(value.key),
      text: String(value.text),
      opportunityMentions: Array.isArray(value.opportunityMentions) ? value.opportunityMentions : [],
      applyRequest: value.applyRequest === true,
    };
  } catch {
    return null;
  }
}
