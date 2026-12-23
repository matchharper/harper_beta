"use client";

import { useRouter } from "next/router";
import { HarperFace } from "@/components/career/face/HarperFace";
import { useCareerConnections } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import type { ScreenRequest } from "@/lib/connections/screens";
import { DotsEmpty } from "../dots/opportunities/DotsFeed";
import { ConnectionRequestDetail } from "./ConnectionRequestDetail";
import { ConnectionRequestList } from "./ConnectionRequests";
import { ConnPage } from "./parts";
import { requestName } from "./requestStatus";

/** The request an address names among these; null when it names none of them. */
export const requestNamed = (requests: readonly ScreenRequest[], name: string) => requests.find(request => requestName(request.path) === name.normalize("NFC")) ?? null;

/** No request yet: Harper's face and how one comes to be. A request is made in conversation, so there is no button. */
export function RequestsEmpty({ room = false }: { room?: boolean }) {
  const t = useCareerT();
  return (
    <DotsEmpty
      face={<HarperFace state="idle" size={56} />}
      title={t("career.connections.requests.empty_title", "아직 요청이 없어요")}
      body={room
        ? t("career.connections.requests.empty_room", "이 방의 대화에서 필요한 사람을 말하면 요청이 여기 생겨요.")
        : t("career.connections.requests.empty_own", "Harper와의 대화에서 필요한 사람을 말하면 요청이 여기 생겨요.")}
    />
  );
}

/**
 * 요청: the people this person asked Harper to find. The list says what waits for them; one request opens on its
 * own page (`item`: /career/requests/<request>). A room's requests are in the room.
 */
export function ConnectionRequestsPage({ item }: { item: string | null }) {
  const t = useCareerT();
  const router = useRouter();
  const { data, loading } = useCareerConnections();
  if (loading || !data) return null;
  const toList = () => void router.push("/career/requests", undefined, { shallow: true, scroll: false });
  const open = item ? requestNamed(data.requests, item) : null;
  return (
    <ConnPage>
      {open
        ? <ConnectionRequestDetail request={open} listLabel={t("career.connections.requests.title", "요청")} onBack={toList} />
        : <ConnectionRequestList requests={data.requests} empty={<RequestsEmpty />} />}
    </ConnPage>
  );
}
