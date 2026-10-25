import type { Stock } from "../projections/catalogue.ts";
import type { Production } from "../projections/production.ts";
import type { PriceTier, Tile } from "../events/schema.ts";

export const CUTTING_WASTE = 0.1;
export const MESH_PER_SQM = 30;
export const DEFAULT_YIELD = 0.85;
export const DEFAULT_DAYS_PER_PIECE = 0.01;
export const BASE_DAYS = 42;

const DAY_MS = 24 * 60 * 60 * 1000;

export function piecesFor(areaSqm: number, tile: Pick<Tile, "piecesPerSqm">): number {
  return Math.ceil(Math.round(areaSqm * tile.piecesPerSqm * (1 + CUTTING_WASTE) * 1e6) / 1e6);
}

export function leastColours(tile: Pick<Tile, "pricing">): number {
  return Math.min(...tile.pricing.map((tier) => tier.colours));
}

export function tierFor(tile: Pick<Tile, "pricing">, colours: number): PriceTier {
  return tile.pricing.reduce((best, tier) =>
    tier.colours <= colours && tier.colours >= best.colours ? tier : best,
  );
}

export function priceFor(
  areaSqm: number,
  tile: Pick<Tile, "pricing" | "mesh">,
  colours: number,
  mesh: boolean,
): number {
  const perSqm =
    tierFor(tile, colours).pricePerSqm + (mesh && tile.mesh === "optional" ? MESH_PER_SQM : 0);
  return Math.round(areaSqm * (1 + CUTTING_WASTE) * perSqm * 100) / 100;
}

export function kilnYield(production: Production): number {
  let good = 0;
  let fired = 0;
  for (const batch of Object.values(production.batches)) {
    if (batch.good === undefined || batch.rejected === undefined) continue;
    good += batch.good;
    fired += batch.good + batch.rejected;
  }
  return fired === 0 ? DEFAULT_YIELD : good / fired;
}

export function piecesToMake(production: Production, pieces: number): number {
  return Math.ceil(pieces / kilnYield(production));
}

export function daysPerPiece(production: Production): number {
  let days = 0;
  let pieces = 0;
  for (const order of Object.values(production.orders)) {
    if (order.shippedAt === undefined) continue;
    days += (Date.parse(order.shippedAt) - Date.parse(order.placedAt)) / DAY_MS;
    pieces += order.pieces;
  }
  return pieces === 0 ? DEFAULT_DAYS_PER_PIECE : days / pieces;
}

export function piecesQueued(production: Production): number {
  return Object.values(production.orders)
    .filter((order) => order.shippedAt === undefined)
    .reduce((sum, order) => sum + order.pieces, 0);
}

export function leadTimeDays(production: Production, pieces: number): number {
  const making = piecesQueued(production) + piecesToMake(production, pieces);
  return BASE_DAYS + Math.ceil(making * daysPerPiece(production));
}

export function shortfall(material: Stock, pieces: number): number {
  return Math.max(0, Math.round((pieces * material.perPiece - material.onHand) * 1000) / 1000);
}

export function reorderQuantity(material: Stock): number | undefined {
  if (material.onHand > material.reorderLevel) return undefined;
  return Math.round((material.reorderLevel * 2 - material.onHand) * 1000) / 1000;
}
