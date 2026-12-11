"use client";

import { useRouter } from "next/router";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import type { User } from "@supabase/supabase-js";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerAuth } from "@/hooks/career/useCareerAuth";
import {
  buildSafariOpenUrl,
  chooseBrowserOpenMethod,
  describeBrowserForLog,
  watchForPageLeave,
} from "@/lib/career/inAppBrowser";
import { buildPrivacyPolicyAcknowledgement } from "@/lib/legal/legalDocumentAcceptance";
import {
  buildOfficialJobsCareerHref,
  type OfficialJob,
} from "@/lib/officialJobs";
import type { OfficialJobsLocale } from "@/lib/officialJobs/copy";
import {
  getOfficialJobsAnonymousId,
  type OfficialJobEventMetadata,
} from "@/lib/officialJobs/events";
import {
  isOfficialJobsOneScreenSimilarKind,
  officialJobsOneScreenButton,
  type OfficialJobsOneScreenKind,
  type OfficialJobsOneScreenPanel,
  type OfficialJobsOneScreenStep,
} from "@/lib/officialJobs/oneScreen";
import {
  applyOneScreenAsMember,
  logOneScreenStep,
  oneScreenCareerHref,
  openOneScreenAccount,
  rememberOfficialJobsLanding,
  rememberOneScreenChatRequest,
  submitOneScreenEntry,
  type OneScreenSubmitResult,
} from "@/lib/officialJobs/oneScreenClient";
import {
  formatOneScreenMegabytes,
  getOneScreenCopy,
} from "@/lib/officialJobs/oneScreenCopy";
import {
  checkOneScreenLinkedinUrl,
  chooseOneScreenAccountSlot,
  clearOneScreenDraft,
  getOneScreenStorage,
  hasOneScreenGoogleParam,
  isOneScreenEmail,
  isOneScreenMaterialReady,
  oneScreenLinkedinOnWithResume,
  oneScreenBrowserUrl,
  oneScreenReturnPath,
  readOneScreenDraft,
  readOneScreenFromVisitor,
  writeOneScreenDraft,
} from "@/lib/officialJobs/oneScreenDraft";
import { MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES } from "@/lib/talentOnboarding/documentUploadLimits";
import type { OneScreenMaterialState } from "@/components/jobs/oneScreen/MaterialField";
import type { OneScreenLayout } from "@/components/jobs/oneScreen/styles";
import { useOneScreenEmailCode } from "@/components/jobs/oneScreen/useEmailCode";
import type { OneScreenMemberCheck } from "@/components/jobs/oneScreen/useOneScreenMember";
import { OFFICIAL_JOBS_ONESCREEN_OPEN_EVENT } from "@/components/jobs/oneScreenLinks";

/**
 * One screen의 동작 전체: 상자가 열렸는지, 입력값과 오류, Google 다녀오기 전
 * 임시 저장, 앱 안 브라우저에서 Safari·Chrome으로 옮기기, 회원 확인, 제출, 로그.
 * 화면(마크업)은 없다. 화면은 OfficialJobOneScreen.tsx와 조각 파일들이 그린다.
 *
 * 카드는 회사에 아무것도 보내지 않는다(12/10). 처음 온 사람은 가입하고, 회원은 버튼 하나로
 * 공고(또는 비슷한 자리)를 기회에 담는다. 그다음 Harper 채팅에서 지원 승인을 받는다.
 */

export type JoinErrors = Partial<Record<"account" | "name" | "material", string>>;
export type SubmitStage = "account" | "materials" | "sending" | "saving";
export type JoinOutcome = "unavailable" | "error" | null;

// As the login page: the phone brings Safari up well within this; a later leave still counts.
const BROWSER_STAYED_AFTER_MS = 1500;
const BROWSER_LEAVE_WATCH_MS = 60_000;
/** Set when Google starts from the sign-up box, so the box is open again when Google sends the visitor back. */
const GOOGLE_RETURN_KEY = "harper_onescreen_google_return";
/** A Google round trip takes seconds; a mark older than this is from a Google start that never left the page. */
const GOOGLE_RETURN_MAX_MS = 15 * 60_000;

