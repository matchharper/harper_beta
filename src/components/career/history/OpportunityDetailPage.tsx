import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BareButton, MuteButton } from "@/components/ui/button";
import RichText from "@/components/ui/rich-text";
import { useCareerCompanyContacts } from "@/hooks/career/useCareerCompanyContacts";
import { useCareerCompanyProfile } from "@/hooks/career/useCareerCompanyProfile";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import { formatCareerLocation } from "@/lib/career/locationDisplay";
import { OpportunityType } from "@/lib/opportunityType";
import { CareerMobileBackButton } from "../CareerBackButton";
import { getMetaItems } from "../CareerHistoryPanel";
import { CareerPageBack } from "../dots/CareerDotsPanelChrome";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import CareerDotsOpportunityDetail, {
  type CareerDotsOpportunityDecision,
} from "../dots/opportunities/detail/CareerDotsOpportunityDetail";
import { getCareerOpportunityTypeLabel } from "../opportunityTypeMeta";
import type { CareerHistoryOpportunity } from "../types";
import CompanyFactsGrid from "../company/CompanyFactsGrid";
import {
  CompanyJobsSection,
  ExpandableMarkdown,
  useCareerCompanyDetail,
} from "../company/CareerCompanyPage";
import { stripSentenceSourceLinks } from "@/lib/career/companies/sourceLinks";
import {
  getOpportunityCompanyTarget,
  useOpportunityCompanySummary,
} from "./OpportunityCompanySummary";
import { CompanyLogo } from "../watchlist/CompanyLogo";
import OpportunityAgentMessages from "./OpportunityAgentMessages";
import OpportunityDevelopmentMetrics from "./OpportunityDevelopmentMetrics";
import OpportunityPreferenceFit from "./OpportunityPreferenceFit";
import SimilarOpportunities from "./SimilarOpportunities";
import {
  getExternalOpportunityLabel,
  isCompanyOpportunity,
  isHiringPostOpportunity,
} from "./hiringPost";
import { formatOpportunityPostingDate } from "./opportunityPostingStatus";

function Row({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="grid grid-cols-1 gap-1 md:grid-cols-[96px_minmax(0,1fr)] md:gap-5">
      <dt className="text-[13px] leading-6 text-neutral-muted">{label}</dt>
      <dd className="min-w-0 text-[14px] leading-[1.7] text-neutral-primary">
        {children}
      </dd>
    </div>
  );
}

type OpportunityDetailPageProps = {
  actions?: ReactNode;
  backLabel: string;
  /**
   * Theme B: the answers to an opportunity the person has not kept yet, drawn in the page's own action bar.
   * Without it the bar shows `actions` as it is.
   */
  decision?: CareerDotsOpportunityDecision;
  /** Theme B: an answer that could not be saved, shown under the action bar. */
  error?: string;
  item: CareerHistoryOpportunity;
  mobileBackTarget?: HTMLElement | null;
  onBack: () => void;
  onOpenCompany?: (item: CareerHistoryOpportunity) => void;
  onOpenLink: (url: string) => void;
  /** Opens one of the similar opportunities shown under the posting. */
  onOpenSimilar?: (item: CareerHistoryOpportunity) => void;
  /** Theme B: keeps the person's memo on it. Without it the page offers none. */
  onUpdateTalentMemo?: (
    item: CareerHistoryOpportunity,
    talentMemo: string | null
  ) => void | Promise<void>;
  /** Theme B: a posting opened on its own, which is not the person's until they keep it. */
  posting?: boolean;
};

/**
 * The page's one way back. Theme B's panel shows it in the panel bar; everywhere else it is the page's own
 * control (the mobile header's on a phone).
 */
