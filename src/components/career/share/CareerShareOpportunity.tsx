"use client";

import { Check, Copy, Loader2, Share2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { showToast } from "@/components/toast/toast";
import { ActionDropdownItem } from "@/components/ui/action-dropdown";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatCareerLocation } from "@/lib/career/locationDisplay";
import { fetchWithInternalAuth } from "@/lib/internalApiClient";
import type { OpportunityShareRefusal } from "@/lib/opportunityShare/shared";
import { copyTextToClipboard } from "@/lib/talentNetworkReferral";
import { formatEmploymentType, formatWorkMode } from "../CareerHistoryPanel";
import type { CareerHistoryOpportunity } from "../types";
import { CompanyLogo } from "../watchlist/CompanyLogo";
import { formatEmployeeCountRange } from "../watchlist/watchlistFormatters";

/** What sharing reads of an opportunity: its target, and what the preview shows. */
export type CareerShareOpportunityItem = Pick<
  CareerHistoryOpportunity,
  | "roleId"
  | "targetKind"
  | "title"
  | "companyName"
  | "companyLogoUrl"
  | "location"
  | "workMode"
  | "employmentTypes"
  | "companyEmployeeCountRange"
  | "companyHqLocation"
>;

type Link = { url: string; shareId: string };
type LinkState =
  | { status: "loading" }
  | { status: "ready"; link: Link }
  | { status: "failed"; reason: OpportunityShareRefusal | "failed" };

const OPEN_EVENT = "harper:career-share-opportunity";
const MENU_CLOSE_WAIT_MS = 500;
/** One link per opportunity for this page's life, so its views and sign-ups add up under one share id. */
const links = new Map<string, Link>();

type Target = Pick<CareerShareOpportunityItem, "roleId" | "targetKind">;
const kindOf = (item: Target) => (item.targetKind === "company" ? "company" : "role");
const ids = (item: Target) => ({ targetKind: kindOf(item), roleId: item.roleId });

/**
 * Opens the share dialog of the workspace's host (CareerShareOpportunityDialogHost). From a menu item it waits for
 * the menu to finish closing, so the dialog takes focus from the menu's trigger and gives it back there.
 */
export function openCareerShareOpportunity(item: CareerShareOpportunityItem) {
  if (typeof window === "undefined") return;
  const startedAt = performance.now();
  const dispatch = () => {
    const menuOpen = document.querySelector('[role="menu"]');
    if (menuOpen && performance.now() - startedAt < MENU_CLOSE_WAIT_MS) {
      window.requestAnimationFrame(dispatch);
      return;
    }
    window.dispatchEvent(new CustomEvent<CareerShareOpportunityItem>(OPEN_EVENT, { detail: item }));
  };
  window.requestAnimationFrame(dispatch);
}

/** 공유하기 in an opportunity's ⋯ menu. */
export function CareerShareOpportunityMenuItem({ item }: { item: CareerShareOpportunityItem }) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  return (
    <ActionDropdownItem
      onSelect={() => {
        logCareerEvent("click_opportunity_share", ids(item));
        openCareerShareOpportunity(item);
      }}
    >
      {t("career.opportunity_share.menu", "공유하기")}
    </ActionDropdownItem>
  );
}

/** The one share dialog of the Career workspace, opened by openCareerShareOpportunity. */
export function CareerShareOpportunityDialogHost() {
  const [item, setItem] = useState<CareerShareOpportunityItem | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const listener = (event: Event) => {
      const next = (event as CustomEvent<CareerShareOpportunityItem>).detail;
      if (!next?.roleId) return;
      setItem(next);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, listener);
    return () => window.removeEventListener(OPEN_EVENT, listener);
  }, []);
  if (!item) return null;
  return <CareerShareOpportunityDialog item={item} open={open} onClose={() => setOpen(false)} />;
}

