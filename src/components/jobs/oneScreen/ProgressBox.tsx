"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PROGRESS_BOX_SURFACE,
  type OneScreenLayout,
} from "@/components/jobs/oneScreen/styles";

/**
 * 상자 맨 위 "소개까지 3개 중 2개 완료" 박스: 진행 막대와 단계마다 한 줄.
 * 끝난 단계에는 파란(bg-action) 원 체크가 붙는다.
 */
export default function OneScreenProgressBox({
  id,
  layout,
  title,
  rows,
}: {
  id: string;
  layout: OneScreenLayout;
  title: (done: number) => string;
  rows: ReadonlyArray<{ label: string; done: boolean }>;
}) {
  const done = rows.filter((row) => row.done).length;
  const percent = rows.length ? Math.round((done / rows.length) * 100) : 0;
  return (
    <div
      className={cn(
        "rounded-md border border-beige900/10 p-4",
        PROGRESS_BOX_SURFACE[layout]
      )}
    >
      {/* "소개까지 3개 중 2개 완료"와 오른쪽 "67%" */}
      <div className="flex items-center justify-between gap-3">
        <p id={id} className="text-[14px] font-medium leading-5 text-neutral-primary">
          {title(done)}
        </p>
        <span className="text-[14px] tabular-nums text-neutral-primary/50" aria-hidden="true">
          {percent}%
        </span>
      </div>
      {/* 진행 막대 */}
      <div
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={rows.length}
        aria-valuenow={done}
        className="mt-3 h-1 overflow-hidden rounded-full bg-beige900/10"
      >
        <div
          className="h-full rounded-full bg-neutral-primary transition-[width] duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
      {/* 단계 목록: 계정 (이메일), 이름, 이력서 또는 LinkedIn */}
      <ul className="mt-3 space-y-2">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center gap-2 text-[14px] leading-5">
            <span
              aria-hidden="true"
              className={cn(
                "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                row.done
                  ? "border-action bg-action text-white"
                  : "border-beige900/15"
              )}
            >
              {row.done ? <Check className="h-2.5 w-2.5" strokeWidth={3.5} /> : null}
            </span>
            <span className={row.done ? "text-neutral-primary" : "text-neutral-primary/45"}>
              {row.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
