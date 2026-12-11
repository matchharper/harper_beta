import type { OfficialJobsLocale } from "@/lib/officialJobs/copy";
import type { OfficialJobsOneScreenKind } from "@/lib/officialJobs/oneScreen";
import { getOneScreenCopy } from "@/lib/officialJobs/oneScreenCopy";

const NOTICE_CLASS =
  "break-keep rounded-md border border-beige900/10 bg-bg-floating/80 px-4 py-3 text-[14px] font-medium leading-6 text-neutral-primary";

/**
 * The line a posting whose Role the company paused or closed shows before anyone signs up: above the card's box
 * (12/8 design A5), and on the posting's first screen below lg, where the card opens only from the button
 * (Shaun 12/10: 휴대폰 첫 화면 버튼 위에도 같은 안내). Nothing for any other posting.
 */
export function RoleStateNotice({
  kind,
  locale,
  className,
}: {
  kind: OfficialJobsOneScreenKind;
  locale: OfficialJobsLocale;
  className?: string;
}) {
  if (kind !== "paused" && kind !== "closed") return null;
  return (
    <p role="note" className={className ? `${NOTICE_CLASS} ${className}` : NOTICE_CLASS}>
      {getOneScreenCopy(locale).notice[kind]}
    </p>
  );
}

export function showsRoleStateNotice(kind: OfficialJobsOneScreenKind) {
  return kind === "paused" || kind === "closed";
}
