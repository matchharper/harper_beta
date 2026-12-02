"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { FIELD_LABEL_TEXT } from "@/components/jobs/oneScreen/styles";

/** 필드 이름(계정, 이름 …). htmlFor가 없으면 그룹 제목으로 쓰는 <p>다. */
export function OneScreenFieldLabel({
  htmlFor,
  id,
  children,
  className,
}: {
  htmlFor?: string;
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  const labelClassName = cn("mb-2 block", FIELD_LABEL_TEXT, className);
  return htmlFor ? (
    <label htmlFor={htmlFor} id={id} className={labelClassName}>
      {children}
    </label>
  ) : (
    <p id={id} className={labelClassName}>
      {children}
    </p>
  );
}

/** 필드 아래 빨간 오류 줄. 스크린리더가 나타날 때 읽도록 늘 렌더링한다. */
export function OneScreenFieldError({
  id,
  message,
  className,
}: {
  id: string;
  message?: string | null;
  className?: string;
}) {
  return (
    <p
      id={id}
      aria-live="polite"
      className={cn(
        "text-[12px] leading-5 text-critical",
        message ? "mt-1.5" : "",
        className
      )}
    >
      {message || ""}
    </p>
  );
}

/** "또는" 구분선: 같은 일을 하는 두 방법, 또는 두 상자 사이. */
export function OneScreenOrDivider({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 text-[12px] text-neutral-primary/45",
        className
      )}
      aria-hidden="true"
    >
      <span className="h-px flex-1 bg-beige900/10" />
      {label}
      <span className="h-px flex-1 bg-beige900/10" />
    </div>
  );
}
