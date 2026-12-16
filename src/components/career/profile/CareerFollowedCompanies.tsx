import { useInfiniteQuery } from "@tanstack/react-query";
import { Building2, Loader2 } from "lucide-react";
import { useMemo } from "react";
import { useCareerCompanyFollowContext } from "@/components/career/CareerSidebarContext";
import { useCareerWorkspaceNavigation } from "@/components/career/CareerWorkspaceNavigationContext";
import { CompanyLogo } from "@/components/career/watchlist/CompanyLogo";
import type {
  CompanyWatchlistItem,
  CompanyWatchlistPage,
} from "@/components/career/watchlist/watchlistTypes";
import { BareButton, MuteButton } from "@/components/ui/button";
import { Field } from "@/components/ui/panel";
import { getErrorMessage } from "@/hooks/career/careerHelpers";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";

const PAGE_SIZE = 10;

/**
 * 관심 회사 on 내 선호 (theme B): the companies the person follows, ten at a time with 더 불러오기. A company opens
 * its company page. Under the ["career-company-watchlist"] key, so following or unfollowing anywhere refreshes it.
 */
export function CareerFollowedCompanies() {
  const t = useCareerT();
  const { locale } = useMessages();
  const { fetchWithAuth } = useCareerApi();
  const { user } = useCareerCompanyFollowContext();
  const navigation = useCareerWorkspaceNavigation();
  const logCareerEvent = useCareerLogEvent();

  const query = useInfiniteQuery({
    queryKey: ["career-company-watchlist", user?.id ?? null, "following", "preferences", locale],
    enabled: Boolean(user),
    initialPageParam: 0,
    staleTime: 30_000,
    queryFn: async ({ pageParam }): Promise<CompanyWatchlistPage> => {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        locale,
        offset: String(Number(pageParam) || 0),
        tab: "following",
      });
      const response = await fetchWithAuth(`/api/talent/company-watchlist?${params}`);
      const payload = (await response.json().catch(() => ({}))) as Partial<CompanyWatchlistPage> &
        Record<string, unknown>;
      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload, t("career.common.career.047a363", "회사 워치리스트를 불러오지 못했습니다."))
        );
      }
      return {
        count: typeof payload.count === "number" ? payload.count : 0,
        items: Array.isArray(payload.items) ? payload.items : [],
        nextOffset: typeof payload.nextOffset === "number" ? payload.nextOffset : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
  });

  const items = useMemo(() => {
    const seen = new Set<number>();
    const next: CompanyWatchlistItem[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        if (seen.has(item.companyDbId)) continue;
        seen.add(item.companyDbId);
        next.push(item);
      }
    }
    return next;
  }, [query.data?.pages]);
  const count = query.data?.pages[0]?.count ?? items.length;

  const open = (item: CompanyWatchlistItem) => {
    logCareerEvent("click_preferences_followed_company", { companyId: item.companyDbId });
    void navigation?.navigate("history", {
      historyTarget: { historyTab: "new", companyDbId: item.companyDbId },
    });
  };

  return (
    <Field
      label={
        <span className="inline-flex items-center gap-1.5">
          {t("career.sky.companies", "관심 회사")}
          {count > 0 ? <span className="text-neutral-muted">{count.toLocaleString()}</span> : null}
        </span>
      }
      icon={<Building2 className="h-4 w-4" />}
    >
      {query.isPending ? (
        <div className="flex py-3 text-neutral-muted" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        </div>
      ) : query.isError ? (
        <p className="text-sm text-critical">{query.error.message}</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-neutral-muted">
          {t("career.preferences.followed_companies.empty", "팔로우한 회사가 없어요.")}
        </p>
      ) : (
        <div className="space-y-2">
          <ul className="-mx-2">
            {items.map((item) => (
              <li key={item.companyDbId}>
                <BareButton
                  type="button"
                  onClick={() => open(item)}
                  className="flex w-full min-w-0 items-center gap-3 rounded-[10px] px-2 py-2 text-left hover:bg-interaction-hover"
                >
                  <CompanyLogo logoUrl={item.logoUrl} name={item.name} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-neutral-primary">{item.name}</span>
                    {item.shortDescription ? (
                      <span className="block truncate text-[13px] text-neutral-muted">
                        {item.shortDescription}
                      </span>
                    ) : null}
                  </span>
                </BareButton>
              </li>
            ))}
          </ul>
          {query.hasNextPage ? (
            <MuteButton
              type="button"
              size="sm"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {query.isFetchingNextPage ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
              {t("career.preferences.followed_companies.more", "더 불러오기")}
            </MuteButton>
          ) : null}
        </div>
      )}
    </Field>
  );
}
