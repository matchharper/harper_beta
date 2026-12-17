import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronRight, CornerDownRight } from "lucide-react";
import { Bookmark } from "@/components/animate-ui/icons/hugeicons/bookmark";
import { FilterHorizontal } from "@/components/animate-ui/icons/hugeicons/filter-horizontal";
import { showToast } from "@/components/toast/toast";
import { BareButton, MuteButton } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
import type { CareerOpportunityMention } from "@/lib/career/opportunityMentionText";
import {
  activeFilterCount,
  countryOptions,
  filterOpportunities,
  NO_FILTERS,
  POSTED_WINDOWS,
  type OpportunityFilters,
  type PostedWindow,
} from "@/lib/career/opportunityFilters";
import { matchesOpportunitySearch, opportunitySearchTokens } from "@/lib/career/opportunitySearchText";
import { cn } from "@/lib/utils";
import { useToastStore } from "@/store/useToastStore";
import type {
  EvaluatedCompany,
  EvaluatedHeadcount,
  EvaluatedOptions,
  EvaluatedRole,
} from "@/lib/career/matching/evaluatedOptions.server";
import type {
  OpportunitySearchCompany,
  OpportunitySearchResult,
  OpportunitySearchRole,
} from "@/lib/career/matching/opportunitySearch.server";
import { useOptionalCareerChatActions, useOptionalCareerChatSession } from "../CareerChatPanelContext";
import { useCareerWorkspaceNavigation } from "../CareerWorkspaceNavigationContext";
import { formatSignedPercent } from "../company/CompanyFactsGrid";
import { formatMonthLabel } from "../company/CompanyProfileCharts";
import { formatEmployeeCountRange, formatFoundedYear } from "../watchlist/watchlistFormatters";
import { OpportunityRowsSkeleton } from "./OpportunitySkeletons";
import { useSavePosting } from "./useSavePosting";
import { dotsChip, dotsChipCount, dotsChipDivider } from "../dots/dotsStyles";
import { dotsText } from "../dots/DotsText";
import { DotsIcon } from "../dots/DotsIcon";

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

