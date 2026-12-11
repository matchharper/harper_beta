import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { cx } from "@/components/ops/theme";
import type { ThreadRow } from "@/lib/network/outreach/ops.server";
import { gtmCall } from "../api";
import { Badge, ErrorNotice } from "../ui";
import { ThreadDetail } from "./ThreadDetail";
import { NETWORK_KEY, Split, errorText, rowClass, tableBody, tableHead, timeCell, when } from "./shared";

const STAMPS = [
  ["firstSentAt", "보냄"], ["openedAt", "열람"], ["visitedAt", "링크"], ["ctaAt", "CTA"], ["submittedAt", "제출"], ["repliedAt", "답장"],
] as const;

/** 보낸 연락: 대화마다 어디까지 갔는지. 줄을 누르면 오른쪽에 상세가 열린다. */
export function SentPane({ writes, selected, onSelect }: { writes: boolean; selected: string | null; onSelect: (id: string | null) => void }) {
  // 팀 차례: Harper가 팀에게 넘긴 일이 있는 대화. 오래 기다린 것부터 보인다.
  const [teamTurn, setTeamTurn] = useState(false);
  const list = useQuery({
    queryKey: [NETWORK_KEY, "threads", teamTurn],
    queryFn: () => gtmCall<{ threads: ThreadRow[]; total: number; teamTurnCount: number }>("network.threads", { limit: 200, teamTurn }),
    refetchInterval: 60_000,
  });
  const threads = list.data?.threads ?? [];
  return (
    <Split
      list={(
        <div className="overflow-x-auto">
          <ErrorNotice message={errorText(list.error)} />
          <label className="mb-2 flex items-center gap-1.5 text-[13px]">
            <input type="checkbox" checked={teamTurn} onChange={(event) => setTeamTurn(event.target.checked)} />
            팀 차례 <span className="tabular-nums">{list.data?.teamTurnCount ?? ""}</span>
          </label>
          <table className={cx("w-full text-sm", selected ? "min-w-[620px]" : "min-w-[860px]")}>
            <thead className={tableHead}>
              <tr>
                <th className="py-1.5 pr-3 font-normal">상대 <span className="tabular-nums">{list.data?.total ?? ""}</span></th>
                {STAMPS.map(([key, label]) => (
                  <th key={key} className="px-2 py-1.5 font-normal">{label} <span className="tabular-nums">{threads.length ? threads.filter((thread) => thread[key]).length : ""}</span></th>
                ))}
              </tr>
            </thead>
            <tbody className={tableBody}>
              {threads.map((thread) => (
                <tr key={thread.id} onClick={() => onSelect(selected === thread.id ? null : thread.id)} className={rowClass(selected === thread.id)}>
                  <td className="min-w-0 py-2 pr-3">
                    <p className="flex flex-wrap items-center gap-1.5 font-medium">
                      {thread.company || thread.name || thread.email}
                      {thread.teamNext ? <Badge tone="strong">팀 차례</Badge> : null}
                      {thread.origin === "request" ? <Badge>직접 요청</Badge> : null}
                      {thread.status === "stopped" ? <Badge tone="critical">수신거부</Badge> : null}
                      {thread.status === "bounced" ? <Badge tone="critical">반송</Badge> : null}
                    </p>
                    {thread.company || thread.name ? <p className="break-all text-[12px]">{thread.email}</p> : null}
                    {thread.teamNext ? (
                      <p className="mt-0.5 text-[12px] font-medium">
                        {thread.teamNext} <span className="font-normal tabular-nums text-neutral-muted">{when(thread.teamNextAt)}부터</span>
                      </p>
                    ) : null}
                  </td>
                  {STAMPS.map(([key]) => <td key={key} className={timeCell}>{when(thread[key])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      detail={selected ? <ThreadDetail key={selected} id={selected} writes={writes} onClose={() => onSelect(null)} /> : null}
    />
  );
}
