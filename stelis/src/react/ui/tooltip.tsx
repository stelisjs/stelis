"use client";

import { createContext, useContext, useId } from "react";
import { useChatPortal } from "../chat-portal.js";
import type { StyledProps } from "./utils.js";
import { cn } from "./utils.js";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";

function TooltipProvider({
  delay = 0,
  ...props
}: StyledProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delay={delay}
      {...props}
    />
  );
}

const TooltipId = createContext<string | undefined>(undefined);
function Tooltip({ ...props }: StyledProps<typeof TooltipPrimitive.Root>) {
  const id = useId();
  return (
    <TooltipId.Provider value={id}>
      <TooltipPrimitive.Root {...props} />
    </TooltipId.Provider>
  );
}

function TooltipTrigger({
  ...props
}: StyledProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      aria-describedby={useContext(TooltipId)}
      data-slot="tooltip-trigger"
      {...props}
    />
  );
}

function TooltipContent({
  className,
  align = "center",
  side = "bottom",
  sideOffset = 0,
  children,
  ...props
}: StyledProps<typeof TooltipPrimitive.Popup> &
  Pick<
    StyledProps<typeof TooltipPrimitive.Positioner>,
    "align" | "side" | "sideOffset"
  >) {
  return (
    <TooltipPrimitive.Portal container={useChatPortal()}>
      <TooltipPrimitive.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="st:z-50"
      >
        <TooltipPrimitive.Popup
          id={useContext(TooltipId)}
          role="tooltip"
          data-slot="tooltip-content"
          className={cn(
            "st:z-50 st:w-fit st:origin-(--transform-origin) st:animate-in st:rounded-md st:bg-foreground st:px-3 st:py-1.5 st:text-xs st:text-balance st:text-background st:fade-in-0 st:zoom-in-95 st:data-[side=bottom]:slide-in-from-top-2 st:data-[side=left]:slide-in-from-right-2 st:data-[side=right]:slide-in-from-left-2 st:data-[side=top]:slide-in-from-bottom-2 st:data-[closed]:animate-out st:data-[closed]:fade-out-0 st:data-[closed]:zoom-out-95",
            className,
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
