"use client";

import { useState, type ReactNode } from "react";
import { UserAdd01Icon } from "@hugeicons/core-free-icons";
import { ArrowDown01 } from "@/components/animate-ui/icons/hugeicons/arrow-down-01";
import { hugeicon } from "@/components/animate-ui/icons/hugeicons/hugeicon";
import { Copy01 } from "@/components/animate-ui/icons/hugeicons/copy-01";
import { Logout01 } from "@/components/animate-ui/icons/hugeicons/logout-01";
import { Mail01 } from "@/components/animate-ui/icons/hugeicons/mail-01";
import { MoreHorizontal } from "@/components/animate-ui/icons/hugeicons/more-horizontal";
import TalentCareerModal from "@/components/common/TalentCareerModal";
import { ActionDropdown, ActionDropdownItem } from "@/components/ui/action-dropdown";
import { BareButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConnectionAction } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { ScreenRoomDetail, ScreenRoomInvite, ScreenRoomMember } from "@/lib/connections/screens";
import { ROOM_ROLES, type RoomRole } from "@/lib/connections/types";
import { cn } from "@/lib/utils";
import { getRoomHref } from "../CareerWorkspaceNav";
import { DotsButton } from "../dots/CareerDotsControls";
import { DotsIcon, DotsIconButton } from "../dots/DotsIcon";
import { dotsText } from "../dots/DotsText";
import { ConnConfirm } from "./ConnConfirm";
import { ConnectionRoomSlack } from "./ConnectionRoomSlack";
import { useRoomNavigation } from "./RoomRail";
import { CONN_MODAL_BODY, ConnAvatar, ConnBlock, ConnCard, ConnNote, ConnTag } from "./parts";

const UserAdd = hugeicon(UserAdd01Icon);

/**
 * 방 설정, laid out as a company workspace's team page is (org/workspace/pages/OrgTeamPage.tsx): the members with
 * each one's role in a table, invitations not used yet among them, what the room is linked to, its name, and leaving.
 * An owner decides who is in the room; an admin changes everything else; a viewer reads this page.
 */

/** The names of the roles and what each may do, as a company workspace says them (lib/org/permissions.ts). */
export function useRoleWords() {
  const t = useCareerT();
  return (role: RoomRole) => ({
    owner: {
      label: t("career.connections.role.owner", "소유자"),
      description: t("career.connections.role.owner_note", "멤버 초대와 권한 변경까지 모든 것을 관리해요."),
    },
    admin: {
      label: t("career.connections.role.admin", "관리자"),
      description: t("career.connections.role.admin_note", "대화, 요청, 자료, 연동을 관리해요. 멤버 초대와 내보내기는 할 수 없어요."),
    },
    viewer: {
      label: t("career.connections.role.viewer", "조회자"),
      description: t("career.connections.role.viewer_note", "대화와 요청, 자료를 볼 수 있지만 바꿀 수 없어요."),
    },
  })[role];
}

const failedText = (t: ReturnType<typeof useCareerT>) => t("career.connections.failed", "처리하지 못했어요. 잠시 뒤 다시 해 주세요.");

/** A role as a menu, for an owner; the role's word alone for everyone else. */
function RoleCell({ role, editable, pending, onChange }: { role: RoomRole; editable: boolean; pending: boolean; onChange: (role: RoomRole) => void }) {
  const words = useRoleWords();
  if (!editable) return <ConnTag dot={false}>{words(role).label}</ConnTag>;
  return (
    <ActionDropdown
      align="end"
      contentClassName="w-72"
      trigger={
        <DotsButton size="sm" disabled={pending}>
          {words(role).label}
          <DotsIcon icon={ArrowDown01} variant="inline" data-trailing="" />
        </DotsButton>
      }
    >
      {ROOM_ROLES.map(item => (
        <ActionDropdownItem key={item} selected={item === role} className="items-start gap-3 py-2" onSelect={() => { if (item !== role) onChange(item); }}>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={dotsText("label")}>{words(item).label}</span>
            <span className={dotsText("meta", "whitespace-normal break-keep")}>{words(item).description}</span>
          </span>
        </ActionDropdownItem>
      ))}
    </ActionDropdown>
  );
}

/** The table's columns: who, their role, since when, and what can be done with the row. The date goes on a narrow page. */
const ROW = "grid min-w-0 grid-cols-[minmax(0,1fr)_112px_100px_32px] items-center gap-x-4 px-4 @max-[560px]:grid-cols-[minmax(0,1fr)_auto_32px] @max-[560px]:gap-x-2 @max-[560px]:px-3";
const DATE_CELL = "@max-[560px]:hidden";

