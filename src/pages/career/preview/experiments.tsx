// career-i18n-skip-file: Local-only preview with synthetic data.
import type { GetServerSideProps } from "next";
import Head from "next/head";
import { useMemo, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import CareerOpportunityTabs from "@/components/career/history/CareerOpportunityTabs";
import { RolesTable } from "@/components/career/history/EvaluatedOptions";
import { MuteButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TabBoxes } from "@/components/ui/tab-boxes";
import { MessagesProvider } from "@/i18n/useMessage";
import type { EvaluatedRole } from "@/lib/career/matching/evaluatedOptions.server";
import { cn } from "@/lib/utils";
import { useCareerDotsRootSkin } from "@/components/career/dots/CareerDotsSkin";

/**
 * Browse all experiment preview for the team doc: a 추천 / Browse all tab over the opportunities Harper reviewed.
 * 둘러보기 is previewed in the real home at /career/preview?tab=home.
 */

const favicon = (domain: string) => `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;
const role = (
  id: number,
  title: string,
  companyName: string,
  domain: string,
  founded: number,
  count: number,
  changeRate: number,
  location: string,
  recommended = false
): EvaluatedRole => ({
  roleId: `preview-${id}`,
  title,
  companyName,
  companyLogoUrl: favicon(domain),
  companyDbId: id,
  companyFoundedYear: founded,
  companyHeadcount: { kind: "count", count, changeRate, months: 12 },
  location,
  recommended,
  feedback: null,
  companyNames: null,
  countryCode: "KR",
  postedAt: null,
  companyWorkspaceId: `preview-company-${id}`,
});

const ROLES: EvaluatedRole[] = [
  role(1, "Product Designer", "당근", "daangn.com", 2015, 1120, 0.06, "서울 서초구", true),
  role(2, "Product Designer (Growth)", "토스", "toss.im", 2013, 2840, 0.12, "서울 강남구", true),
  role(3, "Product Designer, AI 글쓰기", "뤼튼", "wrtn.ai", 2021, 210, 0.38, "서울 강남구", true),
  role(4, "Product Designer, B2B SaaS", "플렉스", "flex.team", 2019, 230, 0.09, "서울 강남구"),
  role(5, "Senior Product Designer", "채널코퍼레이션", "channel.io", 2014, 260, 0.04, "서울 강남구"),
  role(6, "UX Designer, 명함·커리어", "리멤버", "rememberapp.co.kr", 2013, 480, -0.03, "서울 강남구"),
  role(7, "Product Designer (AI)", "업스테이지", "upstage.ai", 2020, 260, 0.25, "경기 용인시"),
  role(8, "Product Designer, 커머스", "무신사", "musinsa.com", 2012, 1630, 0.02, "서울 성동구"),
  role(9, "Product Designer", "오늘의집", "ohou.se", 2014, 610, 0.01, "서울 서초구"),
  role(10, "UI/UX Designer", "클래스101", "class101.net", 2015, 190, -0.21, "서울 강남구"),
  role(11, "Product Designer, 브랜드", "29CM", "29cm.co.kr", 2011, 320, 0.05, "서울 성동구"),
  role(12, "Product Designer, 개발자 도구", "센드버드", "sendbird.com", 2013, 140, -0.08, "서울 강남구 · 원격 가능"),
  role(13, "Product Designer, 핀테크", "뱅크샐러드", "banksalad.com", 2012, 210, -0.05, "서울 영등포구"),
  role(14, "Product Designer", "크림", "kream.co.kr", 2020, 540, 0.11, "경기 성남시"),
];
const TOTAL_REVIEWED = 612;
const RECOMMENDED_COUNT = 4;

function BrowseAllFrame() {
  const [tab, setTab] = useState<"recommended" | "all">("all");
  const [hideRecommended, setHideRecommended] = useState(true);
  const [query, setQuery] = useState("");
  const [liked, setLiked] = useState<Set<string>>(new Set());
  const rows = useMemo(() => {
    const words = query.trim().toLowerCase();
    return ROLES.filter((row) => !hideRecommended || !row.recommended)
      .filter((row) => !words || `${row.companyName} ${row.title}`.toLowerCase().includes(words))
      .map((row) => (liked.has(row.roleId) ? { ...row, feedback: "like" } : row));
  }, [hideRecommended, liked, query]);

  return (
    <div className="career-glass w-[760px] shrink-0 p-6">
      <CareerOpportunityTabs activeTab="new" counts={{ new: RECOMMENDED_COUNT, saved: 12, applied: 3, closed: 0, kept: 0, disliked: 0 }} onChange={() => {}} />
      <div className="mb-3 flex items-center justify-between gap-3 px-2">
        <h2 className="text-[15px] font-medium text-neutral-primary">하퍼가 찾은 기회</h2>
        <TabBoxes
          aria-label="하퍼가 찾은 기회"
          variant="neutral"
          size="sm"
          animateSelection
          className="w-auto"
          activeValue={tab}
          onValueChange={setTab}
          items={[
            { value: "recommended", label: "추천", count: RECOMMENDED_COUNT },
            { value: "all", label: "Browse all", count: TOTAL_REVIEWED.toLocaleString() },
          ]}
        />
      </div>
      {tab === "all" ? (
        <>
          <div className="mb-3 flex items-center gap-2 px-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">회사·공고 이름으로 찾기</span>
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-soft" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="회사·공고 이름으로 찾기" className="h-9 pl-9" />
            </label>
            <MuteButton
              size="sm"
              variant={hideRecommended ? "selected" : "default"}
              className={cn("h-9 [--button-border-width:1px]", hideRecommended && "border-action hover:border-action active:border-action")}
              aria-pressed={hideRecommended}
              onClick={() => setHideRecommended((value) => !value)}
            >
              {hideRecommended ? <Check aria-hidden className="size-3.5 text-action" /> : null}
              추천된 기회 제외
            </MuteButton>
          </div>
          <RolesTable
            rows={rows}
            showStatus={!hideRecommended}
            onOpen={() => {}}
            onLike={(row) => setLiked((current) => new Set(current).add(row.roleId))}
          />
          <MuteButton variant="transparent" className="mt-3 w-full">
            더보기
            <span className="ml-1 tabular-nums text-neutral-muted">
              {(TOTAL_REVIEWED - RECOMMENDED_COUNT - rows.length).toLocaleString()}
            </span>
          </MuteButton>
        </>
      ) : (
        <p className="px-2 py-10 text-center text-sm text-neutral-muted">지금의 추천 카드 목록이 그대로 들어갑니다.</p>
      )}
    </div>
  );
}

export default function ExperimentsPreview() {
  useCareerDotsRootSkin(true);
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { enabled: false } } }));
  return (
    <>
      <Head>
        <title>Career 실험 미리보기 · Harper Preview</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <MessagesProvider locale="ko" persistPreference={false}>
        <QueryClientProvider client={client}>
          <main data-career-theme="sky" className="career-sky-canvas flex min-h-dvh flex-wrap items-start justify-center gap-10 p-10 text-neutral-primary">
            <BrowseAllFrame />
          </main>
        </QueryClientProvider>
      </MessagesProvider>
    </>
  );
}

export const getServerSideProps: GetServerSideProps = async () =>
  process.env.NODE_ENV === "development" ? { props: {} } : { notFound: true };
