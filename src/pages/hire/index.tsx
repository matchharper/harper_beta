import Head from "next/head";
import { HireRequest } from "@/components/headhunter/HireRequest";
import { TEMPORAL_KEYFRAMES } from "@/components/landing/temporal/tw";
import { MessagesProvider } from "@/i18n/useMessage";
import { getConfiguredPublicSiteUrl } from "@/lib/siteUrl";

/** AI 헤드헌터에 채용 요청을 쓰는 페이지. 보낸 뒤의 흐름은 src/lib/headhunter/intake.server.ts에 있다. */
const TITLE = "Harper · 함께 일할 사람을 찾아 드릴게요";
const DESCRIPTION = "AI 헤드헌터 Harper가 회사와 요청을 이해하고, 맞는 분을 찾아 직접 묻고, 관심 있다는 분만 소개해요.";

export default function HirePage() {
  const url = `${getConfiguredPublicSiteUrl()}/hire`;
  return (
    <MessagesProvider locale="ko">
      <Head>
        <title>{TITLE}</title>
        <meta name="description" content={DESCRIPTION} />
        <meta property="og:title" content={TITLE} />
        <meta property="og:description" content={DESCRIPTION} />
        <meta property="og:url" content={url} />
        <meta property="og:image" content={`${getConfiguredPublicSiteUrl()}/images/logos/thumbnail.png`} />
        <link rel="canonical" href={url} />
        <link rel="icon" href="/images/logo.ico" />
      </Head>
      <style jsx global>{`
        html,
        body {
          overflow-x: clip !important;
          background: #f3f5f7;
        }
      `}</style>
      <style>{TEMPORAL_KEYFRAMES}</style>
      <HireRequest />
    </MessagesProvider>
  );
}
