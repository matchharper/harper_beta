import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cx, opsTheme } from "@/components/ops/theme";
import { formatKst } from "../api";

/** /ops GTM · Part-time 테스트 탭의 공용 부품. 글자는 꼭 필요한 것만 둔다. */

export const NETWORK_KEY = "gtm-network";

export const errorText = (error: unknown) => (error instanceof Error ? error.message : error ? "요청을 처리하지 못했어요." : null);

/** 시각이 있을 때만 보인다(빈 칸은 빈 칸으로 둔다). */
export const when = (value: string | null | undefined) => (value ? formatKst(value) : "");

export function Toggle<T extends string>({ label, options, value, onChange }: {
  label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (value: T) => void;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={cx("h-8 rounded-md px-3 text-[13px]", value === key ? "bg-surface-inverse text-neutral-00" : "bg-bg-weak text-neutral-primary hover:bg-neutral-1000-a10")}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** 왼쪽은 목록 그대로, 오른쪽에 상세. 상세가 닫히면 목록이 전체 너비를 쓴다. */
export function Split({ list, detail }: { list: ReactNode; detail: ReactNode | null }) {
  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">{list}</div>
      {detail ? <aside className="sticky top-4 flex max-h-[calc(100vh-2rem)] w-[520px] shrink-0 flex-col">{detail}</aside> : null}
    </div>
  );
}

/** 상세의 틀: 위 칸(요약)은 그대로 있고 아래 칸만 스크롤된다. */
export function DetailFrame({ title, sub, badge, onClose, summary, children }: {
  title: ReactNode; sub?: ReactNode; badge?: ReactNode; onClose: () => void; summary?: ReactNode; children: ReactNode;
}) {
  return (
    <div className={cx(opsTheme.panel, "flex min-h-0 flex-1 flex-col shadow-sm")}>
      <div className="border-b border-neutral-1000-a10 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-[15px] font-semibold tracking-[-0.02em]">{title}{badge}</p>
            {sub ? <p className="mt-0.5 break-all text-[12px]">{sub}</p> : null}
          </div>
          <button type="button" aria-label="닫기" onClick={onClose} className="rounded p-1 text-neutral-muted hover:bg-bg-weak hover:text-neutral-primary">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {summary}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </div>
  );
}

export const tableHead = "text-left text-[12px] text-neutral-muted";
export const tableBody = "divide-y divide-neutral-1000-a05";
export const rowClass = (selected: boolean) => cx("cursor-pointer align-top", selected ? "bg-bg-weak" : "hover:bg-bg-weak/70");
export const timeCell = "whitespace-nowrap px-2 py-2 text-[12px] tabular-nums";
