import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Search } from "lucide-react";
import Head from "next/head";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { OnboardingFooter } from "@/components/common/onboarding/Onboarding";
import { JOIN_COPY } from "@/components/career/join/copy";
import { JoinCodeInput } from "@/components/career/join/JoinCodeInput";
import {
  JOIN_STEP_TRANSITION,
  JOIN_STEP_VARIANTS,
  JoinBigInput,
  JoinFieldMessage,
  JoinFrame,
  JoinHeader,
} from "@/components/career/join/JoinFrame";
import { JoinLinkedinFinder, type LinkedinSearchResult } from "@/components/career/join/JoinLinkedinFinder";
import { JoinLoading, JoinLoadingStart, type JoinMailPosting } from "@/components/career/join/JoinLoading";
import { JOIN_LINK_INPUTS, JoinMaterials, toggleJoinInput, type JoinInput, type JoinLinkInput } from "@/components/career/join/JoinMaterials";
import { showToast } from "@/components/toast/toast";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { BareButton } from "@/components/ui/button";
import { isLinkedinLink, isLinkedinProfileLink } from "@/hooks/career/careerHelpers";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerAuth } from "@/hooks/career/useCareerAuth";
import { useCareerJoinStepLog } from "@/hooks/career/useCareerJoinStepLog";
import { useJoinMailPrefill, type JoinMailPrefill } from "@/hooks/career/useJoinMailPrefill";
import { careerBootstrapKey } from "@/hooks/career/useCareerSession";
import { readPendingGtmInviteSignup, useRememberGtmInvite } from "@/hooks/career/useGtmInviteClaim";
import { talentOnboardingStatusQueryKey } from "@/hooks/career/useTalentOnboardingStatus";
import { useHtmlClass } from "@/hooks/useHtmlClass";
import { getInitialClientLocalePreference, useMessages } from "@/i18n/useMessage";
import { aiImportPrompt } from "@/lib/career/explore/aiImport";
import type { ExploreShownCard } from "@/lib/career/explore/home";
import { EXPLORE_PINNED_CARD_ID, type ExploreState } from "@/lib/career/explore/types";
import { requestJoinCode, verifyJoinCode, type JoinCodeTarget } from "@/lib/career/joinClient";
import {
  CAREER_JOIN_MATERIAL_DONE_LOG,
  CAREER_JOIN_NAME_DONE_LOG,
  CAREER_JOIN_START_CLICK_LOG,
  SIGNUP_PROGRESS_PAST_NAME_STEPS,
} from "@/lib/career/joinStepLogs";
import { cn } from "@/lib/cn";
import { hasCareerSignedInBefore } from "@/lib/career/signedInBefore";
import { getCareerSignupAttributionPayload } from "@/lib/career/signupAttribution";
import { CAREER_LANDING_LOCAL_ID_STORAGE_KEY, CAREER_UTM_SOURCE_STORAGE_KEY, normalizeCareerUtmSource } from "@/lib/career/utm";
import { trackSignUp } from "@/lib/ga";
import { buildPrivacyPolicyAcknowledgement } from "@/lib/legal/legalDocumentAcceptance";
import { uploadTalentDocument } from "@/lib/talentOnboarding/documentUploadClient";
import {
  normalizeOfficialJobsRoleTitle,
  OFFICIAL_JOBS_ONBOARDING_JOB_PARAM,
} from "@/lib/officialJobs";
import {
  captureTalentNetworkReferralFromCurrentLocation,
  TALENT_NETWORK_REFERRAL_SOURCE_CAREER_LOGIN,
} from "@/lib/talentNetworkReferral";

/**
 * /career/join: the sign-up a landing CTA opens. Email → six-digit code → name → 자료 (resume, LinkedIn, an AI's summary
 * or later) → the profile read with 둘러보기 to hand Harper meanwhile → /career. A browser that has signed in before,
 * or ?mode=login, opens on Welcome back (email or Google; both land in the same account for the same address). From
 * a Harper candidate mail (?gtm=<mail id>) the email step opens with the mail's address filled in, and the read shows
 * the mail's postings.
 * The visibility and opportunity-type questions of the old 5-step form are not asked here: their defaults apply
 * (open_to_matches, full_time), unless someone coming back chose otherwise on that form. Since 12/10 that form is
 * gone: everyone who hasn't finished signing up continues here or on a /jobs posting's card (signupDestination.ts),
 * reopening past the name when they got that far.
 */

type Step = "email" | "code" | "name" | "materials" | "loading";
/**
 * What signup carries on to /career: a Harper mail (gtm, its next step), an invite, the landing's attribution, and
 * since the 5-step form is gone (12/10) what it used to take: a /jobs posting, a Harper email's reply choice, a call
 * start, an email onboarding link and a #4 mail's address.
 */
const JOIN_KEPT_QUERY = [
  "gtm", "invite", "source", "lid", "ab", "next", "posting", "question", "utm_source", "utm_medium", "utm_campaign",
  "job", "job_company", "job_slug", "job_role_id", "start", "emailReply", "emailReplySig", "email_onboarding", "mail",
] as const;
const FLOW_STEPS: Step[] = ["email", "code", "name", "materials"];
type SessionPayload = {
  conversation?: { id?: string | null; stage?: string | null; profileIngestionStatus?: string | null } | null;
  needsOnboarding?: boolean;
  /** The account's name (as given at an earlier visit, or taken from the sign-in). */
  name?: string | null;
  /** Where an unfinished signup stopped and what it chose (signupProgress.ts). */
  onboardingProgress?: { step?: string | null; engagementTypes?: string[] | null; profileVisibility?: string | null } | null;
};
/** Progress steps that come after the name: someone back at one of them continues at 자료. */
const PAST_NAME_STEPS = SIGNUP_PROGRESS_PAST_NAME_STEPS;
type PreviewKind =
  | "email"
  | "welcome"
  | "code"
  | "name"
  | "materials"
  | "materials-resume"
  | "materials-linkedin"
  | "materials-ai"
  | "materials-later"
  | "materials-mail"
  | "loading"
  | "loading-done"
  | "loading-mail";

