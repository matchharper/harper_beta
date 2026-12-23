"use client";

import { useRouter } from "next/router";
import { useState } from "react";
import { PlusSign } from "@/components/animate-ui/icons/hugeicons/plus-sign";
import { HarperFace } from "@/components/career/face/HarperFace";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { BareButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCareerConnections, useConnectionAction } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { DotsButton } from "../dots/CareerDotsControls";
import { CareerPanelActions } from "../dots/CareerDotsPanelChrome";
import { DotsIcon } from "../dots/DotsIcon";
import { dotsText } from "../dots/DotsText";
import { DotsEmpty } from "../dots/opportunities/DotsFeed";
import { useRoleWords } from "./ConnectionRoomSettings";
import { CONN_MODAL_BODY, ConnAvatars, ConnCard, ConnEmpty, ConnNote, ConnPage, ConnTag } from "./parts";
import { RoomMark, useRoomNavigation } from "./RoomRail";

/**
 * 방: the rooms this person is in, each as a card (who is in it, their own role, what waits for an answer), and
 * making one. Opening one leaves the person's own places (RoomRail). `missing`: the address named a room they are
 * not in.
 */
export function ConnectionRoomsPage({ missing = false }: { missing?: boolean }) {
  const t = useCareerT();
  const router = useRouter();
  const { data, loading } = useCareerConnections();
  const action = useConnectionAction();
  const navigation = useRoomNavigation();
  const roleWords = useRoleWords();
  // `?new=1`: 방 만들기 in a room's menu.
  const [naming, setNaming] = useState(router.query.new === "1");
  const [name, setName] = useState("");
  if (loading) return null;
  const gone = missing
    ? <ConnEmpty>{t("career.connections.room.gone", "이 방에 들어갈 수 없어요. 초대받은 이메일로 로그인했는지 확인해 주세요.")}</ConnEmpty>
    : null;
  if (!data) return gone;
  const make = () => {
    if (!name.trim() || action.isPending) return;
    action.mutate({ action: "make_room", name }, {
      onSuccess: made => {
        if (typeof made.slug === "string") navigation.open(made.slug);
      },
    });
  };
  const makeButton = (size: "sm" | "md") => (
    <DotsButton size={size} variant="primary" onClick={() => setNaming(true)}>
      <DotsIcon icon={PlusSign} variant="inline" />{t("career.connections.rooms.make", "방 만들기")}
    </DotsButton>
  );
  return (
    <ConnPage className="gap-4">
      {gone}
      {data.rooms.length ? (
        <>
          <CareerPanelActions>{makeButton("sm")}</CareerPanelActions>
          <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 @max-[640px]:grid-cols-1">
            {data.rooms.map(room => (
              <li key={room.slug} className="flex min-w-0">
                <ConnCard className="relative flex min-w-0 flex-1 flex-col gap-4 p-4 !transition-colors !duration-(--career-dots-fast) !ease-dots hover:border-dots-border-heavy">
                  <div className="flex min-w-0 items-center gap-3">
                    <RoomMark name={room.name} />
                    <div className="min-w-0 flex-1">
                      <BareButton
                        type="button"
                        className={dotsText("title", "block max-w-full truncate text-left after:absolute after:inset-0 after:content-['']")}
                        onClick={() => navigation.open(room.slug)}
                      >
                        {room.name}
                      </BareButton>
                      <p className={dotsText("meta")}>
                        {[
                          t("career.connections.rooms.members", "멤버 {count}명", { values: { count: room.members } }),
                          room.requests ? t("career.connections.rooms.requests", "요청 {count}개", { values: { count: room.requests } }) : "",
                        ].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <ConnTag dot={false}>{roleWords(room.role).label}</ConnTag>
                  </div>
                  <div className="flex min-h-6 items-center justify-between gap-3">
                    <ConnAvatars names={room.names} most={5} label={t("career.connections.rooms.members", "멤버 {count}명", { values: { count: room.members } })} />
                    {room.waiting ? (
                      <ConnTag tone="attention">{t("career.connections.rooms.waiting", "답할 차례 {count}명", { values: { count: room.waiting } })}</ConnTag>
                    ) : null}
                  </div>
                </ConnCard>
              </li>
            ))}
          </ul>
        </>
      ) : missing ? <div>{makeButton("md")}</div> : (
        <DotsEmpty
          face={<HarperFace state="idle" size={56} />}
          title={t("career.connections.rooms.empty_title", "아직 방이 없어요")}
          body={t("career.connections.rooms.empty", "방을 만들면 동료를 초대해 요청과 자료, Harper와의 대화를 함께 볼 수 있어요.")}
        >
          {makeButton("md")}
        </DotsEmpty>
      )}
      <TalentCareerModal
        open={naming}
        onClose={() => setNaming(false)}
        title={t("career.connections.rooms.make", "방 만들기")}
        panelClassName="sm:max-w-[440px]"
        bodyClassName={CONN_MODAL_BODY}
        footer={
          <div className="flex w-full justify-end gap-2">
            <DotsButton onClick={() => setNaming(false)}>{t("career.connections.cancel", "취소")}</DotsButton>
            <DotsButton variant="primary" disabled={!name.trim() || action.isPending} onClick={make}>{t("career.connections.rooms.create", "만들기")}</DotsButton>
          </div>
        }
      >
        <form
          onSubmit={event => {
            event.preventDefault();
            make();
          }}
        >
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={dotsText("label")}>{t("career.connections.rooms.name", "방 이름")}</span>
            <Input
              autoFocus
              value={name}
              maxLength={40}
              placeholder={t("career.connections.rooms.name_placeholder", "예: 우리 팀 채용")}
              onChange={event => setName(event.target.value)}
            />
          </label>
          {action.isError ? <ConnNote className="text-critical">{t("career.connections.failed", "처리하지 못했어요. 잠시 뒤 다시 해 주세요.")}</ConnNote> : null}
        </form>
      </TalentCareerModal>
    </ConnPage>
  );
}
