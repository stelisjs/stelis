import type { ComponentProps } from "react";
import { cn } from "./utils.js";

function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "st:flex st:field-sizing-content st:min-h-16 st:w-full st:rounded-md st:border st:border-input st:bg-transparent st:px-3 st:py-2 st:text-base st:shadow-xs st:transition-[color,box-shadow] st:outline-none st:placeholder:text-muted-foreground st:focus-visible:border-ring st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50 st:disabled:cursor-not-allowed st:disabled:opacity-50 st:aria-invalid:border-destructive st:aria-invalid:ring-destructive/20 st:md:text-sm st:dark:bg-input/30 st:dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
