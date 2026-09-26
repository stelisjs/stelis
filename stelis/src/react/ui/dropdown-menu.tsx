"use client";

import { useChatPortal } from "../chat-portal.js";
import type { StyledProps } from "./utils.js";
import { cn } from "./utils.js";
import { CheckIcon } from "lucide-react";
import { Menu as DropdownMenuPrimitive } from "@base-ui/react/menu";

function DropdownMenu({ ...props }: StyledProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />;
}

function DropdownMenuTrigger({ ...props }: StyledProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

function DropdownMenuContent({
  className,
  align = "center",
  side = "bottom",
  sideOffset = 4,
  ...props
}: StyledProps<typeof DropdownMenuPrimitive.Popup> &
  Pick<StyledProps<typeof DropdownMenuPrimitive.Positioner>, "align" | "side" | "sideOffset">) {
  return (
    <DropdownMenuPrimitive.Portal container={useChatPortal()}>
      <DropdownMenuPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="st:z-50"
      >
        <DropdownMenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn(
            "st:z-50 st:max-h-(--available-height) st:min-w-[8rem] st:origin-(--transform-origin) st:overflow-x-hidden st:overflow-y-auto st:rounded-md st:border st:bg-popover st:p-1 st:text-popover-foreground st:shadow-md st:data-[side=bottom]:slide-in-from-top-2 st:data-[side=left]:slide-in-from-right-2 st:data-[side=right]:slide-in-from-left-2 st:data-[side=top]:slide-in-from-bottom-2 st:data-[closed]:animate-out st:data-[closed]:fade-out-0 st:data-[closed]:zoom-out-95 st:data-[open]:animate-in st:data-[open]:fade-in-0 st:data-[open]:zoom-in-95",
            className,
          )}
          {...props}
        />
      </DropdownMenuPrimitive.Positioner>
    </DropdownMenuPrimitive.Portal>
  );
}

function DropdownMenuItem({ className, ...props }: StyledProps<typeof DropdownMenuPrimitive.Item>) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(
        "st:relative st:flex st:cursor-default st:items-center st:gap-2 st:rounded-sm st:px-2 st:py-1.5 st:text-sm st:outline-hidden st:select-none st:data-[highlighted]:bg-accent st:data-[highlighted]:text-accent-foreground st:data-[disabled]:pointer-events-none st:data-[disabled]:opacity-50 st:[&_svg]:pointer-events-none st:[&_svg]:shrink-0 st:[&_svg:not([class*='size-'])]:size-4 st:[&_svg:not([class*='text-'])]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: StyledProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        "st:relative st:flex st:cursor-default st:items-center st:gap-2 st:rounded-sm st:py-1.5 st:pr-2 st:pl-8 st:text-sm st:outline-hidden st:select-none st:data-[highlighted]:bg-accent st:data-[highlighted]:text-accent-foreground st:data-[disabled]:pointer-events-none st:data-[disabled]:opacity-50 st:[&_svg]:pointer-events-none st:[&_svg]:shrink-0 st:[&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      checked={checked}
      {...props}
    >
      <span className="st:pointer-events-none st:absolute st:left-2 st:flex st:size-3.5 st:items-center st:justify-center">
        <DropdownMenuPrimitive.CheckboxItemIndicator>
          <CheckIcon className="st:size-4" />
        </DropdownMenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuTrigger,
};
