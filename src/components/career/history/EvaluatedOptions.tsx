import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronRight, Loader2 } from "lucide-react";
import { MuteButton } from "@/components/ui/button";
import { TabBoxes } from "@/components/ui/tab-boxes";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatCareerLocation } from "@/lib/career/locationDisplay";
import { cn } from "@/lib/utils";
import type {
  EvaluatedCompany,
  EvaluatedOptions,
  EvaluatedRole,
} from "@/lib/career/matching/evaluatedOptions.server";
import { formatSignedPercent } from "../company/CompanyFactsGrid";
import { formatMonthLabel } from "../company/CompanyProfileCharts";
import { formatEmployeeCountRange } from "../watchlist/watchlistFormatters";

// A person's searches evaluate about 600 options at the median; rows render in pages to keep the page light.
const PAGE_ROWS = 200;

export type EvaluatedTab = "roles" | "companies";

/** Every option Harper's searches evaluated for this person, best first; refreshed when Harper searches again. */
export function useEvaluatedOptions(userId: string | null | undefined) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: ["career-evaluated-options", userId],
    enabled: Boolean(userId),
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<EvaluatedOptions> => {
      const response = await fetchWithAuth("/api/talent/matchings/evaluated", { signal });
      if (!response.ok) throw new Error("Failed to load evaluated options");
      return response.json();
    },
  });
}

/** The large button under the opportunities Harper found; it opens the page below. */
export default function EvaluatedOptionsButton({
  userId,
  onOpen,
}: {
  userId: string | null | undefined;
  onOpen: () => void;
}) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const query = useEvaluatedOptions(userId);
  const total = (query.data?.roles.length ?? 0) + (query.data?.companies.length ?? 0);
  if (!userId || (query.isSuccess && total === 0)) return null;
  return (
    <MuteButton
      variant="neutral"
      size="lg"
      className="w-full justify-between"
      disabled={query.isPending}
      onClick={() => {
        logCareerEvent("click_reviewed_open");
        onOpen();
      }}
    >
      <span>{t("career.history.evaluated.open", "Harper가 검토한 기회 전체 보기")}</span>
      <span className="flex items-center gap-1 text-neutral-muted">
        {query.isPending ? (
          <Loader2 aria-hidden className="size-4 animate-spin" />
        ) : (
          <span className="tabular-nums">{total.toLocaleString()}</span>
        )}
        <ChevronRight aria-hidden className="size-4" />
      </span>
    </MuteButton>
  );
}

/** A host that no longer serves the image shows the blank mark, not a broken image. */
function Logo({ url }: { url: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return url && url !== failedUrl ? (
    <img
      src={url}
      alt=""
      loading="lazy"
      onError={() => setFailedUrl(url)}
      className="size-5 shrink-0 rounded-sm object-cover"
    />
  ) : (
    <span aria-hidden className="size-5 shrink-0 rounded-sm bg-bg-weak" />
  );
}

function Status({ recommended, feedback }: { recommended: boolean; feedback: string | null }) {
  const t = useCareerT();
  if (!recommended) return null;
  const label =
    feedback === "like"
      ? t("career.history.evaluated.status_liked", "관심")
      : feedback === "dislike"
        ? t("career.history.evaluated.status_passed", "넘김")
        : t("career.history.evaluated.status_recommended", "추천함");
  return <span className="whitespace-nowrap text-[12px] text-action">{label}</span>;
}

/** Enter opens the row like a click. */
const rowProps = (open: (() => void) | null) =>
  open
    ? {
        className: "cursor-pointer",
        onClick: open,
        onKeyDown: (event: React.KeyboardEvent) => {
          if (event.key === "Enter") open();
        },
        tabIndex: 0,
      }
    : {};

function RoleCompany({ row }: { row: EvaluatedRole }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Logo url={row.companyLogoUrl} />
      <span className="truncate">{row.companyName}</span>
    </span>
  );
}