function OpportunityDetailBack({
  backLabel,
  mobileBackTarget,
  onBack,
}: Pick<
  OpportunityDetailPageProps,
  "backLabel" | "mobileBackTarget" | "onBack"
>) {
  return (
    <CareerPageBack toParent label={backLabel} onBack={onBack}>
      {mobileBackTarget ? (
        createPortal(
          <CareerMobileBackButton aria-label={backLabel} onClick={onBack} />,
          mobileBackTarget
        )
      ) : (
        <div className="mb-2 flex items-center">
          <MuteButton variant="transparent" onClick={onBack}>
            <ArrowLeft aria-hidden className="size-4" />
            {backLabel}
          </MuteButton>
        </div>
      )}
    </CareerPageBack>
  );
}

/**
 * One opportunity as its own page. Theme B draws every state of an opportunity with one design
 * (CareerDotsOpportunityDetail); theme A keeps the page below.
 */
export default function OpportunityDetailPage(
  props: OpportunityDetailPageProps
) {
  const dots = useCareerDotsSkin();
  if (!dots) return <ClassicOpportunityDetailPage {...props} />;
  const { backLabel, item, mobileBackTarget, onBack } = props;
  return (
    <CareerDotsOpportunityDetail
      key={item.id}
      item={item}
      back={
        <OpportunityDetailBack
          backLabel={backLabel}
          mobileBackTarget={mobileBackTarget}
          onBack={onBack}
        />
      }
      posting={props.posting}
      decision={props.decision}
      legacyActions={props.actions}
      onUpdateTalentMemo={props.onUpdateTalentMemo}
      error={props.error}
      onOpenCompany={props.onOpenCompany}
      onOpenLink={props.onOpenLink}
      onOpenSimilar={props.onOpenSimilar}
    />
  );
}

/**
 * One opportunity as its own page: the role at its company, why Harper picked
 * it, the actions, then the company at a glance and the posting. Following
 * the company lives on the company page.
 */
