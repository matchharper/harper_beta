import { Building2 } from "lucide-react";
import { useState } from "react";

/** A company's logo on its tile; the building mark when it has none or the image does not load. */
export function DotsLogo({
  url,
  size,
}: {
  url: string | null;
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
        <Building2 />
      )}
    </span>
  );
}
