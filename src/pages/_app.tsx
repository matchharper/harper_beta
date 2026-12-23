// src/pages/_app.tsx
import ToastProvider from "@/components/toast/ToastProvider";
import "@/globals.css";
// /career's design (its tokens apply where data-career-skin is on the document); after globals.css so they win there.
import "@/styles/career-dots.css";
import "@/styles/career-dots-opportunities.css";
import "@/styles/career-dots-documents.css";
import type { AppProps } from "next/app";
import ReactQueryProvider from "@/components/Provider";
import AppErrorBoundary from "@/components/AppErrorBoundary";
import { AuthPersonaGate } from "@/components/common/AuthPersonaGate";
import { getPageAuthPersona } from "@/lib/authSessionPersona";
import Head from "next/head";
import { Analytics } from "@vercel/analytics/react";
import { useEffect, useLayoutEffect, useState } from "react";
import { MotionConfig } from "motion/react";
import { useAuthStore } from "@/store/useAuthStore";
import dynamic from "next/dynamic";
import CareerTranslationRuntime from "@/i18n/CareerTranslationRuntime";
import CareerUtmCapture from "@/components/analytics/CareerUtmCapture";
import { OrgLocaleProvider } from "@/i18n/org/OrgLocaleProvider";
import {
  getCurrentCareerTranslationPath,
  isCareerTranslationRoute,
} from "@/i18n/careerTranslationRoutes";
import { RouteHistoryProvider } from "@/hooks/useRouteHistory";
import { useCareerPagePresence } from "@/hooks/career/useCareerPagePresence";
import { useHarperAppDevice } from "@/hooks/career/useHarperAppDevice";
import {
  getInitialClientLocalePreference,
  MessagesProvider,
  type Locale,
} from "@/i18n/useMessage";

const CompanyModalRoot = dynamic(
  () => import("@/components/Modal/CompanyModal"),
  { ssr: false, loading: () => null }
);
const PaperModalRoot = dynamic(() => import("@/components/Modal/PaperModal"), {
  ssr: false,
  loading: () => null,
});
const RepoModalRoot = dynamic(() => import("@/components/Modal/RepoModal"), {
  ssr: false,
  loading: () => null,
});
const CustomCrispWidget = dynamic(
  () => import("@/components/feedback/CustomCrispWidget"),
  {
    ssr: false,
    loading: () => null,
  }
);
import Script from "next/script";
import { useRouter } from "next/router";

