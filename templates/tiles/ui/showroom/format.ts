import { leastColours, tierFor } from "../../events/estimate.ts";
import type { Finish, Tile } from "../../events/schema.ts";

const euro = new Intl.NumberFormat("hr-HR", {
  style: "currency",
  currency: "EUR",
});
const whole = new Intl.NumberFormat("hr-HR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

export const money = (amount: number) => euro.format(amount);
export const perSqm = (amount: number) => `${whole.format(amount)} / m²`;
export const day = (iso: string) => new Date(iso).toLocaleDateString("hr-HR");
export const cm = (length: number) => `${length.toLocaleString("hr-HR")} cm`;

export const FINISH_NAMES: Record<Finish, string> = { mat: "mat", sjaj: "sjajno" };

export function priceFrom(tile: Pick<Tile, "pricing" | "collection">): string {
  const from = perSqm(tierFor(tile, leastColours(tile)).pricePerSqm);
  return tile.pricing.length > 1 || tile.collection === "reljefne" ? `od ${from}` : from;
}

const boja = (count: number) => (count === 1 || count >= 5 ? "boja" : "boje");

export function tierLabel(colours: number, upTo: number): string {
  if (upTo === 1) return "jednobojne";
  if (upTo > colours) return `${colours} do ${upTo} ${boja(upTo)}`;
  return `${colours} ${boja(colours)}`;
}

export function colourRange(least: number, most: number): string {
  if (least === most) return least === 1 ? "jedna boja" : `${least} ${boja(least)}`;
  return `od ${least} do ${most} ${boja(most)}`;
}
