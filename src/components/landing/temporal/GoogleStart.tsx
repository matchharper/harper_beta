import Link from "next/link";
import type { MouseEventHandler, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useAuthStore } from "@/store/useAuthStore";
import { useC } from "./primitives";
import { tw } from "./tw";

/** 시작 버튼 문구. 한국어·영어를 `c("한글", "English")`로 나란히 적는다. */
function useGoogleStartCopy() {
  const c = useC();
  return {
    start: c("무료로 시작하기", "Start for free"),
    continue: c("Harper 계속하기", "Continue to Harper"),
  };
}

/**
 * 랜딩의 시작 버튼. 기존 시작 경로를 그대로 쓴다.
 * 로그인 전에는 /career/join(이메일 인증번호로 가입, 다녀간 적 있으면 Welcome back)으로,
 * 로그인 뒤에는 온보딩이나 /career로 간다. 클릭 기록(click_start)은 `onStartClick`이 남긴다.
 * 메인 섹션과 마지막 섹션이 함께 쓴다.
 */
export function GoogleStartAction({
  startHref,
  onStartClick,
  note,
  className,
  buttonClassName,
}: {
  startHref: string;
  onStartClick?: MouseEventHandler<HTMLAnchorElement>;
  /** 버튼 아래 한 줄. 없으면 비워 둔다. */
  note?: ReactNode;
  className?: string;
  buttonClassName?: string;
}) {
  const copy = useGoogleStartCopy();
  const user = useAuthStore((state) => state.user);

  return (
    <div className={cn("flex flex-col items-center", className)}>
      <Link
        href={startHref}
        onClick={onStartClick}
        className={cn(tw.cta, buttonClassName)}
      >
        {user ? copy.continue : copy.start}
      </Link>
      {note ? (
        <p className="mt-4 text-[13px] text-(--tl-ink-2)">{note}</p>
      ) : null}
    </div>
  );
}