function useShareLink(item: CareerShareOpportunityItem, open: boolean) {
  const logCareerEvent = useCareerLogEvent();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; state: LinkState } | null>(null);
  const kind = kindOf(item);
  const key = `${kind}:${item.roleId}`;
  const cached = links.get(key);

  useEffect(() => {
    if (!open || links.has(key)) return;
    let cancelled = false;
    fetchWithInternalAuth<{ path: string; shareId: string }>("/api/talent/opportunities/share", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, targetId: item.roleId }),
    })
      .then(({ path, shareId }) => {
        const link = { url: `${window.location.origin}${path}`, shareId };
        links.set(key, link);
        logCareerEvent("opportunity_share_link_created", { targetKind: kind, roleId: item.roleId, shareId });
        if (!cancelled) setResult({ key, attempt, state: { status: "ready", link } });
      })
      .catch((error: Error & { status?: number }) => {
        const reason: OpportunityShareRefusal | "failed" =
          error?.message === "internal" || error?.message === "test_only" || error?.message === "not_found"
            ? error.message
            : "failed";
        logCareerEvent("opportunity_share_link_failed", {
          targetKind: kind,
          roleId: item.roleId,
          reason,
          status: error?.status ?? null,
        });
        if (!cancelled) setResult({ key, attempt, state: { status: "failed", reason } });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, item.roleId, key, kind, logCareerEvent, open]);

  const state: LinkState = cached
    ? { status: "ready", link: cached }
    : result && result.key === key && result.attempt === attempt
      ? result.state
      : { status: "loading" };
  return { state, retry: () => setAttempt((value) => value + 1) };
}

const subscribeNothing = () => () => {};

