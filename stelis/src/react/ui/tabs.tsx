"use client";

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn, type StyledProps } from "./utils.js";

function Tabs({ className, ...props }: StyledProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn("st:flex st:min-h-0 st:flex-col", className)}
      {...props}
    />
  );
}

function TabsList({
  className,
  ...props
}: StyledProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        "st:inline-flex st:min-w-0 st:items-center st:gap-1",
        className,
      )}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ...props
}: StyledProps<typeof TabsPrimitive.Tab>) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "st:inline-flex st:h-8 st:shrink-0 st:items-center st:gap-1.5 st:rounded-lg st:px-2.5 st:text-sm st:font-medium st:whitespace-nowrap st:text-muted-foreground st:outline-none st:transition-[color,box-shadow] st:hover:text-foreground st:focus-visible:ring-[3px] st:focus-visible:ring-ring/50 st:data-[active]:bg-background st:data-[active]:text-foreground st:data-[active]:shadow-xs st:[&_svg]:pointer-events-none st:[&_svg]:size-4 st:[&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({
  className,
  ...props
}: StyledProps<typeof TabsPrimitive.Panel>) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("st:min-h-0 st:flex-1 st:outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
