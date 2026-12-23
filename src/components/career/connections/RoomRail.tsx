"use client";

import { useRouter } from "next/router";
import { AnimateIcon } from "@animate-ui/react/icons";
import { ArrowDown01 } from "@/components/animate-ui/icons/hugeicons/arrow-down-01";
import { Check } from "@/components/animate-ui/icons/hugeicons/check";
import { FolderOpen } from "@/components/animate-ui/icons/hugeicons/folder-open";
import { Menu01 } from "@/components/animate-ui/icons/hugeicons/menu-01";
import { Message01More } from "@/components/animate-ui/icons/hugeicons/message-01-more";
import { PanelLeftOpen } from "@/components/animate-ui/icons/hugeicons/panel-left-open";
import { PlusSign } from "@/components/animate-ui/icons/hugeicons/plus-sign";
import { Sent } from "@/components/animate-ui/icons/hugeicons/sent";
import { Settings02 } from "@/components/animate-ui/icons/hugeicons/settings-02";
import { UserRound } from "@/components/animate-ui/icons/hugeicons/user-round";
import { ActionDropdown, ActionDropdownItem, ActionDropdownSeparator } from "@/components/ui/action-dropdown";
import { BareButton } from "@/components/ui/button";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { PushNavigationContent, usePushNavigation } from "@/components/ui/push-navigation";
import { useCareerConnections } from "@/hooks/career/useCareerConnections";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { getRoomFileHref, getRoomHref, type RoomPart } from "../CareerWorkspaceNav";
import { BAR, BAR_BUTTON, BAR_MIDDLE, BAR_TITLE, DRAWER, DRAWER_MARK, MENU_MARK } from "../dots/CareerDotsMobileNav";
import { DOTS_RAIL, DotsMark, RailButton } from "../dots/CareerDotsRail";
import { DotsIcon, type DotsIconSource } from "../dots/DotsIcon";

/**
 * Inside a room the left rail (and the phone's drawer) is the room's alone: at the top the room's first letter opens
 * the way to another room or back to the person's own Harper, in the middle are the room's pages, and at the foot,
 * where the person's avatar stands elsewhere, the room's settings. None of the person's own places are here, so what
 * is on screen in a room can be shown to anyone in it.
 */
type Current = { room: string; part: RoomPart };

export function useRoomPages(room: string) {
  const t = useCareerT();
  const here = useCareerConnections().data?.rooms.find(item => item.slug === room);
  const waiting = here?.waiting ?? 0;
  const pages: Array<{ part: RoomPart; label: string; Icon: DotsIconSource; mark?: "unread" }> = [
    { part: "chat", label: t("career.connections.room.talk", "대화"), Icon: Message01More },
    { part: "requests", label: t("career.connections.requests.title", "요청"), Icon: Sent, mark: waiting > 0 ? "unread" : undefined },
    { part: "files", label: t("career.connections.room.files", "자료"), Icon: FolderOpen },
  ];
  return { pages, name: here?.name ?? "", settings: t("career.connections.room.settings", "방 설정") };
}

/** Goes to a room, one of its pages, or back out of it. Moves between addresses, so back and a refresh work. */
export function useRoomNavigation() {
  const router = useRouter();
  const go = (href: string) => void router.push(href, undefined, { shallow: true, scroll: false });
  return {
    open: (room: string, part?: RoomPart) => go(getRoomHref(room, part)),
    openFile: (room: string, file: string) => go(getRoomFileHref(room, file)),
    list: (make = false) => go(make ? "/career/rooms?new=1" : "/career/rooms"),
    home: () => go("/career"),
  };
}

/** A room's sign: the first letter of its name on a rounded square, where a person's is a round avatar. */
export function RoomMark({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("grid size-9 flex-none place-items-center rounded-[11px] bg-dots-ink text-[15px] leading-none font-semibold text-white", className)}
    >
      {[...name.trim()][0]?.toUpperCase() ?? ""}
    </span>
  );
}

/** As wide as the rooms' signs below, so every row's words start at one line. */
const MENU_ICON = "grid size-5 flex-none place-items-center";

