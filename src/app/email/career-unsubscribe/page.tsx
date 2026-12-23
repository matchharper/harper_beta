import type { Metadata } from "next";
import { headers } from "next/headers";
import { careerUnsubscribeLocale } from "@/lib/career/careerEmailSubscription.server";
import UnsubscribeForm from "./UnsubscribeForm";

export const metadata: Metadata = {
  title: "Harper",
  robots: { index: false, follow: false },
};

function firstParam(value: string | string[] | undefined) {
  return ((Array.isArray(value) ? value[0] : value) ?? "").slice(0, 64);
}

/**
 * Where the unsubscribe link in a career agent email lands, through /api/email/career-unsubscribe.
 * Opening it only shows a confirmation, so mail scanners that follow links do not unsubscribe anyone.
 * It speaks the language the person set; without one (or with a link that is not valid) the browser's language when it
 * is Korean, otherwise English.
 */
export default async function CareerUnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const token = firstParam(params.t);
  const userId = firstParam(params.u);
  const locale =
    (await careerUnsubscribeLocale({ token, userId }).catch(() => null)) ??
    ((await headers()).get("accept-language")?.trim().toLowerCase().startsWith("ko") ? "ko" : "en");
  return (
    <main className="mx-auto w-full max-w-[400px] px-6 pt-[18vh]">
      <UnsubscribeForm token={token} userId={userId} locale={locale} />
    </main>
  );
}
