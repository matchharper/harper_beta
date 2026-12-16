"use client";

import { useEffect, useState } from "react";
import { HarperFace } from "@/components/network/HarperFace";
import { pub, publicButton } from "@/components/landing/public/ui";

type Look = { state: "open" | "over" | "cancelled" | "missing" | "failed"; minutes?: number; plannedAt?: string | null; korean: boolean };

const KO = {
  title: "Harper와 통화", minutes: (n: number) => `약 ${n}분`,
  enter: "통화 들어가기", entering: "Harper를 부르는 중",
  over: "끝난 통화예요", overHint: "더 하실 말씀은 받으신 메일에 답장해 주세요.", cancelled: "취소된 통화예요", missing: "통화를 찾을 수 없어요", missingHint: "링크가 잘렸을 수 있어요. 메일에서 다시 눌러 주세요.",
  failed: "Harper가 들어오지 못했어요", failedHint: "잠시 뒤 다시 눌러 주시거나, 받으신 메일에 답장해 주세요.", retry: "다시 들어가기",
};
const EN: typeof KO = {
  title: "Talk with Harper", minutes: (n) => `About ${n} min`,
  enter: "Join the call", entering: "Calling Harper",
  over: "This call is over", overHint: "If there is more to say, just reply to the mail.", cancelled: "This call was cancelled", missing: "This call can't be found", missingHint: "The link may be cut off. Try it again from the mail.",
  failed: "Harper couldn't join", failedHint: "Try again in a moment, or reply to the mail.", retry: "Try again",
};

export default function JoinCall({ callKey }: { callKey: string }) {
  const [look, setLook] = useState<Look | null>(null);
  const [entering, setEntering] = useState(false);

  const ask = async (action: "look" | "enter") => {
    const response = await fetch("/api/headhunter/call", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: callKey, action }) });
    return { status: response.status, body: await response.json() };
  };

  useEffect(() => {
    const korean = navigator.language.toLowerCase().startsWith("ko");
    ask("look").then(
      ({ status, body }) => setLook(status === 200 ? body : { state: status === 404 ? "missing" : "failed", korean }),
      () => setLook({ state: "failed", korean }),
    );
    // 링크가 바뀌면 화면도 새로 그려진다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Meet에서 뒤로 돌아오면 다시 누를 수 있어야 한다.
    const back = (e: PageTransitionEvent) => e.persisted && setEntering(false);
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  if (!look) return <main className={pub.site} />;
  const t = look.korean ? KO : EN;
  const enter = async () => {
    setEntering(true);
    const { status, body } = await ask("enter").catch(() => ({ status: 0, body: {} as any }));
    if (status === 200 && body.meetUrl) return window.location.assign(body.meetUrl);
    setEntering(false);
    setLook({ ...look, state: status === 200 ? body.state : "failed" });
  };
  const planned = look.plannedAt && new Date(look.plannedAt) > new Date() ? new Date(look.plannedAt).toLocaleString(look.korean ? "ko-KR" : "en", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
  const open = look.state === "open";
  const note = open ? [planned, t.minutes(look.minutes!)].filter(Boolean).join(" · ") : look.state === "missing" ? t.missingHint : look.state === "failed" ? t.failedHint : look.state === "over" ? t.overHint : "";

  return (
    <main className={`${pub.site} flex min-h-dvh items-center justify-center px-6 py-16 text-center`} lang={look.korean ? "ko" : "en"}>
      <div className="flex w-full max-w-[400px] flex-col items-center">
        <span className="relative">
          {entering ? <span aria-hidden="true" className="absolute inset-0 rounded-full bg-[#fbeee4] motion-safe:animate-ping" /> : null}
          <HarperFace size={88} className="relative" />
        </span>
        <h1 className={`mt-8 ${pub.display}`}>{open ? t.title : t[look.state as "over" | "cancelled" | "missing" | "failed"]}</h1>
        {note ? <p className={`mt-3 ${open ? pub.lede : pub.small}`} role={open ? undefined : "status"}>{note}</p> : null}
        {open || look.state === "failed" ? (
          <button type="button" disabled={entering} onClick={() => void enter()} className={publicButton({ size: "lg", className: "mt-10 min-w-[200px]" })}>
            {entering ? t.entering : open ? t.enter : t.retry}
          </button>
        ) : null}
      </div>
    </main>
  );
}
