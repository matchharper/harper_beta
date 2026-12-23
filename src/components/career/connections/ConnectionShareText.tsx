"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useShareText } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { ConnNested, ConnNote, ConnText } from "./parts";

/**
 * What the people asked will read, inside a reply that asks "may I send this?". The file itself, not a copy in the
 * reply: Harper used to write the text out again and changed a few words each time, so what the person approved was
 * not what went out (2026-12-22).
 */
export function ConnectionShareText({ request }: { request: string }) {
  const t = useCareerT();
  const { text, loading } = useShareText(request);
  return (
    <ConnNested>
      <li>
        <ConnNote className="mt-0">{t("career.connections.request.show_share", "받는 분이 읽는 글")}</ConnNote>
        {text ? <ConnText>{text}</ConnText>
          : loading ? <Skeleton className="mt-2 h-20 rounded-lg" />
            : <ConnNote>{t("career.chat.inline_ui.unavailable", "이 내용을 표시할 수 없어요.")}</ConnNote>}
      </li>
    </ConnNested>
  );
}
