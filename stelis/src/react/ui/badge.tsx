import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils.js";

const badgeVariants = cva(
  "st:inline-flex st:w-fit st:shrink-0 st:items-center st:justify-center st:gap-1 st:overflow-hidden st:rounded-full st:border st:border-transparent st:px-2 st:py-0.5 st:text-xs st:font-medium st:whitespace-nowrap st:[&>svg]:pointer-events-none st:[&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "st:bg-primary st:text-primary-foreground",
        secondary: "st:bg-secondary st:text-secondary-foreground",
        destructive:
          "st:bg-destructive st:text-white st:dark:bg-destructive/60",
        outline: "st:border-border st:text-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  ...props
}: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge };
