import type { Proizvodnja } from "../projections/production.ts";
import type { Upit, Prodaja } from "../projections/sales.ts";

export type Faza =
  | "novo"
  | "u pripremi"
  | "ponudeno"
  | "odbijeno"
  | "u izradi"
  | "isporuceno"
  | "otkazano";

export function stageOf(
  sales: Prodaja,
  production: Proizvodnja,
  enquiry: Upit,
): Faza {
  const quote = enquiry.ponudaId ? sales.ponude[enquiry.ponudaId] : undefined;
  if (!quote) {
    return "novo";
  }
  if (quote.status === "nacrt") {
    return "u pripremi";
  }
  if (quote.status === "poslana") {
    return "ponudeno";
  }
  if (quote.status === "odbijena") {
    return "odbijeno";
  }
  const order = quote.narudzbaId
    ? production.narudzbe[quote.narudzbaId]
    : undefined;
  if (order?.otkazana) {
    return "otkazano";
  }
  return order?.isporucena ? "isporuceno" : "u izradi";
}
