import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { MoreHorizontal } from "@/components/animate-ui/icons/hugeicons/more-horizontal";
import {
  ActionDropdown,
  ActionDropdownItem,
} from "@/components/ui/action-dropdown";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { CareerShareOpportunityMenuItem } from "../../share/CareerShareOpportunity";
import type { CareerHistoryOpportunity } from "../../types";
import { DotsIcon } from "../DotsIcon";
import { DotsText } from "../DotsText";
import { dotsIconButton } from "../dotsStyles";

/** A menu item that says what it will do under its name. */
function MenuItemText({ label, hint }: { label: string; hint: string }) {
  return (
    <span className="grid min-w-0">
      {label}
      <DotsText variant="caption" className="truncate">
        {hint}
      </DotsText>
    </span>
  );
}

/** The ⋯ button of a card or a row; a dropdown trigger, so it takes the trigger's ref and props. */
const DotsMenuTrigger = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function DotsMenuTrigger({ label, className, ...props }, ref) {
  return (
    <BareButton
      ref={ref}
      type="button"
      aria-label={label}
      className={cn(dotsIconButton(), className)}
      {...props}
    >
      <DotsIcon icon={MoreHorizontal} variant="control" />
    </BareButton>
  );
});

/**
 * What sits behind ⋯ on an opportunity: on a recommendation, that they applied already or want nothing from the
 * company; on a kept one, its status; and passing it on to someone. What moves the opportunity forward stays outside, on the card or the row; the company
 * opens from its name, and the original posting is linked on the opportunity's own page, above the posting.
 */
export function DotsOpportunityMenu({
  label,
  children,
  disabled,
}: {
  /** Names the opportunity for screen readers: "Example · Engineer 더 보기". */
  label: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <ActionDropdown
      align="end"
      contentClassName="min-w-[220px]"
      trigger={<DotsMenuTrigger label={label} disabled={disabled} />}
    >
      {children}
    </ActionDropdown>
  );
}

/** Whether the company's name opens its page. */
export const canOpenDotsCompany = (
  item: Pick<
    CareerHistoryOpportunity,
    "companyDbId" | "companyHomepageUrl" | "companyLinkedinUrl"
  >
) =>
  Boolean(
    item.companyDbId || item.companyHomepageUrl || item.companyLinkedinUrl
  );

/**
 * Whether 공유하기 can make a public page of it: a posting or company anyone can open. What Harper introduces (a
 * company that asked, a Harper-connected company) is never public; the server decides the same again.
 */
export const canShareDotsOpportunity = (
  item: Pick<CareerHistoryOpportunity, "isInternal" | "sourceType">
) => !(item.isInternal || item.sourceType === "internal");

/**
 * 이미 지원했어요, on a recommendation the person applied to outside Harper: it moves to 진행 상황 as 지원함, the
 * same as 직접 지원했어요 in the apply dialog. Not on what comes through Harper, which has its own answers.
 */
export const canMarkDotsApplied = (
  item: Pick<CareerHistoryOpportunity, "isInternal" | "sourceType">,
  onAppliedMyself?: unknown
) => Boolean(onAppliedMyself) && !(item.isInternal || item.sourceType === "internal");

export function DotsAppliedMyselfItem({ item, onAppliedMyself, disabled }: {
  item: CareerHistoryOpportunity;
  onAppliedMyself?: (item: CareerHistoryOpportunity) => unknown;
  disabled?: boolean;
}) {
  const t = useCareerT();
  if (!canMarkDotsApplied(item, onAppliedMyself)) return null;
  return (
    <ActionDropdownItem disabled={disabled} onSelect={() => void onAppliedMyself?.(item)}>
      <MenuItemText
        label={t("career.dots.menu.applied_myself", "이미 지원했어요")}
        hint={t("career.dots.menu.applied_myself_hint", "진행 상황에 지원함으로 옮겨요")}
      />
    </ActionDropdownItem>
  );
}

/**
 * 이 회사 추천 안 받기, on a recommendation: the company goes on the person's excluded companies (설정 > 제외 회사,
 * which search and recommendations skip by name) and this recommendation is passed. Not on what comes through
 * Harper, which has its own answers.
 */
export const canBlockDotsCompany = (
  item: Pick<CareerHistoryOpportunity, "isInternal" | "sourceType" | "companyName">,
  onBlockCompany?: unknown
) =>
  Boolean(onBlockCompany) &&
  !(item.isInternal || item.sourceType === "internal") &&
  Boolean(item.companyName?.trim());

export function DotsBlockCompanyItem({ item, onBlockCompany, disabled }: {
  item: CareerHistoryOpportunity;
  onBlockCompany?: (item: CareerHistoryOpportunity) => unknown;
  disabled?: boolean;
}) {
  const t = useCareerT();
  if (!canBlockDotsCompany(item, onBlockCompany)) return null;
  return (
    <ActionDropdownItem disabled={disabled} onSelect={() => void onBlockCompany?.(item)}>
      <MenuItemText
        label={t("career.dots.menu.block_company", "이 회사 추천 안 받기")}
        hint={t("career.dots.menu.block_company_hint", "{company}의 기회는 더 추천하지 않아요", {
          values: { company: item.companyName.trim() },
        })}
      />
    </ActionDropdownItem>
  );
}

/** 공유하기, where the opportunity can be shared: a page anyone with the link can open (share/CareerShareOpportunity). */
export function DotsShareItem({ item }: { item: CareerHistoryOpportunity }) {
  return canShareDotsOpportunity(item) ? <CareerShareOpportunityMenuItem item={item} /> : null;
}
