import type { Proizvodnja } from "../projections/production.ts";
import type {
  CjenovniRazred,
  Plocica,
  VrstaPlocice,
} from "../events/schema.ts";

export const CUTTING_WASTE = 0.1;
export const DEFAULT_YIELD = 0.85;
export const DEFAULT_DAYS_PER_PIECE = 0.01;
export const BASE_DAYS = 42;

const DAY_MS = 24 * 60 * 60 * 1000;

export function piecesFor(
  areaSqm: number,
  vrsta: Pick<VrstaPlocice, "komadaPoM2">,
): number {
  return Math.ceil(
    Math.round(areaSqm * vrsta.komadaPoM2 * (1 + CUTTING_WASTE) * 1e6) / 1e6,
  );
}

export function leastColours(tile: Pick<Plocica, "cijene">): number {
  return Math.min(...tile.cijene.map((tier) => tier.brojBoja));
}

export function tierFor(
  tile: Pick<Plocica, "cijene">,
  colours: number,
): CjenovniRazred {
  return tile.cijene.reduce((best, tier) =>
    tier.brojBoja <= colours && tier.brojBoja >= best.brojBoja ? tier : best,
  );
}

export function priceFor(
  areaSqm: number,
  tile: Pick<Plocica, "cijene">,
  colours: number,
): number {
  return (
    Math.round(
      areaSqm * (1 + CUTTING_WASTE) * tierFor(tile, colours).cijenaPoM2 * 100,
    ) / 100
  );
}

function firingYield(
  serije: { pecenje?: { ispravnih: number; skartiranih: number } }[],
) {
  let good = 0;
  let fired = 0;
  for (const { pecenje } of serije) {
    if (!pecenje) {
      continue;
    }
    good += pecenje.ispravnih;
    fired += pecenje.ispravnih + pecenje.skartiranih;
  }
  return fired === 0 ? undefined : good / fired;
}

export function kilnYield(production: Proizvodnja): number {
  const bisque = firingYield(Object.values(production.izrade));
  const glaze = firingYield(Object.values(production.glaziranja));
  if (bisque === undefined && glaze === undefined) {
    return DEFAULT_YIELD;
  }
  return (bisque ?? 1) * (glaze ?? 1);
}

export function piecesToMake(production: Proizvodnja, pieces: number): number {
  return Math.ceil(pieces / kilnYield(production));
}

export function daysPerPiece(production: Proizvodnja): number {
  let days = 0;
  let pieces = 0;
  for (const order of Object.values(production.narudzbe)) {
    if (order.isporucena === undefined) {
      continue;
    }
    days +=
      (Date.parse(order.isporucena) - Date.parse(order.zaprimljena)) / DAY_MS;
    pieces += order.komada;
  }
  return pieces === 0 ? DEFAULT_DAYS_PER_PIECE : days / pieces;
}

export function piecesQueued(production: Proizvodnja): number {
  return Object.values(production.narudzbe)
    .filter(
      (order) => order.isporucena === undefined && order.otkazana === undefined,
    )
    .reduce((sum, order) => sum + order.komada, 0);
}

export function leadTimeDays(production: Proizvodnja, pieces: number): number {
  const making = piecesQueued(production) + piecesToMake(production, pieces);
  return BASE_DAYS + Math.ceil(making * daysPerPiece(production));
}
