"use client";

import Image from "next/image";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { HashtagIcon, SquareLock02Icon } from "@hugeicons/core-free-icons";
import { hugeicon } from "@/components/animate-ui/icons/hugeicons/hugeicon";
import { MoreHorizontal } from "@/components/animate-ui/icons/hugeicons/more-horizontal";
import { PlusSign } from "@/components/animate-ui/icons/hugeicons/plus-sign";
import { Refresh } from "@/components/animate-ui/icons/hugeicons/refresh";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { ActionDropdown, ActionDropdownItem } from "@/components/ui/action-dropdown";
import { Input } from "@/components/ui/input";
import { useCareerRoomSlack } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { ScreenRoomDetail } from "@/lib/connections/screens";
import { cn } from "@/lib/utils";
import { getRoomHref } from "../CareerWorkspaceNav";
import { DotsButton, DotsSearchField } from "../dots/CareerDotsControls";
import { DotsIcon, DotsIconButton } from "../dots/DotsIcon";
import { dotsText } from "../dots/DotsText";
import { ConnConfirm } from "./ConnConfirm";
import { CONN_MODAL_BODY_LAST, ConnBlock, ConnCard, ConnNote, ConnTag } from "./parts";

const Hash = hugeicon(HashtagIcon);
const Lock = hugeicon(SquareLock02Icon);

/**
 * A room's Slack, as a company workspace's is laid out (org/workspace/pages/OrgSettingsPage.tsx): the workspace it is
 * linked to, the channels Harper is in, adding one from a list, and taking it apart. In a linked channel @Harper is
 * the room's Harper, and news of the room's requests is posted there. An owner or an admin changes it.
 */

const ChannelName = ({ name, isPrivate }: { name: string; isPrivate: boolean }) => (
  <span className="flex min-w-0 items-center gap-1.5">
    <DotsIcon icon={isPrivate ? Lock : Hash} variant="inline" tone="muted" />
    <span className={dotsText("item", "truncate")}>{name}</span>
  </span>
);

function AddChannel({ slug, onClose }: { slug: string; onClose: () => void }) {
  const t = useCareerT();
  const { status, pickable, picking, pickFailed, refreshPickable, change } = useCareerRoomSlack(slug, true);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const wanted = query.trim().toLowerCase();
  const shown = (pickable ?? []).filter(channel => (channel.channelName ?? channel.channelId).toLowerCase().includes(wanted));
  const pending = change.isPending ? change.variables : null;
  return (
    <TalentCareerModal
      open
      onClose={onClose}
      title={t("career.connections.slack.add_title", "어느 채널에서 함께할까요?")}
      panelClassName="sm:max-w-[500px]"
      bodyClassName={CONN_MODAL_BODY_LAST}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <DotsSearchField compact value={query} onChange={setQuery} placeholder={t("career.connections.slack.search", "채널 검색")} label={t("career.connections.slack.search", "채널 검색")} clearLabel={t("career.connections.slack.search_clear", "검색어 지우기")} />
          </div>
          <DotsIconButton icon={Refresh} label={t("career.connections.slack.refresh", "채널 목록 새로고침")} disabled={picking} onClick={refreshPickable} />
        </div>
        <ul className="m-0 max-h-72 list-none divide-y divide-dots-border overflow-y-auto rounded-dots-item border border-dots-border p-0">
          {shown.map(channel => (
            <li key={channel.channelId} className="flex min-w-0 items-center justify-between gap-3 px-3.5 py-2.5">
              <ChannelName name={channel.channelName ?? channel.channelId} isPrivate={channel.isPrivate} />
              <DotsButton
                size="sm"
                disabled={change.isPending}
                onClick={() => change.mutate({ action: "add_channel", channelId: channel.channelId }, { onSuccess: onClose })}
              >
                {pending?.action === "add_channel" && pending.channelId === channel.channelId
                  ? t("career.connections.slack.inviting", "초대하는 중")
                  : t("career.connections.slack.invite", "Harper 초대")}
              </DotsButton>
            </li>
          ))}
          {!shown.length ? (
            <li className={dotsText("description", "px-3.5 py-6 text-center")}>
              {pickFailed && !picking ? t("career.connections.slack.list_failed", "채널 목록을 불러오지 못했어요. Slack을 다시 연결해 주세요.")
                : pickable === null ? t("career.connections.slack.loading", "채널을 불러오고 있어요") : t("career.connections.slack.none", "초대할 수 있는 채널이 없어요.")}
            </li>
          ) : null}
        </ul>
        {status?.canCreateChannels ? creating === null ? (
          <div>
            <DotsButton size="sm" variant="ghost" className="-ml-1" onClick={() => setCreating("")}>
              <DotsIcon icon={PlusSign} variant="inline" />{t("career.connections.slack.create", "새 채널 만들기")}
            </DotsButton>
          </div>
        ) : (
          <form
            className="flex items-center gap-2"
            onSubmit={event => {
              event.preventDefault();
              if (creating.trim()) change.mutate({ action: "create_channel", name: creating.trim() }, { onSuccess: onClose });
            }}
          >
            <Input autoFocus value={creating} maxLength={80} placeholder={t("career.connections.slack.create_placeholder", "채널 이름")} aria-label={t("career.connections.slack.create_placeholder", "채널 이름")} onChange={event => setCreating(event.target.value)} />
            <DotsButton type="submit" variant="primary" disabled={!creating.trim() || change.isPending}>{t("career.connections.rooms.create", "만들기")}</DotsButton>
          </form>
        ) : null}
        {change.isError ? <ConnNote className="mt-0 text-critical">{t("career.connections.slack.add_failed", "채널을 연결하지 못했어요. 다른 곳에 이미 연결된 채널일 수 있어요.")}</ConnNote> : null}
        <p className={cn(dotsText("description"), "rounded-dots-item bg-dots-wash px-3.5 py-3 break-keep")}>
          {t("career.connections.slack.private_note", "비공개 채널은 Slack에서 그 채널에 /invite @Harper 를 입력한 뒤 새로고침하면 보여요.")}
        </p>
      </div>
    </TalentCareerModal>
  );
}

