import { ChevronRightIcon } from "lucide-react";
import type { ComponentProps } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./collapsible.js";
import { cn, type StyledProps } from "./utils.js";

function Trace({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="trace"
      className={cn(
        "st:flex st:w-full st:min-w-0 st:flex-col st:gap-2 st:*:has-[>[data-slot=trace-line]]:flex st:*:has-[>[data-slot=trace-line]]:w-fit st:*:has-[>[data-slot=trace-line]]:max-w-full st:*:has-[>[data-slot=trace-line]]:min-w-0 st:*:has-[>[data-slot=trace-line]]:rounded-md st:*:has-[>[data-slot=trace-line]]:text-left st:*:has-[>[data-slot=trace-line]]:outline-none st:*:has-[>[data-slot=trace-line]]:focus-visible:ring-3 st:*:has-[>[data-slot=trace-line]]:focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    />
  );
}

function TraceLine({
  className,
  status,
  ...props
}: ComponentProps<"span"> & {
  status?: "running" | "error" | "pending";
}) {
  return (
    <span
      data-slot="trace-line"
      data-status={status}
      className={cn(
        "st:flex st:w-fit st:max-w-full st:min-w-0 st:items-center st:gap-2 st:text-sm st:text-muted-foreground st:transition-colors st:in-[a,button]:cursor-pointer st:in-[a:hover,button:hover]:text-foreground st:data-[status=error]:text-destructive st:data-[status=error]:in-[a:hover,button:hover]:text-destructive st:data-[status=pending]:opacity-60 st:data-[status=running]:*:data-[slot=trace-title]:shimmer",
        className,
      )}
      {...props}
    />
  );
}

function TraceIcon({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="trace-icon"
      aria-hidden="true"
      className={cn(
        "st:flex st:size-4 st:shrink-0 st:items-center st:justify-center st:[&_svg]:pointer-events-none st:[&_svg:not([class*='size-'])]:size-4 st:[[data-slot=trace-title]~&]:-ml-1",
        className,
      )}
      {...props}
    />
  );
}

function TraceTitle({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="trace-title"
      className={cn(
        "st:min-w-0 st:truncate st:motion-reduce:shimmer-none",
        className,
      )}
      {...props}
    />
  );
}

function TraceCollapsible({
  className,
  ...props
}: Omit<StyledProps<typeof Collapsible>, "open"> &
  (
    | { open?: undefined }
    | {
        open: boolean;
        onOpenChange: NonNullable<
          StyledProps<typeof Collapsible>["onOpenChange"]
        >;
      }
  )) {
  return (
    <Collapsible
      data-slot="trace-collapsible"
      className={cn("st:flex st:w-full st:min-w-0 st:flex-col", className)}
      {...props}
    />
  );
}

function TraceCollapsibleTrigger({
  className,
  children,
  ...props
}: StyledProps<typeof CollapsibleTrigger>) {
  return (
    <CollapsibleTrigger
      data-slot="trace-collapsible-trigger"
      className={cn(
        "st:group/trace-collapsible-trigger st:flex st:w-fit st:max-w-full st:min-w-0 st:cursor-pointer st:items-center st:gap-1 st:rounded-md st:text-left st:text-muted-foreground st:transition-colors st:outline-none st:hover:text-foreground st:focus-visible:ring-3 st:focus-visible:ring-ring/50 st:has-[[data-status=error]]:text-destructive",
        className,
      )}
      {...props}
    >
      {children}
      <TraceIcon className="st:transition-transform st:group-aria-expanded/trace-collapsible-trigger:rotate-90">
        <ChevronRightIcon />
      </TraceIcon>
    </CollapsibleTrigger>
  );
}

function TraceCollapsibleContent({
  className,
  children,
  ...props
}: StyledProps<typeof CollapsibleContent>) {
  return (
    <CollapsibleContent
      data-slot="trace-collapsible-content"
      className="st:h-(--collapsible-panel-height) st:min-w-0 st:overflow-hidden st:transition-[height] st:duration-200 st:data-ending-style:h-0 st:data-starting-style:h-0"
      {...props}
    >
      <div
        data-slot="trace-collapsible-content-inner"
        className={cn(
          "st:mt-2 st:mb-1 st:ml-[calc(--spacing(2)-1px)] st:min-w-0 st:border-l st:pr-1 st:pl-4 st:leading-relaxed st:wrap-break-word st:text-muted-foreground",
          className,
        )}
      >
        {children}
      </div>
    </CollapsibleContent>
  );
}

export {
  Trace,
  TraceLine,
  TraceIcon,
  TraceTitle,
  TraceCollapsible,
  TraceCollapsibleTrigger,
  TraceCollapsibleContent,
};
