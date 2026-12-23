"use client";

import { useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { useConnectionAction } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import type { ScreenOverview } from "@/lib/connections/screens";
import { ConnButton, ConnNote } from "./parts";

type Matching = Extract<ScreenOverview, { on: true }>["matching"];

/**
 * In settings: MATCHING.md, what Harper reads about this person when someone else looks for a person like them. It is
 * the one text of theirs that other people's requests are weighed by, so they can see it and change it themselves.
 */
export function ConnectionMatching({ matching }: { matching: Matching }) {
  const t = useCareerT();
  const action = useConnectionAction();
  // The draft keeps the revision it was begun from: what Harper wrote meanwhile is not written over unseen.
  const [draft, setDraft] = useState<Matching | null>(null);
  const changed = draft !== null && draft.text !== matching.text;
  const save = () => {
    if (!draft || action.isPending) return;
    action.mutate({ action: "write_matching", text: draft.text, revision: draft.revision }, { onSuccess: () => setDraft(null) });
  };
  return (
    <div className="min-w-0 rounded-[20px] bg-white px-4 py-3.5">
      <ConnNote className="mt-0">
        {t("career.connections.matching.note", "다른 분이 사람을 찾을 때 Harper가 이 글과 프로필을 보고 전해 드릴지 정해요. 고치면 다음 부탁부터 반영돼요.")}
      </ConnNote>
      <Textarea
        unstyled
        autoResize
        rows={3}
        className="mt-3 w-full resize-none bg-transparent text-[16px] leading-6 text-dots-ink outline-none placeholder:text-dots-secondary"
        aria-label={t("career.connections.matching.title", "다른 분의 부탁")}
        placeholder={t("career.connections.matching.placeholder", "아직 적힌 내용이 없어요. 예: 주말에 한두 시간 하는 유료 자문은 좋아요. 창업 준비하는 분과 이야기하는 것도 좋아요.")}
        value={draft?.text ?? matching.text}
        onChange={event => setDraft({ text: event.target.value, revision: draft?.revision ?? matching.revision })}
      />
      {action.isError ? (
        <ConnNote className="text-critical">
          {t("career.connections.matching.failed", "저장하지 못했어요. 그사이 Harper가 이 글을 고쳤을 수 있어요. 취소하면 지금 내용이 보여요.")}
        </ConnNote>
      ) : null}
      {changed ? (
        <div className="mt-3 flex gap-2">
          <ConnButton tone="primary" pending={action.isPending} onClick={save}>{t("career.connections.matching.save", "저장")}</ConnButton>
          <ConnButton tone="quiet" onClick={() => { setDraft(null); action.reset(); }}>{t("career.connections.cancel", "취소")}</ConnButton>
        </div>
      ) : null}
    </div>
  );
}