export function ConnectionRoomSlack({ room }: { room: ScreenRoomDetail }) {
  const t = useCareerT();
  const { locale } = useMessages();
  const { status, loading, connect, change } = useCareerRoomSlack(room.slug);
  const router = useRouter();
  // Slack's install page comes back here with how it ended (?slack=connected | cancelled | error).
  const [returned, setReturned] = useState(() => (typeof router.query.slack === "string" ? router.query.slack : null));
  const cleared = useRef(false);
  useEffect(() => {
    if (!returned || cleared.current) return;
    cleared.current = true;
    void router.replace(getRoomHref(room.slug, "settings"), undefined, { shallow: true, scroll: false });
  }, [returned, room.slug, router]);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState<{ kind: "disconnect" } | { kind: "remove"; channelId: string; name: string } | null>(null);
  const writer = room.role !== "viewer";
  const day = (at: string) => new Intl.DateTimeFormat(locale === "en" ? "en" : "ko", locale === "en" ? { year: "numeric", month: "short", day: "numeric" } : { year: "numeric", month: "numeric", day: "numeric" }).format(new Date(at));
  const channels = status?.channels ?? [];
  // Just connected and no channel yet: the next thing to do is to choose one.
  const choosing = adding || (returned === "connected" && writer && Boolean(status?.connected) && !channels.length);
  return (
    <ConnBlock title={t("career.connections.room.integrations", "연동")}>
      <ConnCard className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
          <span className="grid size-10 flex-none place-items-center self-start rounded-xl border border-dots-border bg-white">
            <Image src="/images/logos/slack.svg" alt="" width={20} height={20} className="size-5" />
          </span>
          <div className="min-w-0 flex-1 basis-56">
            <p className={dotsText("item", "flex flex-wrap items-center gap-2")}>
              Slack
              {status?.connected ? <ConnTag tone="positive">{status.teamName ?? t("career.connections.slack.connected", "연결됨")}</ConnTag> : null}
            </p>
            <p className={dotsText("description", "break-keep")}>
              {t("career.connections.slack.about", "채널에서 @Harper를 부르면 이 방의 Harper가 답하고, 요청 소식도 채널에 올라와요.")}
            </p>
          </div>
          {loading || !status ? null : status.connected ? (
            writer ? (
              <ActionDropdown align="end" trigger={<DotsIconButton icon={MoreHorizontal} label={t("career.connections.slack.manage", "Slack 연결 관리")} size="sm" tooltip={false} />}>
                <ActionDropdownItem tone="danger" onSelect={() => setConfirming({ kind: "disconnect" })}>{t("career.connections.slack.disconnect", "연결 끊기")}</ActionDropdownItem>
              </ActionDropdown>
            ) : null
          ) : !status.available ? (
            <ConnTag dot={false}>{t("career.connections.slack.unavailable", "이 서버에서는 쓸 수 없어요")}</ConnTag>
          ) : writer ? (
            <DotsButton
              variant="primary"
              disabled={connect.isPending}
              onClick={() => {
                setReturned(null);
                connect.mutate(getRoomHref(room.slug, "settings"));
              }}
            >
              {t("career.connections.slack.connect", "Slack 연결")}
            </DotsButton>
          ) : (
            <ConnTag dot={false}>{t("career.connections.slack.not_connected", "연결 안 됨")}</ConnTag>
          )}
        </div>
        {connect.isError || returned === "error" ? <ConnNote className="mt-0 px-4 pb-4 text-critical">{connect.isError
          ? t("career.connections.slack.connect_failed", "Slack으로 넘어가지 못했어요. 잠시 뒤 다시 해 주세요.")
          : t("career.connections.slack.return_failed", "Slack 연결을 마치지 못했어요. 다시 연결해 주세요.")}</ConnNote> : null}
        {status?.connected ? (
          <div className="border-t border-dots-border">
            <div className="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
              <h3 className={dotsText("overline")}>
                {t("career.connections.slack.channels", "연결된 채널")}
                <span className="ml-1.5 font-dots-body text-dots-tertiary tabular-nums">{channels.length}</span>
              </h3>
              {writer ? (
                <DotsButton size="sm" onClick={() => setAdding(true)}>
                  <DotsIcon icon={PlusSign} variant="inline" />{t("career.connections.slack.add", "채널 추가")}
                </DotsButton>
              ) : null}
            </div>
            {channels.length ? (
              <ul className="m-0 list-none divide-y divide-dots-border border-t border-dots-border p-0">
                {channels.map(channel => {
                  const name = channel.channelName ?? channel.channelId;
                  return (
                    <li key={channel.channelId} className="flex min-w-0 items-center gap-3 px-4 py-2.5">
                      <div className="min-w-0 flex-1"><ChannelName name={name} isPrivate={channel.isPrivate} /></div>
                      <ConnTag tone="positive" className="@max-[440px]:hidden">{t("career.connections.slack.active", "@Harper 활성")}</ConnTag>
                      <span className={cn(dotsText("meta"), "whitespace-nowrap @max-[560px]:hidden")}>{day(channel.connectedAt)}</span>
                      {writer ? (
                        <ActionDropdown align="end" trigger={<DotsIconButton icon={MoreHorizontal} label={t("career.connections.slack.channel_menu", "{name} 관리", { values: { name } })} size="sm" tooltip={false} />}>
                          <ActionDropdownItem tone="danger" onSelect={() => setConfirming({ kind: "remove", channelId: channel.channelId, name })}>
                            {t("career.connections.slack.remove", "채널 제거")}
                          </ActionDropdownItem>
                        </ActionDropdown>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={dotsText("description", "border-t border-dots-border px-4 py-5")}>{t("career.connections.slack.no_channels", "아직 연결된 채널이 없어요.")}</p>
            )}
          </div>
        ) : null}
      </ConnCard>
      {change.isError && !choosing ? <ConnNote className="text-critical">{t("career.connections.failed", "처리하지 못했어요. 잠시 뒤 다시 해 주세요.")}</ConnNote> : null}

      {choosing ? (
        <AddChannel
          slug={room.slug}
          onClose={() => {
            setAdding(false);
            setReturned(null);
          }}
        />
      ) : null}
      <ConnConfirm
        open={confirming !== null}
        title={confirming?.kind === "remove"
          ? t("career.connections.slack.remove_title", "#{name} 채널을 제거할까요?", { values: { name: confirming.name } })
          : t("career.connections.slack.disconnect_title", "Slack 연결을 끊을까요?")}
        body={confirming?.kind === "remove"
          ? t("career.connections.slack.remove_body", "이 채널에서 Harper가 더 답하지 않고, 요청 소식도 올라오지 않아요.")
          : t("career.connections.slack.disconnect_body", "연결된 채널 {count}개에서 Harper가 더 답하지 않아요.", { values: { count: channels.length } })}
        confirm={confirming?.kind === "remove" ? t("career.connections.slack.remove", "채널 제거") : t("career.connections.slack.disconnect", "연결 끊기")}
        pending={change.isPending}
        onConfirm={() => {
          if (!confirming) return;
          change.mutate(confirming.kind === "remove" ? { action: "remove_channel", channelId: confirming.channelId } : { action: "disconnect" }, { onSettled: () => setConfirming(null) });
        }}
        onClose={() => setConfirming(null)}
      />
    </ConnBlock>
  );
}