const INGESTION_POLL_MS = 1_500;
const INGESTION_TIMEOUT_MS = 820_000;
const RESEND_WAIT_MS = 30_000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IN_APP_BROWSER = /kakaotalk|instagram|threads|barcelona|fbav|fban|fb_iab|line\/|naver\(inapp|naver\(apps|daumapps|kakaostory|linkedinapp|twitter|;\s*wv\)|\bwv\b/i;
const GTM_MAIL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const stripScheme = (value: string) => value.replace(/^https?:\/\/(www\.)?/i, "");
const normalizeLink = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};
const errorMessage = (payload: unknown, fallback: string) => {
  const error = (payload as { error?: unknown } | null)?.error;
  return typeof error === "string" && error.trim() ? error : fallback;
};

// The loading screen lists every 둘러보기 card. These come first, for someone who has just signed up: the paths into
// a company they want, daily checks of companies, the conditions to search by, a posting to apply to, the companies to
// remember, how far their pay can go, Gmail, a call. The rest follow in 둘러보기's own order (category by category).
const JOIN_EXPLORE_FIRST = ["company_paths", "watch_company", "conditions", "apply_link", "taste", "salary_ceiling", "gmail", "call"];

const readJoinExploreCards = async (lang: "ko" | "en"): Promise<ExploreShownCard[]> => {
  const response = await fetch(`/api/talent/explore?locale=${lang}`).catch(() => null);
  const state = (await response?.json().catch(() => null)) as ExploreState | null;
  const rank = (id: string) => {
    const index = JOIN_EXPLORE_FIRST.indexOf(id);
    return index < 0 ? JOIN_EXPLORE_FIRST.length : index;
  };
  // 기회 더 찾아줘 asks for more after the first recommendations, so it waits for the Career home.
  return (state?.cards ?? []).filter(card => card.id !== EXPLORE_PINNED_CARD_ID).map((card, index) => ({ card, index })).sort((a, b) => rank(a.card.id) - rank(b.card.id) || a.index - b.index).map(({ card }) => card);
};

const PREVIEW_POSTINGS: JoinMailPosting[] = [
  { companyName: "vooy", title: "Backend Engineer", location: "서울" },
  { companyName: "Blockit", title: "Founding Engineer", location: "Remote" },
  { companyName: "NARWHAL PROJECT", title: "ML Engineer", location: "서울" },
];
const PREVIEW_PROFILE: LinkedinSearchResult = {
  url: "https://www.linkedin.com/in/jiwoo-park",
  name: "박지우",
  image: null,
  snippet: "Backend Engineer at Toss · Seoul",
};

