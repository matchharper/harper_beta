import { browserSessionFromQuery } from "@/lib/career/browser/links";
import {
  EMAIL_CHOICE_DRAFT_PARAM,
  EMAIL_CHOICE_OPENED_EVENT,
  EMAIL_CHOICE_SIGNATURE_PARAM,
} from "@/lib/career/emailChoiceDraft";
import { useStartDailyExternalRecommendations } from "@/hooks/career/useDailyExternalRecommendations";
import { useGtmInviteClaim } from "@/hooks/career/useGtmInviteClaim";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEventCallback } from "@/hooks/useEventCallback";
import type { ReactNode } from "react";
import { canUseCareerDevControls } from "@/lib/internalAccess";
import {
  CAREER_THEME_AB_EXPOSURE_EVENT,
  CAREER_THEME_AB_ROUND,
  careerThemeExperimentArm,
} from "@/lib/career/themeExperiment";
import Head from "next/head";
import { useRouter } from "next/router";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { useResolveCareerDotsSkin } from "@/components/career/dots/CareerDotsSkin";
import { CareerFlowProvider } from "@/components/career/CareerFlowProvider";
import CareerSettingsModal from "@/components/career/CareerSettingsModal";
import CareerReferralModal from "@/components/career/referral/CareerReferralModal";
import { CareerShareOpportunityDialogHost } from "@/components/career/share/CareerShareOpportunity";
import { useOpportunityShareArrival } from "@/components/career/share/useOpportunityShareArrival";
import CareerWorkspaceScreen, {
  CareerLoadingState,
} from "@/components/career/CareerWorkspaceScreen";
import {
  getCareerWorkspaceHref,
  getCareerWorkspaceTabFromPath,
  type CareerWorkspaceTab,
} from "@/components/career/CareerWorkspaceNav";
import type { CareerOpportunitySavedStageFilter } from "@/components/career/types";
import { useCareerAuth } from "@/hooks/career/useCareerAuth";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerVisitLog } from "@/hooks/career/useCareerVisitLog";
import { useTalentOnboardingRedirect } from "@/hooks/career/useTalentOnboardingStatus";
import {
  careerActionItemsQueryKey,
  fetchCareerActionItems,
} from "@/hooks/career/useCareerActionItems";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerSidebarContext } from "@/components/career/CareerSidebarContext";
import { useCareerChatPanelContext } from "@/components/career/CareerChatPanelContext";
import { useMessages } from "@/i18n/useMessage";
import { TALENT_ACCOUNT_EMAIL_UNAVAILABLE_MESSAGE } from "@/lib/career/accountEmailErrors";
import { CAREER_EMAIL_ONBOARDING_TOKEN_PARAM } from "@/lib/careerEmailOnboarding/constants";
import { supabase } from "@/lib/supabase";
import { subscribeCareerReferralModalOpen } from "@/components/career/referral/careerReferralEvents";
import {
  captureTalentNetworkReferralFromCurrentLocation,
  TALENT_NETWORK_REFERRAL_SOURCE_CAREER_PROFILE_MENU,
} from "@/lib/talentNetworkReferral";
import {
  buildOfficialJobsInitialChatDraft,
  buildOfficialJobsInitialChatMentionLabel,
  OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM,
  OFFICIAL_JOBS_ONBOARDING_JOB_PARAM,
  OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM,
  OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM,
} from "@/lib/officialJobs";
import { OFFICIAL_JOBS_LANDING_SOURCE } from "@/lib/officialJobs/landingLogs";
import {
  takeOneScreenChatRequest,
  type OneScreenChatRequest,
} from "@/lib/officialJobs/oneScreenClient";
import { showToast } from "@/components/toast/toast";
import { useCareerT } from "@/i18n/useCareerT";
import { useQuery } from "@tanstack/react-query";
import {
  fetchOfficialJobs,
  OFFICIAL_JOBS_QUERY_GC_TIME_MS,
  OFFICIAL_JOBS_QUERY_STALE_TIME_MS,
  officialJobsQueryKey,
} from "@/hooks/officialJobs/useOfficialJobs";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import {
  GMAIL_CONNECTION_SUCCESS_QUERY_PARAM,
  notifyGmailIntegrationChanged,
} from "@/hooks/career/useGmailIntegration";

