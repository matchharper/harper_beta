"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  PANEL_BOX_SURFACE,
  type OneScreenLayout,
} from "@/components/jobs/oneScreen/styles";

/**
 * 바깥 상자: "Talk to Harper"·"비슷한 공고 추천받기" 제목 줄과 그 아래 폼.
 * 제목 줄을 누르면 열고 닫힌다. 닫혀도 폼은 남아 있어 적은 내용이 지워지지 않는다.
 */
export default function OneScreenPanelBox({
  id,
  layout,
  title,
  sub,
  open,
  disabled,
  onToggle,
  children,
}: {
  id: string;
  layout: OneScreenLayout;
  title: string;
  /** None for a member's card, or while the account is being checked (oneScreenPanelSub). */
  sub?: string | null;
  open: boolean;
  disabled?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className={cn("rounded-xl", PANEL_BOX_SURFACE[layout])}>
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          disabled={disabled}
          onClick={onToggle}
          className="flex w-full items-start justify-between gap-3 rounded-md p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-1000-a10 disabled:cursor-default"
        >
          <span className="min-w-0">
            {/* 제목: "Talk to Harper" */}
            <span className="block break-keep text-[16px] font-medium leading-6 tracking-[-0.01em] text-neutral-primary">
              {title}
            </span>
            {/* 부제: 가입하면 무엇을 하는지. 회원 카드와 회원 확인 중에는 없다. */}
            {sub ? (
              <span className="mt-0.5 block break-keep text-[13px] leading-5 text-neutral-primary/55">
                {sub}
              </span>
            ) : null}
          </span>
        </button>
      </h2>
      <div id={`${id}-body`} hidden={!open} className="px-4 pb-4">
        {children}
      </div>
    </div>
  );
}