export default function CareerJoinPage() {
  useHtmlClass("noneoverscroll");
  const router = useRouter();
  const reduced = useReducedMotion();
  const queryClient = useQueryClient();
  const { locale } = useMessages();
  const lang = locale === "en" ? "en" : "ko";
  const copy = JOIN_COPY[lang];
  const { user, authLoading, authPending, handleGoogleLogin } = useCareerAuth();
  const { fetchWithAuth } = useCareerApi();
  // The steps after the account exists, for the /admin/career sign-up funnels (joinStepLogs.ts). Never awaited.
  const logJoinStep = useCareerJoinStepLog(user?.id);
  useRememberGtmInvite();

  const preview = useMemo<PreviewKind | null>(() => {
    if (process.env.NODE_ENV === "production" || !router.isReady) return null;
    const value = single(router.query.preview);
    return value ? (value as PreviewKind) : null;
  }, [router.isReady, router.query.preview]);
  // The /jobs posting they pressed Talk to Harper on: named on the first screen, and the sign-up starts from it.
  const officialJob = useMemo(
    () => ({
      title: normalizeOfficialJobsRoleTitle(single(router.query[OFFICIAL_JOBS_ONBOARDING_JOB_PARAM])),
    }),
    [router.query]
  );
  const gtmMailId = useMemo(() => {
    const value = single(router.query.gtm).trim();
    return GTM_MAIL_ID.test(value) ? value : "";
  }, [router.query.gtm]);

  const [ready, setReady] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [step, setStep] = useState<Step>("email");
  const [forward, setForward] = useState(true);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [codeTarget, setCodeTarget] = useState<JoinCodeTarget | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  // Not an error: the code already went out a moment ago (the mail's link opened twice, or 다음 pressed again).
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [codeInvalidKey, setCodeInvalidKey] = useState(0);
  // sentAt: the last code sent (다시 보내기 waits 30 s after it, as the server does); resentAt: the last 다시 보내기.
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [resentAt, setResentAt] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  // The onboarding's 프로필 연결 starts with LinkedIn chosen.
  const [inputs, setInputs] = useState<JoinInput[]>(["linkedin"]);
  // A link can open the materials step on one choice (?materials=ai: Harper's signup follow-up email points to the
  // prompt for the AI they use).
  useEffect(() => {
    if (!router.isReady) return;
    const value = single(router.query.materials);
    if (value === "ai" || value === "cv" || value === "linkedin") setInputs([value]);
  }, [router.isReady, router.query.materials]);
  const [links, setLinks] = useState<Record<JoinLinkInput, string>>({ linkedin: "" });
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [pickedProfile, setPickedProfile] = useState<LinkedinSearchResult | null>(null);
  const [aiText, setAiText] = useState("");
  const [materialsError, setMaterialsError] = useState<string | null>(null);
  const [finderOpen, setFinderOpen] = useState(false);
  // A dev server's code for a .test address (no mail goes there).
  const [devCode, setDevCode] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState("");
  const [readDone, setReadDone] = useState(false);
  // What someone coming back chose on the 5-step form before it went away (kept, not replaced by the defaults).
  const [earlierChoices, setEarlierChoices] = useState<{ engagementTypes: string[]; profileVisibility: string | null } | null>(null);
  // A profile read an earlier tab started, to wait for on the read screen.
  const [resumingRead, setResumingRead] = useState<string | null>(null);
  const [exploreCards, setExploreCards] = useState<ExploreShownCard[] | null>(null);
  const [mailPostings, setMailPostings] = useState<JoinMailPosting[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);
  const [inAppBrowser, setInAppBrowser] = useState(false);
  const signedInHandledRef = useRef<string | null>(null);
  const mailAddressReadRef = useRef(false);
  const submittingRef = useRef(false);

  // From a Harper candidate mail: the name Ashley has for them starts 이름, and the LinkedIn profile Harper found them
  // by (or they sent in a reply) and a résumé they attached start 자료. None overwrites what they typed or picked.
  useJoinMailPrefill({
    mailId: gtmMailId,
    enabled: Boolean(user) && !preview && (step === "name" || step === "materials"),
    fetchWithAuth,
    onPrefill: useCallback((prefill: JoinMailPrefill) => {
      if (prefill.name) setName((current) => current || prefill.name || "");
      if (prefill.linkedinUrl)
        setLinks((current) => (current.linkedin ? current : { ...current, linkedin: prefill.linkedinUrl || "" }));
    }, []),
    // A résumé they attached to a reply goes in as their file, beside LinkedIn, unless they picked one or chose 나중에.
    onResume: useCallback((file: File) => {
      setResumeFile((current) => current ?? file);
      setInputs((current) => (current.includes("cv") || current.includes("later") ? current : [...current, "cv"]));
    }, []),
  });

  const flowSteps = FLOW_STEPS;
  const progressIndex = Math.max(0, flowSteps.indexOf(step === "loading" ? "materials" : step));
  const showProgress = !(welcome && (step === "email" || step === "code"));

  const go = useCallback((next: Step, isForward = true) => {
    setForward(isForward);
    setStep(next);
  }, []);

  // Where the landing sent the person from (utm source, landing id) and a referral, kept for sign-up like /career_login.
  useEffect(() => {
    if (!router.isReady || typeof window === "undefined") return;
    const source = normalizeCareerUtmSource(single(router.query.source));
    const localId = single(router.query.lid);
    try {
      if (source) localStorage.setItem(CAREER_UTM_SOURCE_STORAGE_KEY, source);
      if (localId) localStorage.setItem(CAREER_LANDING_LOCAL_ID_STORAGE_KEY, localId);
    } catch {
      // Storage blocked: the address still carries them.
    }
    void captureTalentNetworkReferralFromCurrentLocation({ source: TALENT_NETWORK_REFERRAL_SOURCE_CAREER_LOGIN }).catch(() => undefined);
    setInAppBrowser(IN_APP_BROWSER.test(window.navigator.userAgent));
  }, [router.isReady, router.query.lid, router.query.source]);

  const careerQuery = useCallback(
    (extra?: Record<string, string>) => {
      const query: Record<string, string> = { ...extra };
      for (const key of JOIN_KEPT_QUERY) {
        const value = single(router.query[key]);
        if (value) query[key] = value;
      }
      return query;
    },
    [router.query]
  );

  // Signed in (a code, Google, or already): onboarded people go to /career, everyone else continues at 이름.
  const continueSignedIn = useCallback(
    async (userId: string) => {
      setPending(true);
      try {
        const bootstrap = await fetchWithAuth("/api/talent/auth/bootstrap", {
          method: "POST",
          body: JSON.stringify({
            ...getCareerSignupAttributionPayload(),
            ...readPendingGtmInviteSignup(),
            // What the 5-step form's bootstrap took (12/10: it is gone): an invite, an email onboarding link, a #4 mail.
            inviteToken: single(router.query.invite) || undefined,
            emailOnboardingToken: single(router.query.email_onboarding) || undefined,
            mail: single(router.query.mail) || undefined,
            locale: lang,
          }),
        });
        const bootstrapPayload = await bootstrap.json().catch(() => ({}));
        if (!bootstrap.ok) throw new Error(errorMessage(bootstrapPayload, copy.verifyFailed));
        if (bootstrapPayload?.created === true) trackSignUp({ flow: "career_join", method: "email_code" });
        // /career runs the same bootstrap once per session: this one counts, so the workspace opens without repeating it.
        queryClient.setQueryData(careerBootstrapKey(userId, getInitialClientLocalePreference()), true);
        const sessionRes = await fetchWithAuth(`/api/talent/session?${new URLSearchParams({ locale: lang, statusOnly: "1" })}`);
        const session = (await sessionRes.json().catch(() => ({}))) as SessionPayload;
        if (!sessionRes.ok) throw new Error(errorMessage(session, copy.verifyFailed));
        if (session.conversation?.stage !== "profile" && session.needsOnboarding !== true) {
          void router.replace({ pathname: "/career", query: careerQuery() });
          return;
        }
        const id = String(session.conversation?.id ?? "");
        setConversationId(id);
        // A profile read still running (an earlier tab submitted): wait for it on the read screen.
        if (session.conversation?.profileIngestionStatus === "processing" && id) {
          setResumingRead(id);
          go("loading");
          setReady(true);
          return;
        }
        // Back to where they stopped (as the 5-step form did, 12/01): past the name (this screen's 이름, or the form's
        // first step), on to 자료 with the name they gave. A new account always starts at 이름 (Shaun 12/10: kept).
        const pastName = bootstrapPayload?.created !== true && PAST_NAME_STEPS.has(String(session.onboardingProgress?.step ?? ""));
        const progress = session.onboardingProgress;
        if (progress && (progress.engagementTypes?.length || progress.profileVisibility)) {
          setEarlierChoices({ engagementTypes: progress.engagementTypes ?? [], profileVisibility: progress.profileVisibility ?? null });
        }
        const savedName = typeof session.name === "string" ? session.name.trim() : "";
        if (pastName && savedName) setName((current) => current || savedName);
        go(pastName ? "materials" : "name");
        setReady(true);
      } catch (error) {
        signedInHandledRef.current = null;
        showToast({ message: error instanceof Error ? error.message : copy.verifyFailed, variant: "error", duration: 5000 });
        setReady(true);
      } finally {
        setPending(false);
      }
    },
    [careerQuery, copy.verifyFailed, fetchWithAuth, go, lang, queryClient, router]
  );

  // The first screen: Welcome back for a browser that signed in before (or ?mode=login), the email question otherwise
  // (filled in from a Harper candidate mail). A signed-in visitor skips to where they are.
  useEffect(() => {
    if (!router.isReady || authLoading || preview) return;
    if (user) {
      if (signedInHandledRef.current === user.id) return;
      signedInHandledRef.current = user.id;
      void continueSignedIn(user.id);
      return;
    }
    if (ready) return;
    const loginMode = single(router.query.mode) === "login";
    // A mail's link: the email step with the mail's address filled in (still editable); the person sends the code.
    if (gtmMailId && !loginMode) {
      if (mailAddressReadRef.current) return;
      mailAddressReadRef.current = true;
      void fetch(`/api/gtm/invite-email?m=${encodeURIComponent(gtmMailId)}`)
        .then((response) => (response.ok ? (response.json() as Promise<{ email?: string | null }>) : null))
        .catch(() => null)
        .then((payload) => {
          if (payload?.email) setEmail(payload.email);
          setReady(true);
        });
      return;
    }
    setWelcome(loginMode || hasCareerSignedInBefore());
    setReady(true);
  }, [authLoading, continueSignedIn, gtmMailId, preview, ready, router.isReady, router.query.mode, user]);

  // Screens for checking the design locally (?preview=...), without signing in.
  useEffect(() => {
    if (!preview) return;
    setReady(true);
    const at = (next: Step) => {
      setForward(true);
      setStep(next);
    };
    if (preview === "welcome") return setWelcome(true), at("email");
    if (preview === "email") return at("email");
    if (preview === "code") {
      setEmail("jiwoo@gmail.com");
      setCodeTarget({ email: "jiwoo@gmail.com" });
      setCode("4821");
      return at("code");
    }
    if (preview === "name") return setName("박지우"), at("name");
    if (preview.startsWith("materials")) {
      setName("박지우");
      const kind = preview.replace("materials-", "");
      if (kind === "linkedin") {
        setLinks((current) => ({ ...current, linkedin: "https://www.linkedin.com/in/jiwoo-park" }));
        setPickedProfile(PREVIEW_PROFILE);
      }
      if (kind === "resume") setInputs(["cv"]);
      // From an Ashley mail: the LinkedIn Harper found them by and the résumé attached to their reply, both filled in.
      if (kind === "mail") {
        setLinks((current) => ({ ...current, linkedin: "https://www.linkedin.com/in/jiwoo-park" }));
        setPickedProfile(PREVIEW_PROFILE);
        setResumeFile(new File(["%PDF-1.4"], "Jiwoo_Park_CV.pdf", { type: "application/pdf" }));
        setInputs(["linkedin", "cv"]);
      }
      if (kind === "ai") setInputs(["ai"]);
      if (kind === "later") setInputs(["later"]);
      return at("materials");
    }
    if (preview.startsWith("loading")) {
      setReadDone(preview === "loading-done");
      if (preview === "loading-mail") setMailPostings(PREVIEW_POSTINGS);
      // The real cards: the list reads without signing in.
      else void readJoinExploreCards(lang).then(setExploreCards);
      setPicked(preview === "loading-done" ? [JOIN_EXPLORE_FIRST[0]] : []);
      return at("loading");
    }
  }, [lang, preview]);

  const sendCode = async (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setEmailError(copy.emailInvalid);
      return;
    }
    if (preview) return go("code");
    setPending(true);
    setEmailError(null);
    const result = await requestJoinCode({ email: trimmed, locale: lang, fallbackError: copy.sendFailed });
    setPending(false);
    if (!result.ok && result.code !== "EMAIL_RATE_LIMIT") {
      setEmailError(result.error);
      return;
    }
    setCodeTarget({ email: trimmed });
    setDevCode(result.ok ? result.devCode : null);
    setCode("");
    setCodeError(null);
    setCodeNotice(result.ok ? null : result.error);
    setSentAt(Date.now());
    setResentAt(null);
    go("code");
  };

  const resend = async () => {
    if (!codeTarget || (sentAt && Date.now() - sentAt < RESEND_WAIT_MS)) return;
    const now = Date.now();
    setSentAt(now);
    setResentAt(now);
    const result = await requestJoinCode({ ...codeTarget, locale: lang, fallbackError: copy.sendFailed });
    setCodeNotice(null);
    if (!result.ok) {
      setCodeError(result.error);
      setResentAt(null);
      if (result.code !== "EMAIL_RATE_LIMIT") setSentAt(null);
    } else {
      setCodeError(null);
      setDevCode(result.devCode);
    }
  };

  const verify = async (value = code) => {
    if (!codeTarget || value.length !== 6 || pending) return;
    if (preview) return go("name");
    setPending(true);
    setCodeError(null);
    setCodeNotice(null);
    const result = await verifyJoinCode({ ...codeTarget, code: value, locale: lang, fallbackError: copy.verifyFailed });
    if (!result.ok) {
      setPending(false);
      setCodeError(result.error);
      setCodeInvalidKey((key) => key + 1);
      setCode("");
      return;
    }
    // The signed-in user arrives through the auth store; continueSignedIn takes it from there.
  };

  const saveName = async (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(copy.nameRequired);
      return;
    }
    if (preview) return go("materials");
    setPending(true);
    try {
      const response = await fetchWithAuth("/api/talent/onboarding/basic-info", {
        method: "POST",
        body: JSON.stringify({ locale: lang, name: trimmed }),
      });
      if (!response.ok) throw new Error(errorMessage(await response.json().catch(() => ({})), copy.submitFailed));
      setNameError(null);
      logJoinStep(CAREER_JOIN_NAME_DONE_LOG);
      // Where they stopped, for coming back and for Harper's mail to someone who left (the 5-step form's record,
      // signupProgress.ts: 자료 is its "profile" step).
      // The progress record is written whole: what they chose on the old form stays in it.
      void fetchWithAuth("/api/talent/onboarding/progress", {
        method: "POST",
        body: JSON.stringify({
          step: "profile",
          engagementTypes: earlierChoices?.engagementTypes ?? [],
          ...(earlierChoices?.profileVisibility ? { profileVisibility: earlierChoices.profileVisibility } : {}),
        }),
      }).catch(() => null);
      go("materials");
    } catch (error) {
      setNameError(error instanceof Error ? error.message : copy.submitFailed);
    } finally {
      setPending(false);
    }
  };

  const waitForProfile = useCallback(
    async (id: string) => {
      const deadline = Date.now() + INGESTION_TIMEOUT_MS;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, INGESTION_POLL_MS));
        const response = await fetchWithAuth(`/api/talent/onboarding/start?${new URLSearchParams({ conversationId: id })}`).catch(() => null);
        if (!response?.ok) continue;
        const payload = (await response.json().catch(() => ({}))) as { conversationId?: string; profileIngestion?: { status?: string } };
        if (String(payload.conversationId ?? "") !== id) continue;
        const status = payload.profileIngestion?.status?.trim();
        if (status === "completed") return;
        if (status === "failed") throw new Error("profile_ingestion_failed");
      }
      throw new Error("profile_ingestion_timeout");
    },
    [fetchWithAuth]
  );

  const loadLoadingList = useCallback(async () => {
    if (gtmMailId) {
      const response = await fetch(`/api/gtm/invite-posting?m=${encodeURIComponent(gtmMailId)}`).catch(() => null);
      const payload = (await response?.json().catch(() => null)) as { postings?: JoinMailPosting[] } | null;
      if (payload?.postings?.length) {
        setMailPostings(payload.postings);
        return;
      }
    }
    setExploreCards(await readJoinExploreCards(lang));
  }, [gtmMailId, lang]);

  const finishOnboarding = useCallback(() => {
    queryClient.removeQueries({ queryKey: ["career-session"] });
    queryClient.removeQueries({ queryKey: ["career-message-history"] });
    queryClient.removeQueries({ queryKey: ["career-history-opportunities"] });
    queryClient.setQueryData(talentOnboardingStatusQueryKey(user?.id ?? null), { isOnboardingDone: true, needsOnboarding: false });
  }, [queryClient, user?.id]);

  useEffect(() => {
    if (!resumingRead) return;
    const id = resumingRead;
    setResumingRead(null);
    void loadLoadingList();
    void waitForProfile(id)
      .then(() => {
        finishOnboarding();
        setReadDone(true);
      })
      .catch(() => {
        setMaterialsError(copy.readFailed.links);
        go("materials", false);
      });
  }, [copy.readFailed.links, finishOnboarding, go, loadLoadingList, resumingRead, waitForProfile]);

  const startCareer = useCallback(() => {
    void router.push({ pathname: "/career", query: careerQuery({ start: "chat" }) });
  }, [careerQuery, router]);

  const submitMaterials = async (event?: FormEvent) => {
    event?.preventDefault();
    // As in the onboarding: what is chosen and filled in goes, a tile left empty is skipped, nothing starts the chat.
    const submittedLinks = JOIN_LINK_INPUTS.filter((input) => inputs.includes(input))
      .map((input) => normalizeLink(links[input]))
      .filter(Boolean);
    if (submittedLinks.some((link) => isLinkedinLink(link) && !isLinkedinProfileLink(link))) return setMaterialsError(copy.linkedinInvalid);
    const file = inputs.includes("cv") ? resumeFile : null;
    const pasted = inputs.includes("ai") ? aiText.trim() : "";
    setMaterialsError(null);
    if (preview) return go("loading");
    if (submittingRef.current || !conversationId) return;
    submittingRef.current = true;
    const hasMaterial = Boolean(file || pasted || submittedLinks.length);
    const failedSource: keyof typeof copy.readFailed = file ? "resume" : pasted ? "ai" : "links";
    if (hasMaterial) {
      // What they handed over, whether or not it can be read (a read that fails shows as not finishing).
      logJoinStep(CAREER_JOIN_MATERIAL_DONE_LOG, {
        resume: Boolean(file),
        linkedin: submittedLinks.length > 0,
        ai: Boolean(pasted),
      });
      go("loading");
      void loadLoadingList();
      void router.prefetch("/career");
    } else {
      setPending(true);
    }

    try {
      let upload: { resumeFileName?: string; resumeStoragePath?: string; resumeDocumentId?: string } = {};
      // The AI's answer reads as the resume when there is no file; beside a file it is kept as another document.
      const aiFile = pasted ? new File([pasted], "ai-profile.txt", { type: "text/plain" }) : null;
      const resume = file ?? aiFile;
      if (resume) {
        const payload = await uploadTalentDocument({ fetchWithAuth, file: resume });
        if (payload.hasResumeText !== true) throw new Error("resume_text_required");
        upload = {
          resumeFileName: String(payload.resumeFileName ?? resume.name),
          resumeStoragePath: String(payload.resumeStoragePath ?? ""),
          resumeDocumentId: typeof payload.document?.id === "string" ? payload.document.id : "",
        };
      }
      if (file && aiFile) await uploadTalentDocument({ fetchWithAuth, file: aiFile, kind: "document" });
      const [preferences, settings] = await Promise.all([
        fetchWithAuth("/api/talent/preferences", {
          method: "POST",
          body: JSON.stringify({ engagementTypes: earlierChoices?.engagementTypes.length ? earlierChoices.engagementTypes : ["full_time"] }),
        }),
        fetchWithAuth("/api/talent/settings", {
          method: "POST",
          body: JSON.stringify({
            preferredLocale: lang,
            profileVisibility: earlierChoices?.profileVisibility === "exceptional_only" ? "exceptional_only" : "open_to_matches",
            // Their earlier choice is theirs; otherwise the activity record says sign-up set the default (12/10).
            profileVisibilitySource: earlierChoices?.profileVisibility ? "onboarding" : "signup_default",
          }),
        }),
      ]);
      if (!preferences.ok) throw new Error(errorMessage(await preferences.json().catch(() => ({})), copy.submitFailed));
      if (!settings.ok) throw new Error(errorMessage(await settings.json().catch(() => ({})), copy.submitFailed));
      const start = await fetchWithAuth("/api/talent/onboarding/start", {
        method: "POST",
        body: JSON.stringify({
          conversationId,
          applyProfileSources: hasMaterial,
          ...readPendingGtmInviteSignup(),
          // The /jobs posting the button named (the server also reads it from the signup's landing page).
          officialJobSlug: single(router.query.job_slug) || undefined,
          links: submittedLinks,
          locale: lang,
          name: name.trim(),
          ...upload,
        }),
      });
      const startPayload = (await start.json().catch(() => ({}))) as { code?: string; profileIngestion?: { queued?: boolean; status?: string } };
      if (startPayload.code === "profile_ingestion_failed" || startPayload.code === "resume_text_required") throw new Error(startPayload.code);
      if (!start.ok) throw new Error(errorMessage(startPayload, copy.submitFailed));
      if (startPayload.profileIngestion?.status === "failed") throw new Error("profile_ingestion_failed");
      if (startPayload.profileIngestion?.queued || startPayload.profileIngestion?.status === "processing") await waitForProfile(conversationId);
      finishOnboarding();
      if (hasMaterial) setReadDone(true);
      else startCareer();
    } catch (error) {
      console.error("[career/join] submit failed", error);
      // What they gave couldn't be read: say so next to it. Anything else is a toast.
      const reason = error instanceof Error ? error.message : "";
      if (reason === "resume_text_required" || reason === "profile_ingestion_failed") setMaterialsError(copy.readFailed[failedSource]);
      else showToast({ message: copy.submitFailed, variant: "error", duration: 5000 });
      setPending(false);
      setReadDone(false);
      go("materials", false);
    } finally {
      submittingRef.current = false;
    }
  };

  // Picks are saved as they change, not on 시작하기: Harper's first message starts as soon as the profile is read and
  // reads the picks made by then (career/explore/server.ts readExploreSignupPicks).
  const savedPicksRef = useRef("");
  const savePicks = useCallback(
    async (cards: string[]) => {
      const key = cards.join(",");
      if (key === savedPicksRef.current) return;
      savedPicksRef.current = key;
      await fetchWithAuth("/api/talent/explore", {
        method: "POST",
        body: JSON.stringify({ event: "picked", cards, locale: lang }),
      }).catch(() => null);
    },
    [fetchWithAuth, lang]
  );
  useEffect(() => {
    if (preview || step !== "loading") return;
    const timer = setTimeout(() => void savePicks(picked), 500);
    return () => clearTimeout(timer);
  }, [picked, preview, savePicks, step]);

  const startFromLoading = async () => {
    if (preview) return;
    logJoinStep(CAREER_JOIN_START_CLICK_LOG);
    setStarting(true);
    await savePicks(picked);
    startCareer();
  };

  const resendWaiting = sentAt !== null && Date.now() - sentAt < RESEND_WAIT_MS;
  const justResent = resentAt !== null && resendWaiting;
  useEffect(() => {
    if (!sentAt) return;
    const timer = setTimeout(() => setSentAt((value) => (value === sentAt ? null : value)), RESEND_WAIT_MS);
    return () => clearTimeout(timer);
  }, [sentAt]);

  const hint = (
    <span className="hidden md:inline">
      press <Badge>Enter</Badge>
    </span>
  );
  const privacy = (
    <p className="text-[12px] leading-5 text-neutral-muted">
      {copy.privacyPrefix}
      <Link href={`/privacy?lang=${lang}`} target="_blank" className="underline decoration-neutral-1000-a10 underline-offset-[3px] transition-colors hover:text-neutral-primary hover:decoration-neutral-1000-a50">
        {copy.privacyLabel}
      </Link>
      {copy.privacySuffix}
    </p>
  );

  const swap = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { opacity: 0, x: -6, filter: "blur(3px)" }, animate: { opacity: 1, x: 0, filter: "blur(0px)" }, exit: { opacity: 0, x: 6, filter: "blur(3px)" } };

  // The onboarding's 이전/다음 on every step. The first screen's 이전 goes back to the page they came from; 이름's goes
  // back to the email (signed in, a different address signs in as that account instead).
  const leave = () => {
    if (window.history.length > 1) router.back();
    else void router.push("/");
  };
  const footer = (() => {
    if (!ready) return <JoinBootingFooter />;
    if (step === "loading") {
      return <JoinLoadingStart copy={copy} done={readDone} starting={starting} onStart={() => void startFromLoading()} />;
    }
    const first = step === flowSteps[0];
    const footerProps = {
      email: { onPrev: leave, onNext: () => void sendCode(), disabled: !email.trim() },
      code: { onPrev: first ? leave : () => go("email", false), onNext: () => void verify(), disabled: code.length !== 6 },
      name: {
        onPrev: () => {
          setCode("");
          setCodeTarget(null);
          go("email", false);
        },
        onNext: () => void saveName(),
        disabled: !name.trim(),
      },
      materials: { onPrev: () => go("name", false), onNext: () => void submitMaterials(), disabled: false },
    }[step];
    return <OnboardingFooter {...footerProps} previousLabel={copy.prev} nextLabel={copy.next} pending={pending} hint={hint} />;
  })();

  const shownEmail = codeTarget && "email" in codeTarget ? codeTarget.email : "";

  const body = (() => {
    if (!ready) return <JoinBooting />;
    switch (step) {
      case "email":
        return (
          <form onSubmit={sendCode} className="flex flex-1 flex-col" noValidate>
            <JoinHeader title={welcome ? copy.welcomeTitle : copy.emailTitle} description={welcome ? copy.welcomeDescription : officialJob.title ? copy.officialJobDescription(officialJob.title) : copy.emailDescription} />
            <div className="mt-7 md:mt-10">
              <JoinBigInput
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (emailError) setEmailError(null);
                }}
                placeholder={copy.emailPlaceholder}
                aria-label={copy.emailPlaceholder}
                aria-invalid={Boolean(emailError) || undefined}
              />
              <JoinFieldMessage message={emailError} />
            </div>
            {welcome && !inAppBrowser ? (
              <div className="mt-6">
                <div className="flex items-center gap-3 text-[12px] text-neutral-soft">
                  <span className="h-px flex-1 bg-neutral-1000-a05" />
                  {copy.or}
                  <span className="h-px flex-1 bg-neutral-1000-a05" />
                </div>
                <BareButton
                  type="button"
                  disabled={authPending}
                  onClick={() =>
                    void handleGoogleLogin(buildPrivacyPolicyAcknowledgement(lang), {
                      nextPath: `/career/join${typeof window === "undefined" ? "" : window.location.search}`,
                    })
                  }
                  className="mt-6 flex h-12 w-full items-center justify-center gap-2.5 rounded-button border border-neutral-1000-a10 bg-bg-floating text-[15px] font-medium text-neutral-primary shadow-(--shadow-button) transition-[background-color,border-color,transform] duration-150 hover:border-neutral-1000-a50 active:scale-[0.99] disabled:opacity-60"
                >
                  <Image src="/images/logos/google.png" alt="" width={18} height={18} aria-hidden className="size-[18px]" />
                  {copy.google}
                </BareButton>
              </div>
            ) : null}
            {/* Google here skips the code step, where the notice otherwise sits. */}
            {welcome && !inAppBrowser ? <div className="mt-auto pt-8">{privacy}</div> : null}
            <button type="submit" hidden aria-hidden tabIndex={-1} />
          </form>
        );
      case "code":
        return (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void verify();
            }}
            className="flex flex-1 flex-col"
          >
            <JoinHeader title={copy.codeTitle} description={shownEmail ? copy.codeDescription(shownEmail) : " "} />
            <div className="mt-7 md:mt-10">
              <JoinCodeInput
                value={code}
                onChange={(value) => {
                  setCode(value);
                  if (codeError) setCodeError(null);
                  if (codeNotice) setCodeNotice(null);
                }}
                onComplete={(value) => void verify(value)}
                invalidKey={codeInvalidKey}
                disabled={pending}
                digitLabel={copy.codeDigit}
              />
              <JoinFieldMessage message={codeError ?? codeNotice} tone={codeError ? "critical" : "soft"} />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px]">
              <BareButton
                type="button"
                onClick={() => {
                  setCode("");
                  setCodeError(null);
                  setCodeNotice(null);
                  setCodeTarget(null);
                  go("email", false);
                }}
                className="text-neutral-soft underline decoration-neutral-1000-a10 underline-offset-4 transition-colors hover:text-neutral-primary hover:decoration-neutral-1000-a50"
              >
                {copy.useOtherEmail}
              </BareButton>
              <BareButton
                type="button"
                onClick={() => void resend()}
                disabled={resendWaiting}
                className={cn(
                  "relative inline-flex h-6 items-center text-neutral-soft transition-[color,opacity] duration-300 hover:text-neutral-primary disabled:cursor-default disabled:hover:text-neutral-soft",
                  resendWaiting && !justResent && "opacity-50"
                )}
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span key={justResent ? "sent" : "resend"} {...swap} transition={{ duration: 0.5, ease: "easeInOut" }} className="inline-flex items-center gap-1">
                    {justResent ? <Check aria-hidden className="size-3.5 text-positive" strokeWidth={2.6} /> : null}
                    {justResent ? copy.resent : copy.resend}
                  </motion.span>
                </AnimatePresence>
              </BareButton>
            </div>
            {devCode ? (
              <p className="mt-4 text-[13px] text-neutral-soft">
                Dev code · <span className="font-medium tabular-nums tracking-[0.12em] text-neutral-primary">{devCode}</span>
              </p>
            ) : null}
            {/* The code is where an account is made or signed in to, and where the acknowledgement is recorded. */}
            <div className="mt-auto pt-8">{privacy}</div>
          </form>
        );
      case "name":
        return (
          <form onSubmit={saveName} className="flex flex-1 flex-col">
            <JoinHeader title={copy.nameTitle} />
            <div className="mt-7 md:mt-10">
              <JoinBigInput
                autoFocus
                autoComplete="name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (nameError) setNameError(null);
                }}
                placeholder={copy.namePlaceholder}
                aria-label={copy.namePlaceholder}
                aria-invalid={Boolean(nameError) || undefined}
              />
              <JoinFieldMessage message={nameError} />
            </div>
          </form>
        );
      case "materials":
        return (
          <form onSubmit={submitMaterials} className="flex flex-1 flex-col">
            <JoinHeader title={copy.materialsTitle} description={copy.materialsDescription} />
            <div className="mt-6 md:mt-8">
              {/* 링크드인 프로필 찾기, above the choices while LinkedIn is chosen. Its row stays when LinkedIn is not
                  chosen, so the cards do not move under the pointer. */}
              <div className="mb-3 flex h-8 items-center">
                <AnimatePresence initial={false}>
                  {inputs.includes("linkedin") ? (
                    <motion.div key="find-linkedin" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                      <BareButton
                        type="button"
                        onClick={() => setFinderOpen(true)}
                        className="group -ml-1 inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-[14px] text-neutral-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <Search aria-hidden className="size-4" />
                        <span className="underline decoration-neutral-1000-a10 underline-offset-4 transition-colors group-hover:decoration-neutral-1000">
                          {copy.findLinkedin}
                        </span>
                      </BareButton>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
              <JoinMaterials
                copy={copy}
                locale={lang}
                selected={inputs}
                onToggle={(input) => {
                  setInputs((current) => toggleJoinInput(current, input));
                  setMaterialsError(null);
                }}
                links={links}
                onLinkChange={(input, value) => {
                  setLinks((current) => ({ ...current, [input]: value }));
                  setMaterialsError(null);
                  if (input === "linkedin" && pickedProfile && stripScheme(normalizeLink(value)) !== stripScheme(pickedProfile.url)) setPickedProfile(null);
                }}
                resumeFile={resumeFile}
                onResumeFile={(file) => {
                  setResumeFile(file);
                  setMaterialsError(null);
                }}
                pickedProfile={pickedProfile}
                onClearPicked={() => {
                  setPickedProfile(null);
                  setLinks((current) => ({ ...current, linkedin: "" }));
                }}
                aiPrompt={aiImportPrompt(lang)}
                aiText={aiText}
                onAiTextChange={(value) => {
                  setAiText(value);
                  setMaterialsError(null);
                }}
                error={materialsError}
              />
            </div>
            <button type="submit" hidden aria-hidden tabIndex={-1} />
          </form>
        );
      case "loading":
        return (
          <JoinLoading
            copy={copy}
            done={readDone}
            cards={exploreCards}
            picked={picked}
            onToggle={(id) => setPicked((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))}
            postings={mailPostings}
          />
        );
    }
  })();

  return (
    <>
      <Head>
        <title>{`${welcome ? copy.welcomeTitle.replace(/[{}]/g, "") : copy.pageTitle} | Harper`}</title>
        <meta key="robots" name="robots" content="noindex,nofollow" />
        <link rel="icon" href="/images/logo.ico" />
      </Head>
      <JoinFrame step={progressIndex} total={flowSteps.length} showProgress={showProgress} footer={footer} wide={step === "loading"}>
        <AnimatePresence mode="wait" custom={forward} initial={false}>
          <motion.div
            key={`${step}-${welcome ? "w" : "j"}-${ready ? 1 : 0}`}
            custom={forward}
            variants={reduced ? undefined : JOIN_STEP_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={JOIN_STEP_TRANSITION}
            className="flex flex-1 flex-col"
          >
            {body}
          </motion.div>
        </AnimatePresence>
      </JoinFrame>
      <JoinLinkedinFinder
        open={finderOpen}
        onClose={() => setFinderOpen(false)}
        onPick={(result) => {
          setPickedProfile(result);
          setLinks((current) => ({ ...current, linkedin: result.url }));
          setMaterialsError(null);
          setFinderOpen(false);
        }}
        name={name.trim()}
        copy={copy}
        fetchWithAuth={fetchWithAuth}
      />
    </>
  );
}

/**
 * While the first screen is decided (sign-in checked, back from Google, a mail's code on its way): the screen's own
 * shape, question, description and answer, faded in after a moment so a quick check shows nothing.
 */
function JoinBooting() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.15, duration: 0.3 }}
      className="flex flex-col"
      aria-busy="true"
      aria-label="Loading"
    >
      <Skeleton className="h-[30px] w-3/5 rounded-lg md:h-[36px]" />
      <Skeleton className="mt-4 h-[18px] w-4/5 md:h-5" />
      <Skeleton className="mt-8 h-[30px] w-1/2 rounded-lg md:mt-11 md:h-[36px]" />
    </motion.div>
  );
}

/** The 이전/다음 buttons' shape under the booting screen. */
function JoinBootingFooter() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.15, duration: 0.3 }}
      className="flex min-h-[80px] w-full gap-3"
      aria-hidden
    >
      <Skeleton className="h-11 min-w-[110px] rounded-button" />
      <Skeleton className="h-11 w-full rounded-button" />
    </motion.div>
  );
}
