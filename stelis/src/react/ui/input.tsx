import type { ComponentProps } from "react";
import { cn } from "./utils.js";

function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "st:h-9 st:w-full st:min-w-0 st:rounded-md st:border st:border-input st:bg-transparent st:px-3 st:py-1 st:text-base st:shadow-xs st:transition-[color,box-shadow] st:outline-none st:selection:bg-primary st:selection:text-primary-foreground st:file:inline-flex st:file:h-7 st:file:border-0 st:file:bg-transparent st:file:text-sm st:file:font-medium st:file:text-foreground st:placeholder:text-muted-foreground st:disabled:pointer-events-none st:disabled:cursor-not-allowed st:disabled:opacity-50 st:md:text-sm st:dark:bg-input/30",
        "st:focus-visible:border-ring st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50",
        "st:aria-invalid:border-destructive st:aria-invalid:ring-destructive/20 st:dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
