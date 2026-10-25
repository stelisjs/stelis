import type { Production } from "../projections/production.ts";
import type { Enquiry, Sales } from "../projections/sales.ts";

export type Stage = "new" | "drafting" | "quoted" | "declined" | "in production" | "shipped";

export function stageOf(sales: Sales, production: Production, enquiry: Enquiry): Stage {
  const quote = enquiry.quoteId ? sales.quotes[enquiry.quoteId] : undefined;
  if (!quote) return "new";
  if (quote.status === "draft") return "drafting";
  if (quote.status === "sent") return "quoted";
  if (quote.status === "declined") return "declined";
  const order = quote.orderId ? production.orders[quote.orderId] : undefined;
  return order?.shippedAt ? "shipped" : "in production";
}