/** The share dialog: the opportunity, its link with 복사, and the device's share sheet where there is one. */
export function CareerShareOpportunityDialog({
  item,
  open,
  onClose,
}: {
  item: CareerShareOpportunityItem;
  open: boolean;
  onClose: () => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const logCareerEvent = useCareerLogEvent();
  const { state, retry } = useShareLink(item, open);
  const [copied, setCopied] = useState(false);
  const canShareNatively = useSyncExternalStore(
    subscribeNothing,
    () => typeof navigator.share === "function",
    () => false
  );
  const copiedTimer = useRef<number | null>(null);
  const company = kindOf(item) === "company";
  const link = state.status === "ready" ? state.link : null;

  const { roleId, targetKind } = item;
  useEffect(() => {
    if (open) logCareerEvent("view_opportunity_share_dialog", ids({ roleId, targetKind }));
  }, [logCareerEvent, open, roleId, targetKind]);
  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    },
    []
  );

  const copy = useCallback(async () => {
    if (!link) return;
    try {
      await copyTextToClipboard(link.url);
      logCareerEvent("click_opportunity_share_copy", { ...ids(item), shareId: link.shareId, result: "copied" });
      setCopied(true);
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
      showToast({ message: t("career.opportunity_share.copied", "링크를 복사했어요."), variant: "white" });
    } catch {
      logCareerEvent("click_opportunity_share_copy", { ...ids(item), shareId: link.shareId, result: "failed" });
      showToast({ message: t("career.opportunity_share.copy_failed", "링크를 복사하지 못했어요."), variant: "error" });
    }
  }, [item, link, logCareerEvent, t]);

  const shareNatively = useCallback(async () => {
    if (!link || typeof navigator.share !== "function") return;
    const heading = company ? item.companyName : [item.companyName, item.title].filter(Boolean).join(" · ");
    try {
      await navigator.share({ title: heading, url: link.url });
      logCareerEvent("click_opportunity_share_native", { ...ids(item), shareId: link.shareId, result: "shared" });
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === "AbortError";
      logCareerEvent("click_opportunity_share_native", {
        ...ids(item),
        shareId: link.shareId,
        result: cancelled ? "cancelled" : "failed",
      });
      if (!cancelled) await copy();
    }
  }, [company, copy, item, link, logCareerEvent]);

  const facts = company
    ? [
        formatEmployeeCountRange(item.companyEmployeeCountRange, locale, t),
        formatCareerLocation(item.companyHqLocation, locale),
      ]
    : [
        formatCareerLocation(item.location, locale),
        formatWorkMode(item.workMode, t),
        ...(item.employmentTypes ?? []).map((type) => formatEmploymentType(type, t)),
      ];
  const factLine = facts.filter(Boolean).join(" · ");

  const failure =
    state.status !== "failed"
      ? null
      : state.reason === "internal"
        ? t("career.opportunity_share.error_internal", "Harper가 직접 소개하는 기회는 공유할 수 없어요.")
        : state.reason === "test_only"
          ? t("career.opportunity_share.error_test_only", "이 기회는 공유할 수 없어요.")
          : state.reason === "not_found"
            ? t("career.opportunity_share.error_not_found", "이 기회를 찾지 못했어요.")
            : t("career.opportunity_share.error_failed", "링크를 만들지 못했어요.");

  return (
    <TalentCareerModal
      open={open}
      onClose={onClose}
      mobileBottomSheet
      title={t("career.opportunity_share.title", "공유하기")}
      panelClassName="max-w-[440px]"
      // The shell leaves the body's padding to its caller; this matches its header's.
      bodyClassName="px-4 pb-5 sm:px-5"
    >
      <div className="flex flex-col gap-4 break-keep text-neutral-primary">
        <div className="flex min-w-0 items-center gap-3 rounded-lg border border-neutral-1000-a05 bg-bg-weak p-3">
          <CompanyLogo logoUrl={item.companyLogoUrl} name={item.companyName} size="sm" />
          <div className="min-w-0 flex-1">
            {company ? (
              <p className="truncate text-sm font-medium">{item.companyName}</p>
            ) : (
              <>
                <p className="truncate text-xs text-neutral-muted">{item.companyName}</p>
                <p className="truncate text-sm font-medium">{item.title}</p>
              </>
            )}
            {factLine ? <p className="mt-0.5 truncate text-xs text-neutral-muted">{factLine}</p> : null}
          </div>
        </div>

        {failure ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-neutral-muted" role="alert">
              {failure}
            </p>
            {state.status === "failed" && state.reason === "failed" ? (
              <MuteButton type="button" onClick={retry}>
                {t("career.opportunity_share.retry", "다시 시도")}
              </MuteButton>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <Input
                readOnly
                aria-label={t("career.opportunity_share.link_label", "공유 링크")}
                value={link?.url ?? t("career.opportunity_share.link_loading", "링크를 만드는 중이에요.")}
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 text-neutral-muted"
              />
              <MuteButton
                type="button"
                variant="primary"
                disabled={!link}
                onClick={() => void copy()}
                className="shrink-0 gap-1.5"
              >
                {!link ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : copied ? (
                  <Check className="h-4 w-4" aria-hidden />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden />
                )}
                {t("career.opportunity_share.copy", "복사")}
              </MuteButton>
            </div>
            <p className="text-xs leading-5 text-neutral-muted">
              {company
                ? t(
                    "career.opportunity_share.privacy_company",
                    "받는 사람에게는 공개된 회사 정보만 보이고, 내 이름은 보이지 않아요."
                  )
                : t(
                    "career.opportunity_share.privacy_role",
                    "받는 사람에게는 공개된 공고 정보만 보이고, 내 이름은 보이지 않아요."
                  )}
            </p>
            {canShareNatively ? (
              <MuteButton
                type="button"
                disabled={!link}
                onClick={() => void shareNatively()}
                className="mt-1 w-full gap-1.5"
              >
                <Share2 className="h-4 w-4" aria-hidden />
                {t("career.opportunity_share.native", "다른 앱으로 공유")}
              </MuteButton>
            ) : null}
          </div>
        )}
      </div>
    </TalentCareerModal>
  );
}