function useShortDay() {
  const { locale } = useMessages();
  const format = new Intl.DateTimeFormat(locale === "en" ? "en" : "ko", locale === "en" ? { year: "numeric", month: "short", day: "numeric" } : { year: "numeric", month: "numeric", day: "numeric" });
  return (at: string) => format.format(new Date(at));
}

function InviteDialog({ room, onClose }: { room: ScreenRoomDetail; onClose: () => void }) {
  const t = useCareerT();
  const words = useRoleWords();
  const action = useConnectionAction();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<RoomRole>("admin");
  // Once invited, the window shows the link to send them: no mail goes out on its own.
  const [sent, setSent] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const link = `${typeof window === "undefined" ? "" : window.location.origin}${getRoomHref(room.slug)}`;
  const invite = () => {
    const address = email.trim();
    if (!address || action.isPending) return;
    action.mutate({ action: "invite", room: room.slug, email: address, role }, { onSuccess: () => setSent(address) });
  };
  return (
    <TalentCareerModal
      open
      onClose={onClose}
      title={sent ? t("career.connections.invite.sent_title", "초대 링크를 보내 주세요") : t("career.connections.invite.title", "멤버 초대")}
      panelClassName="sm:max-w-[500px]"
      bodyClassName={CONN_MODAL_BODY}
      footer={
        <div className="flex w-full justify-end gap-2">
          {sent ? (
            <DotsButton variant="primary" onClick={onClose}>{t("career.connections.done", "완료")}</DotsButton>
          ) : (
            <>
              <DotsButton onClick={onClose}>{t("career.connections.cancel", "취소")}</DotsButton>
              <DotsButton variant="primary" disabled={!email.trim() || action.isPending} onClick={invite}>{t("career.connections.invite.send", "초대하기")}</DotsButton>
            </>
          )}
        </div>
      }
    >
      {sent ? (
        <div className="flex min-w-0 flex-col gap-3">
          <p className={dotsText("body", "break-keep")}>
            {t("career.connections.invite.sent_body", "{email}로 로그인하면 이 방에 들어와요.", { values: { email: sent } })}
          </p>
          <div className="flex min-w-0 items-center gap-2 rounded-dots-item bg-dots-wash py-2 pr-2 pl-3.5">
            <span className={dotsText("label", "min-w-0 flex-1 truncate select-all")}>{decodeURI(link)}</span>
            <DotsButton size="sm" variant="white" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => undefined)}>
              <DotsIcon icon={Copy01} variant="inline" />
              {copied ? t("career.connections.copied", "복사했어요") : t("career.connections.copy", "복사")}
            </DotsButton>
          </div>
        </div>
      ) : (
        <form
          className="flex min-w-0 flex-col gap-5"
          onSubmit={event => {
            event.preventDefault();
            invite();
          }}
        >
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className={dotsText("label")}>{t("career.connections.invite.email", "이메일")}</span>
            <Input autoFocus type="email" value={email} placeholder="name@company.com" onChange={event => setEmail(event.target.value)} />
          </label>
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={dotsText("label", "mb-1.5 p-0")}>{t("career.connections.invite.role", "권한")}</legend>
            <div role="radiogroup" className="flex flex-col gap-1.5">
              {ROOM_ROLES.map(item => (
                <BareButton
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={role === item}
                  className={cn(
                    "flex items-start gap-3 rounded-dots-item border border-dots-border px-3.5 py-3 text-left",
                    "!transition-[border-color,background-color] !duration-(--career-dots-fast) !ease-dots",
                    "hover:bg-dots-fill-faint aria-checked:border-dots-ink aria-checked:bg-white"
                  )}
                  onClick={() => setRole(item)}
                >
                  <span aria-hidden className={cn("mt-[3px] grid size-4 flex-none place-items-center rounded-full border", role === item ? "border-dots-ink" : "border-dots-border-heavy")}>
                    {role === item ? <span className="size-2 rounded-full bg-dots-ink" /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className={dotsText("label", "block")}>{words(item).label}</span>
                    <span className={dotsText("description", "block break-keep")}>{words(item).description}</span>
                  </span>
                </BareButton>
              ))}
            </div>
          </fieldset>
          {action.isError ? <ConnNote className="mt-0 text-critical">{t("career.connections.invite.failed", "초대하지 못했어요. 이메일 주소를 확인해 주세요.")}</ConnNote> : null}
        </form>
      )}
    </TalentCareerModal>
  );
}

