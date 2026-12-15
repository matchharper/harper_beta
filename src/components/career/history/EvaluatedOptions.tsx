import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronRight } from "lucide-react";
import { Bookmark } from "@/components/animate-ui/icons/hugeicons/bookmark";
import { showToast } from "@/components/toast/toast";
import { MuteButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TabBoxes } from "@/components/ui/tab-boxes";
import { DotsChip, DotsSearchField } from "../dots/CareerDotsControls";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";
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
import { useToastStore } from "@/store/useToastStore";
import type {
  EvaluatedCompany,
  EvaluatedHeadcount,
  EvaluatedOptions,
  EvaluatedRole,
} from "@/lib/career/matching/evaluatedOptions.server";
import { formatSignedPercent } from "../company/CompanyFactsGrid";
import { formatMonthLabel } from "../company/CompanyProfileCharts";
import { formatEmployeeCountRange, formatFoundedYear } from "../watchlist/watchlistFormatters";
import { OpportunityRowsSkeleton } from "./OpportunitySkeletons";
import { useSavePosting } from "./useSavePosting";

// A person's searches evaluate about 600 options at the median; rows render in pages to keep the page light.
const PAGE_ROWS = 200;
// 저장 is sent when this window passes, so 되돌리기 leaves no recommendation or chat note behind.
const LIKE_UNDO_MS = 5000;

export type EvaluatedTab = "roles" | "companies";

/** Every option Harper's searches evaluated for this person, best first; refreshed when Harper searches again. */
const evaluatedOptionsQueryKey = (userId: string | null | undefined) =>
  ["career-evaluated-options", userId] as const;

export function useEvaluatedOptions(userId: string | null | undefined) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: evaluatedOptionsQueryKey(userId),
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
          <Skeleton className="h-4 w-8" />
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

type CareerT = ReturnType<typeof useCareerT>;

/** The headcount the company page shows, and its change over the months 국민연금 covers. */
function headcountText(value: EvaluatedHeadcount | null, lang: "ko" | "en", t: CareerT) {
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
}

/** A muted line under a cell's main text. */
function SubLine({ children, className }: { children: React.ReactNode; className?: string }) {
  if (!children) return null;
  return <span className={cn("mt-0.5 block text-[12px] text-neutral-muted", className)}>{children}</span>;
}

function RoleCompany({ row, lang }: { row: EvaluatedRole; lang: "ko" | "en" }) {
  const t = useCareerT();
  const facts = [
    formatFoundedYear(row.companyFoundedYear, lang, t),
    headcountText(row.companyHeadcount, lang, t).main,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="block min-w-0">
      <span className="flex min-w-0 items-center gap-2">
        <Logo url={row.companyLogoUrl} />
        <span className="truncate text-neutral-primary">{row.companyName}</span>
      </span>
      {/* Under the name past the logo on desktop; the narrow mobile column gives it the full width and two lines. */}
      <SubLine className="line-clamp-2 break-words md:line-clamp-1 md:pl-7">{facts}</SubLine>
    </span>
  );
}

