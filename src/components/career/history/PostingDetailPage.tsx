import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, Loader2 } from "lucide-react";
import { useCareerCompanyFollowContext } from "@/components/career/CareerSidebarContext";
import { MuteButton } from "@/components/ui/button";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import {
  getCareerPositiveActionIcon,
  getCareerPositiveActionLabel,
} from "../opportunityTypeMeta";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";
import type { CareerHistoryOpportunity } from "../types";
import { getExternalOpportunityApplyLabel } from "./hiringPost";
import {
  OpportunityActionGrid,
  opportunityActionClass,
} from "./HistoryOpportunityDetailActions";
import OpportunityDetailPage from "./OpportunityDetailPage";
import { OpportunityPageSkeleton } from "./OpportunitySkeletons";
import { postingDetailQueryKey } from "./postingDetail";
import { useSavePosting } from "./useSavePosting";

/**
 * A posting that is not yet one of this person's opportunities, opened as a page. Liking it or
 * starting to apply makes it one (recommendation and like in one save), so the usual apply flow
 * and history work on it from then on.
 */
export default function PostingDetailPage({
  backLabel,
  onApply,
  onBack,
  onOpenCompany,
  onOpenLink,
  onOpenSimilar,
  roleId,
}: {
  backLabel: string;
  /** The usual apply flow, given the posting once it is one of this person's opportunities. */
  onApply: (item: CareerHistoryOpportunity) => void;
  onBack: () => void;
  onOpenCompany?: (item: CareerHistoryOpportunity) => void;
  onOpenLink: (url: string) => void;
  onOpenSimilar: (item: CareerHistoryOpportunity) => void;
  roleId: string;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const { user } = useCareerCompanyFollowContext();
  const { fetchWithAuth } = useCareerApi();
  const logCareerEvent = useCareerLogEvent();
  const queryKey = postingDetailQueryKey(user?.id, roleId, locale);
  const query = useQuery({
    queryKey,
    enabled: Boolean(user),
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<CareerHistoryOpportunity | null> => {
      const params = new URLSearchParams({ roleId, locale });
      const response = await fetchWithAuth(`/api/talent/inline-card?${params}`, {
        signal,
      });
      if (!response.ok) throw new Error("Failed to load posting");
      return (await response.json()).role ?? null;
    },
  });
  const [pending, setPending] = useState<"like" | "apply" | null>(null);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const item = query.data ?? null;
  const liked = item?.feedback === "positive" && item.savedStage !== "hidden";

  const savePosting = useSavePosting();
  const ensureSaved = async (current: CareerHistoryOpportunity) => {
    if (current.feedback === "positive" && current.savedStage !== "hidden")
      return current;
    return savePosting(current.roleId);
  };

  const run = async (action: "like" | "apply") => {
    if (!item || saving.current) return;
    logCareerEvent(`click_posting_${action === "like" ? "positive" : "apply"}`, {
      roleId: item.roleId,
    });
    saving.current = true;
    setPending(action);
    setError("");
    try {
      const saved = await ensureSaved(item);
      if (action === "apply") onApply(saved);
    } catch {
      setError(
        t(
          "career.company.jobs.save_failed",
          "포지션을 저장하지 못했어요. 다시 시도해 주세요."
        )
      );
    } finally {
      saving.current = false;
      setPending(null);
    }
  };

  /**
   * A memo needs a place the person can find it again, so writing one keeps the posting (저장함). The memo is saved
   * first: if that fails, nothing has changed and the draft is still in the field.
   */
  const addMemo = async (
    current: CareerHistoryOpportunity,
    talentMemo: string | null
  ) => {
    const response = await fetchWithAuth("/api/talent/opportunities", {
      method: "PATCH",
      body: JSON.stringify({
        action: "memo",
        opportunityId: current.id,
        talentMemo,
        locale,
      }),
    });
    if (!response.ok) throw new Error("Failed to save memo");
    await savePosting(current.roleId);
  };

  if (!item) {
    return (
      <section className="min-w-0 pb-10">
        <CareerPageBack toParent label={backLabel} onBack={onBack}>
          <MuteButton variant="transparent" onClick={onBack}>
            <ArrowLeft aria-hidden className="size-4" />
            {backLabel}
          </MuteButton>
        </CareerPageBack>
        {query.isPending ? (
          <OpportunityPageSkeleton />
        ) : (
          <p role="alert" className="mt-6 text-sm text-critical">
            {t("career.company.jobs.load_failed", "포지션을 불러오지 못했어요.")}
          </p>
        )}
      </section>
    );
  }

  return (
    <OpportunityDetailPage
      item={item}
      backLabel={backLabel}
      onBack={onBack}
      onOpenCompany={onOpenCompany}
      onOpenLink={onOpenLink}
      onOpenSimilar={onOpenSimilar}
      posting
      // Theme B draws the same two answers in its own action bar; `actions` below is theme A's.
      decision={
        item.sourceType === "external"
          ? {
              pending: pending !== null,
              saved: liked,
              onApply: () => void run("apply"),
              onPositive: () => void run("like"),
            }
          : undefined
      }
      error={error}
      onUpdateTalentMemo={item.sourceType === "external" ? addMemo : undefined}
      actions={
        item.sourceType === "external" ? (
          <PostingActions
            item={item}
            liked={liked}
            pending={pending}
            error={error}
            onLike={() => void run("like")}
            onApply={() => void run("apply")}
          />
        ) : undefined
      }
    />
  );
}

function PostingActions({
  error,
  item,
  liked,
  onApply,
  onLike,
  pending,
}: {
  error: string;
  item: CareerHistoryOpportunity;
  liked: boolean;
  onApply: () => void;
  onLike: () => void;
  pending: "like" | "apply" | null;
}) {
  const t = useCareerT();
  const PositiveIcon = liked ? Check : getCareerPositiveActionIcon(item.opportunityType);
  return (
    <div>
      {error ? (
        <p role="alert" className="mb-3 text-sm text-critical">
          {error}
        </p>
      ) : null}
      <OpportunityActionGrid>
        <MuteButton
          disabled={pending !== null || liked}
          onClick={onLike}
          size="md"
          variant="neutral"
          className={opportunityActionClass}
        >
          {pending === "like" ? (
            <Loader2 aria-hidden className="size-3.5 animate-spin" />
          ) : PositiveIcon ? (
            <PositiveIcon aria-hidden className="size-3.5" />
          ) : null}
          {getCareerPositiveActionLabel(item.opportunityType, t)}
        </MuteButton>
        <MuteButton
          disabled={pending !== null}
          onClick={onApply}
          size="md"
          variant="primary"
          className={opportunityActionClass}
        >
          {pending === "apply" ? (
            <Loader2 aria-hidden className="size-3.5 animate-spin" />
          ) : null}
          {getExternalOpportunityApplyLabel(item, t)}
        </MuteButton>
      </OpportunityActionGrid>
    </div>
  );
}
