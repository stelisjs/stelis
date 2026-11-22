"use client";

import { useChatPortal } from "../chat-portal.js";
import type { StyledProps } from "./utils.js";
import { cn } from "./utils.js";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

function Dialog({ ...props }: StyledProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({
  ...props
}: StyledProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  ...props
}: StyledProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal {...props} container={useChatPortal()} />;
}

function DialogOverlay({
  className,
  ...props
}: StyledProps<typeof DialogPrimitive.Backdrop>) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "st:fixed st:inset-0 st:z-50 st:bg-black/50 st:data-[closed]:animate-out st:data-[closed]:fade-out-0 st:data-[open]:animate-in st:data-[open]:fade-in-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  ...props
}: StyledProps<typeof DialogPrimitive.Popup>) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "st:fixed st:top-[50%] st:left-[50%] st:z-50 st:grid st:w-full st:max-w-[calc(100%-2rem)] st:translate-x-[-50%] st:translate-y-[-50%] st:gap-4 st:rounded-lg st:border st:bg-background st:p-6 st:shadow-lg st:duration-200 st:outline-none st:data-[closed]:animate-out st:data-[closed]:fade-out-0 st:data-[closed]:zoom-out-95 st:data-[open]:animate-in st:data-[open]:fade-in-0 st:data-[open]:zoom-in-95 st:sm:max-w-lg",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

function DialogTitle({
  className,
  ...props
}: StyledProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("st:text-lg st:leading-none st:font-semibold", className)}
      {...props}
    />
  );
}
export { Dialog, DialogContent, DialogTitle, DialogTrigger };