/** The menu under the room's sign: the person's own Harper, their other rooms, and a new one. */
function RoomSwitcher({ room, wide = false, onLeave }: {
  room: string;
  /** In the phone's drawer the room's name stands beside its sign. */
  wide?: boolean;
  onLeave?: () => void;
}) {
  const t = useCareerT();
  const navigation = useRoomNavigation();
  const rooms = useCareerConnections().data?.rooms ?? [];
  const name = rooms.find(item => item.slug === room)?.name ?? "";
  const pick = (go: () => void) => () => {
    onLeave?.();
    go();
  };
  const label = t("career.connections.room.switch", "{room}, 다른 방이나 개인 화면으로 가기", { values: { room: name } });
  return (
    <ActionDropdown
      side={wide ? "bottom" : "right"}
      align="start"
      contentClassName="w-60"
      trigger={
        <BareButton
          type="button"
          aria-label={label}
          className={wide
            ? "flex h-12 min-w-0 items-center gap-2.5 rounded-[14px] pr-2 pl-1 text-left active:bg-dots-fill-faint"
            : "grid size-11 flex-none place-items-center rounded-[14px] !transition-[background-color,scale] !duration-(--career-dots-fast) !ease-dots hover:bg-dots-fill active:scale-94 aria-expanded:bg-dots-fill"}
        >
          <RoomMark name={name} />
          {wide ? (
            <>
              <span className="min-w-0 truncate text-base font-semibold text-black/90">{name}</span>
              <DotsIcon icon={ArrowDown01} variant="inline" tone="muted" />
            </>
          ) : null}
        </BareButton>
      }
    >
      <ActionDropdownItem onSelect={pick(navigation.home)}>
        <span className={MENU_ICON}><DotsIcon icon={UserRound} variant="inline" /></span>
        {t("career.connections.room.personal", "개인 화면")}
      </ActionDropdownItem>
      <ActionDropdownSeparator />
      {rooms.map(item => (
        <ActionDropdownItem key={item.slug} aria-current={item.slug === room ? "page" : undefined} onSelect={pick(() => navigation.open(item.slug))}>
          <RoomMark name={item.name} className="size-5 rounded-[6px] text-[11px]" />
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
          {item.slug === room
            ? <DotsIcon icon={Check} variant="inline" />
            : item.waiting > 0 ? <span aria-hidden className="size-2 flex-none rounded-full bg-dots-blue" /> : null}
        </ActionDropdownItem>
      ))}
      <ActionDropdownItem onSelect={pick(() => navigation.list(true))}>
        <span className={MENU_ICON}><DotsIcon icon={PlusSign} variant="inline" /></span>
        {t("career.connections.rooms.make", "방 만들기")}
      </ActionDropdownItem>
    </ActionDropdown>
  );
}

export function RoomRail({ room, part }: Current) {
  const { pages, name, settings } = useRoomPages(room);
  const { open } = useRoomNavigation();
  return (
    <nav aria-label={name} className={cn(DOTS_RAIL.rail, "pt-4")}>
      <RoomSwitcher room={room} />
      {/* The room's mark sits above the icons, which start 72px from the top as in the person's own rail. */}
      <div className={cn(DOTS_RAIL.places, "pt-3")}>
        {pages.map(page => (
          <RailButton key={page.part} label={page.label} selected={part === page.part} mark={page.mark} onClick={() => open(room, page.part)}>
            <DotsIcon icon={page.Icon} variant="nav" />
          </RailButton>
        ))}
      </div>
      <RailButton label={settings} selected={part === "settings"} onClick={() => open(room, "settings")}>
        <DotsIcon icon={Settings02} variant="nav" />
      </RailButton>
    </nav>
  );
}

/** On a phone: the same places in the drawer, and the room's name in the bar. The person's own chat has no button here. */
export function RoomMobileNav({ room, part, title }: Current & { title: string }) {
  const t = useCareerT();
  const { open: shown, setOpen } = usePushNavigation();
  const { pages, settings } = useRoomPages(room);
  const { open } = useRoomNavigation();
  const row = (to: RoomPart, label: string, Icon: DotsIconSource, mark?: "unread") => (
    <AnimateIcon key={to} animateOnHover asChild>
      <BareButton
        type="button"
        className={DRAWER.place}
        aria-current={part === to ? "page" : undefined}
        onClick={() => {
          setOpen(false);
          open(room, to);
        }}
      >
        <span className={cn(DRAWER.icon, DRAWER_MARK)}>
          <DotsIcon icon={Icon} variant="control" />
          {mark ? <DotsMark mark={mark} /> : null}
        </span>
        {label}
      </BareButton>
    </AnimateIcon>
  );
  return (
    <>
      <header className={BAR} data-career-topbar="">
        <BareButton
          type="button"
          className={cn(BAR_BUTTON, MENU_MARK)}
          aria-label={t("career.dots.mobile.open_menu", "메뉴 열기")}
          aria-expanded={shown}
          onClick={() => setOpen(true)}
        >
          <DotsIcon icon={Menu01} variant="control" />
          {pages.some(page => page.mark) ? <DotsMark mark="unread" /> : null}
        </BareButton>
        <div className={BAR_MIDDLE} data-bar-middle="">
          <h1 className={BAR_TITLE}>{title}</h1>
        </div>
        <span aria-hidden />
      </header>
      <Dialog open={shown} onOpenChange={setOpen}>
        <PushNavigationContent className={DRAWER.content}>
          <DialogTitle className="sr-only">{t("career.dots.mobile.menu", "메뉴")}</DialogTitle>
          <div className={cn(DRAWER.head, "pl-0")}>
            <RoomSwitcher room={room} wide onLeave={() => setOpen(false)} />
            <BareButton type="button" className={DRAWER.close} aria-label={t("career.dots.mobile.close_menu", "메뉴 닫기")} onClick={() => setOpen(false)}>
              <DotsIcon icon={PanelLeftOpen} variant="control" />
            </BareButton>
          </div>
          <nav className={DRAWER.places} aria-label={title}>
            {pages.map(page => row(page.part, page.label, page.Icon, page.mark))}
          </nav>
          <div className={DRAWER.foot}>{row("settings", settings, Settings02)}</div>
        </PushNavigationContent>
      </Dialog>
    </>
  );
}