const DELIVERY_EMAIL_HISTORY_LINK_ENTRY_PARAM = "entryPoint";
const DELIVERY_EMAIL_HISTORY_LINK_ENTRY_VALUE = "delivery_email_history_link";
const DELIVERY_EMAIL_HISTORY_LINK_EVENT =
  "opened_from_delivery_email_history_link";

const getSingleQueryParam = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/**
 * Keeps the single full-screen loader up until the conversation is loaded into the workspace, so the
 * screen opens once instead of each panel showing its own loader. Tasks start loading alongside the
 * session when the saved onboarding flag says they exist, and the screen waits for them only where
 * they are shown. Once open, the workspace stays mounted through later refetches.
 */
function CareerWorkspaceEntry({
  children,
  loadsTasks,
  showsTasks,
}: {
  children: ReactNode;
  loadsTasks: boolean;
  showsTasks: boolean;
}) {
  const { user, workspaceDataLoading } = useCareerSidebarContext();
  const { sessionError } = useCareerChatPanelContext();
  const { fetchWithAuth } = useCareerApi();
  const tasks = useQuery({
    queryKey: careerActionItemsQueryKey(user?.id),
    queryFn: () => fetchCareerActionItems(fetchWithAuth),
    enabled: Boolean(user?.id) && loadsTasks,
    // The tasks panel retries on its own; a failure here should not hold the workspace closed.
    retry: false,
  });
  // A session that failed to load opens the workspace, which shows its own error.
  const ready =
    (!workspaceDataLoading || Boolean(sessionError)) &&
    !(loadsTasks && showsTasks && tasks.isPending);
  const [opened, setOpened] = useState(false);
  if (ready && !opened) setOpened(true);
  if (!opened && !ready) return <CareerLoadingState />;
  return <>{children}</>;
}

