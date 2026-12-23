import { AnimateIcon } from "@animate-ui/react/icons";
import Image from "next/image";
import { Fragment } from "react";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { MessageCircle } from "@/components/animate-ui/icons/hugeicons/message-circle";
import { PanelLeftOpen } from "@/components/animate-ui/icons/hugeicons/panel-left-open";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { PushNavigationContent, usePushNavigation } from "@/components/ui/push-navigation";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import { CareerDotsChatHeader } from "./CareerDotsChatHeader";
import {
  ChatUnreadDot,
  DotsMark,
  DotsProfileMenu,
  useDotsPlaces,
  type CareerDotsPlace,
} from "./CareerDotsRail";
import { DotsKeptNoticeAnchor } from "./opportunities/DotsKeptNotice";
import { Menu01 } from "@/components/animate-ui/icons/hugeicons/menu-01";
import { DotsIcon } from "./DotsIcon";

/** Where a place's dot (DotsMark) sits on the bar's 40px buttons and on the drawer's 24px icons. */
export const MENU_MARK = "[&>[data-dots-mark]]:top-[9px] [&>[data-dots-mark]]:right-[9px]";
export const DRAWER_MARK =
  "[&>[data-dots-mark=unread]]:-top-0.5 [&>[data-dots-mark=unread]]:-right-[3px] [&>[data-dots-mark=new]]:-top-px [&>[data-dots-mark=new]]:-right-0.5";

/**
 * The top bar's look. `career-dots-mobile-bar` is a name only, for the page's own back button that takes the menu's
 * corner (career-dots.css); `data-career-topbar` is what the browser dock measures (useBrowserSessionPlacement).
 * The page's color fades out under the bar, so what scrolls under it shows through as it rises.
 */
export const BAR = cn(
  "career-dots-mobile-bar pointer-events-none absolute inset-x-0 top-0 isolate z-30 grid flex-none items-center gap-2",
  "h-(--career-mobile-header-height) min-h-(--career-topbar-height) grid-cols-[44px_minmax(0,1fr)_44px]",
  "px-2 pt-[max(0px,calc(env(safe-area-inset-top)-6px))] pb-3",
  // The menu and chat buttons keep to the top, whatever the middle holds (Harper's face and tag are taller).
  "*:pointer-events-auto [&>:not([data-bar-middle])]:self-start",
  "before:absolute before:inset-x-0 before:top-0 before:-bottom-6 before:-z-1 before:content-['']",
  "before:bg-[linear-gradient(180deg,var(--career-dots-page)_0%,color-mix(in_srgb,var(--career-dots-page)_85%,transparent)_30%,color-mix(in_srgb,var(--career-dots-page)_45%,transparent)_65%,transparent_100%)]"
);
// `!`: the shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
export const BAR_BUTTON = cn(
  "relative grid size-11 place-items-center rounded-full text-dots-ink [&>svg]:size-[22px]",
  "!transition-colors !duration-(--career-dots-fast) !ease-dots active:bg-dots-fill-faint"
);
export const BAR_MIDDLE = "flex min-w-0 justify-center";
export const BAR_TITLE = "truncate text-base leading-[22px] font-medium text-dots-ink";

/** The drawer's look: the Harper logo at the top left, the close button at the right, places in bold black/90. */
export const DRAWER = {
  content:
    "bg-dots-page px-3 pt-[max(8px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))] text-black/90",
  head: "flex h-12 items-center justify-between pl-3",
  logo: "h-auto w-[68px]",
  close: "grid size-11 place-items-center rounded-full text-black/90",
  places: "mt-2 grid gap-0.5",
  foot: "mt-auto grid gap-0.5 border-t border-dots-border pt-3",
  // `!`: the shared rule for every button (career-floating-sky.css) sets transition outside Tailwind's layer.
  place: cn(
    "flex h-12 items-center gap-3.5 rounded-[14px] px-3 text-left text-base font-semibold text-black/90",
    "!transition-[background-color,color] !duration-(--career-dots-fast) !ease-dots",
    "aria-[current=page]:bg-dots-fill-selected active:bg-dots-fill-faint"
  ),
  icon: "relative grid size-6 place-items-center",
  /** Before a place set apart from the ones above it (방). */
  line: "mx-3 my-1.5 h-px bg-dots-border",
} as const;

/**
 * On a phone, in place of the top tabs: a menu button at the top left opens the rail's places in a drawer
 * that pushes the page aside (as /org does), the middle of the bar names the page, and a chat button at the top
 * right goes straight to the chat. In the chat and Harper's panel the middle is Harper's face, which opens and
 * closes the panel as it does above the desktop chat, and the right is left empty.
 * The menu button carries a blue dot while a place in the drawer has one, and a saved recommendation's notice
 * points at it, since 진행 상황 is inside; the chat button carries the chat's own dot.
 */
