"use client";

import type { ComponentProps } from "react";
import { cn } from "./utils.js";

function Label({ className, ...props }: ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn(
        "st:flex st:items-center st:gap-2 st:text-sm st:leading-none st:font-medium st:select-none st:group-data-[disabled=true]:pointer-events-none st:group-data-[disabled=true]:opacity-50 st:peer-disabled:cursor-not-allowed st:peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
