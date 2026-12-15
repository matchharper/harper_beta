import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { tw } from "@/components/landing/temporal/tw";
import { HarperFace } from "@/components/network/HarperFace";

type State = { kind: "ready" } | { kind: "sending" } | { kind: "done"; email: string } | { kind: "error"; message: string };

const ERRORS: Record<string, string> = {
  expired: "링크가 만료됐어요. 요청을 다시 보내 주세요.",
  invalid: "링크가 올바르지 않아요. 메일에 있는 링크를 그대로 열어 주세요.",
};

/**
 * 확인 메일의 링크. 여는 것만으로는 요청을 보내지 않고 버튼을 눌러야 한다: 메일을 훑는 보안 프로그램이 링크를 먼저
 * 열어 보기 때문이다.
 */
export default function HireConfirmPage() {
  const router = useRouter();
  const token = typeof router.query.t === "string" ? router.query.t : "";
  const [state, setState] = useState<State>({ kind: "ready" });

  const confirm = async () => {
    setState({ kind: "sending" });
    try {
      const response = await fetch("/api/headhunter/intake/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; email?: string; error?: string } | null;
      if (!response.ok || !result?.ok) {
        setState({ kind: "error", message: ERRORS[result?.error ?? ""] ?? "처리하지 못했어요. 잠시 뒤 다시 눌러 주세요." });
        return;
      }
      setState({ kind: "done", email: result.email ?? "" });
    } catch {
      setState({ kind: "error", message: "처리하지 못했어요. 잠시 뒤 다시 눌러 주세요." });
    }
  };

  return (
    <>
      <Head>
        <title>Harper · 요청 확인</title>
        <meta name="robots" content="noindex" />
        <link rel="icon" href="/images/logo.ico" />
      </Head>
      <main className={cn("career-landing-preview", tw.page, "flex min-h-dvh items-center justify-center bg-[#f3f5f7] px-4")}>
        <div className="flex w-full max-w-[440px] flex-col items-center rounded-[24px] bg-white px-6 py-10 text-center shadow-[0_0_0_0.5px_rgb(0_0_0/0.08),0_32px_80px_-24px_rgb(20_30_45/0.35)]">
          <HarperFace size={60} live />
          {state.kind === "done" ? (
            <>
              <h1 className="mt-4 text-[20px] font-semibold tracking-[-0.025em]">요청을 받았어요</h1>
              <p className="mt-2 text-[15px] leading-[1.65] text-pub-ink-2">Harper가 요청을 읽고 {state.email}로 답장드릴게요.</p>
            </>
          ) : (
            <>
              <h1 className="mt-4 text-[20px] font-semibold tracking-[-0.025em]">요청을 보낼까요?</h1>
              {state.kind === "error" ? (
                <p role="alert" className="mt-2 text-[14px] leading-[1.6] text-[#b42318]">
                  {state.message}{" "}
                  {state.message === ERRORS.expired ? (
                    <Link href="/hire" className="underline underline-offset-4">
                      다시 요청하기
                    </Link>
                  ) : null}
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={!token || state.kind === "sending"}
                className={cn(tw.cta, "mt-6 h-10 px-5 text-[15px] disabled:cursor-default disabled:bg-pub-ink/15")}
              >
                {state.kind === "sending" ? <Loader2 className="size-4 animate-spin" strokeWidth={2} /> : null}
                요청 보내기
              </button>
            </>
          )}
        </div>
      </main>
    </>
  );
}
