import type { VrstaPlocice } from "../../events/schema.ts";
import { boja } from "../../utils/format.ts";

const decimals = new Intl.NumberFormat("hr-HR", { maximumFractionDigits: 3 });

export const amount = (value: number) => decimals.format(value);
export const moment = (at: string) => new Date(at).toLocaleString("hr-HR");

export const colourCount = (colours: number) => `${colours} ${boja(colours)}`;

const cm = (mm: number) => amount(mm / 10);

export const dimensionsOf = (vrsta: VrstaPlocice) =>
  `${cm(vrsta.sirinaMm)} × ${cm(vrsta.visinaMm)} cm, debljina ${cm(vrsta.debljinaMm)} cm`;
