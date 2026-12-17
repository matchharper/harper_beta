import type { ReactNode } from "react";
import { BareButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { useCareerHarperWorking } from "@/hooks/career/useCareerHarperWorking";
import { useIsMobile } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { CareerDotsAvatar } from "./CareerDotsAvatar";
import { DOTS_FLOAT } from "./dotsStyles";

/*
 * Every look of the chat's avatar is in the class strings below. Plain classes are the phone (its top bar, where the
 * avatar hangs smaller); `md:` is the desktop chat, where it flies up out of the way while Harper's panel is open.
 */

/**
 * The circle and the tag under it. Each casts its own shadow: a filter here would cut the tag off from the chat behind
 * it, and its blur would have nothing to blur.
 */
const IDENTITY = cn(
  // A press does not shrink it.
  "group pointer-events-auto flex flex-col items-center self-start rounded-full text-dots-ink",
  "mt-2 md:mt-0"
);

/** On a desktop, the face and name fly up and fade while Harper's panel (with its own face) is open. */
const FLY_UP = cn(
  "md:[transition:translate_var(--career-dots-base)_var(--career-dots-ease),opacity_var(--career-dots-base)_var(--career-dots-ease)]",
  "md:aria-pressed:pointer-events-none md:aria-pressed:invisible",
  "md:aria-pressed:-translate-y-20 md:aria-pressed:opacity-0",
  "md:aria-pressed:[transition:translate_140ms_cubic-bezier(0.4,0,1,1),opacity_140ms_cubic-bezier(0.4,0,1,1),visibility_0s_140ms]",
  "motion-reduce:!transition-none"
);

/** The round avatar: 42px on a phone, 48px on a desktop, a hairline edge. The face in it is in FACE_SIZE. */
const AVATAR =
  "relative z-2 grid size-[42px] md:size-12 place-items-center rounded-full border border-dots-border bg-white shadow-dots-1";

/** The face's width in the avatar, in px: the face sizes itself in script, so it cannot follow `md:`. */
const FACE_SIZE = { phone: 28, desktop: 34 } as const;

/** The name tag: its top edge tucks 4px under the circle; dark while Harper's panel is open. */
const NAME = cn(
  "relative z-1 rounded-full px-2.5 font-semibold tracking-[-0.1px]",
  DOTS_FLOAT.rest,
  "-mt-1.5 py-1.5 text-sm leading-4 leading-[18px]",
  "transition-colors duration-(--career-dots-fast) ease-dots",
  // DOTS_FLOAT's hover and press, on the whole avatar button rather than the tag alone.
  "group-not-aria-pressed:group-hover:bg-white/75 group-not-aria-pressed:group-active:bg-white/90",
  "group-not-aria-pressed:group-hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.8),0_2px_8px_rgb(0_0_0/0.06),0_8px_20px_rgb(0_0_0/0.08)]",
  "group-aria-pressed:bg-dots-ink group-aria-pressed:text-white"
);

/** The avatar and name as the chat shows them, also for previews of it (the ball dev modal). */
export function DotsChatIdentity({
  avatar,
  className,
}: {
  avatar: ReactNode;
  className?: string;
}) {
  return (
    <>
      <span className={cn(AVATAR, className)} aria-hidden>
        {avatar}
      </span>
      <span className={`${NAME}`}>Harper</span>
    </>
  );
}

export const DOTS_CHAT_IDENTITY_CLASS = IDENTITY;

/**
 * The top of theme B's chat, as muse.ai shows who you are talking to: a round avatar in the middle of the top
 * edge with the name on a small tag under it. Pressing it opens Harper's own panel beside the chat (what is
 * scheduled, what it did, what it wrote up), and pressing it again puts the panel away.
 */
export function CareerDotsChatHeader({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  const t = useCareerT();
  // A reply the server runs leaves the chat's own pending flags off, so the face reads the wider signal.
  const working = useCareerHarperWorking();
  const phone = useIsMobile();
  return (
    <div className="pointer-events-none z-6 flex justify-center md:absolute md:inset-x-0 md:top-0 md:h-24 md:pt-2">
      <BareButton
        type="button"
        className={cn(IDENTITY, FLY_UP)}
        aria-pressed={open}
        aria-label={t("career.dots.harper.open", "Harper가 하는 일 보기")}
        onClick={onToggle}
      >
        <DotsChatIdentity
          avatar={
            <CareerDotsAvatar
              state={working ? "thinking" : "idle"}
              size={phone ? 42 : 48}
              faceSize={phone ? FACE_SIZE.phone : FACE_SIZE.desktop}
            />
          }
        />
      </BareButton>
    </div>
  );
}
