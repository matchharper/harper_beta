import { ChevronLeft } from "lucide-react";
import { MuteButton, type MuteButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type CareerBackButtonProps = Omit<
  MuteButtonProps,
  "asChild" | "children" | "size" | "variant"
> & {
  "aria-label": string;
  iconClassName?: string;
};

export function CareerBackButton({
  className,
  iconClassName,
  ...props
}: CareerBackButtonProps) {
  return (
    <MuteButton
      {...props}
      variant="glass"
      className={cn(
        "size-(--career-topbar-control-height) shrink-0 p-0",
        className
      )}
    >
      <ChevronLeft
        aria-hidden
        className={cn("size-4 shrink-0", iconClassName)}
        strokeWidth={1.6}
      />
    </MuteButton>
  );
}

export function CareerMobileBackButton({
  className,
  iconClassName,
  ...props
}: CareerBackButtonProps) {
  return (
    <CareerBackButton
      {...props}
      className={cn(
        // Centered in the mobile top bar's content row (its height minus 8px padding above and below), as the tabs are.
        "career-mobile-back fixed top-[calc(max(0.5rem,env(safe-area-inset-top))+(var(--career-topbar-height)-1rem-var(--career-topbar-control-height))/2)] left-2 z-40",
        className
      )}
      iconClassName={cn("size-5", iconClassName)}
    />
  );
}
