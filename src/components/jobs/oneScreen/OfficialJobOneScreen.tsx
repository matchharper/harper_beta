"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { OfficialJob } from "@/lib/officialJobs";
import type { OfficialJobsLocale } from "@/lib/officialJobs/copy";
import type { OfficialJobsOneScreenKind } from "@/lib/officialJobs/oneScreen";
import { oneScreenPanelSub } from "@/lib/officialJobs/oneScreenCopy";
import JoinForm from "@/components/jobs/oneScreen/JoinForm";
import PanelBox from "@/components/jobs/oneScreen/PanelBox";
import type { OneScreenLayout } from "@/components/jobs/oneScreen/styles";
import { useOneScreen } from "@/components/jobs/oneScreen/useOneScreen";
import type { OneScreenMemberCheck } from "@/components/jobs/oneScreen/useOneScreenMember";

/**
 * 공고 페이지의 one screen: 가입을 한 카드에서 한다(12/8 시안, 12/10 변경). 회사에는 아무것도
 * 보내지 않고, 가입하면 Harper 채팅에서 지원 승인을 받는다. 이 파일은 조립만 한다. 각 조각의
 * 파일은 같은 폴더의 README.md에 있다.
 *
 *   - layout "card": PC 공고 오른쪽 카드 (lg 이상)
 *   - layout "page": /jobs/<slug>?onescreen=1 전체 화면 (휴대폰, LinkedIn 앱에서
 *     Safari로 넘어온 곳)
 */
export type OfficialJobOneScreenProps = {
  job: Pick<
    OfficialJob,
    "id" | "slug" | "companyName" | "roleTitle" | "roleId" | "companyLogoUrl"
  >;
  kind: OfficialJobsOneScreenKind;
  locale: OfficialJobsLocale;
  layout: OneScreenLayout;
  /** A posting with no open Role: how many similar roles sign-up saves (0: none ready). Null for a 1:1 posting. */
  similarPlaces: number | null;
  /** The posting page without ?onescreen, for the page layout's back link. */
  postingHref: string;
  /** The posting page's member check (useOneScreenMember), shared with its other buttons. */
  member: OneScreenMemberCheck;
};

export default function OfficialJobOneScreen({
  job,
  kind,
  locale,
  layout,
  similarPlaces,
  postingHref,
  member,
}: OfficialJobOneScreenProps) {
  const state = useOneScreen({ job, kind, locale, layout, similarPlaces, member });
  const { copy, idPrefix, openPanel, togglePanel, busy, which, member: memberStatus, checkingAccount } = state;
  // The line under the title: what signing up does here; none for a member, or while the account is being checked.
  const sub = oneScreenPanelSub(copy, { which, member: Boolean(memberStatus?.member), checking: checkingAccount });

  const titleId = `${idPrefix}-title`;
  const eyebrow = [job.companyName, job.roleTitle].filter(Boolean).join(" · ");
  const EyebrowTag = layout === "page" ? "h1" : "p";

  // 맨 위 "회사 · 직무" 한 줄
  const eyebrowLine = eyebrow ? (
    <EyebrowTag
      id={titleId}
      className="break-keep text-[13px] font-medium leading-5 text-neutral-primary/55"
    >
      {eyebrow}
    </EyebrowTag>
  ) : null;

  // 역할이 일시중지되거나 마감된 공고: 상자 위에 한 줄 (12/8 시안 A5)
  const notice =
    kind === "paused" || kind === "closed" ? (
      <p
        role="note"
        className="break-keep rounded-md border border-beige900/10 bg-bg-floating/80 px-4 py-3 text-[14px] font-medium leading-6 text-neutral-primary"
      >
        {copy.notice[kind]}
      </p>
    ) : null;

  const box = (
    <div className="space-y-3">
      {notice}
      <PanelBox
        id={`${idPrefix}-join`}
        layout={layout}
        title={copy.title}
        sub={sub}
        open={openPanel === "join"}
        disabled={busy}
        onToggle={() => togglePanel("join")}
      >
        <JoinForm state={state} layout={layout} locale={locale} />
      </PanelBox>
    </div>
  );

  if (layout === "page") {
    // 휴대폰 전체 화면: 위에 Harper 로고와 "공고로 돌아가기", 그 아래 같은 상자.
    return (
      <div className="min-h-svh w-full bg-bg-default bg-linear-to-b from-bg-floating to-bg-default pb-[max(env(safe-area-inset-bottom),6.5rem)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)] text-neutral-primary">
        <div className="mx-auto w-full max-w-[480px] px-5 pt-6">
          <div className="flex items-center justify-between gap-4">
            <Link href="/" className="flex items-center">
              <Image
                src="/svgs/logov2.svg"
                alt="Harper"
                width={64}
                height={29}
                priority
              />
            </Link>
            <Link
              href={postingHref}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-neutral-primary/55 transition hover:text-neutral-primary"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              {copy.backToPosting}
            </Link>
          </div>
          <section
            aria-labelledby={eyebrow ? titleId : undefined}
            className="mt-10"
          >
            {eyebrowLine}
            <div className={eyebrow ? "mt-3" : undefined}>{box}</div>
          </section>
        </div>
      </div>
    );
  }

  // PC 오른쪽 카드
  return (
    <section ref={state.rootRef} aria-labelledby={eyebrow ? titleId : undefined}>
      {eyebrowLine}
      <div className={eyebrow ? "mt-2" : undefined}>{box}</div>
    </section>
  );
}