export function CareerDotsMobileNav({
  place,
  title,
  chatShown,
  recommendedCount,
  harper,
  onSelect,
}: {
  place: CareerDotsPlace | null;
  /** The page's name; unused where Harper's face takes the middle. */
  title: string;
  chatShown: boolean;
  recommendedCount: number;
  /** Set in the chat and Harper's panel: whether the panel is open, and how to toggle it. */
  harper: { open: boolean; onToggle: () => void } | null;
  onSelect: (place: CareerDotsPlace) => void;
}) {
  const t = useCareerT();
  const logCareerEvent = useCareerLogEvent();
  const { open, setOpen } = usePushNavigation();
  const { items, background } = useDotsPlaces({ place, chatShown, recommendedCount });
  const marked = items.some((item) => item.mark === "unread") || background?.mark === "unread";
  const select = (next: CareerDotsPlace) => {
    logCareerEvent("click_dots_mobile_drawer_place", { place: next, from: place });
    setOpen(false);
    onSelect(next);
  };

  return (
    <>
      <header className={BAR} data-career-topbar="">
        <DotsKeptNoticeAnchor side="bottom" onOpenProgress={() => onSelect("progress")}>
          <BareButton
            type="button"
            className={cn(BAR_BUTTON, MENU_MARK)}
            aria-label={t("career.dots.mobile.open_menu", "메뉴 열기")}
            aria-expanded={open}
            onClick={() => {
              logCareerEvent("click_dots_mobile_drawer_open", { place });
              setOpen(true);
            }}
          >
            <DotsIcon icon={Menu01} variant="control" />
            {marked ? <DotsMark mark="unread" /> : null}
          </BareButton>
        </DotsKeptNoticeAnchor>
        {/* Harper's open panel shows the face large itself, so the bar keeps only a close button at the right. */}
        <div className={BAR_MIDDLE} data-bar-middle="">
          {harper?.open ? null : harper ? (
            <CareerDotsChatHeader open={harper.open} onToggle={harper.onToggle} />
          ) : (
            <h1 className={BAR_TITLE}>{title}</h1>
          )}
        </div>
        {/* Every page but the chat itself has the chat one tap away at the top right, with its unread dot. */}
        {harper?.open ? (
          <BareButton
            type="button"
            className={cn(BAR_BUTTON, MENU_MARK)}
            aria-label={t("career.dots.harper.close", "Harper 닫기")}
            onClick={harper.onToggle}
          >
            <DotsIcon icon={Cancel01} variant="control" />
          </BareButton>
        ) : harper ? (
          <span aria-hidden />
        ) : (
          <BareButton
            type="button"
            className={cn(BAR_BUTTON, MENU_MARK)}
            aria-label={t("career.dots.mobile.open_chat", "채팅 열기")}
            onClick={() => {
              logCareerEvent("click_dots_mobile_chat", { from: place });
              onSelect("chat");
            }}
          >
            <DotsIcon icon={MessageCircle} variant="control" />
            <ChatUnreadDot chatShown={chatShown} />
          </BareButton>
        )}
      </header>
      <Dialog open={open} onOpenChange={setOpen}>
        <PushNavigationContent className={DRAWER.content}>
          <DialogTitle className="sr-only">{t("career.dots.mobile.menu", "메뉴")}</DialogTitle>
          <div className={DRAWER.head}>
            <Image src="/svgs/logov2.svg" alt="Harper" width={68} height={20} className={DRAWER.logo} />
            <AnimateIcon animateOnHover asChild>
              <BareButton
                type="button"
                className={DRAWER.close}
                aria-label={t("career.dots.mobile.close_menu", "메뉴 닫기")}
                onClick={() => setOpen(false)}
              >
                <DotsIcon icon={PanelLeftOpen} variant="control" />
              </BareButton>
            </AnimateIcon>
          </div>
          <nav className={DRAWER.places} aria-label="Career">
            {items.map((item) => (
              <Fragment key={item.place}>
              {item.apart ? <span aria-hidden className={DRAWER.line} /> : null}
              <AnimateIcon animateOnHover asChild>
                <BareButton
                  type="button"
                  className={DRAWER.place}
                  aria-current={place === item.place ? "page" : undefined}
                  onClick={() => select(item.place)}
                >
                  <span className={cn(DRAWER.icon, DRAWER_MARK)}>
                    <DotsIcon icon={item.Icon} variant="control" />
                    {item.badge}
                    {item.mark ? <DotsMark mark={item.mark} /> : null}
                  </span>
                  {item.label}
                </BareButton>
              </AnimateIcon>
              </Fragment>
            ))}
          </nav>
          <div className={DRAWER.foot}>
            {background ? (
              <BareButton
                type="button"
                className={DRAWER.place}
                aria-current={place === "background" ? "page" : undefined}
                onClick={() => select("background")}
              >
                <span className={cn(DRAWER.icon, DRAWER_MARK)}>
                  <HarperFace state={background.face} size={22} compact />
                  {background.mark ? <DotsMark mark={background.mark} /> : null}
                </span>
                {background.label}
              </BareButton>
            ) : null}
            <DotsProfileMenu collapsed={false} />
          </div>
        </PushNavigationContent>
      </Dialog>
    </>
  );
}
