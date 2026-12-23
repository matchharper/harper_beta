import { useState } from "react";
import { Building06 } from "@/components/animate-ui/icons/hugeicons/building-06";
import { DotsIcon, type DotsIconSource } from "../DotsIcon";

/** A company's logo on its tile; the building mark (or `icon`, for what is not a company's) when it has none or the image does not load. */
export function DotsLogo({
  url,
  icon = Building06,
  size,
}: {
  url: string | null;
  icon?: DotsIconSource;
  /** card, row: 42px (32px in a phone-wide list). bar: 24px, in the panel bar. */
  size: "card" | "row" | "bar";
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className="career-dots-opp-logo" data-size={size} aria-hidden>
      {url && failedUrl !== url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" loading="lazy" src={url} onError={() => setFailedUrl(url)} />
      ) : (
        <DotsIcon icon={icon} variant="control" />
      )}
    </span>
  );
}
