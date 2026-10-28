import { chartColour } from "../../domain/colourChart.ts";
import { leastColours, tierFor } from "../../domain/estimate.ts";
import type { Tile } from "../../events/schema.ts";
import { boja } from "../../utils/format.ts";

const whole = new Intl.NumberFormat("hr-HR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

export const hex = (code: string) => chartColour(code)?.hex ?? "transparent";
export const perSqm = (amount: number) => `${whole.format(amount)} / m²`;
export const cm = (length: number) => `${length.toLocaleString("hr-HR")} cm`;

export function priceFrom(tile: Pick<Tile, "pricing" | "collection">): string {
  const from = perSqm(tierFor(tile, leastColours(tile)).pricePerSqm);
  return tile.pricing.length > 1 || tile.collection === "reljefne" ? `od ${from}` : from;
}

export function tierLabel(colours: number, upTo: number): string {
  if (upTo === 1) return "jednobojne";
  if (upTo > colours) return `${colours} do ${upTo} ${boja(upTo)}`;
  return `${colours} ${boja(colours)}`;
}

export function colourRange(least: number, most: number): string {
  if (least === most) return least === 1 ? "jedna boja" : `${least} ${boja(least)}`;
  return `od ${least} do ${most} ${boja(most)}`;
}
export const moment = (at: string) =>
  new Date(at).toLocaleString("hr-HR", { dateStyle: "short", timeStyle: "short" });
