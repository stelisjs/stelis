import { boja } from "../../utils/format.ts";

const decimals = new Intl.NumberFormat("hr-HR", { maximumFractionDigits: 3 });

export const amount = (value: number) => decimals.format(value);
export const moment = (at: string) => new Date(at).toLocaleString("hr-HR");

export const colourCount = (colours: number) => `${colours} ${boja(colours)}`;