function rememberGoogleReturn(slug: string) {
  try {
    window.sessionStorage.setItem(GOOGLE_RETURN_KEY, `${Date.now()}|${slug}`);
  } catch {
    // Storage blocked: the box just starts closed after the redirect.
  }
}

function takeGoogleReturn(slug: string) {
  try {
    const value = window.sessionStorage.getItem(GOOGLE_RETURN_KEY);
    if (!value) return false;
    window.sessionStorage.removeItem(GOOGLE_RETURN_KEY);
    const split = value.indexOf("|");
    const savedAt = Number(value.slice(0, split));
    if (split < 1 || value.slice(split + 1) !== slug) return false;
    return (
      Number.isFinite(savedAt) && Date.now() - savedAt <= GOOGLE_RETURN_MAX_MS
    );
  } catch {
    return false;
  }
}

const subscribeNothing = () => () => {};
const readAccountSlot = () =>
  chooseOneScreenAccountSlot(window.navigator.userAgent);
const readNoAccountSlot = () => null;

function readAccountName(user: User | null) {
  const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const value = metadata.full_name || metadata.name;
  return typeof value === "string" ? value.trim() : "";
}

function isGoogleUser(user: User) {
  const providers = user.app_metadata?.providers;
  return (
    user.app_metadata?.provider === "google" ||
    (Array.isArray(providers) && providers.includes("google"))
  );
}

function readBrowserFacts() {
  const userAgent = window.navigator.userAgent;
  return describeBrowserForLog(
    userAgent,
    chooseOneScreenAccountSlot(userAgent) !== "google"
  );
}