const GA_ID = process.env.NEXT_PUBLIC_GA_ID;
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export default function App({ Component, pageProps }: AppProps) {
  const init = useAuthStore((s) => s.init);
  const router = useRouter();
  // null until the saved or browser language is read: the provider reads it itself until then, so a career page does
  // not render in the default language first.
  const [careerLocale, setCareerLocale] = useState<Locale | null>(null);
  const currentPath = getCurrentCareerTranslationPath(
    router.asPath || router.pathname
  );
  const isCareerPage = isCareerTranslationRoute(currentPath);
  const isCareerLoginPage = router.pathname === "/career_login";
  const isCareerRoute =
    router.pathname === "/career" || router.pathname.startsWith("/career/");
  useCareerPagePresence(isCareerRoute);
  useHarperAppDevice(isCareerRoute);
  const isCareerWorkspacePage = router.pathname === "/career/[[...tab]]";
  const isCareerLocalePage = isCareerPage || isCareerLoginPage;
  const isCareerLandingPage = ["/", "/en", "/ko"].includes(router.pathname);
  const isAdminCareerPage =
    router.pathname === "/admin/career" ||
    router.pathname.startsWith("/admin/career/");
  const isOpsPage =
    router.pathname === "/ops" || router.pathname.startsWith("/ops/");
  const isOrgPage =
    router.pathname === "/org" || router.pathname.startsWith("/org/");
  const isReferralPayoutPage = router.pathname === "/referral-payout";
  const isMeetingPage = router.pathname.startsWith("/meeting/");
  const isCompanyLandingPage = [
    "/company",
    "/ko/company",
    "/en/company",
    "/network",
  ].includes(router.pathname);
  const shouldHideCustomCrispLauncher =
    isCompanyLandingPage ||
    isCareerLandingPage ||
    isCareerPage ||
    isCareerLoginPage ||
    isAdminCareerPage ||
    isOpsPage ||
    isOrgPage ||
    isMeetingPage ||
    isReferralPayoutPage;
  const shouldShowCustomCrispLauncher = !shouldHideCustomCrispLauncher;
  const shouldMountCustomCrisp =
    shouldShowCustomCrispLauncher ||
    isCareerWorkspacePage ||
    isCareerLandingPage ||
    isCompanyLandingPage ||
    isOrgPage;
  const appDescription =
    isCareerLocalePage && careerLocale === "en"
      ? "Harper is an AI Career Agent for every talented professional."
      : "Harper는 모든 인재들을 위한 AI Career Agent입니다.";

  useIsomorphicLayoutEffect(() => {
    if (!isCareerLocalePage) return;
    setCareerLocale(getInitialClientLocalePreference());
  }, [isCareerLocalePage]);

  useEffect(() => {
    if (!GA_ID) return;

    const pageview = (url: string) => {
      // @ts-ignore
      if (typeof window.gtag !== "function") return;
      // @ts-ignore
      window.gtag("event", "page_view", {
        page_location: window.location.href,
        page_path: url,
      });
    };

    // ✅ 첫 진입도 기록
    pageview(window.location.pathname + window.location.search);

    const handleRouteChange = (url: string) => pageview(url);

    router.events.on("routeChangeComplete", handleRouteChange);
    return () => router.events.off("routeChangeComplete", handleRouteChange);
  }, [router.events]);

  useEffect(() => {
    init();
  }, [init]);

  const guardedPage = (
    <AuthPersonaGate requiredPersona={getPageAuthPersona(router.pathname)}>
      <Component {...pageProps} />
    </AuthPersonaGate>
  );
  const page = isCareerPage ? (
    <MotionConfig reducedMotion="user">
      <CareerTranslationRuntime>{guardedPage}</CareerTranslationRuntime>
    </MotionConfig>
  ) : isOrgPage ? (
    <OrgLocaleProvider>{guardedPage}</OrgLocaleProvider>
  ) : (
    guardedPage
  );

  return (
    <MessagesProvider
      locale={isCareerLocalePage ? careerLocale ?? undefined : undefined}
      manageDocumentLanguage={!isOrgPage}
      onLocaleChange={isCareerLocalePage ? setCareerLocale : undefined}
    >
      <ReactQueryProvider>
        <Head>
          <title>Harper — AI Career Agent</title>
          <meta key="description" name="description" content={appDescription} />
          <meta
            key="theme-color"
            name="theme-color"
            content={isCareerPage ? "#F5F6F8" : "#F7F0E8"}
          />
        </Head>
        {GA_ID && (
          <>
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
              strategy="afterInteractive"
            />
            <Script id="ga-init" strategy="afterInteractive">
              {`
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              window.gtag = gtag;
              gtag('js', new Date());
              gtag('config', '${GA_ID}', { send_page_view: false });
            `}
            </Script>
          </>
        )}
        <RouteHistoryProvider>
          <div
            className="notranslate font-sans"
            translate="no"
            data-career-theme={
              currentPath === "/career" || currentPath?.startsWith("/career/")
                ? "sky"
                : undefined
            }
          >
            <Analytics />
            <CareerUtmCapture />
            <AppErrorBoundary resetKey={router.asPath}>
              <CompanyModalRoot />
              <PaperModalRoot />
              <RepoModalRoot />
              {page}
              {shouldMountCustomCrisp && (
                <CustomCrispWidget
                  showLauncher={shouldShowCustomCrispLauncher}
                  showLauncherWhenOpen={isCareerWorkspacePage}
                />
              )}
              <ToastProvider />
            </AppErrorBoundary>
          </div>
        </RouteHistoryProvider>
      </ReactQueryProvider>
    </MessagesProvider>
  );
}
