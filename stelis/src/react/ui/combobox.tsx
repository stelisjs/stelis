"use client";

import { useChatPortal } from "../chat-portal.js";
import type { StyledProps } from "./utils.js";
import { cn } from "./utils.js";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";

function Combobox<Value, Multiple extends boolean | undefined = false>({
  ...props
}: ComboboxPrimitive.Root.Props<Value, Multiple>) {
  return <ComboboxPrimitive.Root data-slot="combobox" {...props} />;
}

function ComboboxValue({
  ...props
}: StyledProps<typeof ComboboxPrimitive.Value>) {
  return <ComboboxPrimitive.Value data-slot="combobox-value" {...props} />;
}

function ComboboxTrigger({
  className,
  children,
  ...props
}: StyledProps<typeof ComboboxPrimitive.Trigger>) {
  return (
    <ComboboxPrimitive.Trigger
      data-slot="combobox-trigger"
      className={cn(
        "st:flex st:w-fit st:items-center st:justify-between st:gap-2 st:rounded-md st:border st:border-input st:bg-transparent st:px-3 st:py-2 st:text-sm st:whitespace-nowrap st:shadow-xs st:transition-[color,box-shadow] st:outline-none st:focus-visible:border-ring st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50 st:disabled:cursor-not-allowed st:disabled:opacity-50 st:aria-invalid:border-destructive st:aria-invalid:ring-destructive/20 st:h-9 st:dark:bg-input/30 st:dark:hover:bg-input/50 st:dark:aria-invalid:ring-destructive/40 st:[&_svg]:pointer-events-none st:[&_svg]:shrink-0 st:[&_svg:not([class*='size-'])]:size-4 st:[&_svg:not([class*='text-'])]:text-muted-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <ComboboxPrimitive.Icon>
        <ChevronDownIcon className="st:size-4 st:opacity-50" />
      </ComboboxPrimitive.Icon>
    </ComboboxPrimitive.Trigger>
  );
}

function ComboboxContent({
  className,
  children,
  align = "center",
  ...props
}: StyledProps<typeof ComboboxPrimitive.Popup> &
  Pick<StyledProps<typeof ComboboxPrimitive.Positioner>, "align">) {
  return (
    <ComboboxPrimitive.Portal container={useChatPortal()}>
      <ComboboxPrimitive.Positioner
        align={align}
        sideOffset={4}
        className="st:z-50"
      >
        <ComboboxPrimitive.Popup
          data-slot="combobox-content"
          className={cn(
            "st:relative st:z-50 st:flex st:max-h-(--available-height) st:min-w-[12rem] st:origin-(--transform-origin) st:flex-col st:overflow-hidden st:rounded-md st:border st:bg-popover st:text-popover-foreground st:shadow-md st:data-[side=bottom]:slide-in-from-top-2 st:data-[side=top]:slide-in-from-bottom-2 st:data-[closed]:animate-out st:data-[closed]:fade-out-0 st:data-[closed]:zoom-out-95 st:data-[open]:animate-in st:data-[open]:fade-in-0 st:data-[open]:zoom-in-95",
            className,
          )}
          {...props}
        >
          {children}
        </ComboboxPrimitive.Popup>
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

function ComboboxInput({
  className,
  ...props
}: StyledProps<typeof ComboboxPrimitive.Input>) {
  return (
    <div
      data-slot="combobox-input-wrapper"
      className="st:flex st:h-9 st:items-center st:gap-2 st:border-b st:px-3"
    >
      <SearchIcon className="st:size-4 st:shrink-0 st:opacity-50" />
      <ComboboxPrimitive.Input
        data-slot="combobox-input"
        className={cn(
          "st:flex st:h-9 st:w-full st:rounded-md st:bg-transparent st:py-3 st:text-sm st:outline-hidden st:placeholder:text-muted-foreground st:disabled:cursor-not-allowed st:disabled:opacity-50",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function ComboboxList({
  className,
  ...props
}: StyledProps<typeof ComboboxPrimitive.List>) {
  return (
    <ComboboxPrimitive.List
      data-slot="combobox-list"
      className={cn("st:max-h-64 st:overflow-y-auto st:p-1", className)}
      {...props}
    />
  );
}

function ComboboxEmpty({
  className,
  ...props
}: StyledProps<typeof ComboboxPrimitive.Empty>) {
  return (
    <ComboboxPrimitive.Empty
      data-slot="combobox-empty"
      className={cn(
        "st:py-6 st:text-center st:text-sm st:text-muted-foreground st:empty:hidden",
        className,
      )}
      {...props}
    />
  );
}

function ComboboxGroup({
  ...props
}: StyledProps<typeof ComboboxPrimitive.Group>) {
  return <ComboboxPrimitive.Group data-slot="combobox-group" {...props} />;
}

function ComboboxGroupLabel({
  className,
  ...props
}: StyledProps<typeof ComboboxPrimitive.GroupLabel>) {
  return (
    <ComboboxPrimitive.GroupLabel
      data-slot="combobox-group-label"
      className={cn(
        "st:text-muted-foreground st:px-2 st:py-1.5 st:text-xs",
        className,
      )}
      {...props}
    />
  );
}

const ComboboxCollection = ComboboxPrimitive.Collection;

function ComboboxItem({
  className,
  children,
  ...props
}: StyledProps<typeof ComboboxPrimitive.Item>) {
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      className={cn(
        "st:relative st:flex st:w-full st:cursor-default st:items-center st:gap-2 st:rounded-sm st:py-1.5 st:pr-8 st:pl-2 st:text-sm st:outline-hidden st:select-none st:data-[highlighted]:bg-accent st:data-[highlighted]:text-accent-foreground st:data-[disabled]:pointer-events-none st:data-[disabled]:opacity-50",
        className,
      )}
      {...props}
    >
      <span
        data-slot="combobox-item-indicator"
        className="st:absolute st:right-2 st:flex st:size-3.5 st:items-center st:justify-center"
      >
        <ComboboxPrimitive.ItemIndicator>
          <CheckIcon className="st:size-4" />
        </ComboboxPrimitive.ItemIndicator>
      </span>
      {children}
    </ComboboxPrimitive.Item>
  );
}

export {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
};
