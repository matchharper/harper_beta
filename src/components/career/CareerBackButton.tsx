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
      className={cn("size-8 shrink-0 p-0", className)}
    >
      <ChevronLeft
        aria-hidden
        className={cn("size-4 shrink-0", iconClassName)}
        strokeWidth={1.6}
      />
    </MuteButton>
  );
}