/** A company's postings together, in the list's order: its first (best) posting leads, the rest follow it. */
export function groupRolesByCompany(rows: readonly EvaluatedRole[]) {
  const groups = new Map<string, EvaluatedRole[]>();
  for (const row of rows) {
    const key = row.companyWorkspaceId ?? `role:${row.roleId}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.entries()].map(([key, [lead, ...more]]) => ({ key, lead, more }));
}

export function RolesTable({
  rows,
  showStatus,
  onOpen,
  onLike,
  limit,
}: {
  rows: readonly EvaluatedRole[];
  showStatus: boolean;
  onOpen: (row: EvaluatedRole) => void;
  onLike: (row: EvaluatedRole) => void;
  /** How many companies to show; the page shows more in steps. */
  limit?: number;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const lang = locale === "en" ? "en" : "ko";
  const groups = useMemo(() => groupRolesByCompany(rows), [rows]);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (key: string) =>
    setUnfolded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const columns = 2 + (showStatus ? 1 : 0) + 1;
  /** `joined`: the next row belongs to the same company, so no line between them; a leading posting sits close to it. */
  const roleRow = (row: EvaluatedRole, nested: boolean, joined: boolean) => {
    const liked = row.feedback === "like";
    const location = formatCareerLocation(row.location, lang) ?? row.location;
    return (
      <TableRow
        key={row.roleId}
        {...rowProps(() => onOpen(row))}
        className={cn("cursor-pointer", joined && "border-b-0", joined && !nested && "[&>td]:pb-0.5")}
      >
        {/* A company's other postings leave its name to the posting above them. */}
        <TableCell className="md:hidden">{nested ? null : <RoleCompany row={row} lang={lang} />}</TableCell>
        <TableCell className={cn(nested && "pl-8")}>
          <span className="line-clamp-2 break-words text-neutral-primary">{row.title}</span>
          <SubLine className="truncate">{location}</SubLine>
        </TableCell>
        <TableCell className="hidden md:table-cell">{nested ? null : <RoleCompany row={row} lang={lang} />}</TableCell>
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
  };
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
        {(limit === undefined ? groups : groups.slice(0, limit)).map(({ key, lead, more }) => {
          const open = unfolded.has(key);
          return (
            <Fragment key={key}>
              {roleRow(lead, false, more.length > 0)}
              {more.length ? (
                <TableRow className={cn("hover:bg-transparent", open && "border-b-0")}>
                  {/* The toggle sits right under the leading posting, so it stays where it was clicked. */}
                  <TableCell colSpan={columns} className="pt-0 pb-1.5">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => toggle(key)}
                      className="flex items-center gap-1.5 rounded-sm py-0.5 pl-1 pr-2 text-[12px] text-neutral-muted hover:text-neutral-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
                    >
                      <CornerDownRight aria-hidden className="size-3.5" />
                      {open
                        ? t("career.history.evaluated.fold_company", "접기")
                        : t("career.history.evaluated.more_at_company", "외 {count}개", {
                            values: { count: more.length.toLocaleString() },
                          })}
                    </button>
                  </TableCell>
                </TableRow>
              ) : null}
              {open ? more.map((row, index) => roleRow(row, true, index < more.length - 1)) : null}
            </Fragment>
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

/** Open postings and companies matching the search that Harper has not reviewed for this person yet. */
function useUnreviewedOpportunities(userId: string | null | undefined, query: string) {
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: ["career-opportunity-search", userId, query] as const,
    enabled: Boolean(userId && query),
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<OpportunitySearchResult> => {
      const response = await fetchWithAuth(
        `/api/talent/matchings/search?q=${encodeURIComponent(query)}`,
        { signal }
      );
      if (!response.ok) throw new Error("Failed to search opportunities");
      return response.json();
    },
  });
}

/**
 * Asks Harper to review an option the way the person would: their own chat message, with the option mentioned so
 * Harper reads that posting or company.
 */
function useReviewRequest() {
  // Not the whole chat context, which changes with every streamed word.
  const actions = useOptionalCareerChatActions();
  const signedIn = Boolean(useOptionalCareerChatSession()?.user);
  const navigation = useCareerWorkspaceNavigation();
  const logCareerEvent = useCareerLogEvent();
  const [requested, setRequested] = useState<ReadonlySet<string>>(new Set());
  const send = (id: string, text: string, mention: CareerOpportunityMention) => {
    if (!actions || requested.has(id)) return;
    setRequested((ids) => new Set(ids).add(id));
    logCareerEvent(
      "click_reviewed_search_request",
      mention.targetKind === "company" ? { companyWorkspaceId: id } : { roleId: id }
    );
    void actions.onSendChatMessage({ text, opportunityMentions: [mention] });
    navigation?.openChat();
  };
  return { available: signedIn, requested, send };
}

function RequestButton({ requested, onRequest }: { requested: boolean; onRequest: () => void }) {
  const t = useCareerT();
  return (
    <MuteButton
      variant="neutral"
      size="sm"
      disabled={requested}
      onClick={(event) => {
        event.stopPropagation();
        onRequest();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {requested
        ? t("career.history.evaluated.review_requested", "요청함")
        : t("career.history.evaluated.request_review", "검토 요청")}
    </MuteButton>
  );
}

/**
 * Under the reviewed matches of a search: the open postings (or companies, on that tab) that also match, which
 * Harper has not reviewed for this person. Each can be opened, or sent to Harper to review.
 */
function UnreviewedSearchResults({
  tab,
  roles,
  companies,
  pending,
  failed,
  onRetry,
  onOpenPosting,
  onOpenCompany,
}: {
  tab: "roles" | "companies";
  roles: readonly OpportunitySearchRole[];
  companies: readonly OpportunitySearchCompany[];
  pending: boolean;
  failed: boolean;
  onRetry: () => void;
  onOpenPosting: (roleId: string) => void;
  onOpenCompany: (companyDbId: number) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const lang = locale === "en" ? "en" : "ko";
  const review = useReviewRequest();
  const rows = tab === "roles" ? roles : companies;
  if (!pending && !failed && !rows.length) return null;

  return (
    <section className="mt-8">
      <h3 className="mb-2 px-2 text-[15px] font-medium">
        {tab === "roles"
          ? t("career.history.evaluated.unreviewed_roles", "아직 검토하지 않은 공고")
          : t("career.history.evaluated.unreviewed_companies", "아직 검토하지 않은 회사")}
      </h3>
      {pending ? (
        <OpportunityRowsSkeleton count={3} className="px-2" />
      ) : failed ? (
        <div role="alert" className="space-y-2 px-2 py-4 text-sm text-neutral-muted">
          <p>{t("career.matchings.load_failed", "목록을 불러오지 못했어요.")}</p>
          <MuteButton size="sm" onClick={onRetry}>
            {t("career.matchings.retry", "다시 시도")}
          </MuteButton>
        </div>
      ) : tab === "roles" ? (
        <Table className="table-fixed text-[13px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t("career.history.evaluated.role", "역할")}</TableHead>
              <TableHead className="w-[38%]">{t("career.history.evaluated.company", "회사")}</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {roles.map((row) => (
              <TableRow key={row.roleId} {...rowProps(() => onOpenPosting(row.roleId))}>
                <TableCell>
                  <span className="line-clamp-2 break-words text-neutral-primary">{row.title}</span>
                  <SubLine className="truncate">{formatCareerLocation(row.location, lang) ?? row.location}</SubLine>
                </TableCell>
                <TableCell>
                  <span className="flex min-w-0 items-center gap-2">
                    <Logo url={row.companyLogoUrl} />
                    <span className="truncate text-neutral-primary">{row.companyName}</span>
                  </span>
                </TableCell>
                <TableCell className="py-1 pr-1 pl-0 text-right">
                  {review.available ? (
                    <RequestButton
                      requested={review.requested.has(row.roleId)}
                      onRequest={() =>
                        review.send(
                          row.roleId,
                          t("career.history.evaluated.request_review_role", "{company} {title} 공고도 검토해 줘", {
                            values: { company: row.companyName ?? "", title: row.title ?? "" },
                          }),
                          { roleId: row.roleId, label: [row.companyName, row.title].filter(Boolean).join(" · ") }
                        )
                      }
                    />
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <Table className="table-fixed text-[13px]">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t("career.history.evaluated.company", "회사")}</TableHead>
              <TableHead className="w-28">{t("career.history.evaluated.open_roles", "열린 공고")}</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {companies.map((row) => (
              <TableRow
                key={row.companyWorkspaceId}
                {...rowProps(row.companyDbId !== null ? () => onOpenCompany(row.companyDbId!) : null)}
              >
                <TableCell>
                  <span className="flex min-w-0 items-center gap-2">
                    <Logo url={row.logoUrl} />
                    <span className="truncate text-neutral-primary">{row.name}</span>
                  </span>
                </TableCell>
                <TableCell className="tabular-nums text-neutral-muted">
                  {t("career.history.evaluated.open_roles_count", "{count}개", {
                    values: { count: row.openRoles.toLocaleString() },
                  })}
                </TableCell>
                <TableCell className="py-1 pr-1 pl-0 text-right">
                  {review.available ? (
                    <RequestButton
                      requested={review.requested.has(row.companyWorkspaceId)}
                      onRequest={() =>
                        review.send(
                          row.companyWorkspaceId,
                          t("career.history.evaluated.request_review_company", "{company}도 검토해 줘", {
                            values: { company: row.name ?? "" },
                          }),
                          { roleId: row.companyWorkspaceId, label: row.name ?? row.companyWorkspaceId, targetKind: "company" }
                        )
                      }
                    />
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/**
 * A page in the opportunities panel: every option Harper's searches evaluated, postings and companies
 * on separate tabs, best first. Options already recommended are left out until the filter is turned off.
 * A search (theme B) shows every reviewed match, then the open postings and companies Harper has not reviewed.
 */
/** The roles tab's filters behind one icon at the end of the chip row: country, and how recently it was posted. */
/** 전체보기's filter panel: groups of chips under a small label, and 초기화 once something is on. */
const FILTER = {
  panel: "flex w-[min(340px,calc(100vw-32px))] flex-col gap-4 p-4",
  legend: dotsText("overline", "mb-2"),
  options: "flex flex-wrap gap-1.5",
  reset: dotsText("meta", "self-start hover:text-dots-ink"),
} as const;

function RoleFilterButton({
  filters,
  onChange,
  countries,
}: {
  filters: OpportunityFilters;
  onChange: (filters: OpportunityFilters) => void;
  countries: readonly { code: string; count: number }[];
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const regionNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale === "en" ? "en" : "ko"], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);
  const countryName = (code: string) =>
    code ? (regionNames?.of(code) ?? code) : t("career.history.evaluated.filter_country_unknown", "기타");
  const active = activeFilterCount(filters);
  const label = t("career.history.evaluated.filter", "필터");
  const windowLabel = (days: PostedWindow) =>
    days === null
      ? t("career.history.evaluated.filter_posted_all", "전체")
      : days === 3
        ? t("career.history.evaluated.filter_posted_3d", "최근 3일")
        : days === 7
          ? t("career.history.evaluated.filter_posted_1w", "1주")
          : days === 14
            ? t("career.history.evaluated.filter_posted_2w", "2주")
            : t("career.history.evaluated.filter_posted_1m", "1개월");
  const toggleCountry = (code: string) => {
    const next = new Set(filters.countries);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    onChange({ ...filters, countries: next });
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <BareButton
          type="button"
          aria-label={label}
          title={label}
          data-active={active > 0 || undefined}
          // A chip whose icon is all it shows; filled like a chosen chip while a filter is on (data-active).
          className={cn(dotsChip, "px-2.5")}
        >
          <DotsIcon icon={FilterHorizontal} variant="control" />
          {active ? <span className={dotsChipCount}>{active}</span> : null}
        </BareButton>
      </PopoverTrigger>
      <PopoverContent align="end" className={FILTER.panel}>
        <fieldset>
          <legend className={FILTER.legend}>{t("career.history.evaluated.filter_country", "지역")}</legend>
          <div className={FILTER.options}>
            {countries.map(({ code, count }) => (
              <DotsChip key={code || "unknown"} selected={filters.countries.has(code)} count={count} onClick={() => toggleCountry(code)}>
                {countryName(code)}
              </DotsChip>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className={FILTER.legend}>{t("career.history.evaluated.filter_posted", "등록일")}</legend>
          <div className={FILTER.options}>
            {[...POSTED_WINDOWS, null].map((days) => (
              <DotsChip
                key={days ?? "all"}
                selected={filters.postedWithinDays === days}
                onClick={() => onChange({ ...filters, postedWithinDays: days })}
              >
                {windowLabel(days)}
              </DotsChip>
            ))}
          </div>
        </fieldset>
        {active ? (
          <BareButton type="button" className={FILTER.reset} onClick={() => onChange(NO_FILTERS)}>
            {t("career.history.evaluated.filter_reset", "초기화")}
          </BareButton>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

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
  const [filters, setFilters] = useState<OpportunityFilters>(NO_FILTERS);
  const [shown, setShown] = useState(PAGE_ROWS);
  const [search, setSearch] = useState("");
  const tokens = useMemo(() => opportunitySearchTokens(search), [search]);
  const searchKey = tokens.join(" ");
  const searching = tokens.length > 0;
  // The server search runs once typing pauses.
  const [settledKey, setSettledKey] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledKey(searchKey), 300);
    return () => window.clearTimeout(timer);
  }, [searchKey]);
  const unreviewed = useUnreviewedOpportunities(userId, embedded ? settledKey : "");
  const { roles, roleCountries, companies } = useMemo(() => {
    // A search shows every reviewed match, recommended or not: hiding one would read as Harper not having it.
    const keep = <T extends { recommended: boolean }>(rows: readonly T[] = []) =>
      hideRecommended && !searching ? rows.filter((row) => !row.recommended) : [...rows];
    const matched = keep(query.data?.roles).filter((row) =>
      matchesOpportunitySearch(tokens, [row.title, row.companyName, row.companyNames, row.location])
    );
    return {
      roles: filterOpportunities(matched, filters, new Date()),
      // The filter lists the countries of what the other choices leave, so each count is what picking it shows.
      roleCountries: countryOptions(filterOpportunities(matched, { ...filters, countries: new Set() }, new Date())),
      companies: keep(query.data?.companies).filter((row) =>
        matchesOpportunitySearch(tokens, [row.name, row.names, row.hq])
      ),
    };
  }, [filters, hideRecommended, query.data, searching, tokens]);
  // What the server found beyond the reviewed list, for the words now in the field.
  const extra = useMemo(() => {
    if (!searching || settledKey !== searchKey || !unreviewed.data) return { roles: [], companies: [] };
    const reviewedRoles = new Set(query.data?.roles.map((row) => row.roleId));
    const reviewedCompanies = new Set(query.data?.companies.map((row) => row.companyWorkspaceId));
    return {
      roles: filterOpportunities(unreviewed.data.roles.filter((row) => !reviewedRoles.has(row.roleId)), filters, new Date()),
      companies: unreviewed.data.companies.filter((row) => !reviewedCompanies.has(row.companyWorkspaceId)),
    };
  }, [filters, query.data, searchKey, searching, settledKey, unreviewed.data]);
  const extraPending = searching && (settledKey !== searchKey || unreviewed.isPending);
  const rows = tab === "roles" ? roles : companies;
  // The roles tab pages by company, as it shows them.
  const roleCompanies = useMemo(() => groupRolesByCompany(roles).length, [roles]);
  const listed = tab === "roles" ? roleCompanies : companies.length;
  const extraRows = tab === "roles" ? extra.roles : extra.companies;
  const nothingFound =
    searching && query.isSuccess && !rows.length && !extraPending && !unreviewed.isError && !extraRows.length;
  const filteredEmpty = !searching && tab === "roles" && query.isSuccess && !rows.length && activeFilterCount(filters) > 0;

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
            label={t("career.dots.opportunities.search_label", "기회 찾기")}
            placeholder={t("career.dots.opportunities.search_placeholder", "회사, 포지션, 지역으로 찾기")}
            clearLabel={t("career.dots.opportunities.search_clear", "검색어 지우기")}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <DotsChip selected={tab === "roles"} count={roles.length + extra.roles.length} onClick={() => { onChangeTab("roles"); setShown(PAGE_ROWS); }}>
              {t("career.history.evaluated.roles_tab", "기회")}
            </DotsChip>
            <DotsChip selected={tab === "companies"} count={companies.length + extra.companies.length} onClick={() => { onChangeTab("companies"); setShown(PAGE_ROWS); }}>
              {t("career.history.evaluated.companies_tab", "회사")}
            </DotsChip>
            {/* A search shows recommended options too, so the filter has nothing to do then. */}
            {searching ? null : (
              <>
                <span className={dotsChipDivider} aria-hidden />
                <DotsChip selected={hideRecommended} onClick={() => { setHideRecommended((value) => !value); setShown(PAGE_ROWS); }}>
                  {t("career.history.evaluated.hide_recommended", "추천된 기회 제외")}
                </DotsChip>
              </>
            )}
            {tab === "roles" ? (
              <span className="ml-auto">
                <RoleFilterButton
                  filters={filters}
                  countries={roleCountries}
                  onChange={(next) => {
                    setFilters(next);
                    setShown(PAGE_ROWS);
                  }}
                />
              </span>
            ) : null}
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
      ) : nothingFound ? (
        <p className="px-2 py-4 text-sm text-neutral-muted">
          {t("career.history.evaluated.search_empty", "‘{query}’에 맞는 기회를 찾지 못했어요.", {
            values: { query: search.trim() },
          })}
        </p>
      ) : filteredEmpty ? (
        <p className="px-2 py-4 text-sm text-neutral-muted">
          {t("career.history.evaluated.filter_empty", "조건에 맞는 기회가 없어요.")}
        </p>
      ) : searching && !rows.length ? null : tab === "roles" ? (
        <RolesTable
          rows={roles}
          limit={shown}
          showStatus={!hideRecommended || searching}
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
          showStatus={!hideRecommended || searching}
          onOpen={(row) => {
            if (row.companyDbId === null) return;
            // A later follow of this company counts as a reaction from this page (companyId, as the follow log has it).
            logCareerEvent("click_reviewed_company_open", { companyId: row.companyDbId });
            onOpenCompany(row.companyDbId);
          }}
        />
      )}
      {listed > shown ? (
        <MuteButton variant="transparent" className="mt-3 w-full" onClick={() => setShown((count) => count + PAGE_ROWS)}>
          {t("career.history.opportunity_recommendation_preview.show_more", "더보기")}
          <span className="ml-1 tabular-nums text-neutral-muted">{(listed - shown).toLocaleString()}</span>
        </MuteButton>
      ) : null}
      {searching && query.isSuccess ? (
        <UnreviewedSearchResults
          tab={tab}
          roles={extra.roles}
          companies={extra.companies}
          pending={extraPending}
          failed={unreviewed.isError}
          onRetry={() => void unreviewed.refetch()}
          onOpenPosting={(roleId) => {
            logCareerEvent("click_reviewed_role_open", { roleId });
            onOpenPosting(roleId);
          }}
          onOpenCompany={(companyDbId) => {
            logCareerEvent("click_reviewed_company_open", { companyId: companyDbId });
            onOpenCompany(companyDbId);
          }}
        />
      ) : null}
    </section>
  );
}