export function useOneScreen({
  job,
  kind,
  locale,
  layout,
  similarPlaces,
  member: memberCheck,
}: {
  job: Pick<OfficialJob, "slug" | "companyName" | "roleTitle" | "roleId">;
  kind: OfficialJobsOneScreenKind;
  locale: OfficialJobsLocale;
  layout: OneScreenLayout;
  /** A posting with no open Role: how many similar roles sign-up would save (0: none ready, 12/8 design A6). */
  similarPlaces: number | null;
  /** The member check the posting page keeps (useOneScreenMember): one answer for the card and the page's buttons. */
  member: OneScreenMemberCheck;
}) {
  const copy = getOneScreenCopy(locale);
  const router = useRouter();
  const idPrefix = `onescreen-${layout}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const { user, authLoading, authPending, authError, handleGoogleLogin } =
    useCareerAuth();
  const { fetchWithAuth } = useCareerApi();
  // Null on the server and during hydration; the Google button shows until then.
  const slot = useSyncExternalStore(
    subscribeNothing,
    readAccountSlot,
    readNoAccountSlot
  );
  const joinKind = kind;
  const similar = isOfficialJobsOneScreenSimilarKind(kind);
  const noSimilar = similar && similarPlaces === 0;
  // The main button's words; the posting page's other buttons choose with the same function (12/10).
  const which = officialJobsOneScreenButton(kind, similarPlaces);

  // The box starts open on the PC card and on the phone page (an old ?mode=similar link opens it too).
  const [openPanel, setOpenPanel] = useState<OfficialJobsOneScreenPanel | null>("join");
  const openPanelRef = useRef(openPanel);
  useEffect(() => {
    openPanelRef.current = openPanel;
  }, [openPanel]);
  /** null: untouched, so the signed-in account's name shows. */
  const [nameInput, setNameInput] = useState<string | null>(null);
  const [material, setMaterial] = useState<OneScreenMaterialState>({
    linkedinOn: true,
    linkedinUrl: "",
    resumeFile: null,
  });
  const [resumeAgain, setResumeAgain] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [errors, setErrors] = useState<JoinErrors>({});
  const [stage, setStage] = useState<SubmitStage | null>(null);
  const [outcome, setOutcome] = useState<JoinOutcome>(null);
  const [safariStayed, setSafariStayed] = useState(false);
  const [linkStatus, setLinkStatus] = useState("");
  /** The card was on screen (always true for the page layout). */
  const [seen, setSeen] = useState(layout === "page");

  const rootRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const linkedinRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const loggedRef = useRef(new Set<OfficialJobsOneScreenStep>());
  const submittingRef = useRef(false);
  const pendingSubmitRef = useRef(false);
  const finishedRef = useRef(false);
  const autoGoogleRef = useRef(false);
  const stopLeaveWatchRef = useRef<(() => void) | null>(null);

  const log = useCallback(
    (step: OfficialJobsOneScreenStep, metadata?: OfficialJobEventMetadata) => {
      void logOneScreenStep(job.slug, step, {
        kind,
        layout,
        // Set after a Safari hop or a copied link: the visitor id of the browser it came from.
        fromVisitor: readOneScreenFromVisitor(window.location.search),
        ...metadata,
      });
    },
    [job.slug, kind, layout]
  );
  const logOnce = useCallback(
    (step: OfficialJobsOneScreenStep, metadata?: OfficialJobEventMetadata) => {
      if (loggedRef.current.has(step)) return;
      loggedRef.current.add(step);
      log(step, metadata);
    },
    [log]
  );

  const emailCode = useOneScreenEmailCode({
    slug: job.slug,
    kind,
    locale,
    copy,
    log,
    emailRef: emailInputRef,
    codeRef: codeInputRef,
  });

  const signedInUser = authLoading ? null : user;
  const accountName = readAccountName(signedInUser);
  // 12/8 design: a Google account's name is used as it is, even over a name typed or kept in the draft before it.
  const nameFromGoogle = Boolean(accountName) && Boolean(signedInUser && isGoogleUser(signedInUser));
  // What this account chose before it left signing up unfinished (read with the member check; null for a member).
  const earlier = memberCheck.earlier;
  // An account that is not Google's (an email code) starts with the name it gave then, as on /career/join; a name typed
  // here, or kept in the draft, stays.
  const earlierName = signedInUser && !isGoogleUser(signedInUser) ? (earlier?.name ?? "") : "";
  const nameFromEarlier = nameInput === null && Boolean(earlierName);
  const name = nameFromGoogle ? accountName : nameInput ?? (earlierName || accountName);
  // The name field shows only on the email way (an email typed or its code sent, or an email account signed in), or for
  // a Google account without a name; not before the account is chosen.
  const showName =
    !nameFromGoogle && Boolean(signedInUser || emailCode.sentTo || emailCode.email.trim());
  const linkedinValue = material.linkedinOn ? material.linkedinUrl.trim() : "";
  const linkedinUrl = linkedinValue
    ? checkOneScreenLinkedinUrl(linkedinValue)
    : null;
  const materialReady = isOneScreenMaterialReady(material);
  const busy = stage !== null;

  // view (the PC card, once it is actually on screen: below lg it is mounted
  // but hidden) or open (the full page).
  useEffect(() => {
    if (layout === "page") {
      logOnce("open", readBrowserFacts());
      return;
    }
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      setSeen(true);
      logOnce("view", readBrowserFacts());
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [layout, logOnce]);

  // A signed-in account (already on the page, or just confirmed in the account field) is checked once, by the posting
  // page's member check that this card shares: a member gets the member card, without the fields (12/8 design B1, B3).
  const memberStatus = memberCheck.status;
  const setMemberStatus = memberCheck.setStatus;
  // member_card once per card, as when each card asked for itself: when the check found a finished sign-up.
  const checkedMemberApplied = memberCheck.checkedMember && memberStatus?.member ? Boolean(memberStatus.applied) : null;
  useEffect(() => {
    if (checkedMemberApplied === null) return;
    logOnce("member_card", { applied: checkedMemberApplied ? true : undefined });
  }, [checkedMemberApplied, logOnce]);

  // Someone who confirms their account here and leaves before submitting is an unfinished sign-up like a /career/join
  // account (Shaun 12/10): talent rows, the first-signup record naming this posting, the unfinished-signup mail. So
  // once the member check says an account signed in for Career has not signed up, the card makes it a Harper account
  // right away, once per account, unless a submit (which does the same first) is already running. A submit still waiting
  // for the code does not hold it back: it may stop at a missing field, and this does not run again; the submit waits
  // for it instead (afterAccountOpening). Nothing goes to a company.
  const openAccountId =
    signedInUser && memberCheck.signedInForCareer && memberStatus && !memberStatus.member ? signedInUser.id : null;
  const { openAccountOnce, afterAccountOpening } = memberCheck;
  useEffect(() => {
    if (!openAccountId || submittingRef.current) return;
    // A failure here is not shown: the submit makes the account again before anything else.
    openAccountOnce(openAccountId, () => openOneScreenAccount({ fetchWithAuth, locale }));
  }, [fetchWithAuth, locale, openAccountId, openAccountOnce]);

  // Restore what was typed before the Google redirect (after hydration).
  useEffect(() => {
    const draft = readOneScreenDraft(getOneScreenStorage(), job.slug);
    const backFromGoogle = takeGoogleReturn(job.slug);
    const timer = window.setTimeout(() => {
      // Back from Google: the sign-up box is where they were. Something typed before:
      // open it too, unless a box was already chosen (the page's 추천받기 link).
      if (backFromGoogle) setOpenPanel("join");
      else if (draft) setOpenPanel((current) => current ?? "join");
      if (draft) {
        if (draft.name.trim()) setNameInput(draft.name);
        setMaterial((current) => ({
          ...current,
          linkedinUrl: draft.linkedinUrl,
          linkedinOn: Boolean(draft.linkedinUrl.trim()) || !draft.hadResume,
        }));
        setResumeAgain(draft.hadResume);
      }
      setDraftReady(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [job.slug]);

  // Saved on every change in the sign-up box, so it is already there when Google takes over
  // the page. The 추천받기 box shares the LinkedIn and file fields but leaves no draft.
  useEffect(() => {
    if (!draftReady || finishedRef.current || openPanel !== "join") return;
    writeOneScreenDraft(getOneScreenStorage(), job.slug, {
      name: nameInput ?? "",
      linkedinUrl: material.linkedinUrl,
      // The card takes no note or consent since 12/10; the draft keeps its shape.
      note: "",
      consent: false,
      hadResume: Boolean(material.resumeFile) || resumeAgain,
    });
  }, [
    draftReady,
    job.slug,
    material.linkedinUrl,
    material.resumeFile,
    nameInput,
    openPanel,
    resumeAgain,
  ]);

  useEffect(() => {
    if (seen && nameFromGoogle) logOnce("name_done", { source: "google" });
    // A name kept from before is given already too, as a Google account's is (it can still be changed).
    else if (seen && nameFromEarlier) logOnce("name_done", { source: "earlier" });
  }, [logOnce, nameFromEarlier, nameFromGoogle, seen]);

  useEffect(() => {
    return () => {
      stopLeaveWatchRef.current?.();
    };
  }, []);

  const startGoogle = useCallback(
    (options?: { auto?: boolean; nextPath?: string }) => {
      log("google_click", options?.auto ? { auto: true } : undefined);
      // The sign-up is counted as a /jobs sign-up (the email path does the same in requestOneScreenCode).
      rememberOfficialJobsLanding();
      rememberGoogleReturn(job.slug);
      void handleGoogleLogin(buildPrivacyPolicyAcknowledgement(locale), {
        nextPath:
          options?.nextPath ?? oneScreenReturnPath(window.location.href),
      });
    },
    [handleGoogleLogin, job.slug, locale, log]
  );

  // Arrived from an in-app browser's "Safari에서 Google로" (os_google=1):
  // start Google once in a normal browser, and drop the param either way.
  useEffect(() => {
    if (layout !== "page" || autoGoogleRef.current) return;
    if (!router.isReady || authLoading || slot === null) return;
    if (!hasOneScreenGoogleParam(window.location.search)) return;
    autoGoogleRef.current = true;
    const returnPath = oneScreenReturnPath(window.location.href);
    void router.replace(returnPath, undefined, {
      shallow: true,
      scroll: false,
    });
    if (user || slot !== "google") return;
    startGoogle({ auto: true, nextPath: returnPath });
  }, [authLoading, layout, router, slot, startGoogle, user]);

  const handleGoogle = () => {
    setErrors((current) => ({ ...current, account: undefined }));
    startGoogle();
  };

  const copyBrowserLink = async () => {
    let ok = false;
    try {
      await window.navigator.clipboard.writeText(
        oneScreenBrowserUrl(window.location.href, getOfficialJobsAnonymousId())
      );
      ok = true;
    } catch {
      ok = false;
    }
    setLinkStatus(ok ? copy.copyLinkDone : copy.copyLinkFailed);
    log("copy_link", { ok, slot });
  };

  // iPhone LinkedIn: ask iOS for Safari, then watch whether the page was left.
  const openSafari = () => {
    const safariUrl = buildSafariOpenUrl(
      oneScreenBrowserUrl(window.location.href, getOfficialJobsAnonymousId())
    );
    if (!safariUrl) return;
    setLinkStatus("");
    log("safari_click");
    stopLeaveWatchRef.current?.();
    stopLeaveWatchRef.current = watchForPageLeave({
      doc: document,
      win: window,
      stayedAfterMs: BROWSER_STAYED_AFTER_MS,
      watchMs: BROWSER_LEAVE_WATCH_MS,
      onLeft: () => log("safari_left"),
      onReplaced: () => log("safari_left", { replaced: true }),
      onStayed: () => {
        log("safari_stayed");
        setSafariStayed(true);
      },
    });
    window.location.href = safariUrl;
  };

  // Another in-app browser: Chrome intent on Android, a new window elsewhere.
  const openInBrowser = () => {
    const target = oneScreenBrowserUrl(
      window.location.href,
      getOfficialJobsAnonymousId()
    );
    setLinkStatus("");
    if (
      chooseBrowserOpenMethod(window.navigator.userAgent) === "android_intent"
    ) {
      const url = new URL(target);
      window.location.href = `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${url.protocol.replace(
        ":",
        ""
      )};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(target)};end`;
      return;
    }
    const opened = window.open(target, "_blank");
    if (opened) {
      opened.opener = null;
    } else {
      void copyBrowserLink();
    }
  };

  const updateMaterial = (next: Partial<OneScreenMaterialState>) => {
    setMaterial((current) => ({ ...current, ...next }));
    setErrors((current) => ({ ...current, material: undefined }));
  };

  const focusFirstMissing = (missing: JoinErrors) => {
    if (missing.account) {
      (emailCode.sentTo ? codeInputRef : emailInputRef).current?.focus();
    } else if (missing.name) {
      nameRef.current?.focus();
    } else if (missing.material) {
      linkedinRef.current?.focus();
    }
  };

  const submit = async (options?: { justVerified?: boolean }) => {
    if (submittingRef.current || authLoading || memberStatus?.member) return;
    // A code confirmed after the box was closed still sends from here: show where it goes.
    setOpenPanel("join");
    const signedIn = Boolean(options?.justVerified || signedInUser);
    const missing: JoinErrors = {};
    if (!signedIn) {
      missing.account = emailCode.sentTo
        ? copy.codeRequired
        : copy.accountRequired;
    }
    if (showName && !name.trim()) missing.name = copy.nameRequired;
    if (linkedinValue && !linkedinUrl) missing.material = copy.linkedinInvalid;
    else if (!materialReady) missing.material = copy.materialRequired;
    const missingKeys = Object.keys(missing);
    log("submit_click", {
      ready: missingKeys.length === 0,
      missing: missingKeys.join(",") || null,
      auto: options?.justVerified ? true : undefined,
    });

    if (missingKeys.length > 0) {
      setOutcome(null);
      if (!signedIn) {
        // Signing up is part of this button: it goes on once the code is confirmed.
        pendingSubmitRef.current = true;
        if (!emailCode.sentTo && isOneScreenEmail(emailCode.email)) {
          setErrors({ ...missing, account: undefined });
          void emailCode.send();
          return;
        }
      }
      setErrors(missing);
      focusFirstMissing(missing);
      return;
    }

    submittingRef.current = true;
    pendingSubmitRef.current = false;
    setErrors({});
    setOutcome(null);
    setStage("account");
    let result: OneScreenSubmitResult;
    try {
      // After an account the card is still making (openOneScreenAccount above): its bootstrap runs again and finds it.
      result = await afterAccountOpening(() =>
        submitOneScreenEntry({
          fetchWithAuth,
          slug: job.slug,
          kind: joinKind,
          name: name.trim(),
          linkedinUrl,
          resumeFile: material.resumeFile,
          locale,
          // What this account chose before signing up was left unfinished stays, as on /career/join.
          earlier,
          onStage: setStage,
        })
      );
    } catch (error) {
      result = {
        status: "error",
        message: error instanceof Error ? error.message : "",
      };
    }

    if (result.status === "done") {
      finishedRef.current = true;
      clearOneScreenDraft(getOneScreenStorage(), job.slug);
      log("submit_ok");
      // The button stays busy while Career opens: chat, where Harper's first message asks to approve.
      void router.push(oneScreenCareerHref());
      return;
    }
    submittingRef.current = false;
    setStage(null);
    if (result.status === "member") {
      // Signed up already (the member check had not answered yet): the member card takes over, nothing was sent.
      clearOneScreenDraft(getOneScreenStorage(), job.slug);
      log("submit_error", { result: "member" });
      setMemberStatus((current) => ({ member: true, applied: current?.applied ?? null, roleId: current?.roleId ?? null }));
      return;
    }
    if (result.status === "unavailable") {
      finishedRef.current = true;
      clearOneScreenDraft(getOneScreenStorage(), job.slug);
      log("submit_error", { result: result.status });
      setOutcome(result.status);
      return;
    }
    if (result.field === "material") {
      log("submit_error", { result: "material" });
      setErrors({
        material: copy.materialFailed({
          part: result.failedPart ?? "profile",
          linkedin: Boolean(linkedinUrl),
          resume: Boolean(material.resumeFile),
        }),
      });
      linkedinRef.current?.focus();
      return;
    }
    log("submit_error", {
      result: "error",
      message: result.message.slice(0, 200) || null,
    });
    setOutcome("error");
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    // A signed-in account is checked first: a member gets the member card instead of signing up again.
    if (signedInUser && memberStatus === null) return;
    void (memberStatus?.member ? applyAsMember() : submit());
  };

  // A member's one button: saves the posting's Role (or the similar roles) to their opportunities, then opens Career
  // chat with their request, where Harper asks them to approve. Nothing goes to a company here.
  const applyAsMember = async () => {
    if (submittingRef.current || !memberStatus?.member || memberStatus.applied) return;
    submittingRef.current = true;
    setOutcome(null);
    setStage("saving");
    log("member_continue", { result: "apply" });
    const result = await applyOneScreenAsMember({ fetchWithAuth, slug: job.slug, locale }).catch(
      () => ({ status: "error" }) as const
    );
    if (result.status === "saved") {
      finishedRef.current = true;
      clearOneScreenDraft(getOneScreenStorage(), job.slug);
      const posting = [job.companyName, job.roleTitle].filter(Boolean).join(" ");
      const role = joinKind === "role";
      rememberOneScreenChatRequest({
        text: role
          ? copy.memberRequest.role(result.mentions[0]?.label ?? posting)
          : result.mentions.length
            ? copy.memberRequest.similar(posting)
            : copy.memberRequest.noSimilar(posting),
        opportunityMentions: result.mentions,
        // Not an apply request: that opens Harper's application work for an outside posting, and a 1:1 posting's Role
        // is Harper-connected (Career's Apply with Harper leaves internal Roles out too). The mention opens the turn on
        // that Role, which Harper saves (apply_to_internal_role) and asks them to approve.
        applyRequest: false,
      });
      void router.push(oneScreenCareerHref());
      return;
    }
    submittingRef.current = false;
    setStage(null);
    if (result.status === "applied") {
      setMemberStatus(() => ({ member: true, applied: { at: result.at }, roleId: result.roleId }));
      return;
    }
    if (result.status === "not_member") {
      setMemberStatus(() => ({ member: false, applied: null, roleId: null }));
      return;
    }
    setOutcome(result.status === "unavailable" ? "unavailable" : "error");
  };

  const handleVerified = () => {
    setErrors((current) => ({ ...current, account: undefined }));
    if (!pendingSubmitRef.current) return;
    pendingSubmitRef.current = false;
    void submit({ justVerified: true });
  };

  const togglePanel = (panel: OfficialJobsOneScreenPanel) => {
    if (openPanel === panel) {
      setOpenPanel(null);
      return;
    }
    setOpenPanel(panel);
    log("join_open", { via: "box" });
  };

  // A Talk to Harper outside the card (layout B's closing button) scrolls to the card and opens its box.
  useEffect(() => {
    if (layout !== "card") return;
    const openBox = () => {
      if (openPanelRef.current !== "join") log("join_open", { via: "talk_to_harper" });
      setOpenPanel("join");
    };
    window.addEventListener(OFFICIAL_JOBS_ONESCREEN_OPEN_EVENT, openBox);
    return () =>
      window.removeEventListener(OFFICIAL_JOBS_ONESCREEN_OPEN_EVENT, openBox);
  }, [layout, log]);

  const careerHref = buildOfficialJobsCareerHref({
    companyName: job.companyName,
    roleTitle: job.roleTitle,
    slug: job.slug,
    roleId: job.roleId,
  });

  // The progress box's rows: account, the name when it is asked, and the CV or LinkedIn.
  const steps = [
    {
      // The account row names how they signed up: Google, or an email code (the start, before either).
      label: signedInUser && isGoogleUser(signedInUser) ? copy.progressRows.accountGoogle : copy.progressRows.account,
      done: Boolean(signedInUser),
    },
    ...(showName ? [{ label: copy.progressRows.name, done: Boolean(name.trim()) }] : []),
    { label: copy.progressRows.material, done: materialReady },
  ];

  return {
    copy,
    idPrefix,
    rootRef,
    joinKind,
    similar,
    noSimilar,
    /** Which words the main button takes (oneScreenCopy submit / memberSubmit). */
    which,
    log,
    openPanel,
    togglePanel,
    busy,
    stage,
    outcome,
    errors,
    careerHref,
    handleSubmit,
    steps,
    showName,
    /** The signed-in account's member status (null while signed out or still checking). */
    member: memberStatus,
    /** A signed-in account whose member status is not known yet: the button waits for it. */
    memberChecking: memberCheck.checking,
    /**
     * That check is running and no submit is: the card shows the account and a short wait instead of the sign-up
     * fields, which a member would only see flash before their member card (12/10).
     */
    checkingAccount: memberCheck.checking && stage === null,

    account: {
      slot,
      authLoading,
      signedIn: signedInUser
        ? {
            email: signedInUser.email ?? "",
            google: isGoogleUser(signedInUser),
          }
        : null,
      googlePending: authPending,
      browser: {
        onGoogle: handleGoogle,
        onSafari: openSafari,
        onOpenInBrowser: openInBrowser,
        onCopyLink: () => void copyBrowserLink(),
        safariStayed,
        linkStatus,
      },
      emailCode,
      emailInputRef,
      codeInputRef,
      onVerified: handleVerified,
      error: errors.account || authError,
    },

    name: {
      value: name,
      inputRef: nameRef,
      onChange: (value: string) => {
        setNameInput(value);
        setErrors((current) => ({ ...current, name: undefined }));
      },
      onBlur: () => {
        if (name.trim())
          logOnce("name_done", {
            source: nameInput === null ? "google" : "typed",
          });
      },
    },

    material: {
      state: material,
      resumeAgain,
      linkedinInputRef: linkedinRef,
      onLinkedinOnChange: (on: boolean) => {
        updateMaterial({ linkedinOn: on });
        if (on) window.setTimeout(() => linkedinRef.current?.focus(), 0);
      },
      onLinkedinUrlChange: (value: string) =>
        updateMaterial({ linkedinUrl: value }),
      onLinkedinBlur: () => {
        if (!linkedinValue) return;
        if (linkedinUrl) {
          logOnce("material_done", { material: "linkedin" });
        } else {
          setErrors((current) => ({
            ...current,
            material: copy.linkedinInvalid,
          }));
        }
      },
      onResumeFile: (file: File | null) => {
        if (file && file.size > MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES) {
          setErrors((current) => ({
            ...current,
            material: copy.fileTooLarge(
              formatOneScreenMegabytes(MAX_TALENT_DOCUMENT_FILE_SIZE_BYTES)
            ),
          }));
          return;
        }
        // A CV is enough: LinkedIn starts selected, but left selected with nothing typed it would look required too.
        updateMaterial({
          resumeFile: file,
          linkedinOn: oneScreenLinkedinOnWithResume({
            linkedinOn: material.linkedinOn,
            linkedinUrl: material.linkedinUrl,
            hasResume: Boolean(file),
          }),
        });
        setResumeAgain(false);
        if (file) logOnce("material_done", { material: "resume" });
      },
      onResumeReject: () =>
        setErrors((current) => ({ ...current, material: copy.fileType })),
    },

  };
}

export type OneScreenState = ReturnType<typeof useOneScreen>;
