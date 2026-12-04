"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CHAT_COMPOSER_PICKER_SURFACE_CLASS_NAME,
  ChatComposerPickerItemContent,
  type ChatComposerPickerItem,
  type ChatComposerPickerItemLayout,
} from "@/components/chat/ChatComposerPicker";
import { MuteButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Loader2, Plus } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { useRef, useState } from "react";

export type ChatComposerActionMenuItem = {
  disabled?: boolean;
  icon: ReactNode;
  id: string;
  label: string;
  loading?: boolean;
  onSelect: () => void;
  sectionLabel?: string;
  subtext?: string;
  subtextLayout?: ChatComposerPickerItemLayout;
  trailingText?: string;
};

type ChatComposerActionMenuProps = {
  align?: "start" | "center" | "end";
  alignOffset?: number;
  animated?: boolean;
  className?: string;
  contentClassName?: string;
  disabled?: boolean;
  items: ChatComposerActionMenuItem[];
  onItemSelect?: (item: ChatComposerActionMenuItem) => void;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
  sideOffset?: number;
  /** lg: touch-sized menu (more padding, rounder, larger rows), as on mobile. */
  size?: "md" | "lg";
  trigger?: ReactNode;
  triggerIcon?: ReactNode;
  triggerAriaLabel?: string;
};

export function ChatComposerActionMenu({
  align = "start",
  alignOffset,
  animated = true,
  className,
  contentClassName,
  disabled = false,
  items,
  onItemSelect,
  onOpenChange,
  open: controlledOpen,
  sideOffset = 10,
  size = "md",
  trigger,
  triggerIcon,
  triggerAriaLabel = "추가 메뉴 열기",
}: ChatComposerActionMenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const openedWithPointerRef = useRef(false);
  const open = controlledOpen ?? internalOpen;
  const large = size === "lg";

  const handleOpenChange = (nextOpen: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange} modal={false}>
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <MuteButton
            aria-label={triggerAriaLabel}
            className={cn("rounded-pill text-neutral-muted", className)}
            disabled={disabled}
            onPointerDown={() => {
              openedWithPointerRef.current = true;
            }}
            size="md"
            type="button"
            variant="transparent"
          >
            {triggerIcon ?? <Plus className="h-5 w-5" />}
          </MuteButton>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        alignOffset={alignOffset}
        side="top"
        sideOffset={sideOffset}
        onCloseAutoFocus={(event) => {
          if (!openedWithPointerRef.current) return;
          event.preventDefault();
          window.requestAnimationFrame(() => {
            openedWithPointerRef.current = false;
          });
        }}
        className={cn(
          "w-[min(320px,calc(100vw-32px))] p-0 text-neutral-primary",
          CHAT_COMPOSER_PICKER_SURFACE_CLASS_NAME,
          large && "rounded-[24px]",
          animated
            ? "data-[state=open]:duration-200 data-[state=closed]:duration-150 data-[state=closed]:slide-out-to-bottom-2 data-[side=top]:slide-in-from-bottom-3"
            : "data-[state=open]:!animate-none data-[state=closed]:!animate-none",
          contentClassName
        )}
      >
        <div
          className={cn(
            "min-h-0 overflow-y-auto",
            large ? "px-1.5 py-2.5" : "px-1 py-1"
          )}
        >
          {items.map((item, index) => {
            const previousSection = items[index - 1]?.sectionLabel;
            const showSection =
              Boolean(item.sectionLabel) &&
              item.sectionLabel !== previousSection;
            const pickerItem: ChatComposerPickerItem = {
              disabled: item.disabled || item.loading,
              icon: item.loading ? (
                <Loader2 className="animate-spin" />
              ) : (
                item.icon
              ),
              id: item.id,
              onSelect: item.onSelect,
              subText: item.subtext,
              text: item.label,
              trailingText: item.trailingText,
              type: "action",
            };

            return (
              <Fragment key={item.id}>
                {showSection ? (
                  <>
                    {index > 0 ? (
                      <DropdownMenuSeparator className="mx-1 my-1" />
                    ) : null}
                    <DropdownMenuLabel
                      className={cn(
                        "flex w-full items-center overflow-hidden whitespace-nowrap py-0 font-normal text-neutral-primary/50",
                        large ? "h-9 px-3" : "h-8 px-2"
                      )}
                    >
                      <ChatComposerPickerItemContent
                        item={{
                          id: `section-${item.sectionLabel}`,
                          text: item.sectionLabel ?? "",
                          type: "text",
                        }}
                        size={size}
                      />
                    </DropdownMenuLabel>
                  </>
                ) : null}
                <DropdownMenuItem
                  className={cn(
                    "mb-0.5 flex w-full cursor-pointer flex-row items-center justify-start gap-0 overflow-hidden whitespace-nowrap border-0 text-left shadow-none last:mb-0 focus-visible:ring-inset focus-visible:ring-offset-0",
                    large ? "rounded-2xl px-3" : "rounded-lg px-2",
                    item.subtextLayout === "stacked"
                      ? large
                        ? "min-h-14 py-2"
                        : "min-h-12 py-1.5"
                      : large
                        ? "h-11 py-0"
                        : "h-8 py-0"
                  )}
                  disabled={pickerItem.disabled}
                  onPointerDown={(event) => event.preventDefault()}
                  onSelect={() => {
                    onItemSelect?.(item);
                    item.onSelect();
                  }}
                  variant="sm"
                >
                  <ChatComposerPickerItemContent
                    item={pickerItem}
                    layout={item.subtextLayout}
                    size={size}
                  />
                </DropdownMenuItem>
              </Fragment>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
