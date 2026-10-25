import type { Finish } from "../../events/schema.ts";

const euros = new Intl.NumberFormat("hr-HR", { style: "currency", currency: "EUR" });
const decimals = new Intl.NumberFormat("hr-HR", { maximumFractionDigits: 3 });

export const money = (amount: number) => euros.format(amount);
export const amount = (value: number) => decimals.format(value);
export const day = (at: string) => new Date(at).toLocaleDateString("hr-HR");
export const moment = (at: string) => new Date(at).toLocaleString("hr-HR");

export const FINISH_NAMES: Record<Finish, string> = { mat: "mat", sjaj: "sjajno" };

export function colourCount(colours: number) {
  if (colours === 1) return "1 boja";
  if (colours < 5) return `${colours} boje`;
  return `${colours} boja`;
}
