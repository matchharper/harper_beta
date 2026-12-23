import { getCurrentOfficialJobsAbtestType } from "@/lib/officialJobs/experiment";
import { useCallback, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  isHarperApp,
  openGoogleAuthorization,
  withHarperAppHandoff,
} from "@/lib/harperApp";
import { useAuthStore } from "@/store/useAuthStore";
import { CAREER_EMAIL_ONBOARDING_TOKEN_PARAM } from "@/lib/careerEmailOnboarding/constants";
import {
  getTalentNetworkReferralTokenForSignup,
  TALENT_NETWORK_REFERRAL_QUERY_KEY,
} from "@/lib/talentNetworkReferral";
import { normalizeCareerUtmSource } from "@/lib/career/utm";
import {
  OFFICIAL_JOBS_ONBOARDING_JOB_PARAM,
  OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM,
  OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM,
  OFFICIAL_JOBS_ROLE_TITLE_MAX_LENGTH,
} from "@/lib/officialJobs";
import {
  OFFICIAL_JOBS_LANDING_SOURCE,
} from "@/lib/officialJobs/landingLogs";
import { useCareerMessageFormatter } from "@/i18n/useCareerMessageFormatter";
import {
  appendLegalAcceptanceQuery,
  recordLegalDocumentAcceptance,
  type LegalDocumentAcceptance,
} from "@/lib/legal/legalDocumentAcceptance";
import { CAREER_HOOK_MESSAGES as H } from "./careerHookMessages";

type CareerMessageFormatter = ReturnType<typeof useCareerMessageFormatter>;

const resolveSafeNextPath = (value: string | null) => {
  if (!value) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  return value;
};

function getAuthErrorDetails(error: unknown) {
  if (!(error instanceof Error)) {
    return { message: "", code: "", status: undefined as number | undefined };
  }

  const typedError = error as Error & {
    code?: string;
    status?: number;
  };

  return {
    code: String(typedError.code ?? "").toLowerCase(),
    message: typedError.message.toLowerCase(),
    status: typedError.status,
  };
}

function getCareerEmailAuthErrorMessage(
  error: unknown,
  mode: "signin" | "signup",
  tCareer: CareerMessageFormatter
) {
  const { code, message, status } = getAuthErrorDetails(error);
  const combined = `${code} ${message}`;

  if (
    mode === "signin" &&
    (combined.includes("invalid login credentials") ||
      combined.includes("invalid_credentials") ||
      status === 400)
  ) {
    return tCareer(H.authEmailSigninFailed);
  }

  if (
    combined.includes("email not confirmed") ||
    combined.includes("email_not_confirmed")
  ) {
    return tCareer(H.authEmailNotConfirmed);
  }

  if (
    mode === "signup" &&
    (combined.includes("already") ||
      combined.includes("registered") ||
      combined.includes("user_already_exists"))
  ) {
    return tCareer(H.authEmailAlreadyRegistered);
  }

  if (combined.includes("password") && combined.includes("6")) {
    return tCareer(H.authPasswordMinLength);
  }

  if (
    combined.includes("rate limit") ||
    combined.includes("too many") ||
    status === 429
  ) {
    return tCareer(H.authRateLimited);
  }

  return tCareer(H.authGenericFailed);
}

function isAlreadyRegisteredSignUpResponse(data: {
  user?: { identities?: unknown[] | null } | null;
}) {
  return (
    Boolean(data.user) &&
    Array.isArray(data.user?.identities) &&
    data.user.identities.length === 0
  );
}

function redirectToCareerLoginForLegalAcknowledgement() {
  if (typeof window === "undefined") return;

  const loginUrl = new URL("/career_login", window.location.origin);
  const currentPath = `${window.location.pathname}${window.location.search}`;
  if (currentPath.startsWith("/") && !currentPath.startsWith("//")) {
    loginUrl.searchParams.set("next", currentPath);
  }
  window.location.assign(loginUrl.toString());
}

