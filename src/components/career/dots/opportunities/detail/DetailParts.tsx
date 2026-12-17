import { motion } from "motion/react";
import type { ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DotsIcon, type DotsIconSource, type DotsIconVariant } from "../../DotsIcon";
import { DotsText, dotsText } from "../../DotsText";
import { dotsRise } from "../../motion";

/*
 * The pieces an opportunity's own page in theme B is built from (CareerDotsOpportunityDetail and the parts of
 * history/ it draws). Each look is decided here once; the page and those parts only place them.
 *
 * Spacing: four distances only, between sections (36px, mt-9), under a section's heading (10px, mb-2.5), between
 * blocks of a section (20px, gap-5) and under a block's own heading (6px, mb-1.5). They are measured between lines of
 * text, and a line carries some empty room above and below its letters. What has an edge of its own (a filled row,
 * a field, a grid of facts) has no such room, so it adds DETAIL_EDGE on the sides that meet a neighbor. Then every
 * pair of neighbors looks equally far apart.
 */

/** The 6px an edged block (a filled row, a field, cards) adds where it meets a neighbor. */
export const DETAIL_EDGE = "my-1.5";

/** Reading text on the page: a paragraph of the posting, a reason, a note. */
export const detailProse = dotsText("body", "break-keep wrap-anywhere");

/** A line that went wrong under what it is about (a save, a memo). */
export const detailError = dotsText("meta", "text-critical");

/** A section's quiet label over its content. */
export function DetailHeading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // The one heading of a section reads quieter than what is under it, so the content leads.
    <DotsText as="h2" variant="section-label" className={cn("mb-2.5", className)}>
      {children}
    </DotsText>
  );
}

/** A block's own name inside a section (추정 연봉, 기록, Harper가 준비한 자료). */
export function DetailSubheading({ children }: { children: ReactNode }) {
  return (
    <DotsText as="h3" variant="item" className="mb-1.5">
      {children}
    </DotsText>
  );
}

/**
 * A section's body: its blocks one under another. Parts shared with theme A (할 일, 다음 일정, 전달한 자료, 채용 공고)
 * bring their own <section> with margins and headings of their own; here they sit at the same distances and their
 * headings read as DetailSubheading.
 */
const DETAIL_BODY = cn(
  "grid min-w-0 gap-5 text-dots-body-loose [&>*]:min-w-0",
  "[&>section]:my-0",
  // text-dots-body's own 22px, said again: a leading class of theirs would otherwise win over it.
  "[&>section_:is(h2,h3)]:text-dots-body [&>section_:is(h2,h3)]:leading-[22px]",
  "[&>section_:is(h2,h3)]:font-dots-medium [&>section_:is(h2,h3)]:text-dots-ink",
  "[&>section:not(.rounded-xl)]:pt-0",
  "[&>section:not(.rounded-xl)>:first-child]:mt-0 [&>section:not(.rounded-xl)>:first-child]:mb-1.5",
  "[&>section:not(.rounded-xl)>:nth-child(2)]:mt-0"
);

/** One titled section of the page. It takes no room while its body is empty, so content that arrives late needs no flag. */
export function DetailSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <motion.section
      variants={dotsRise}
      // The page's sticky bar covers the top of the panel (md), so a section scrolled to stops under it.
      className="mt-9 scroll-mt-4 md:scroll-mt-18 [&:not(:has(>[data-detail-body]>*))]:hidden"
      data-detail-section={id}
      aria-label={title}
    >
      <DetailHeading>{title}</DetailHeading>
      <div className={DETAIL_BODY} data-detail-body="">
        {children}
      </div>
    </motion.section>
  );
}

/**
 * An 8px dot that says how something stands. `tone` (data-tone): attention orange, live blue and breathing, positive
 * green, quiet an empty ring; none takes the text's own colour.
 */
export function DetailDot({ tone }: { tone?: "attention" | "live" | "positive" | "quiet" }) {
  return (
    <span
      aria-hidden
      data-tone={tone}
      className={cn(
        "size-2 flex-none rounded-full bg-current",
        "data-[tone=attention]:bg-dots-attention data-[tone=positive]:bg-dots-positive",
        "data-[tone=live]:bg-dots-blue data-[tone=live]:motion-safe:animate-dots-pulse",
        "data-[tone=quiet]:bg-transparent data-[tone=quiet]:inset-ring-[1.5px] data-[tone=quiet]:inset-ring-dots-tertiary"
      )}
    />
  );
}

/** A filled row that leads somewhere (회사 페이지 보기): its name, then the way it goes. */
export function DetailRowLink({
  children,
  icon,
  iconVariant = "control",
  onClick,
}: {
  children: ReactNode;
  icon: DotsIconSource;
  iconVariant?: DotsIconVariant;
  onClick: () => void;
}) {
  return (
    <BareButton
      type="button"
      onClick={onClick}
      className={dotsText(
        "item",
        cn(
          DETAIL_EDGE,
          "flex min-h-12 w-full items-center justify-between gap-3 rounded-dots-item bg-dots-fill pr-3.5 pl-4 text-left",
          // `!`: theme A's shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
          "!transition-colors !duration-(--career-dots-fast) !ease-dots hover:bg-dots-fill-hover"
        )
      )}
    >
      {children}
      <DotsIcon icon={icon} variant={iconVariant} tone="muted" />
    </BareButton>
  );
}
