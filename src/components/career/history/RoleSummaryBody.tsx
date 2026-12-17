import RichText from "@/components/ui/rich-text";
import { cn } from "@/lib/utils";

export type RoleSummarySection = { label: string; content: string };

/**
 * A role's summary inside a card or an opened opportunity: each labeled section as a small label over its text.
 * Summaries written before 2026-12-01 have only their text, which is shown as it is.
 */
export default function RoleSummaryBody({
  className,
  labelClassName,
  textClassName,
  sections,
  text,
}: {
  className?: string;
  /** A section's label, merged over the default look (theme B's opportunity page sets its own). */
  labelClassName?: string;
  /** A section's text, merged over the default look. */
  textClassName?: string;
  sections?: RoleSummarySection[] | null;
  text?: string | null;
}) {
  if (sections?.length) {
    return (
      <dl className={cn("space-y-3", className)}>
        {sections.map((section, index) => (
          <div key={`${index}:${section.label}`} className="min-w-0">
            <dt
              className={cn(
                "text-[12px] font-medium leading-5 text-neutral-muted",
                labelClassName
              )}
            >
              {section.label}
            </dt>
            <dd
              className={cn(
                "mt-0.5 break-keep text-[14px] leading-[1.7] text-neutral-primary",
                textClassName
              )}
            >
              {section.content}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  const body = text?.trim();
  return body ? (
    <RichText
      className={cn("break-keep", className)}
      variant="career"
      typography="body"
      content={body}
    />
  ) : null;
}