export const useCareerAuth = () => {
  const { user, loading: authLoading, signOut } = useAuthStore();
  const tCareer = useCareerMessageFormatter();

  const [authPending, setAuthPending] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authInfo, setAuthInfo] = useState("");

  const buildCareerAuthCallbackUrl: (
    legalAcceptance?: LegalDocumentAcceptance,
    nextPathOverride?: string
  ) => string | undefined = useCallback((legalAcceptance, nextPathOverride) => {
    if (typeof window === "undefined") return undefined;

    const currentUrl = new URL(window.location.href);
    // A page outside /career (the job page's one screen) names where to come back to.
    const explicitNextPath = resolveSafeNextPath(
      nextPathOverride ?? currentUrl.searchParams.get("next")
    );
    const nextPath =
      explicitNextPath ||
      (currentUrl.pathname === "/career" ||
      currentUrl.pathname.startsWith("/career/")
        ? `${currentUrl.pathname}${currentUrl.search}`
        : "/career");
    const nextUrl = new URL(nextPath, window.location.origin);
    const inviteToken =
      currentUrl.searchParams.get("invite") ||
      nextUrl.searchParams.get("invite");
    const referralToken =
      getTalentNetworkReferralTokenForSignup() ||
      currentUrl.searchParams.get(TALENT_NETWORK_REFERRAL_QUERY_KEY) ||
      nextUrl.searchParams.get(TALENT_NETWORK_REFERRAL_QUERY_KEY);
    const source = normalizeCareerUtmSource(
      currentUrl.searchParams.get("source") ||
        nextUrl.searchParams.get("source")
    );
    const localId =
      currentUrl.searchParams.get("lid") || nextUrl.searchParams.get("lid");
    const abtestType =
      source === OFFICIAL_JOBS_LANDING_SOURCE
        ? getCurrentOfficialJobsAbtestType()
        : currentUrl.searchParams.get("ab") || nextUrl.searchParams.get("ab");
    const officialJobTitle = (
      currentUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_PARAM) ||
      nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_PARAM) ||
      ""
    )
      .trim()
      .slice(0, OFFICIAL_JOBS_ROLE_TITLE_MAX_LENGTH);
    const officialJobSlug = (
      currentUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM) ||
      nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM) ||
      ""
    ).trim();
    const officialJobRoleId = (
      currentUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM) ||
      nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM) ||
      ""
    ).trim();
    const emailOnboardingToken =
      currentUrl.searchParams.get(CAREER_EMAIL_ONBOARDING_TOKEN_PARAM) ||
      nextUrl.searchParams.get(CAREER_EMAIL_ONBOARDING_TOKEN_PARAM);
    const mail = emailOnboardingToken
      ? null
      : currentUrl.searchParams.get("mail") || nextUrl.searchParams.get("mail");
    if (inviteToken) {
      nextUrl.searchParams.set("invite", inviteToken);
    }
    if (referralToken) {
      nextUrl.searchParams.set(
        TALENT_NETWORK_REFERRAL_QUERY_KEY,
        referralToken
      );
    }
    if (mail) {
      nextUrl.searchParams.set("mail", mail);
    } else if (emailOnboardingToken) {
      nextUrl.searchParams.delete("mail");
    }
    if (source) {
      nextUrl.searchParams.set("source", source);
    }
    if (localId) {
      nextUrl.searchParams.set("lid", localId);
    }
    if (abtestType) {
      nextUrl.searchParams.set("ab", abtestType);
    }
    if (
      source === OFFICIAL_JOBS_LANDING_SOURCE &&
      officialJobTitle &&
      !nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_PARAM)
    ) {
      nextUrl.searchParams.set(
        OFFICIAL_JOBS_ONBOARDING_JOB_PARAM,
        officialJobTitle
      );
    }
    if (
      source === OFFICIAL_JOBS_LANDING_SOURCE &&
      officialJobSlug &&
      !nextUrl.searchParams.get(OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM)
    ) {
      nextUrl.searchParams.set(
        OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM,
        officialJobSlug
      );
    }
    if (emailOnboardingToken) {
      nextUrl.searchParams.set(
        CAREER_EMAIL_ONBOARDING_TOKEN_PARAM,
        emailOnboardingToken
      );
    }
    if (source === OFFICIAL_JOBS_LANDING_SOURCE && officialJobRoleId) {
      nextUrl.searchParams.set(
        OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM,
        officialJobRoleId
      );
    }

    const callbackUrl = new URL("/auths/callback", window.location.origin);
    callbackUrl.searchParams.set("flow", "talent_capture");
    callbackUrl.searchParams.set(
      "next",
      `${nextUrl.pathname}${nextUrl.search}`
    );

    if (inviteToken) {
      callbackUrl.searchParams.set("invite", inviteToken);
    }
    if (referralToken) {
      callbackUrl.searchParams.set(
        TALENT_NETWORK_REFERRAL_QUERY_KEY,
        referralToken
      );
    }
    if (mail) {
      callbackUrl.searchParams.set("mail", mail);
    }
    if (source) {
      callbackUrl.searchParams.set("source", source);
    }
    if (localId) {
      callbackUrl.searchParams.set("lid", localId);
    }
    if (abtestType) {
      callbackUrl.searchParams.set("ab", abtestType);
    }
    if (source === OFFICIAL_JOBS_LANDING_SOURCE && officialJobTitle) {
      callbackUrl.searchParams.set(
        OFFICIAL_JOBS_ONBOARDING_JOB_PARAM,
        officialJobTitle
      );
    }
    if (source === OFFICIAL_JOBS_LANDING_SOURCE && officialJobSlug) {
      callbackUrl.searchParams.set(
        OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM,
        officialJobSlug
      );
    }
    if (source === OFFICIAL_JOBS_LANDING_SOURCE && officialJobRoleId) {
      callbackUrl.searchParams.set(
        OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM,
        officialJobRoleId
      );
    }
    if (emailOnboardingToken) {
      callbackUrl.searchParams.set(
        CAREER_EMAIL_ONBOARDING_TOKEN_PARAM,
        emailOnboardingToken
      );
    }
    if (legalAcceptance) {
      appendLegalAcceptanceQuery(callbackUrl, legalAcceptance);
    }

    return callbackUrl.toString();
  }, []);

  const handleGoogleLogin = useCallback(
    async (
      legalAcceptance?: LegalDocumentAcceptance,
      options?: { nextPath?: string }
    ) => {
      if (authPending) return;
      if (!legalAcceptance) {
        redirectToCareerLoginForLegalAcknowledgement();
        return;
      }
      setAuthPending(true);
      setAuthError("");
      setAuthInfo("");
      try {
        const callbackUrl = buildCareerAuthCallbackUrl(
          legalAcceptance,
          options?.nextPath
        );
        // Google refuses sign-in inside a WebView, so the app opens it in the
        // phone's sign-in browser and brings the callback back into the app.
        const inApp = isHarperApp();
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo:
              inApp && callbackUrl
                ? withHarperAppHandoff(callbackUrl)
                : callbackUrl,
            skipBrowserRedirect: inApp,
          },
        });
        if (error) throw error;
        if (data?.url && typeof window !== "undefined") {
          openGoogleAuthorization(data.url);
        }
      } catch {
        setAuthError(tCareer(H.authGoogleLoginFailed));
      } finally {
        setAuthPending(false);
      }
    },
    [authPending, buildCareerAuthCallbackUrl, tCareer]
  );

  const handleEmailAuth = useCallback(
    async (args: {
      mode: "signin" | "signup";
      email: string;
      legalAcceptance?: LegalDocumentAcceptance;
      password: string;
    }) => {
      if (authPending) return false;

      const email = args.email.trim();
      if (!email || !args.password) {
        setAuthError(tCareer(H.authEmailPasswordRequired));
        return false;
      }

      setAuthPending(true);
      setAuthError("");
      setAuthInfo("");
      try {
        if (args.mode === "signup") {
          if (!args.legalAcceptance) {
            redirectToCareerLoginForLegalAcknowledgement();
            return false;
          }
          const redirectTo = buildCareerAuthCallbackUrl(args.legalAcceptance);
          const { data, error } = await supabase.auth.signUp({
            email,
            password: args.password,
            options: {
              emailRedirectTo: redirectTo,
            },
          });
          if (error) throw error;
          if (isAlreadyRegisteredSignUpResponse(data)) {
            setAuthError(tCareer(H.authEmailAlreadyRegistered));
            return false;
          }
          if (!data.session) {
            setAuthInfo(tCareer(H.authEmailConfirmationSent));
            return false;
          }
          useAuthStore.getState().setLoginPersona(data.session, "talent");
          if (args.legalAcceptance) {
            await recordLegalDocumentAcceptance({
              acceptance: args.legalAcceptance,
              accessToken: data.session.access_token,
            });
          }
        } else {
          const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password: args.password,
          });
          if (error) throw error;
          useAuthStore.getState().setLoginPersona(data.session, "talent");
        }
        return true;
      } catch (error) {
        setAuthError(getCareerEmailAuthErrorMessage(error, args.mode, tCareer));
        return false;
      } finally {
        setAuthPending(false);
      }
    },
    [authPending, buildCareerAuthCallbackUrl, tCareer]
  );

  const handleLogout = useCallback(async () => {
    await signOut();
  }, [signOut]);

  return {
    user,
    authLoading,
    authPending,
    authError,
    authInfo,
    handleGoogleLogin,
    handleEmailAuth,
    handleLogout,
  };
};
