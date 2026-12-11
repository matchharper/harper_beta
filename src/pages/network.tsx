import type { GetServerSideProps } from "next";
import Head from "next/head";
import { NetworkLanding } from "@/components/network/NetworkLanding";
import { TEMPORAL_KEYFRAMES } from "@/components/landing/temporal/tw";
import { MessagesProvider } from "@/i18n/useMessage";
import {
  networkRequestDraft,
  type NetworkRequestDraft,
} from "@/lib/network/drafts";
import { threadDraftByCode } from "@/lib/network/outreach/pageDraft";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";

/*
 * 정규직이 아닌 인력 요청까지 받는 회사용 랜딩. 회사가 이런 연결을 원하는지 시험하려고 따로 둔 페이지다.
 * `?d=<코드>`로 들어오면 LinkedIn 글을 보고 미리 써 둔 요청이 요청 창에 채워진다. 초안은 직접 써 둔 것
 * (src/lib/network/drafts.ts)이거나 Harper가 메일을 보내며 써 둔 것(network_threads.draft)이다.
 */

type Props = { draftCode: string | null; draft: NetworkRequestDraft | null };

const TITLE = "Harper · 필요한 사람을 알려주세요";
const DESCRIPTION =
  "한 시간 자문부터 프로젝트, 파트타임, 행사 연사까지. Harper가 맞는 사람을 찾아 먼저 묻고, 하겠다는 분만 연결해 드려요.";

export const getServerSideProps: GetServerSideProps<Props> = async ({ query }) => {
  const code = typeof query.d === "string" ? query.d : null;
  // 직접 써 둔 초안(drafts.ts)이 먼저고, 없으면 Harper가 메일과 함께 써 둔 초안을 읽는다.
  const draft = networkRequestDraft(code) ?? (await threadDraftByCode(code));
  return { props: { draftCode: draft ? code : null, draft } };
};

export default function NetworkPage({ draftCode, draft }: Props) {
  const url = `${getConfiguredPublicSiteUrl()}/network`;
  return (
    <MessagesProvider locale="ko">
      <Head>
        <title>{TITLE}</title>
        <meta name="description" content={DESCRIPTION} />
        <meta property="og:title" content={TITLE} />
        <meta property="og:description" content={DESCRIPTION} />
        <meta property="og:url" content={url} />
        <meta
          property="og:image"
          content={`${getConfiguredPublicSiteUrl()}/images/logos/thumbnail.png`}
        />
        <link rel="canonical" href={url} />
        <link rel="icon" href="/images/logo.ico" />
        {draft ? <meta name="robots" content="noindex" /> : null}
      </Head>
      <style jsx global>{`
        html,
        body {
          overflow-x: clip !important;
          background: #f3f5f7;
        }
        nextjs-portal {
          display: none !important;
        }
      `}</style>
      <style>{TEMPORAL_KEYFRAMES}</style>
      <NetworkLanding draftCode={draftCode} draft={draft} />
    </MessagesProvider>
  );
}
