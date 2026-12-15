import { Menu } from "lucide-react";
import { AnimateIcon } from "@animate-ui/react/icons";
import { Cancel01 } from "@/components/animate-ui/icons/hugeicons/cancel-01";
import { MessageCircle } from "@/components/animate-ui/icons/hugeicons/message-circle";
import { PanelLeftClose } from "@/components/animate-ui/icons/hugeicons/panel-left-close";
import { HarperFace } from "@/components/career/face/HarperFace";
import { BareButton } from "@/components/ui/button";
import { Dialog, DialogTitle } from "@/components/ui/dialog";
import { PushNavigationContent, usePushNavigation } from "@/components/ui/push-navigation";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { CareerDotsChatHeader } from "./CareerDotsChatHeader";
import {
  ChatUnreadDot,
  DotsProfileMenu,
  useDotsPlaces,
  type CareerDotsPlace,
} from "./CareerDotsRail";
import { DotsKeptNoticeAnchor } from "./opportunities/DotsKeptNotice";

/**
 * Theme B on a phone, in place of the top tabs: a menu button at the top left opens the rail's places in a drawer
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
      <header className="career-topbar career-dots-mobile-bar">
        <DotsKeptNoticeAnchor side="bottom" onOpenProgress={() => onSelect("progress")}>
          <BareButton
            type="button"
            className="career-dots-mobile-menu"
            aria-label={t("career.dots.mobile.open_menu", "메뉴 열기")}
            aria-expanded={open}
            onClick={() => {
              logCareerEvent("click_dots_mobile_drawer_open", { place });
              setOpen(true);
            }}
          >
            <Menu aria-hidden />
            {marked ? <span className="career-dots-rail-dot" data-mark="unread" aria-hidden /> : null}
          </BareButton>
        </DotsKeptNoticeAnchor>
        {/* Harper's open panel shows the face large itself, so the bar keeps only a close button at the right. */}
        <div className="career-dots-mobile-middle">
          {harper?.open ? null : harper ? (
            <CareerDotsChatHeader open={harper.open} onToggle={harper.onToggle} />
          ) : (
            <h1 className="career-dots-mobile-title">{title}</h1>
          )}
        </div>
        {/* Every page but the chat itself has the chat one tap away at the top right, with its unread dot. */}
        {harper?.open ? (
          <BareButton
            type="button"
            className="career-dots-mobile-menu"
            aria-label={t("career.dots.harper.close", "Harper 닫기")}
            onClick={harper.onToggle}
          >
            <Cancel01 size={22} aria-hidden />
          </BareButton>
        ) : harper ? (
          <span aria-hidden />
        ) : (
          <BareButton
            type="button"
            className="career-dots-mobile-menu"
            aria-label={t("career.dots.mobile.open_chat", "채팅 열기")}
            onClick={() => {
              logCareerEvent("click_dots_mobile_chat", { from: place });
              onSelect("chat");
            }}
          >
            <MessageCircle size={22} aria-hidden />
            <ChatUnreadDot chatShown={chatShown} />
          </BareButton>
        )}
      </header>
      <Dialog open={open} onOpenChange={setOpen}>
        <PushNavigationContent className="career-dots-drawer">
          <DialogTitle className="sr-only">{t("career.dots.mobile.menu", "메뉴")}</DialogTitle>
          <div className="career-dots-drawer-head">
            <AnimateIcon animateOnHover asChild>
              <BareButton
                type="button"
                className="career-dots-drawer-close"
                aria-label={t("career.dots.mobile.close_menu", "메뉴 닫기")}
                onClick={() => setOpen(false)}
              >
                <PanelLeftClose size={22} />
              </BareButton>
            </AnimateIcon>
          </div>
          <nav className="career-dots-drawer-places" aria-label="Career">
            {items.map((item) => (
              <AnimateIcon key={item.place} animateOnHover asChild>
                <BareButton
                  type="button"
                  className="career-dots-drawer-place"
                  aria-current={place === item.place ? "page" : undefined}
                  onClick={() => select(item.place)}
                >
                  <span className="career-dots-drawer-icon">
                    <item.Icon size={22} />
                    {item.badge}
                    {item.mark ? <span className="career-dots-rail-dot" data-mark={item.mark} aria-hidden /> : null}
                  </span>
                  {item.label}
                </BareButton>
              </AnimateIcon>
            ))}
          </nav>
          <div className="career-dots-drawer-foot">
            {background ? (
              <BareButton
                type="button"
                className="career-dots-drawer-place"
                aria-current={place === "background" ? "page" : undefined}
                onClick={() => select("background")}
              >
                <span className="career-dots-drawer-icon">
                  <HarperFace state={background.face} size={22} compact />
                  {background.mark ? <span className="career-dots-rail-dot" data-mark={background.mark} aria-hidden /> : null}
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