const CareerWorkspacePage = ({
  activeTab,
}: {
  activeTab: CareerWorkspaceTab;
}) => {
  const router = useRouter();
  const isMobile = useIsMobile();
  const logCareerEvent = useCareerLogEvent();
  const { fetchWithAuth } = useCareerApi();
  const { user, authLoading } = useCareerAuth();
  // Theme B has no settings window: its settings are a page of the workspace, as on a phone.
  const dotsSkin = useResolveCareerDotsSkin(user);
  const settingsAsPage = isMobile || dotsSkin;
  const { locale } = useMessages();
  const t = useCareerT();
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isReferralModalOpen, setIsReferralModalOpen] = useState(false);
  const deliveryEmailHistoryLinkLoggedRef = useRef(false);
  const referralCaptureKeyRef = useRef("");
  const gmailCallbackHandledRef = useRef("");
  const workspaceActionViewLogKeysRef = useRef(new Set<string>());
  const isRouterReady = router.isReady;
  const inviteToken =
    isRouterReady && typeof router.query.invite === "string"
      ? router.query.invite
      : null;
  const mail =
    isRouterReady && typeof router.query.mail === "string"
      ? router.query.mail
      : null;
  const emailOnboardingToken =
    isRouterReady &&
    typeof router.query[CAREER_EMAIL_ONBOARDING_TOKEN_PARAM] === "string"
      ? router.query[CAREER_EMAIL_ONBOARDING_TOKEN_PARAM]
      : null;
  const requestedPanel =
    isRouterReady && typeof router.query.panel === "string"
      ? router.query.panel
      : null;
  const requestedSettingsTab =
    isRouterReady &&
    (router.query.settingsTab === "profile" ||
      router.query.settingsTab === "account")
      ? router.query.settingsTab
      : null;
  const emailChangeResult = isRouterReady
    ? getSingleQueryParam(router.query.emailChange)
    : null;
  const gmailConnectCallback = isRouterReady
    ? getSingleQueryParam(router.query.gmailConnect)
    : null;
  const gmailConnectStatus = isRouterReady
    ? getSingleQueryParam(router.query.status)
    : null;
  const gmailConnectedAccountId = isRouterReady
    ? (getSingleQueryParam(router.query.connected_account_id) ??
      // Composio Connect Link returns snake_case; direct OAuth initiation
      // returns this camelCase callback field.
      getSingleQueryParam(router.query.connectedAccountId))
    : null;
  const officialJobsSource = isRouterReady
    ? getSingleQueryParam(router.query.source)
    : null;
  const officialJobsRoleTitle = isRouterReady
    ? getSingleQueryParam(router.query[OFFICIAL_JOBS_ONBOARDING_JOB_PARAM])
    : null;
  const officialJobsCompanyName = isRouterReady
    ? getSingleQueryParam(router.query[OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM])
    : null;
  const officialJobsRoleSlug = isRouterReady
    ? getSingleQueryParam(router.query[OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM])
    : null;
  const officialJobsRoleId = isRouterReady
    ? getSingleQueryParam(
        router.query[OFFICIAL_JOBS_ONBOARDING_ROLE_ID_PARAM]
      )?.trim()
    : null;
  const officialJobsQuery = useQuery({
    queryKey: officialJobsQueryKey,
    queryFn: fetchOfficialJobs,
    enabled:
      officialJobsSource === OFFICIAL_JOBS_LANDING_SOURCE &&
      !officialJobsRoleId &&
      Boolean(officialJobsRoleSlug?.trim()),
    staleTime: OFFICIAL_JOBS_QUERY_STALE_TIME_MS,
    gcTime: OFFICIAL_JOBS_QUERY_GC_TIME_MS,
  });
  const mappedOfficialJob = useMemo(
    () =>
      officialJobsQuery.data?.find(
        (job) => job.slug === officialJobsRoleSlug?.trim()
      ) ?? null,
    [officialJobsQuery.data, officialJobsRoleSlug]
  );
  const officialJobsChatDraftSeed = useMemo(() => {
    if (officialJobsSource !== OFFICIAL_JOBS_LANDING_SOURCE) return null;
    if (
      !officialJobsRoleId &&
      officialJobsRoleSlug?.trim() &&
      !officialJobsQuery.data &&
      !officialJobsQuery.isError
    ) {
      return null;
    }

    const publicRoleTitle =
      (officialJobsRoleId
        ? officialJobsRoleTitle?.trim()
        : mappedOfficialJob?.roleTitle?.trim()) ??
      officialJobsRoleTitle?.trim() ??
      "";
    const roleId = officialJobsRoleId || mappedOfficialJob?.roleId?.trim() || "";
    // A public posting without role_id has no Harper Role behind it; an unresolved slug keeps the Role wording.
    const postingId =
      !roleId && mappedOfficialJob ? mappedOfficialJob.id.trim() : "";

    const draft = buildOfficialJobsInitialChatDraft(
      publicRoleTitle,
      officialJobsCompanyName,
      locale,
      !postingId
    );
    if (!draft) return null;
    const mentionLabel = buildOfficialJobsInitialChatMentionLabel(
      publicRoleTitle,
      officialJobsCompanyName,
      locale
    );

    const keySource =
      roleId ||
      officialJobsRoleSlug?.trim() ||
      [officialJobsRoleTitle?.trim(), officialJobsCompanyName?.trim()]
        .filter(Boolean)
        .join(":") ||
      draft;
    return {
      draft,
      key: `official_jobs:${locale}:${keySource}`,
      opportunityMention: !mentionLabel
        ? undefined
        : roleId
          ? { label: mentionLabel, roleId }
          : postingId
            ? {
                label: mentionLabel,
                roleId: postingId,
                targetKind: "posting" as const,
              }
            : undefined,
    };
  }, [
    locale,
    mappedOfficialJob,
    officialJobsCompanyName,
    officialJobsQuery.data,
    officialJobsQuery.isError,
    officialJobsRoleId,
    officialJobsRoleSlug,
    officialJobsRoleTitle,
    officialJobsSource,
  ]);
  const deliveryEmailHistoryLinkEntry = isRouterReady
    ? getSingleQueryParam(router.query[DELIVERY_EMAIL_HISTORY_LINK_ENTRY_PARAM])
    : null;
  const isDeliveryEmailHistoryLinkEntry =
    deliveryEmailHistoryLinkEntry === DELIVERY_EMAIL_HISTORY_LINK_ENTRY_VALUE;
  const referralIntent =
    isRouterReady && getSingleQueryParam(router.query.intent) === "referral";

  const currentActiveTab = useMemo(
    () =>
      isRouterReady ? getCareerWorkspaceTabFromPath(router.asPath) : activeTab,
    [activeTab, isRouterReady, router.asPath]
  );

  const {
    isOnboardingDone,
    isOnboardingStatusReady,
    needsOnboarding,
    savedOnboardingDone,
  } = useTalentOnboardingRedirect({
      enabled: !authLoading && isRouterReady && Boolean(user),
      emailOnboardingToken,
      inviteToken,
      mail,
      userId: user?.id ?? null,
    });
  useCareerVisitLog(!authLoading && isRouterReady && Boolean(user));
  // Who is in the theme A/B and which half, once the workspace itself shows (sign-up questions are the same in both
  // halves and open elsewhere): /ops A/B counts from these rows.
  const themeArm =
    authLoading || !isOnboardingStatusReady || needsOnboarding || canUseCareerDevControls(user?.email)
      ? null
      : careerThemeExperimentArm(user);
  const themeArmLoggedForRef = useRef("");
  useEffect(() => {
    if (!themeArm || !user?.id || themeArmLoggedForRef.current === user.id) return;
    themeArmLoggedForRef.current = user.id;
    logCareerEvent(CAREER_THEME_AB_EXPOSURE_EVENT, { arm: themeArm, round: CAREER_THEME_AB_ROUND });
  }, [logCareerEvent, themeArm, user?.id]);

  useStartDailyExternalRecommendations(
    user?.id,
    !authLoading &&
      isRouterReady &&
      isOnboardingStatusReady &&
      !needsOnboarding &&
      router.pathname !== "/career/preview"
  );

  useEffect(() => {
    return subscribeCareerReferralModalOpen(() => {
      setIsReferralModalOpen(true);
    });
  }, []);

  useEffect(() => {
    if (!isRouterReady || authLoading || !user) return;
    const captureKey = `${user.id}:${router.asPath}`;
    if (referralCaptureKeyRef.current === captureKey) return;
    referralCaptureKeyRef.current = captureKey;

    void supabase.auth
      .getSession()
      .then(({ data }) =>
        captureTalentNetworkReferralFromCurrentLocation({
          accessToken: data.session?.access_token ?? null,
          source: TALENT_NETWORK_REFERRAL_SOURCE_CAREER_PROFILE_MENU,
        })
      )
      .catch((error) => {
        console.warn("[career] referral capture failed:", error);
      });
  }, [authLoading, isRouterReady, router.asPath, user]);

  useEffect(() => {
    if (!isRouterReady || !user || !referralIntent) return;

    window.setTimeout(() => {
      setIsReferralModalOpen(true);
    }, 0);

    const nextQuery = { ...router.query };
    delete nextQuery.intent;
    void router.replace(
      { pathname: router.pathname, query: nextQuery },
      undefined,
      { shallow: true, scroll: false }
    );
  }, [isRouterReady, referralIntent, router, user]);

  useEffect(() => {
    if (!isRouterReady || !emailChangeResult) return;

    if (emailChangeResult === "complete") {
      showToast({
        message: t(
          "career.settings.email_change.completed",
          "인증된 이메일로 변경했습니다."
        ),
        variant: "white",
      });
    } else if (emailChangeResult === "pending") {
      showToast({
        message: t(
          "career.settings.email_change.still_pending",
          "새 이메일로 받은 인증 링크를 확인해주세요."
        ),
        variant: "white",
      });
    } else if (emailChangeResult === "unavailable") {
      showToast({
        message: t(
          "career.settings.email_change.in_use",
          TALENT_ACCOUNT_EMAIL_UNAVAILABLE_MESSAGE
        ),
        variant: "error",
      });
    } else if (emailChangeResult === "expired") {
      showToast({
        message: t(
          "career.settings.email_change.link_expired",
          "이 링크는 만료되었거나 재발송으로 교체되었습니다. 가장 최근에 받은 인증 메일을 열어주세요."
        ),
        variant: "error",
      });
    } else {
      showToast({
        message: t(
          "career.settings.email_change.callback_failed",
          "인증된 이메일을 저장하지 못했습니다. 다시 시도해 주세요."
        ),
        variant: "error",
      });
    }

    const nextQuery = { ...router.query };
    delete nextQuery.emailChange;
    void router.replace(
      { pathname: router.pathname, query: nextQuery },
      undefined,
      { shallow: true, scroll: false }
    );
  }, [emailChangeResult, isRouterReady, router, t]);

  useEffect(() => {
    if (
      !isRouterReady ||
      authLoading ||
      !user ||
      (gmailConnectCallback !== "callback" && gmailConnectCallback !== "verified")
    ) {
      return;
    }

    const callbackKey = `${user.id}:${gmailConnectStatus ?? ""}:${
      gmailConnectedAccountId ?? ""
    }`;
    if (gmailCallbackHandledRef.current === callbackKey) return;
    gmailCallbackHandledRef.current = callbackKey;

    const clearCallbackQuery = (permissionsRequired = false) => {
      const nextQuery = { ...router.query };
      delete nextQuery.connected_account_id;
      delete nextQuery.connectedAccountId;
      delete nextQuery.appName;
      delete nextQuery.gmailConnect;
      delete nextQuery.gmailConversationId;
      delete nextQuery.gmailPreviousConnection;
      delete nextQuery.gmailCapability;
      delete nextQuery.gmailImport;
      delete nextQuery.status;
      if (nextQuery.integration === "gmail") delete nextQuery.integration;
      if (permissionsRequired && !router.query.gmailCapability) {
        nextQuery[GMAIL_CONNECTION_SUCCESS_QUERY_PARAM] = "permissions";
      } else {
        delete nextQuery[GMAIL_CONNECTION_SUCCESS_QUERY_PARAM];
      }
      void router.replace(
        { pathname: router.pathname, query: nextQuery },
        undefined,
        { shallow: true, scroll: false }
      );
    };

    const completeConnection = async () => {
      // New authorization links reach the server before the workspace opens.
      if (gmailConnectCallback === "verified" && gmailConnectedAccountId) {
        if (gmailConnectStatus === "permissions_required") return { status: "permissions_required" };
        if (gmailConnectStatus === "success") return { status: "active" };
      }
      if (gmailConnectStatus !== "success" || !gmailConnectedAccountId) {
        throw new Error("Gmail connection callback was not successful");
      }
      return fetchWithInternalAuth<{
        status: "active" | "permissions_required";
      }>("/api/talent/integrations/gmail/complete", {
        body: JSON.stringify({
          connectedAccountId: gmailConnectedAccountId,
          conversationId: getSingleQueryParam(router.query.gmailConversationId),
          previousConnection: getSingleQueryParam(router.query.gmailPreviousConnection) ?? undefined,
          ...(router.query.gmailCapability === "write" ? { capability: "write" } : {}),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
    };

    void completeConnection()
      .then((result) => {
        notifyGmailIntegrationChanged();
        if (result.status === "permissions_required") {
          if (router.query.gmailCapability === "write") {
            showToast({ message: t("career.forms.gmailWritePermission", "이메일 작성·발송 권한을 확인하지 못했어요. 다시 연결할 때 Google 화면에서 Gmail 접근 항목을 선택해 주세요."), variant: "error" });
          } else if (router.query.gmailCapability === "read") {
            showToast({ message: t("career.integrations.gmail.chat_read_permission", "Gmail 읽기 권한을 확인하지 못했어요. 다시 연결할 때 Google 화면에서 Gmail 접근 항목을 선택해 주세요."), variant: "error" });
          }
          clearCallbackQuery(true);
          return;
        }
        logCareerEvent("gmail_connect_succeeded");
        showToast({
          message: t("career.profile.career_profile_links_settings_section.0erv6uz", "Gmail 연결이 완료되었어요"),
          variant: "success",
        });
        clearCallbackQuery();
      })
      .catch(() => {
        // The status Google and Composio returned with, e.g. failed when the person declined.
        logCareerEvent("gmail_connect_failed", {
          status: gmailConnectStatus ?? null,
        });
        showToast({
          message: t(
            "career.profile.resume_links.gmail_callback_failed",
            "Gmail 연결을 완료하지 못했습니다. 다시 시도해 주세요."
          ),
          variant: "error",
        });
        clearCallbackQuery();
      });
  }, [
    authLoading,
    gmailConnectCallback,
    gmailConnectedAccountId,
    gmailConnectStatus,
    isRouterReady,
    logCareerEvent,
    router,
    t,
    user,
  ]);

  useEffect(() => {
    if (
      !isRouterReady ||
      !user ||
      !officialJobsChatDraftSeed ||
      !isOnboardingStatusReady ||
      needsOnboarding
    ) {
      return;
    }
    if (
      router.query[OFFICIAL_JOBS_ONBOARDING_JOB_PARAM] === undefined &&
      router.query[OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM] === undefined
    ) {
      return;
    }

    const nextQuery = { ...router.query };
    delete nextQuery[OFFICIAL_JOBS_ONBOARDING_COMPANY_PARAM];
    delete nextQuery[OFFICIAL_JOBS_ONBOARDING_JOB_PARAM];
    delete nextQuery[OFFICIAL_JOBS_ONBOARDING_JOB_SLUG_PARAM];
    void router.replace(
      { pathname: router.pathname, query: nextQuery },
      undefined,
      { shallow: true, scroll: false }
    );
  }, [
    isOnboardingStatusReady,
    isRouterReady,
    needsOnboarding,
    officialJobsChatDraftSeed,
    router,
    user,
  ]);

  const emailChoiceDraftParam = isRouterReady
    ? getSingleQueryParam(router.query[EMAIL_CHOICE_DRAFT_PARAM])?.trim() || null
    : null;
  const emailChoiceSignatureParam = isRouterReady
    ? getSingleQueryParam(router.query[EMAIL_CHOICE_SIGNATURE_PARAM])?.trim() || ""
    : "";
  // Kept after the parameters leave the URL, so a chat that mounts later still starts with it.
  const [emailChoiceDraftSeed, setEmailChoiceDraftSeed] = useState<{
    draft: string;
    key: string;
  } | null>(null);
  const emailChoiceDraftReady = Boolean(
    emailChoiceDraftParam && user && isOnboardingStatusReady && !needsOnboarding
  );
  const checkedEmailChoiceDraftRef = useRef<string | null>(null);
  useEffect(() => {
    if (!emailChoiceDraftReady || !emailChoiceDraftParam) return;
    const nextQuery = { ...router.query };
    delete nextQuery[EMAIL_CHOICE_DRAFT_PARAM];
    delete nextQuery[EMAIL_CHOICE_SIGNATURE_PARAM];
    void router.replace(
      { pathname: router.pathname, query: nextQuery },
      undefined,
      { shallow: true, scroll: false }
    );
    if (checkedEmailChoiceDraftRef.current === emailChoiceDraftParam) return;
    checkedEmailChoiceDraftRef.current = emailChoiceDraftParam;
    const draft = emailChoiceDraftParam;
    // Only an option Harper wrote to this person fills the composer; any other link just opens chat.
    void fetchWithAuth("/api/talent/email-choice-draft", {
      method: "POST",
      body: JSON.stringify({ text: draft, signature: emailChoiceSignatureParam }),
    })
      .then((response: Response) => (response.ok ? response.json() : null))
      .then((result: { valid?: boolean } | null) => {
        if (result?.valid !== true) return;
        setEmailChoiceDraftSeed({ draft, key: `email_choice:${draft}` });
        logCareerEvent(EMAIL_CHOICE_OPENED_EVENT);
      })
      .catch(() => undefined);
  }, [
    emailChoiceDraftParam,
    emailChoiceDraftReady,
    emailChoiceSignatureParam,
    fetchWithAuth,
    logCareerEvent,
    router,
  ]);
  const chatDraftSeed = officialJobsChatDraftSeed ?? emailChoiceDraftSeed;
  // A member's request from a /jobs posting's card, sent once Career's chat is ready (taken once per tab).
  const [oneScreenChatSend, setOneScreenChatSend] = useState<OneScreenChatRequest | null>(null);
  useEffect(() => {
    const request = takeOneScreenChatRequest();
    if (request) setOneScreenChatSend(request);
  }, []);

  useEffect(() => {
    if (!isRouterReady || authLoading || !user) return;

    const historyTab = getSingleQueryParam(router.query.historyTab);
    const historyRoleId = getSingleQueryParam(router.query.id)?.trim();
    const events: Array<{ key: string; type: string }> = [];

    if (currentActiveTab === "brief") {
      events.push({ key: "profile:brief", type: "view_profile_brief" });
    }
    if (currentActiveTab === "history" && historyTab === "saved") {
      events.push({
        key: "history:saved",
        type: "view_history_saved_pipeline",
      });
      if (historyRoleId) {
        events.push({
          key: `history:saved:${historyRoleId}`,
          type: "view_history_saved_detail",
        });
      }
    }

    for (const event of events) {
      if (workspaceActionViewLogKeysRef.current.has(event.key)) continue;
      workspaceActionViewLogKeysRef.current.add(event.key);
      logCareerEvent(event.type);
    }
  }, [
    authLoading,
    currentActiveTab,
    isRouterReady,
    logCareerEvent,
    router.query.historyTab,
    router.query.id,
    user,
  ]);

  useEffect(() => {
    if (
      authLoading ||
      !isRouterReady ||
      !user ||
      currentActiveTab !== "history" ||
      !isDeliveryEmailHistoryLinkEntry ||
      deliveryEmailHistoryLinkLoggedRef.current
    ) {
      return;
    }

    deliveryEmailHistoryLinkLoggedRef.current = true;
    const historyTab = getSingleQueryParam(router.query.historyTab);
    logCareerEvent(
      DELIVERY_EMAIL_HISTORY_LINK_EVENT,
      historyTab ? { historyTab } : undefined
    );
  }, [
    authLoading,
    currentActiveTab,
    isDeliveryEmailHistoryLinkEntry,
    isRouterReady,
    logCareerEvent,
    router.query.historyTab,
    user,
  ]);

  useEffect(() => {
    if (authLoading || !isRouterReady || user) return;

    void router.replace({
      pathname: "/career_login",
      query: { next: router.asPath || getCareerWorkspaceHref(activeTab) },
    });
  }, [activeTab, authLoading, isRouterReady, router, user]);

  const handleOpenSettings = useCallback(() => {
    logCareerEvent("click_open_settings");
    // Mobile and theme B have no settings modal: the profile page holds every setting.
    if (settingsAsPage) {
      void router.push("/career/me");
      return;
    }
    setIsSettingsModalOpen(true);
  }, [settingsAsPage, logCareerEvent, router]);

  const settingsPanelRequested = Boolean(user && requestedPanel === "settings");
  const legacyReferralPanel = settingsPanelRequested && router.query.settingsTab === "referral";
  const settingsModalOpen =
    !settingsAsPage &&
    (isSettingsModalOpen || (settingsPanelRequested && !legacyReferralPanel));
  useEffect(() => {
    if (!settingsAsPage || !settingsPanelRequested || legacyReferralPanel) return;
    const query = { ...router.query };
    delete query.tab;
    delete query.panel;
    delete query.settingsTab;
    if (requestedSettingsTab) query.section = requestedSettingsTab;
    void router.replace({ pathname: "/career/me", query });
  }, [settingsAsPage, legacyReferralPanel, requestedSettingsTab, router, settingsPanelRequested]);
  useEffect(() => {
    if (!settingsModalOpen || !user) return;
    logCareerEvent("view_settings");
  }, [logCareerEvent, settingsModalOpen, user]);

  const handleCloseSettings = useCallback(() => {
    setIsSettingsModalOpen(false);

    if (!isRouterReady || requestedPanel !== "settings") return;
    const nextQuery = { ...router.query };
    delete nextQuery.panel;
    void router.replace(
      { pathname: router.pathname, query: nextQuery },
      undefined,
      { shallow: true, scroll: false }
    );
  }, [isRouterReady, requestedPanel, router]);

  // One function for the page's life: `router` changes with every route, and this reaches every list and card
  // through the workspace's navigation, which would all re-render on each page change and as the chat opens.
  const handleChangeTab = useEventCallback(
    (
      nextTab: CareerWorkspaceTab,
      options?: {
        historyTarget?: {
          historyTab: "new" | "saved" | "archived";
          roleId?: string;
          savedStage?: CareerOpportunitySavedStageFilter;
          companyDbId?: number;
        };
      }
    ) => {
      const nextHref = getCareerWorkspaceHref(nextTab);
      const historyTarget =
        nextTab === "history" ? options?.historyTarget : undefined;
      const query: Record<string, string> = {};

      if (historyTarget) {
        query.historyTab = historyTarget.historyTab;
        if (historyTarget.roleId) {
          query.id = historyTarget.roleId;
        }
        if (historyTarget.savedStage) {
          query.savedStage = historyTarget.savedStage;
        }
        if (historyTarget.companyDbId) {
          query.company = String(historyTarget.companyDbId);
        }
      }

      if (inviteToken && nextHref.startsWith("/career")) {
        query.invite = inviteToken;
      }
      if (mail && nextHref.startsWith("/career")) {
        query.mail = mail;
      }
      if (emailOnboardingToken && nextHref.startsWith("/career")) {
        query[CAREER_EMAIL_ONBOARDING_TOKEN_PARAM] = emailOnboardingToken;
      }

      if (historyTarget) {
        logCareerEvent(
          `click_open_history_${historyTarget.historyTab}${
            historyTarget.savedStage ? `_${historyTarget.savedStage}` : ""
          }`
        );
      } else {
        logCareerEvent(`click_nav_${nextTab}`);
      }

      const nextQuery = Object.keys(query).length > 0 ? query : undefined;

      return router.push(
        {
          pathname: nextHref,
          query: nextQuery,
        },
        undefined,
        { scroll: false, shallow: true }
      );
    }
  );

  // A Harper GTM mail's button (/career?gtm=…): once signed in and onboarded, its posting goes into the inbox
  // and opens there.
  useGtmInviteClaim({
    user: user ?? null,
    ready: !authLoading && isRouterReady && isOnboardingStatusReady && !needsOnboarding,
    locale: locale === "en" ? "en" : "ko",
    onImported: (roleId) => handleChangeTab("history", { historyTarget: { historyTab: "new", roleId } }),
  });
  // A shared opportunity's page (/o/<token>): after its button and sign-up, the opportunity opens here.
  useOpportunityShareArrival({
    user: user ?? null,
    ready: !authLoading && isRouterReady && isOnboardingStatusReady && !needsOnboarding,
  });

  let pageContent: ReactNode;

  if (authLoading || !isRouterReady || !user) {
    pageContent = <CareerLoadingState />;
  } else {
    pageContent = (
      <CareerFlowProvider
        activeTab={currentActiveTab}
        emailOnboardingToken={emailOnboardingToken}
        initialChatDraft={chatDraftSeed?.draft}
        initialChatDraftKey={chatDraftSeed?.key}
        initialChatOpportunityMention={
          officialJobsChatDraftSeed?.opportunityMention
        }
        initialChatSend={oneScreenChatSend}
        inviteToken={inviteToken}
        mail={mail}
        onOpenSettings={handleOpenSettings}
        settingsDataEnabled={
          settingsModalOpen ||
          currentActiveTab === "profile" ||
          currentActiveTab === "documents" ||
          currentActiveTab === "me" ||
          currentActiveTab === "brief"
        }
      >
        {/* Workspace data starts loading here, but the screen stays on loading until the onboarding status says
            this user belongs in the workspace; a user who needs onboarding is redirected from this loading screen. */}
        {isOnboardingDone ? (
          <CareerWorkspaceEntry
            loadsTasks={savedOnboardingDone}
            showsTasks={
              currentActiveTab === "home" ||
              currentActiveTab === "tasks" ||
              currentActiveTab === "chat"
            }
          >
            <CareerWorkspaceScreen
              activeTab={currentActiveTab}
              initialMobileChatOpen={Boolean(chatDraftSeed || oneScreenChatSend || emailChoiceDraftParam || browserSessionFromQuery(router.query.browserSession))}
              onChangeTab={handleChangeTab}
            />
            <CareerSettingsModal
              initialTab={settingsPanelRequested ? requestedSettingsTab : null}
              open={settingsModalOpen}
              onClose={handleCloseSettings}
            />
            <CareerShareOpportunityDialogHost />
            {(isReferralModalOpen || legacyReferralPanel) && (
              <CareerReferralModal
                open
                onClose={() => {
                  setIsReferralModalOpen(false);
                  if (legacyReferralPanel) handleCloseSettings();
                }}
              />
            )}
          </CareerWorkspaceEntry>
        ) : (
          <CareerLoadingState />
        )}
      </CareerFlowProvider>
    );
  }

  return (
    <>
      <Head>
        <meta
          key="viewport"
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"
        />
      </Head>
      {pageContent}
    </>
  );
};

export default CareerWorkspacePage;
