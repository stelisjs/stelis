import { chartColour } from "../../domain/colourChart.ts";
import { leastColours, tierFor } from "../../domain/estimate.ts";
import type { Plocica } from "../../events/schema.ts";
import { boja } from "../../utils/format.ts";

const whole = new Intl.NumberFormat("hr-HR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

export const hex = (code: string) => chartColour(code)?.hex ?? "transparent";
export const perSqm = (amount: number) => `${whole.format(amount)} / m²`;

export function priceFrom(tile: Pick<Plocica, "cijene" | "kolekcija">): string {
  const from = perSqm(tierFor(tile, leastColours(tile)).cijenaPoM2);
  return tile.cijene.length > 1 || tile.kolekcija === "reljefne"
    ? `od ${from}`
    : from;
}

export function tierLabel(colours: number, upTo: number): string {
  if (upTo === 1) {
    return "jednobojne";
  }
  if (upTo > colours) {
    return `${colours} do ${upTo} ${boja(upTo)}`;
  }
  return `${colours} ${boja(colours)}`;
}

export function colourRange(least: number, most: number): string {
  if (least === most) {
    return least === 1 ? "jedna boja" : `${least} ${boja(least)}`;
  }
  return `od ${least} do ${most} ${boja(most)}`;
}
export const moment = (at: string) =>
  new Date(at).toLocaleString("hr-HR", {
    dateStyle: "short",
    timeStyle: "short",
  });
