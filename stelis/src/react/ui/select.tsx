"use client";

import { useChatPortal } from "../chat-portal.js";
import type { StyledProps } from "./utils.js";
import { cn } from "./utils.js";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { Select as SelectPrimitive } from "@base-ui/react/select";

function Select({ ...props }: StyledProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectValue({ ...props }: StyledProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({
  className,
  children,
  ...props
}: StyledProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "st:flex st:w-fit st:items-center st:justify-between st:gap-2 st:rounded-md st:border st:border-input st:bg-transparent st:px-3 st:py-2 st:text-sm st:whitespace-nowrap st:shadow-xs st:transition-[color,box-shadow] st:outline-none st:focus-visible:border-ring st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50 st:disabled:cursor-not-allowed st:disabled:opacity-50 st:aria-invalid:border-destructive st:aria-invalid:ring-destructive/20 st:data-[placeholder]:text-muted-foreground st:h-9 st:*:data-[slot=select-value]:line-clamp-1 st:*:data-[slot=select-value]:flex st:*:data-[slot=select-value]:items-center st:*:data-[slot=select-value]:gap-2 st:dark:bg-input/30 st:dark:hover:bg-input/50 st:dark:aria-invalid:ring-destructive/40 st:[&_svg]:pointer-events-none st:[&_svg]:shrink-0 st:[&_svg:not([class*='size-'])]:size-4 st:[&_svg:not([class*='text-'])]:text-muted-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon>
        <ChevronDownIcon className="st:size-4 st:opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  alignItemWithTrigger = false,
  align = "center",
  ...props
}: StyledProps<typeof SelectPrimitive.Popup> &
  Pick<
    StyledProps<typeof SelectPrimitive.Positioner>,
    "align" | "alignItemWithTrigger"
  >) {
  return (
    <SelectPrimitive.Portal container={useChatPortal()}>
      <SelectPrimitive.Positioner
        align={align}
        alignItemWithTrigger={alignItemWithTrigger}
        sideOffset={4}
        className="st:z-50"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          className={cn(
            "st:relative st:z-50 st:max-h-(--available-height) st:min-w-[8rem] st:origin-(--transform-origin) st:overflow-x-hidden st:overflow-y-auto st:rounded-md st:border st:bg-popover st:text-popover-foreground st:shadow-md st:data-[side=bottom]:slide-in-from-top-2 st:data-[side=left]:slide-in-from-right-2 st:data-[side=right]:slide-in-from-left-2 st:data-[side=top]:slide-in-from-bottom-2 st:data-[closed]:animate-out st:data-[closed]:fade-out-0 st:data-[closed]:zoom-out-95 st:data-[open]:animate-in st:data-[open]:fade-in-0 st:data-[open]:zoom-in-95",
            className,
          )}
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List className="st:p-1 st:min-w-(--anchor-width)">
            {children}
          </SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({
  className,
  children,
  ...props
}: StyledProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "st:relative st:flex st:w-full st:cursor-default st:items-center st:gap-2 st:rounded-sm st:py-1.5 st:pr-8 st:pl-2 st:text-sm st:outline-hidden st:select-none st:data-[highlighted]:bg-accent st:data-[highlighted]:text-accent-foreground st:data-[disabled]:pointer-events-none st:data-[disabled]:opacity-50 st:[&_svg]:pointer-events-none st:[&_svg]:shrink-0 st:[&_svg:not([class*='size-'])]:size-4 st:[&_svg:not([class*='text-'])]:text-muted-foreground st:*:[span]:last:flex st:*:[span]:last:items-center st:*:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <span
        data-slot="select-item-indicator"
        className="st:absolute st:right-2 st:flex st:size-3.5 st:items-center st:justify-center"
      >
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="st:size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: StyledProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "st:flex st:cursor-default st:items-center st:justify-center st:py-1",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon className="st:size-4" />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: StyledProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "st:flex st:cursor-default st:items-center st:justify-center st:py-1",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon className="st:size-4" />
    </SelectPrimitive.ScrollDownArrow>
  );
}
export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue };
