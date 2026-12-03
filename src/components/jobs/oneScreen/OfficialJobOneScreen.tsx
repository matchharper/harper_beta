"use client";

import Image from "next/image";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { MuteButton } from "@/components/ui/button";
import type { OfficialJob } from "@/lib/officialJobs";
import type { OfficialJobsLocale } from "@/lib/officialJobs/copy";
import type {
  OfficialJobsOneScreenArm,
  OfficialJobsOneScreenKind,
} from "@/lib/officialJobs/oneScreen";
import { OneScreenOrDivider } from "@/components/jobs/oneScreen/fields";
import JoinForm from "@/components/jobs/oneScreen/JoinForm";
import PanelBox from "@/components/jobs/oneScreen/PanelBox";
import SimilarForm from "@/components/jobs/oneScreen/SimilarForm";
import type { OneScreenLayout } from "@/components/jobs/oneScreen/styles";
import { useOneScreen } from "@/components/jobs/oneScreen/useOneScreen";

/**
 * 공고 페이지의 one screen: 가입과 소개 요청을 한 카드에서 한다.
 * 이 파일은 조립만 한다. 각 조각의 파일은 같은 폴더의 README.md에 있다.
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
  /** The visitor's A/B arm; null when this posting shows the one screen without an A/B. */
  arm: OfficialJobsOneScreenArm | null;
  locale: OfficialJobsLocale;
  layout: OneScreenLayout;
  /** Show the white "비슷한 공고 추천받기" button (the request channel is open). */
  similarOpen: boolean;
  /** "similar": open straight on the similar-postings form (?onescreen=1&mode=similar). */
  initialMode?: "join" | "similar";
  /** The posting page without ?onescreen, for the page layout's back link. */
  postingHref: string;
};

export default function OfficialJobOneScreen({
  job,
  kind,
  locale,
  layout,
  similarOpen,
  initialMode,
  postingHref,
}: OfficialJobOneScreenProps) {
  const state = useOneScreen({ job, kind, locale, layout, similarOpen, initialMode });
  const { copy, idPrefix, joinKind, openPanel, togglePanel, busy } = state;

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

  // 상자들: Talk to Harper / "또는" / 비슷한 공고 추천받기. 한 번에 하나만 열린다.
  const boxes = (
    <div className="space-y-3">
      {joinKind ? (
        <PanelBox
          id={`${idPrefix}-join`}
          layout={layout}
          title={copy.title[joinKind]}
          sub={copy.sub[joinKind]}
          open={openPanel === "join"}
          disabled={busy}
          onToggle={() => togglePanel("join")}
        >
          <JoinForm
            state={state}
            layout={layout}
            locale={locale}
            companyName={job.companyName}
          />
        </PanelBox>
      ) : null}
      {joinKind && similarOpen ? <OneScreenOrDivider label={copy.divider} /> : null}
      {similarOpen ? (
        <PanelBox
          id={`${idPrefix}-similar`}
          layout={layout}
          title={kind === "closed" ? copy.title.closed : copy.similarButton}
          sub={copy.similarSub}
          open={openPanel === "similar"}
          disabled={busy}
          onToggle={() => togglePanel("similar")}
        >
          <SimilarForm
            copy={copy}
            idPrefix={idPrefix}
            layout={layout}
            slug={job.slug}
            kind={kind}
            locale={locale}
            log={state.log}
            material={state.material.state}
            {...state.similar}
          />
        </PanelBox>
      ) : null}
      {!joinKind && !similarOpen ? (
        <MuteButton asChild size="lg" className="w-full">
          <Link href="/jobs">{copy.otherJobs}</Link>
        </MuteButton>
      ) : null}
    </div>
  );

  if (layout === "page") {
    // 휴대폰 전체 화면: 위에 Harper 로고와 "공고로 돌아가기", 그 아래 같은 상자들.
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
            <div className={eyebrow ? "mt-3" : undefined}>{boxes}</div>
          </section>
        </div>
      </div>
    );
  }

  // PC 오른쪽 카드
  return (
    <section ref={state.rootRef} aria-labelledby={eyebrow ? titleId : undefined}>
      {eyebrowLine}
      <div className={eyebrow ? "mt-2" : undefined}>{boxes}</div>
    </section>
  );
}
