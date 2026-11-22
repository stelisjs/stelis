import { COLOUR_CHART } from "../../domain/colourChart.ts";
import { leastColours } from "../../domain/estimate.ts";
import type { PlocicaUKatalogu } from "../../projections/catalogue.ts";
import {
  arabesqueId,
  carvedReliefId,
  curveId,
  fishScaleId,
  lineaId,
  moduleId,
  mouldedReliefId,
  ovalId,
  waveId,
} from "../../seedData.ts";

const CURATED: Record<string, string[]> = {
  [arabesqueId]: ["004"],
  [ovalId]: ["023"],
  [fishScaleId]: ["012"],
  [lineaId]: ["019"],
  [moduleId]: ["026", "001"],
  [curveId]: ["020", "016"],
  [waveId]: ["010", "026"],
  [mouldedReliefId]: ["023"],
  [carvedReliefId]: ["018"],
};

function distance(a: string, b: string): number {
  const channels = (hex: string) =>
    [16, 8, 0].map((shift) => (parseInt(hex.slice(1), 16) >> shift) & 255);
  const [x, y] = [channels(a), channels(b)];
  return x.reduce((sum, value, i) => sum + (value - y[i]!) ** 2, 0);
}

export function colourOrder(tile: PlocicaUKatalogu): string[] {
  const curated = CURATED[tile.plocicaId] ?? [];
  const nearest = COLOUR_CHART.toSorted(
    (a, b) => distance(a.hex, tile.boja) - distance(b.hex, tile.boja),
  ).map((colour) => colour.code);
  return [...curated, ...nearest.filter((code) => !curated.includes(code))];
}

export function defaultColours(tile: PlocicaUKatalogu): string[] {
  const count = Math.max(
    leastColours(tile),
    CURATED[tile.plocicaId]?.length ?? 0,
  );
  return colourOrder(tile).slice(0, Math.min(count, tile.najviseBoja));
}