function Members({ room }: { room: ScreenRoomDetail }) {
  const t = useCareerT();
  const day = useShortDay();
  const action = useConnectionAction();
  const navigation = useRoomNavigation();
  const owner = room.role === "owner";
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<ScreenRoomMember | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const me = room.members.find(member => member.me);
  // The only owner hands the room to someone before leaving; the last member stays.
  const onlyOwner = me?.role === "owner" && room.members.filter(member => member.role === "owner").length === 1;
  const copyLink = (invite: ScreenRoomInvite) =>
    void navigator.clipboard.writeText(`${window.location.origin}${getRoomHref(room.slug)}`).then(() => setCopied(invite.email), () => undefined);
  const menu = (items: ReactNode, label: string) => (
    <ActionDropdown align="end" trigger={<DotsIconButton icon={MoreHorizontal} label={label} size="sm" tooltip={false} />}>{items}</ActionDropdown>
  );
  return (
    <ConnBlock
      title={t("career.connections.room.members", "멤버")}
      count={room.members.length}
      aside={owner ? (
        <DotsButton size="sm" variant="primary" onClick={() => setInviting(true)}>
          <DotsIcon icon={UserAdd} variant="inline" />
          {t("career.connections.invite.title", "멤버 초대")}
        </DotsButton>
      ) : undefined}
    >
      <ConnCard role="table" className="divide-y divide-dots-border overflow-hidden">
        <div role="row" className={cn(ROW, dotsText("overline"), "py-2.5 @max-[560px]:hidden")}>
          <span role="columnheader">{t("career.connections.members.name", "이름")}</span>
          <span role="columnheader">{t("career.connections.invite.role", "권한")}</span>
          <span role="columnheader" className={DATE_CELL}>{t("career.connections.members.joined", "들어온 날")}</span>
          <span role="columnheader" aria-hidden />
        </div>
        {room.members.map(member => (
          <div key={member.ref} role="row" className={cn(ROW, "py-3")}>
            <div role="cell" className="flex min-w-0 items-center gap-3">
              <ConnAvatar name={member.name} />
              <div className="min-w-0">
                <p className={dotsText("item", "flex min-w-0 items-center gap-1.5")}>
                  <span className="truncate">{member.name}</span>
                  {member.me ? <ConnTag dot={false} className="py-px">{t("career.connections.room.me", "나")}</ConnTag> : null}
                </p>
                <p className={dotsText("meta", "truncate")}>{member.email ?? member.headline}</p>
              </div>
            </div>
            <div role="cell">
              <RoleCell
                role={member.role}
                editable={owner && !(member.me && onlyOwner)}
                pending={action.isPending}
                onChange={role => action.mutate({ action: "set_role", room: room.slug, person: member.ref, role })}
              />
            </div>
            <span role="cell" className={cn(dotsText("meta"), "whitespace-nowrap", DATE_CELL)}>{day(member.joinedAt)}</span>
            <div role="cell" className="flex justify-end">
              {member.me ? (room.members.length > 1 ? menu(
                <ActionDropdownItem tone="danger" onSelect={() => setLeaving(true)}>
                  <DotsIcon icon={Logout01} variant="inline" />{t("career.connections.room.leave", "방에서 나가기")}
                </ActionDropdownItem>,
                t("career.connections.members.menu", "{name} 관리", { values: { name: member.name } }),
              ) : null) : owner ? menu(
                <ActionDropdownItem tone="danger" onSelect={() => setRemoving(member)}>{t("career.connections.members.remove", "내보내기")}</ActionDropdownItem>,
                t("career.connections.members.menu", "{name} 관리", { values: { name: member.name } }),
              ) : null}
            </div>
          </div>
        ))}
        {room.invited.map(invite => (
          <div key={invite.email} role="row" className={cn(ROW, "bg-dots-fill-faint py-3")}>
            <div role="cell" className="flex min-w-0 items-center gap-3">
              <span aria-hidden className="grid size-9 flex-none place-items-center rounded-full border border-dashed border-dots-border-heavy text-dots-secondary">
                <DotsIcon icon={Mail01} variant="inline" />
              </span>
              <div className="min-w-0">
                <p className={dotsText("item", "truncate")}>{invite.email}</p>
                <p className={dotsText("meta")}>{copied === invite.email ? t("career.connections.room.link_copied", "링크를 복사했어요") : t("career.connections.members.pending", "초대 수락 전")}</p>
              </div>
            </div>
            <div role="cell"><RoleCell role={invite.role} editable={false} pending={false} onChange={() => undefined} /></div>
            <span role="cell" className={cn(dotsText("meta"), "whitespace-nowrap", DATE_CELL)}>{day(invite.at)}</span>
            <div role="cell" className="flex justify-end">
              {menu(
                <>
                  <ActionDropdownItem onSelect={() => copyLink(invite)}>{t("career.connections.room.copy_link", "초대 링크 복사")}</ActionDropdownItem>
                  {owner ? (
                    <ActionDropdownItem tone="danger" onSelect={() => action.mutate({ action: "cancel_invite", room: room.slug, email: invite.email })}>
                      {t("career.connections.members.cancel_invite", "초대 취소")}
                    </ActionDropdownItem>
                  ) : null}
                </>,
                t("career.connections.members.menu", "{name} 관리", { values: { name: invite.email } }),
              )}
            </div>
          </div>
        ))}
      </ConnCard>
      {action.isError && ["set_role", "remove_member", "cancel_invite", "leave_room"].includes(action.variables?.action ?? "")
        ? <ConnNote className="text-critical">{failedText(t)}</ConnNote> : null}

      {inviting ? <InviteDialog room={room} onClose={() => setInviting(false)} /> : null}
      <ConnConfirm
        open={removing !== null}
        title={t("career.connections.members.remove_title", "{name} 님을 내보낼까요?", { values: { name: removing?.name ?? "" } })}
        body={t("career.connections.members.remove_body", "다시 들어오려면 초대를 받아야 해요.")}
        confirm={t("career.connections.members.remove", "내보내기")}
        pending={action.isPending}
        onConfirm={() => {
          if (removing) action.mutate({ action: "remove_member", room: room.slug, person: removing.ref }, { onSettled: () => setRemoving(null) });
        }}
        onClose={() => setRemoving(null)}
      />
      {onlyOwner ? (
        <ConnConfirm
          open={leaving}
          title={t("career.connections.room.leave_owner_title", "소유자를 먼저 넘겨 주세요")}
          body={t("career.connections.room.leave_owner_body", "이 방의 소유자가 한 명뿐이에요. 다른 멤버를 소유자로 바꾼 뒤에 나갈 수 있어요.")}
          onClose={() => setLeaving(false)}
        />
      ) : (
        <ConnConfirm
          open={leaving}
          title={t("career.connections.room.leave_title", "방에서 나갈까요?")}
          body={t("career.connections.members.remove_body", "다시 들어오려면 초대를 받아야 해요.")}
          confirm={t("career.connections.room.leave_confirm", "나가기")}
          pending={action.isPending}
          onConfirm={() => action.mutate({ action: "leave_room", room: room.slug }, { onSuccess: () => navigation.list(), onError: () => setLeaving(false) })}
          onClose={() => setLeaving(false)}
        />
      )}
    </ConnBlock>
  );
}