function ClassicOpportunityDetailPage({
  actions,
  backLabel,
  item,
  mobileBackTarget,
  onBack,
  onOpenCompany,
  onOpenLink,
  onOpenSimilar,
}: OpportunityDetailPageProps) {
  const t = useCareerT();
  const { locale } = useMessages();
  const pageRef = useRef<HTMLElement>(null);
  const companyDbId = item.companyDbId ?? null;
  // A company not yet matched to its directory entry has no company page;
  // what its workspace holds is read through this opportunity instead.
  const profileQuery = useCareerCompanyProfile(
    companyDbId,
    getOpportunityCompanyTarget(item)
  );
  const detailQuery = useCareerCompanyDetail(companyDbId);
  const summaryQuery = useOpportunityCompanySummary(item, !companyDbId);
  const companyOverview = companyDbId
    ? ""
    : stripSentenceSourceLinks(summaryQuery.data?.markdown ?? "").trim();
  const company = detailQuery.data ?? null;
  const companyOpportunity = isCompanyOpportunity(item);
  // Who Harper found to write to at a recommended company; 연락하기 writes to them.
  const contactsQuery = useCareerCompanyContacts(
    companyOpportunity ? item.roleId : null
  );
  const contacts = contactsQuery.data ?? [];
  const isInternal = item.isInternal || item.sourceType === "internal";

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      pageRef.current?.focus({ preventScroll: true });
      pageRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [item.id]);

  const canOpenCompany = Boolean(
    onOpenCompany &&
    (item.companyDbId || item.companyHomepageUrl || item.companyLinkedinUrl)
  );
  const openCompany = canOpenCompany ? () => onOpenCompany?.(item) : undefined;
  const connectionLabel = !isInternal
    ? getExternalOpportunityLabel(item, t)
    : item.opportunityType === OpportunityType.IntroRequest
      ? getCareerOpportunityTypeLabel(item.opportunityType, t)
      : t(
          "career.history.new_opportunity_list.internal_connection_label",
          "Harper 연결"
        );
  const companyName = company?.name ?? item.companyName;
  const companyDescription =
    company?.shortDescription ??
    (item.companyDescription && item.companyDescription.length <= 160
      ? item.companyDescription
      : null);
  // A plain posting needs no label; Harper connections and hiring posts do.
  const showConnectionLabel = isInternal || isHiringPostOpportunity(item);
  const meta = [
    showConnectionLabel ? connectionLabel : null,
    formatCareerLocation(item.location, locale),
    ...getMetaItems(item, t),
  ].filter(Boolean);
  // The line under the name: where and how for a role, what it does for a company.
  const subline = companyOpportunity
    ? companyDescription
    : meta.length > 0
      ? meta.join(" · ")
      : null;
  const postedDate = formatOpportunityPostingDate(item.postedAt, locale);
  const deadlineDate = formatOpportunityPostingDate(item.expiresAt, locale);
  // A recommended company has no posting; its open roles are listed below.
  const postingUrl = companyOpportunity
    ? null
    : (item.externalJdUrl ?? item.href);
  const harperThought = [
    item.recommendationSummary?.trim(),
    item.recommendationNote?.trim() !== item.recommendationSummary?.trim()
      ? item.recommendationNote?.trim()
      : null,
  ].filter((value): value is string => Boolean(value));
  const concerns = item.recommendationConcerns ?? [];

  return (
    <section
      ref={pageRef}
      tabIndex={-1}
      aria-label={item.title}
      data-career-wide-page=""
      className="min-w-0 pb-24 text-neutral-primary outline-none md:pb-10"
    >
      <OpportunityDetailBack
        backLabel={backLabel}
        mobileBackTarget={mobileBackTarget}
        onBack={onBack}
      />

      <header className="flex min-w-0 items-start gap-3.5">
        <CompanyLogo
          logoUrl={company?.logoUrl ?? item.companyLogoUrl ?? null}
          name={companyName}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <h1 className="break-keep text-[20px] font-semibold leading-7 tracking-[-0.02em]">
            {companyOpportunity ? null : (
              <>
                {item.title}{" "}
                <span className="font-normal text-neutral-muted">
                  {t("career.history.detail.title_at_company", "at")}
                </span>{" "}
              </>
            )}
            {openCompany ? (
              <BareButton
                type="button"
                onClick={openCompany}
                className="inline text-left hover:underline hover:underline-offset-4"
              >
                {companyName}
              </BareButton>
            ) : (
              companyName
            )}
          </h1>
          {subline ? (
            <p className="mt-0.5 line-clamp-2 text-[13.5px] leading-[1.5] text-neutral-muted">
              {subline}
            </p>
          ) : null}
        </div>
      </header>

      <dl className="mt-8 space-y-6 empty:hidden">
        {harperThought.length > 0 || item.recommendationReasons.length > 0 ? (
          <Row label={t("career.history.detail.harper_thought", "Harper 생각")}>
            <div className="space-y-2.5">
              {harperThought.map((text, index) => (
                <RichText
                  key={index}
                  className="break-keep"
                  variant="career"
                  typography="body"
                  content={text}
                />
              ))}
              {item.recommendationReasons.length > 0 ? (
                <ul className="list-disc space-y-1.5 pl-5 marker:text-neutral-soft">
                  {item.recommendationReasons.map((reason, index) => (
                    <li key={index}>
                      <RichText
                        className="break-keep"
                        variant="career"
                        typography="body"
                        content={reason}
                      />
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </Row>
        ) : null}
        {contacts.length > 0 ? (
          <Row label={t("career.history.detail.contact_person", "연락할 사람")}>
            <ul className="space-y-2">
              {contacts.map((contact) => (
                <li key={contact.name} className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-[12px] font-medium text-neutral-muted"
                  >
                    {contact.name
                      .split(/[\s()]+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase())
                      .join("")}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate">
                      {contact.name}
                      {contact.title ? (
                        <span className="text-neutral-muted"> · {contact.title}</span>
                      ) : null}
                    </p>
                    {contact.emailChecked ? (
                      <p className="flex items-center gap-1.5 text-[13px] text-neutral-muted">
                        <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />
                        {t("career.history.detail.contact_email_checked", "확인된 이메일")}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Row>
        ) : null}
        {/* A summary written in labeled sections takes one row per section, beside Harper's read. */}
        {item.roleSummarySections?.length
          ? item.roleSummarySections.map((section, index) => (
              <Row key={`${index}:${section.label}`} label={section.label}>
                <p className="break-keep">{section.content}</p>
              </Row>
            ))
          : item.roleSummary?.trim() ? (
          <Row
            label={t("career.profile.documents.call_note_key_points", "요약")}
          >
            <RichText
              className="break-keep"
              variant="career"
              typography="body"
              content={item.roleSummary}
            />
          </Row>
        ) : null}
      </dl>

      {/* Every detail shows its buttons in one place, under Harper's read. */}
      {actions ? <div className="mt-6 empty:hidden">{actions}</div> : null}

      <CompanyFactsGrid
        className="mt-10"
        profile={profileQuery.data}
        basics={{
          employeeCountRange:
            company?.employeeCountRange ?? item.companyEmployeeCountRange,
          foundedYear: company?.foundedYear ?? item.companyFoundedYear,
          location: company?.location ?? item.companyHqLocation,
        }}
      />
      {companyOverview ? (
        <div className="mt-6">
          <ExpandableMarkdown content={companyOverview} />
        </div>
      ) : null}
      {openCompany ? (
        <BareButton
          type="button"
          onClick={openCompany}
          className="mt-5 inline-flex items-center gap-1.5 text-[14px] font-medium text-neutral-primary hover:underline hover:underline-offset-4"
        >
          {t("career.company.page.open", "회사 정보 더 보기")}
          <ArrowRight aria-hidden className="size-4" />
        </BareButton>
      ) : null}

      <dl className="mt-10 space-y-6 empty:hidden">
        {concerns.length > 0 ? (
          <Row label={t("career.common.career.0z5xpdx", "지원전 검토 사항")}>
            <ul className="list-disc space-y-1.5 pl-5 marker:text-neutral-soft">
              {concerns.map((concern, index) => (
                <li key={index}>
                  <RichText
                    className="break-keep"
                    variant="career"
                    typography="body"
                    content={concern}
                  />
                </li>
              ))}
            </ul>
          </Row>
        ) : null}
        {(item.preferenceFit?.length ?? 0) > 0 ? (
          <Row label={t("career.history.detail.preference_fit", "원하는 조건")}>
            <OpportunityPreferenceFit
              items={item.preferenceFit}
              variant="detail"
            />
          </Row>
        ) : null}
        {item.description?.trim() ? (
          <Row label={t("career.common.career.0f24yir", "하는 일")}>
            <RichText
              className="break-keep"
              variant="career"
              typography="body"
              content={item.description}
            />
          </Row>
        ) : null}
        {postedDate || deadlineDate || postingUrl ? (
          <Row label={t("career.history.detail.posting", "공고")}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {postedDate ? (
                <span>
                  {t("career.history.detail.posted_on", "{date} 게시", {
                    values: { date: postedDate },
                  })}
                </span>
              ) : null}
              {deadlineDate ? (
                <span className="text-neutral-muted">
                  {t("career.history.detail.deadline_on", "{date} 마감", {
                    values: { date: deadlineDate },
                  })}
                </span>
              ) : null}
              {postingUrl ? (
                <BareButton
                  type="button"
                  onClick={() => onOpenLink(postingUrl)}
                  className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-action-strong"
                >
                  {t("career.common.career.0wohsg4", "원문 보기")}
                  <ArrowUpRight aria-hidden className="size-3.5" />
                </BareButton>
              ) : null}
              <OpportunityAgentMessages item={item} />
            </div>
          </Row>
        ) : null}
      </dl>

      {companyOpportunity ? (
        // A company opportunity carries its company_workspace id as roleId.
        <CompanyJobsSection
          companyDbId={companyDbId}
          companyWorkspaceId={item.roleId}
        />
      ) : null}

      {!isInternal && onOpenSimilar ? (
        <SimilarOpportunities item={item} onOpen={onOpenSimilar} />
      ) : null}

      {process.env.NODE_ENV === "development" ? (
        <OpportunityDevelopmentMetrics item={item} className="mt-6" />
      ) : null}
    </section>
  );
}