function RolesTable({
  rows,
  showStatus,
  onOpen,
}: {
  rows: readonly EvaluatedRole[];
  showStatus: boolean;
  onOpen: (row: EvaluatedRole) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const lang = locale === "en" ? "en" : "ko";
  const date = new Intl.DateTimeFormat(lang === "en" ? "en-US" : "ko-KR", { month: "short", day: "numeric" });
  return (
    <Table className="text-[13px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {/* Mobile reads the company first; desktop keeps the role first. */}
          <TableHead className="md:hidden">{t("career.history.evaluated.company", "회사")}</TableHead>
          <TableHead>{t("career.history.evaluated.role", "역할")}</TableHead>
          <TableHead className="hidden md:table-cell">{t("career.history.evaluated.company", "회사")}</TableHead>
          <TableHead className="hidden md:table-cell">{t("career.history.evaluated.location", "위치")}</TableHead>
          <TableHead className="hidden w-16 md:table-cell">{t("career.history.evaluated.posted", "게시")}</TableHead>
          {showStatus ? <TableHead className="w-12" /> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.roleId} {...rowProps(() => onOpen(row))}>
            <TableCell className="max-w-[140px] md:hidden">
              <RoleCompany row={row} />
            </TableCell>
            <TableCell className="max-w-[260px]">
              <span className="line-clamp-2 break-words text-neutral-primary">{row.title}</span>
            </TableCell>
            <TableCell className="hidden max-w-[180px] md:table-cell">
              <RoleCompany row={row} />
            </TableCell>
            <TableCell className="hidden max-w-[160px] truncate text-neutral-muted md:table-cell">
              {formatCareerLocation(row.location, lang) ?? row.location}
            </TableCell>
            <TableCell className="hidden whitespace-nowrap text-neutral-muted md:table-cell">
              {row.postedAt ? date.format(new Date(row.postedAt)) : null}
            </TableCell>
            {showStatus ? (
              <TableCell>
                <Status recommended={row.recommended} feedback={row.feedback} />
              </TableCell>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function CompaniesTable({
  rows,
  showStatus,
  onOpen,
}: {
  rows: readonly EvaluatedCompany[];
  showStatus: boolean;
  onOpen: (row: EvaluatedCompany) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const lang = locale === "en" ? "en" : "ko";

  const headcount = (row: EvaluatedCompany) => {
    const value = row.headcount;
    if (!value) return { main: null, sub: null };
    if (value.kind === "range") return { main: formatEmployeeCountRange(value.range, lang, t) || null, sub: null };
    const main = t("career.company.page.people_count", "{count}명", {
      values: { count: value.count.toLocaleString() },
    });
    if (value.changeRate === null) return { main, sub: null };
    const rate = formatSignedPercent(value.changeRate);
    return {
      main,
      sub:
        value.months >= 12
          ? t("career.company.page.headcount_yoy", "1년 전보다 {rate}", { values: { rate } })
          : t("career.company.page.headcount_change", "{months}개월 전보다 {rate}", {
              values: { months: value.months - 1, rate },
            }),
    };
  };

  const funding = (row: EvaluatedCompany) => {
    const value = row.funding;
    if (!value) return { main: null, sub: null };
    const main = [value.stage, value.amount].filter(Boolean).join(" · ") || value.total;
    const sub = value.date
      ? formatMonthLabel(value.date, lang)
      : value.stage && value.total
        ? t("career.history.evaluated.funding_total", "누적 {total}", { values: { total: value.total } })
        : null;
    return { main, sub };
  };

  return (
    <Table className="text-[13px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>{t("career.history.evaluated.company", "회사")}</TableHead>
          <TableHead>{t("career.company.page.headcount", "인원")}</TableHead>
          <TableHead className="hidden md:table-cell">{t("career.history.evaluated.funding", "최근 투자")}</TableHead>
          <TableHead className="hidden md:table-cell">{t("career.history.evaluated.hq", "본사")}</TableHead>
          {showStatus ? <TableHead className="w-12" /> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const people = headcount(row);
          const money = funding(row);
          return (
            <TableRow
              key={row.companyWorkspaceId}
              {...rowProps(row.companyDbId !== null ? () => onOpen(row) : null)}
            >
              <TableCell className="max-w-[220px]">
                <span className="flex min-w-0 items-center gap-2">
                  <Logo url={row.logoUrl} />
                  <span className="truncate text-neutral-primary">{row.name}</span>
                </span>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {people.main}
                {people.sub ? <span className="block text-[12px] text-neutral-muted">{people.sub}</span> : null}
              </TableCell>
              <TableCell className="hidden max-w-[200px] md:table-cell">
                <span className="line-clamp-1">{money.main}</span>
                {money.sub ? <span className="block text-[12px] text-neutral-muted">{money.sub}</span> : null}
              </TableCell>
              <TableCell className="hidden max-w-[180px] truncate text-neutral-muted md:table-cell">
                {formatCareerLocation(row.hq, lang) ?? row.hq}
              </TableCell>
              {showStatus ? (
                <TableCell>
                  <Status recommended={row.recommended} feedback={row.feedback} />
                </TableCell>
              ) : null}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * A page in the opportunities panel: every option Harper's searches evaluated, postings and companies
 * on separate tabs, best first. Options already recommended are left out until the filter is turned off.
 */
export function EvaluatedOptionsPage({
  userId,
  tab,
  backLabel,
  onBack,
  onChangeTab,
  onOpenPosting,
  onOpenCompany,
}: {
  userId: string | null | undefined;
  tab: EvaluatedTab;
  backLabel: string;
  onBack: () => void;
  onChangeTab: (tab: EvaluatedTab) => void;
  onOpenPosting: (roleId: string) => void;
  onOpenCompany: (companyDbId: number) => void;
}) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const query = useEvaluatedOptions(userId);
  const [hideRecommended, setHideRecommended] = useState(true);
  const [shown, setShown] = useState(PAGE_ROWS);
  const { roles, companies } = useMemo(() => {
    const keep = <T extends { recommended: boolean }>(rows: readonly T[] = []) =>
      hideRecommended ? rows.filter((row) => !row.recommended) : [...rows];
    return { roles: keep(query.data?.roles), companies: keep(query.data?.companies) };
  }, [hideRecommended, query.data]);
  const rows = tab === "roles" ? roles : companies;

  return (
    <section data-career-wide-page="" className="min-w-0 pb-10 text-neutral-primary">
      <div className="mb-2 flex items-center">
        <MuteButton variant="transparent" onClick={onBack}>
          <ArrowLeft aria-hidden className="size-4" />
          {backLabel}
        </MuteButton>
      </div>
      <h2 className="mb-4 px-2 text-[20px] font-medium">
        {t("career.history.evaluated.title", "Harper가 검토한 기회")}
      </h2>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-2">
        <TabBoxes
          aria-label={t("career.history.evaluated.title", "Harper가 검토한 기회")}
          variant="neutral"
          size="sm"
          activeValue={tab}
          onValueChange={(value) => {
            onChangeTab(value);
            setShown(PAGE_ROWS);
          }}
          className="w-auto"
          items={[
            { value: "roles", label: t("career.history.evaluated.roles_tab", "기회"), count: roles.length },
            { value: "companies", label: t("career.history.evaluated.companies_tab", "회사"), count: companies.length },
          ]}
        />
        <MuteButton
          size="sm"
          variant={hideRecommended ? "selected" : "default"}
          // The sky theme draws buttons without a border; this one keeps 1px so the checked state can show it.
          className={cn(
            "[--button-border-width:1px]",
            hideRecommended && "border-action hover:border-action active:border-action"
          )}
          aria-pressed={hideRecommended}
          onClick={() => {
            setHideRecommended((value) => !value);
            setShown(PAGE_ROWS);
          }}
        >
          {hideRecommended ? <Check aria-hidden className="size-3.5 text-action" /> : null}
          {t("career.history.evaluated.hide_recommended", "추천된 기회 제외")}
        </MuteButton>
      </div>
      {query.isPending ? (
        <div className="flex justify-center py-10" role="status">
          <Loader2 aria-hidden className="size-5 animate-spin" />
        </div>
      ) : query.isError ? (
        <div role="alert" className="space-y-2 px-2 py-4 text-sm text-neutral-muted">
          <p>{t("career.matchings.load_failed", "목록을 불러오지 못했어요.")}</p>
          <MuteButton size="sm" onClick={() => void query.refetch()}>
            {t("career.matchings.retry", "다시 시도")}
          </MuteButton>
        </div>
      ) : tab === "roles" ? (
        <RolesTable
          rows={roles.slice(0, shown)}
          showStatus={!hideRecommended}
          onOpen={(row) => {
            // /ops/update-metrics attributes a later 관심·지원 on this posting to this page by roleId.
            logCareerEvent("click_reviewed_role_open", { roleId: row.roleId });
            onOpenPosting(row.roleId);
          }}
        />
      ) : (
        <CompaniesTable
          rows={companies.slice(0, shown)}
          showStatus={!hideRecommended}
          onOpen={(row) => {
            if (row.companyDbId === null) return;
            // A later follow of this company counts as a reaction from this page (companyId, as the follow log has it).
            logCareerEvent("click_reviewed_company_open", { companyId: row.companyDbId });
            onOpenCompany(row.companyDbId);
          }}
        />
      )}
      {rows.length > shown ? (
        <MuteButton variant="transparent" className="mt-3 w-full" onClick={() => setShown((count) => count + PAGE_ROWS)}>
          {t("career.history.opportunity_recommendation_preview.show_more", "더보기")}
          <span className="ml-1 tabular-nums text-neutral-muted">{(rows.length - shown).toLocaleString()}</span>
        </MuteButton>
      ) : null}
    </section>
  );
}
