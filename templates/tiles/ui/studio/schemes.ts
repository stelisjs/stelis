import { z } from "zod";

export const Colour = z.string().regex(/^#[0-9a-f]{6}$/);
export type Colour = z.infer<typeof Colour>;

export const COLOURS: Colour[] = [
  "#c2603f",
  "#b07420",
  "#6f7d2a",
  "#4f7a3f",
  "#23897d",
  "#1f6f9f",
  "#3f5fb5",
  "#8e5ea2",
  "#a3406f",
  "#5f7f8f",
];

export const DEFAULT_COLOUR: Colour = "#c2603f";

const ORDER_COLOURS = 4;

export const orderColour = (index: number) =>
  `var(--order-${(index % ORDER_COLOURS) + 1})`;

export const variablesOf = (colour: Colour): Record<string, string> => ({
  "--primary": colour,
  "--sidebar-primary": colour,
  "--order-1": `oklch(from ${colour} 0.58 0.13 h)`,
  "--order-2": `oklch(from ${colour} 0.58 0.13 calc(h + 70))`,
  "--order-3": `oklch(from ${colour} 0.58 0.13 calc(h - 70))`,
  "--order-4": `oklch(from ${colour} 0.58 0.13 calc(h + 160))`,
});