function RoomName({ room }: { room: ScreenRoomDetail }) {
  const t = useCareerT();
  const action = useConnectionAction();
  const [name, setName] = useState(room.name);
  const changed = Boolean(name.trim()) && name.trim() !== room.name;
  return (
    <ConnBlock title={t("career.connections.rooms.name", "방 이름")}>
      <form
        className="flex items-center gap-2"
        onSubmit={event => {
          event.preventDefault();
          if (changed) action.mutate({ action: "rename_room", room: room.slug, name });
        }}
      >
        <Input value={name} maxLength={40} aria-label={t("career.connections.rooms.name", "방 이름")} onChange={event => setName(event.target.value)} />
        <DotsButton type="submit" variant={changed ? "primary" : "default"} disabled={!changed || action.isPending}>{t("career.connections.save", "저장")}</DotsButton>
      </form>
      {action.isError ? <ConnNote className="text-critical">{failedText(t)}</ConnNote> : null}
    </ConnBlock>
  );
}

export function ConnectionRoomSettings({ room }: { room: ScreenRoomDetail }) {
  const writer = room.role !== "viewer";
  return (
    <div className="flex min-w-0 flex-col gap-9">
      <Members room={room} />
      <ConnectionRoomSlack room={room} />
      {writer ? <RoomName key={room.name} room={room} /> : null}
    </div>
  );
}
