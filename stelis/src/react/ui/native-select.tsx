import * as React from "react";
import { cn } from "./utils.js";
import { ChevronDownIcon } from "lucide-react";

function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <div
      className="st:group/native-select st:relative st:w-fit st:has-[select:disabled]:opacity-50"
      data-slot="native-select-wrapper"
    >
      <select
        data-slot="native-select"
        className={cn(
          "st:h-9 st:w-full st:min-w-0 st:appearance-none st:rounded-md st:border st:border-input st:bg-transparent st:px-3 st:py-2 st:pr-9 st:text-sm st:shadow-xs st:transition-[color,box-shadow] st:outline-none st:selection:bg-primary st:selection:text-primary-foreground st:placeholder:text-muted-foreground st:disabled:pointer-events-none st:disabled:cursor-not-allowed st:dark:bg-input/30 st:dark:hover:bg-input/50",
          "st:focus-visible:border-ring st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50",
          "st:aria-invalid:border-destructive st:aria-invalid:ring-destructive/20 st:dark:aria-invalid:ring-destructive/40",
          className,
        )}
        {...props}
      />
      <ChevronDownIcon
        className="st:pointer-events-none st:absolute st:top-1/2 st:right-3.5 st:size-4 st:-translate-y-1/2 st:text-muted-foreground st:opacity-50 st:select-none"
        aria-hidden="true"
        data-slot="native-select-icon"
      />
    </div>
  );
}

function NativeSelectOption({ className, ...props }: React.ComponentProps<"option">) {
  return (
    <option
      data-slot="native-select-option"
      className={cn("st:bg-[Canvas] st:text-[CanvasText]", className)}
      {...props}
    />
  );
}

function NativeSelectOptGroup({ className, ...props }: React.ComponentProps<"optgroup">) {
  return (
    <optgroup
      data-slot="native-select-optgroup"
      className={cn("st:bg-[Canvas] st:text-[CanvasText]", className)}
      {...props}
    />
  );
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption };
