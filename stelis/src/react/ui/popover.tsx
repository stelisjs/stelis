"use client";

import { useChatPortal } from "../chat-portal.js";
import type { StyledProps } from "./utils.js";
import { cn } from "./utils.js";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

function Popover({ ...props }: StyledProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({
  ...props
}: StyledProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverContent({
  className,
  align = "center",
  side = "bottom",
  sideOffset = 4,
  ...props
}: StyledProps<typeof PopoverPrimitive.Popup> &
  Pick<
    StyledProps<typeof PopoverPrimitive.Positioner>,
    "align" | "side" | "sideOffset"
  >) {
  return (
    <PopoverPrimitive.Portal container={useChatPortal()}>
      <PopoverPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="st:z-50"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            "st:z-50 st:w-72 st:origin-(--transform-origin) st:rounded-md st:border st:bg-popover st:p-4 st:text-popover-foreground st:shadow-md st:outline-hidden st:data-[side=bottom]:slide-in-from-top-2 st:data-[side=left]:slide-in-from-right-2 st:data-[side=right]:slide-in-from-left-2 st:data-[side=top]:slide-in-from-bottom-2 st:data-[closed]:animate-out st:data-[closed]:fade-out-0 st:data-[closed]:zoom-out-95 st:data-[open]:animate-in st:data-[open]:fade-in-0 st:data-[open]:zoom-in-95",
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
export { Popover, PopoverContent, PopoverTrigger };
