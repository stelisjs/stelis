import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils.js";

const buttonVariants = cva(
  "st:inline-flex st:shrink-0 st:items-center st:justify-center st:gap-2 st:rounded-md st:text-sm st:font-medium st:whitespace-nowrap st:transition-all st:outline-none st:focus-visible:border-ring st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50 st:disabled:pointer-events-none st:disabled:opacity-50 st:aria-invalid:border-destructive st:aria-invalid:ring-destructive/20 st:dark:aria-invalid:ring-destructive/40 st:[&_svg]:pointer-events-none st:[&_svg]:shrink-0 st:[&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "st:bg-primary st:text-primary-foreground st:hover:bg-primary/90",
        outline:
          "st:border st:bg-background st:shadow-xs st:hover:bg-accent st:hover:text-accent-foreground st:dark:border-input st:dark:bg-input/30 st:dark:hover:bg-input/50",
        secondary:
          "st:bg-secondary st:text-secondary-foreground st:hover:bg-secondary/80",
        ghost:
          "st:hover:bg-accent st:hover:text-accent-foreground st:dark:hover:bg-accent/50",
      },
      size: {
        default: "st:h-9 st:px-4 st:py-2 st:has-[>svg]:px-3",
        sm: "st:h-8 st:gap-1.5 st:rounded-md st:px-3 st:has-[>svg]:px-2.5",
        icon: "st:size-9",
        "icon-sm": "st:size-8",
        "icon-xs": "st:size-7",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button };
