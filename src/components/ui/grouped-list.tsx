import { Slot } from "@radix-ui/react-slot";
import { createContext, useContext, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A page that draws grouped lists its own way (theme B's settings page) gives the look here, so the lists inside
 * the settings sections it shows take it without each section knowing the page.
 */
export const GroupedListLookContext = createContext<{
  list?: string;
  row?: string;
  description?: string;
}>({});

type ListPartProps = ComponentPropsWithoutRef<"div"> & { asChild?: boolean };

export function GroupedList({ asChild, className, ...props }: ListPartProps) {
  const Component = asChild ? Slot : "div";
  const look = useContext(GroupedListLookContext);
  return (
    <Component
      className={cn(
        "min-w-0 divide-y divide-neutral-1000-a05 rounded-card bg-card-selected px-5",
        look.list,
        className
      )}
      {...props}
    />
  );
}

export function GroupedListRow({
  asChild,
  className,
  ...props
}: ListPartProps) {
  const Component = asChild ? Slot : "div";
  const look = useContext(GroupedListLookContext);
  return (
    <Component
      className={cn(
        "relative flex min-h-[52px] w-full items-center gap-5 py-3 text-left text-[15px] font-normal text-neutral-primary",
        look.row,
        className
      )}
      {...props}
    />
  );
}

export function GroupedListText({
  title,
  description,
  titleId,
  descriptionId,
}: {
  title: ReactNode;
  description?: ReactNode;
  titleId?: string;
  descriptionId?: string;
}) {
  const look = useContext(GroupedListLookContext);
  return (
    <span className="min-w-0 flex-1">
      <span id={titleId} className="block leading-6">
        {title}
      </span>
      {description != null && (
        <span
          id={descriptionId}
          className={cn("mt-0.5 block whitespace-pre-line text-[13px] leading-5 text-neutral-600", look.description)}
        >
          {description}
        </span>
      )}
    </span>
  );
}