/** 저장 on a row; the row opens the posting, so the button keeps its click and Enter to itself. */
function SaveButton({ liked, onLike }: { liked: boolean; onLike: () => void }) {
  const t = useCareerT();
  const label = t("career.dots.opportunities.keep", "저장");
  return (
    <MuteButton
      variant="transparent"
      size="sm"
      aria-label={label}
      aria-pressed={liked}
      title={label}
      className={cn("size-8 p-0", liked && "text-action hover:text-action")}
      onClick={(event) => {
        event.stopPropagation();
        onLike();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <Bookmark aria-hidden size={18} className={cn(liked && "fill-current")} />
    </MuteButton>
  );
}

export function RolesTable({
  rows,
  showStatus,
  onOpen,
  onLike,
}: {
  rows: readonly EvaluatedRole[];
  showStatus: boolean;
  onOpen: (row: EvaluatedRole) => void;
  onLike: (row: EvaluatedRole) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const lang = locale === "en" ? "en" : "ko";
  // Fixed widths, so a long location or name is cut in its cell instead of widening the table past the panel.
  return (
    <Table className="table-fixed text-[13px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {/* Mobile reads the company first; desktop keeps the role first. */}
          <TableHead className="w-[42%] md:hidden">{t("career.history.evaluated.company", "회사")}</TableHead>
          <TableHead>{t("career.history.evaluated.role", "역할")}</TableHead>
          <TableHead className="hidden w-[38%] md:table-cell">{t("career.history.evaluated.company", "회사")}</TableHead>
          {showStatus ? <TableHead className="w-14" /> : null}
          <TableHead className="w-10 md:w-12">
            <span className="sr-only">
              {t("career.dots.opportunities.keep", "저장")}
            </span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const liked = row.feedback === "like";
          const location = formatCareerLocation(row.location, lang) ?? row.location;
          return (
            <TableRow key={row.roleId} {...rowProps(() => onOpen(row))}>
              <TableCell className="md:hidden">
                <RoleCompany row={row} lang={lang} />
              </TableCell>
              <TableCell>
                <span className="line-clamp-2 break-words text-neutral-primary">{row.title}</span>
                <SubLine className="truncate">{location}</SubLine>
              </TableCell>
              <TableCell className="hidden md:table-cell">
                <RoleCompany row={row} lang={lang} />
              </TableCell>
              {showStatus ? (
                <TableCell>
                  {/* A liked posting shows it on its icon. */}
                  {liked ? null : <Status recommended={row.recommended} feedback={row.feedback} />}
                </TableCell>
              ) : null}
              {/* Mobile keeps the icon at the row's bottom right, under the wrapped text. */}
              <TableCell className="py-1 pr-1 pl-0 align-bottom md:pr-2 md:align-middle">
                <span className="flex justify-end">
                  <SaveButton liked={liked} onLike={() => onLike(row)} />
                </span>
              </TableCell>
            </TableRow>
          );
        })}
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

  const headcount = (row: EvaluatedCompany) => headcountText(row.headcount, lang, t);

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
 * 관심 있어요 on a row: the icon fills at once and a toast offers 되돌리기 and 저장한 기회 보기. The posting is saved
 * (recommendation and like, as on its own page) when the toast closes or 저장한 기회 보기 is pressed, so 되돌리기
 * writes nothing. Clicking the filled icon before then is 되돌리기 too.
 */
function useLikeWithUndo(userId: string | null | undefined, onOpenSaved: () => void) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const queryClient = useQueryClient();
  const savePosting = useSavePosting();
  // Undo of each posting still in its window; a save outlives this page, so leaving it does not cancel one.
  const pendingUndo = useRef(new Map<string, () => void>());

  const setFeedback = (roleId: string, feedback: string | null) =>
    queryClient.setQueryData<EvaluatedOptions>(evaluatedOptionsQueryKey(userId), (data) =>
      data && {
        ...data,
        // `recommended` stays as it was, so the row stays on the page until the list is read again.
        roles: data.roles.map((row) => (row.roleId === roleId ? { ...row, feedback } : row)),
      }
    );

  return (row: EvaluatedRole) => {
    const undoPending = pendingUndo.current.get(row.roleId);
    if (undoPending) return undoPending();
    if (row.feedback === "like") return;

    const toastId = `reviewed-like-${row.roleId}`;
    const previous = row.feedback;
    let saving: Promise<void> | null = null;
    const settle = () => {
      window.clearTimeout(timer);
      pendingUndo.current.delete(row.roleId);
    };
    const save = () =>
      (saving ??= (async () => {
        settle();
        try {
          await savePosting(row.roleId);
          // /ops/update-metrics counts this as a reaction on this page, like 관심 on a posting opened from it.
          logCareerEvent("click_reviewed_role_positive", { roleId: row.roleId });
        } catch (error) {
          setFeedback(row.roleId, previous);
          showToast({
            message: t("career.company.jobs.save_failed", "포지션을 저장하지 못했어요. 다시 시도해 주세요."),
            variant: "error",
          });
          throw error;
        }
      })());
    const undo = () => {
      if (saving) return;
      settle();
      setFeedback(row.roleId, previous);
      useToastStore.getState().remove(toastId);
    };
    const timer = window.setTimeout(() => void save().catch(() => undefined), LIKE_UNDO_MS);
    pendingUndo.current.set(row.roleId, undo);

    void queryClient.cancelQueries({ queryKey: evaluatedOptionsQueryKey(userId) });
    setFeedback(row.roleId, "like");
    useToastStore.getState().remove(toastId);
    showToast({
      id: toastId,
      message: t("career.history.evaluated.liked_toast", "저장함에 담았어요"),
      variant: "dark",
      duration: LIKE_UNDO_MS,
      actions: [
        { label: t("career.history.evaluated.like_undo", "되돌리기"), onClick: undo },
        {
          label: t("career.history.evaluated.open_saved", "저장한 기회 보기"),
          // The save takes about 2s; 저장함 opens now and shows the posting when the save adds it to the list.
          onClick: () => {
            void save().catch(() => undefined);
            onOpenSaved();
          },
        },
      ],
    });
  };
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
  onOpenSaved,
  embedded = false,
}: {
  userId: string | null | undefined;
  tab: EvaluatedTab;
  backLabel: string;
  onBack: () => void;
  onChangeTab: (tab: EvaluatedTab) => void;
  onOpenPosting: (roleId: string) => void;
  onOpenCompany: (companyDbId: number) => void;
  /** 저장함, where a liked posting is kept. */
  onOpenSaved: () => void;
  /** Theme B: the page is the 전체 tab, under the tabs, with a search field instead of a back button. */
  embedded?: boolean;
}) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const query = useEvaluatedOptions(userId);
  const like = useLikeWithUndo(userId, onOpenSaved);
  const [hideRecommended, setHideRecommended] = useState(true);
  const [shown, setShown] = useState(PAGE_ROWS);
  const [search, setSearch] = useState("");
  const { roles, companies } = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    const matches = (...values: (string | null)[]) =>
      !needle || values.some((value) => value?.toLocaleLowerCase().includes(needle));
    const keep = <T extends { recommended: boolean }>(rows: readonly T[] = []) =>
      hideRecommended ? rows.filter((row) => !row.recommended) : [...rows];
    return {
      roles: keep(query.data?.roles).filter((row) => matches(row.title, row.companyName, row.location)),
      companies: keep(query.data?.companies).filter((row) => matches(row.name, row.hq)),
    };
  }, [hideRecommended, query.data, search]);
  const rows = tab === "roles" ? roles : companies;

  return (
    <section data-career-wide-page="" className="min-w-0 pb-10 text-neutral-primary">
      {embedded ? (
        <div className="mb-4 space-y-3">
          <DotsSearchField
            value={search}
            onChange={(value) => {
              setSearch(value);
              setShown(PAGE_ROWS);
            }}
            label={t("career.dots.opportunities.search_label", "Harper가 검토한 기회에서 찾기")}
            placeholder={t("career.dots.opportunities.search_placeholder", "회사, 포지션, 지역으로 찾기")}
            clearLabel={t("career.dots.opportunities.search_clear", "검색어 지우기")}
          />
          <div className="career-dots-chip-row">
            <DotsChip selected={tab === "roles"} count={roles.length} onClick={() => { onChangeTab("roles"); setShown(PAGE_ROWS); }}>
              {t("career.history.evaluated.roles_tab", "기회")}
            </DotsChip>
            <DotsChip selected={tab === "companies"} count={companies.length} onClick={() => { onChangeTab("companies"); setShown(PAGE_ROWS); }}>
              {t("career.history.evaluated.companies_tab", "회사")}
            </DotsChip>
            <span className="career-dots-chip-divider" aria-hidden />
            <DotsChip selected={hideRecommended} onClick={() => { setHideRecommended((value) => !value); setShown(PAGE_ROWS); }}>
              {t("career.history.evaluated.hide_recommended", "추천된 기회 제외")}
            </DotsChip>
          </div>
        </div>
      ) : (
      <>
      <CareerPageBack label={backLabel} onBack={onBack}>
        <div className="mb-2 flex items-center">
          <MuteButton variant="transparent" onClick={onBack}>
            <ArrowLeft aria-hidden className="size-4" />
            {backLabel}
          </MuteButton>
        </div>
      </CareerPageBack>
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
      </>
      )}
      {query.isPending ? (
        <OpportunityRowsSkeleton count={8} className="px-2" />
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
          onLike={like}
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
