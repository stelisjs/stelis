"use client";

import type { StyledProps } from "./utils.js";
import { cn } from "./utils.js";
import { CheckIcon } from "lucide-react";
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";

function Checkbox({
  className,
  ...props
}: StyledProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "st:peer st:size-4 st:shrink-0 st:rounded-[4px] st:border st:border-input st:shadow-xs st:transition-shadow st:outline-none st:focus-visible:border-ring st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50 st:data-[disabled]:cursor-not-allowed st:data-[disabled]:opacity-50 st:aria-invalid:border-destructive st:aria-invalid:ring-destructive/20 st:data-[checked]:border-primary st:data-[checked]:bg-primary st:data-[checked]:text-primary-foreground st:dark:bg-input/30 st:dark:aria-invalid:ring-destructive/40 st:dark:data-[checked]:bg-primary",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="st:grid st:place-content-center st:text-current st:transition-none"
      >
        <CheckIcon className="st:size-3.5" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
