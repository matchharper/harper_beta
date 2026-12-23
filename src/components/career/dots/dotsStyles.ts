import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * The shared controls, as Tailwind classes in one place. A control's look is decided here and only here: the
 * places that use one pick a variant and may add where it sits (margins, alignment), never how it looks. Change a
 * value here and every button, chip or tab follows.
 *
 * Components wrap these (DotsButton, DotsChip, DotsSegment, DotsPillTabs, DotsSearchField, DotsIconButton in
 * CareerDotsControls.tsx and DotsIcon.tsx). The class functions are exported for the few elements a component cannot
 * be, such as a Radix trigger that must be the button itself, or a link styled as a button.
 *
 * `!` on transitions: the shared rule for every button (career-floating-sky.css) sets transition outside
 * Tailwind's layer, so without it the rule wins.
 */
const PRESS =
  "!transition-[background-color,color,opacity,box-shadow,scale] !duration-(--career-dots-fast) !ease-dots";
/**
 * What floats over the page and lets it show through, blurred: Harper's panel X, the name tag under the chat's avatar.
 * Edit the values here; the name tag repeats hover and press as group- classes (CareerDotsChatHeader.tsx NAME).
 */
export const DOTS_FLOAT = {
  rest: cn(
    // bg: white at 60%, so what is behind shows through.
    "bg-white/50",
    // border: a hairline that holds the edge over a white page.
    "border border-black/5",
    // shadow: a white highlight along the top edge inside (inner), then a soft drop shadow outside.
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.8),0_2px_6px_rgb(0_0_0/0.04),0_6px_16px_rgb(0_0_0/0.06)]",
    // backdrop: what is behind, blurred 4px and a little more saturated. 8px left nothing readable.
    "backdrop-blur-[2px] backdrop-saturate-150"
  ),
  // hover: the white more solid (75%), the shadow a little deeper.
  hover:
    "hover:bg-white/75 hover:shadow-[inset_0_1px_0_rgb(255_255_255/0.8),0_2px_8px_rgb(0_0_0/0.06),0_8px_20px_rgb(0_0_0/0.08)]",
  // press: more solid again (90%).
  press: "active:bg-white/90",
};

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dots-focus";

/** The pill button. default: ink on soft grey · primary: white on ink, the one action colour · ghost: quiet words. */
export const dotsButton = cva(
  cn(
    "career-dots-button inline-flex flex-none items-center justify-center gap-1.5 rounded-full whitespace-nowrap",
    "font-dots-medium tracking-[-0.1px]",
    PRESS,
    FOCUS,
    "not-disabled:active:scale-97 disabled:cursor-default disabled:opacity-40",
    // On a phone every button is at least 44px tall, its words 14px.
    "max-md:min-h-11 max-md:text-sm",
    // An icon inside is 18px; a trailing one (a menu's chevron) is smaller and quieter.
    "[&>svg]:size-[18px] [&>svg]:flex-none",
    "[&>svg[data-trailing]]:-ml-0.5 [&>svg[data-trailing]]:size-3.5 [&>svg[data-trailing]]:opacity-65"
  ),
  {
    variants: {
      variant: {
        default:
          "bg-dots-soft text-dots-ink not-disabled:hover:bg-dots-soft-hover",
        primary: "bg-dots-ink text-white not-disabled:hover:bg-dots-ink-hover",
        ghost: "bg-transparent text-dots-secondary not-disabled:hover:text-dots-ink",
        // On a grey surface (a quote in the composer) or beside a black one: white with a hairline edge.
        white: "bg-white text-dots-ink shadow-dots-ring not-disabled:hover:bg-dots-white-hover",
      },
      size: {
        xs: "h-[30px] px-3 text-[13px]",
        sm: "h-8 px-[13px] text-[13px] max-md:px-[18px]",
        md: "h-9 px-4 text-sm max-md:px-[18px]",
        lg: "h-11 px-5 text-[15px]",
      },
    },
    // A quiet button has no surface at any size, so its sides are narrow.
    compoundVariants: [{ variant: "ghost", className: "px-1 max-md:px-1.5" }],
    defaultVariants: { variant: "default", size: "sm" },
  }
);
export type DotsButtonVariants = VariantProps<typeof dotsButton>;

/** A filter that is on or off; on is filled in ink. `aria-pressed` (or `data-active`) carries the state. */
export const dotsChip = cn(
  "career-dots-chip group/chip inline-flex items-center gap-1.5 h-8 px-[13px] rounded-full whitespace-nowrap",
  "bg-white text-[13px] font-dots-medium tracking-[-0.1px] text-dots-ink shadow-dots-ring",
  "max-md:h-11 max-md:px-[18px] max-md:text-sm",
  PRESS,
  FOCUS,
  "not-aria-pressed:not-aria-selected:not-data-active:hover:bg-dots-white-hover",
  "aria-pressed:bg-dots-ink aria-pressed:text-white aria-pressed:shadow-none",
  "aria-selected:bg-dots-ink aria-selected:text-white aria-selected:shadow-none",
  "data-active:bg-dots-ink data-active:text-white data-active:shadow-none"
);
/** The number on a chip; light on a chip that is on. */
export const dotsChipCount =
  "text-xs tabular-nums text-dots-tertiary group-aria-pressed/chip:text-white/65 group-data-active/chip:text-white/65";
/** The thin line between groups of chips. */
export const dotsChipDivider = "h-5 w-px bg-dots-border";

/** A count beside a name (a tab, a stage, a row). */
export const dotsCount =
  "text-xs font-dots-medium tabular-nums text-dots-secondary";

/**
 * The round icon buttons: `ghost` shows its disc on hover (bars, rows, menus); `raised` is a white disc on a shadow
 * (a panel's close button); `plain` is a flat white disc that lifts on hover (on a grey surface). Sizes: xs 28px
 * (in a quote) · sm 32px (beside a chat message) · md 36px (44px on a phone) · lg 40px. The icon inside is a DotsIcon "control"
 * (20px), "inline" (16px) at xs.
 */
export const dotsIconButton = cva(
  cn(
    "relative grid flex-none place-items-center rounded-full text-dots-icon",
    FOCUS
  ),
  {
    variants: {
      variant: {
        ghost: cn(
          "hover:bg-dots-fill hover:text-dots-ink aria-pressed:text-dots-ink",
          "data-[state=open]:bg-dots-fill data-[state=open]:text-dots-ink"
        ),
        // Hover makes the white more solid, a press more again.
        raised: cn(
          DOTS_FLOAT.rest,
          DOTS_FLOAT.hover,
          DOTS_FLOAT.press,
          "hover:text-dots-ink"
        ),
        // On a grey surface (a quote in the composer): a flat white disc that lifts only on hover.
        plain: "bg-white hover:text-dots-ink hover:shadow-dots-1",
      },
      size: { xs: "size-7", sm: "size-8", md: "size-9 max-md:size-11", lg: "size-10" },
      // A press shrinks it a little, as the rail's places do. still: and nothing else moves, not even the shared 1px
      // press nudge (career-floating-sky.css).
      still: {
        false: cn(PRESS, "active:scale-94"),
        true: cn(PRESS, "active:scale-94 active:!translate-none"),
      },
    },
    defaultVariants: { variant: "ghost", size: "md", still: false },
  }
);
export type DotsIconButtonVariants = VariantProps<typeof dotsIconButton>;
