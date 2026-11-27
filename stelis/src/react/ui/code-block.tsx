import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./utils.js";

const codeBlockVariants = cva(
  "st:group/code-block st:relative st:flex st:w-full st:min-w-0 st:flex-col st:overflow-hidden st:rounded-lg st:text-sm st:has-[>[data-slot=code-block-content]:focus-visible]:ring-3 st:has-[>[data-slot=code-block-content]:focus-visible]:ring-ring/50 st:data-[size=sm]:text-xs",
  {
    variants: {
      variant: {
        default:
          "st:border st:border-input st:text-foreground st:has-[>[data-slot=code-block-content]:focus-visible]:border-ring st:dark:bg-input/30",
        destructive:
          "st:border st:border-destructive/30 st:text-destructive st:dark:border-destructive/40",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function CodeBlock({
  className,
  variant = "default",
  size = "default",
  ...props
}: ComponentProps<"div"> &
  VariantProps<typeof codeBlockVariants> & { size?: "default" | "sm" }) {
  return (
    <div
      data-slot="code-block"
      data-variant={variant}
      data-size={size}
      className={cn(codeBlockVariants({ variant }), className)}
      {...props}
    />
  );
}

function CodeBlockContent({
  className,
  children,
  wrap = false,
  ...props
}: ComponentProps<"pre"> & { wrap?: boolean }) {
  return (
    <pre
      data-slot="code-block-content"
      data-wrap={wrap || undefined}
      dir="ltr"
      tabIndex={0}
      className={cn(
        "st:m-0 st:min-h-0 st:min-w-0 st:overflow-auto st:px-3 st:py-3 st:text-start st:font-mono st:leading-relaxed st:outline-none st:group-data-[size=sm]/code-block:px-2.5 st:group-data-[size=sm]/code-block:py-2.5 st:data-wrap:wrap-break-word st:data-wrap:whitespace-pre-wrap",
        className,
      )}
      {...props}
    >
      <code
        data-slot="code-block-code"
        className="st:grid st:min-h-lh st:min-w-max st:content-start st:in-data-wrap:min-w-0"
      >
        {children}
      </code>
    </pre>
  );
}

export { CodeBlock, CodeBlockContent };
