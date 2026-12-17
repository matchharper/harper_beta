import type { ComponentProps, ComponentType, CSSProperties, MouseEventHandler, ReactNode } from "react";
import type { VariantProps } from "class-variance-authority";
import { forwardRef } from "react";
import { AnimateIcon } from "@animate-ui/react/icons";
import { BareButton } from "@/components/ui/button";
import { Tooltips } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { dotsIconButton } from "./dotsStyles";

/**
 * Every icon in theme B is a Hugeicons icon drawn through DotsIcon: one of animate-ui's (src/components/animate-ui/
 * icons/hugeicons/, which move on hover), or any other icon of @hugeicons/core-free-icons through hugeicon() in the
 * same folder (`hugeicon(Archive02Icon)`, no motion), so there is one set. Never import lucide-react in theme B.
 *
 * An icon takes its colour from the control around it (currentColor); `tone` is for an icon standing on its own.
 */
export type DotsIconSource = ComponentType<{
  size?: number;
  className?: string;
  style?: CSSProperties;
  animateOnHover?: boolean;
}>;

/** Size and stroke. One stroke (1.75) everywhere; tabs are the one heavier variant. */
const VARIANTS = {
  /** The desktop's left rail only; the phone drawer's rows use control. */
  nav: { size: 24, stroke: 1.6 },
  /** Inside a round button, a menu or a row. */
  control: { size: 20, stroke: 1.75 },
  /** Icon-only tabs (Harper panel). */
  tab: { size: 20, stroke: 2.1 },
  /** Beside a line of text, in small buttons and spinners. */
  inline: { size: 16, stroke: 1.75 },
  /** Inside a small status mark (a step's ✓ or ✕). */
  small: { size: 14, stroke: 2 },
  /** Large and alone: a file kind on a card, an empty state. */
  display: { size: 28, stroke: 1.5 },
} as const;

const TONES = {
  current: "",
  icon: "text-dots-icon",
  ink: "text-dots-ink",
  muted: "text-dots-secondary",
  faint: "text-dots-tertiary",
} as const;

export type DotsIconVariant = keyof typeof VARIANTS;

export function DotsIcon({
  icon: Icon,
  variant = "control",
  tone = "current",
  spin = false,
  animateOnHover,
  className,
  ...rest
}: {
  icon: DotsIconSource;
  variant?: DotsIconVariant;
  tone?: keyof typeof TONES;
  /** A spinner: turns without stopping. */
  spin?: boolean;
  /** Moves on its own hover, where no button around it does (AnimateIcon). */
  animateOnHover?: boolean;
  className?: string;
} & { [data: `data-${string}`]: string | undefined }) {
  const { size, stroke } = VARIANTS[variant];
  return (
    <Icon
      {...rest}
      aria-hidden
      size={size}
      animateOnHover={animateOnHover}
      // Inline so no stylesheet's svg rule can change it.
      style={{ strokeWidth: stroke }}
      className={cn("flex-none", TONES[tone], spin && "animate-spin motion-reduce:animate-none", className)}
    />
  );
}

/**
 * The one round icon button of theme B, with its tooltip; its look is dotsIconButton (dotsStyles.ts). The icon moves
 * on hover if it has a motion of its own.
 */
type DotsIconButtonVariants = VariantProps<typeof dotsIconButton>;

type DotsIconButtonProps = Omit<ComponentProps<typeof BareButton>, "children" | "aria-label"> & {
  icon: DotsIconSource;
  /** Read aloud and shown as the tooltip. */
  label: string;
  variant?: NonNullable<DotsIconButtonVariants["variant"]>;
  /** xs 28px · sm 32px · md 36px · lg 40px; a raised button is lg unless said. */
  size?: NonNullable<DotsIconButtonVariants["size"]>;
  /** Off where a tooltip would cover what the button acts on. */
  tooltip?: boolean;
  /** Quieter motion: the icon does not play on hover and a press does not nudge it down; it still shrinks a little. */
  still?: boolean;
  tooltipSide?: "top" | "bottom" | "left" | "right";
  onClick?: MouseEventHandler<HTMLButtonElement>;
  children?: ReactNode;
};

export const DotsIconButton = forwardRef<HTMLButtonElement, DotsIconButtonProps>(function DotsIconButton(
  { icon, label, variant = "ghost", size, tooltip = true, tooltipSide = "bottom", still = false, className, ...props },
  ref
) {
  const body = (
    <BareButton
      ref={ref}
      type="button"
      aria-label={label}
      className={cn(dotsIconButton({ variant, size: size ?? (variant === "raised" ? "lg" : "md"), still }), className)}
      {...props}
    >
      {/* The 28px button holds the 16px icon; every other size the 20px one. */}
      <DotsIcon icon={icon} variant={size === "xs" ? "inline" : "control"} />
    </BareButton>
  );
  const button = still ? (
    body
  ) : (
    <AnimateIcon animateOnHover asChild>
      {body}
    </AnimateIcon>
  );
  return tooltip ? (
    <Tooltips text={label} side={tooltipSide}>
      {button}
    </Tooltips>
  ) : (
    button
  );
});
