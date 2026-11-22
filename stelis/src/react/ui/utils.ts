import type { ComponentProps, ElementType } from "react";
import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const merge = extendTailwindMerge({ prefix: "st" });
export function cn(...inputs: ClassValue[]) {
  return merge(clsx(inputs));
}

export type StyledProps<T extends ElementType> = Omit<
  ComponentProps<T>,
  "className"
> & {
  className?: string;
};
