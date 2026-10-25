import { describe, expect, test } from "vitest";
import {
  daysPerPiece,
  kilnYield,
  leadTimeDays,
  leastColours,
  piecesFor,
  piecesToMake,
  priceFor,
  reorderQuantity,
  shortfall,
  tierFor,
} from "../domain/estimate.ts";
import {
  noProduction,
  type Batch,
  type Order,
  type Production,
} from "../projections/production.ts";

const order = (orderId: string, pieces: number, placedAt: string, shippedAt?: string): Order => ({
  orderId,
  quoteId: "q",
  customerId: "c",
  tileId: "t",
  colours: ["004"],
  finish: "sjaj",
  pieces,
  placedAt,
  shippedAt,
});

const batch = (batchId: string, good: number, rejected: number): Batch => ({
  batchId,
  orderId: "o",
  pieces: good + rejected,
  kilnDate: "2026-01-05",
  good,
  rejected,
  firedAt: "2026-01-06T00:00:00.000Z",
});

const history: Production = {
  orders: {
    shipped: order("shipped", 100, "2026-01-01T00:00:00.000Z", "2026-01-21T00:00:00.000Z"),
    open: order("open", 50, "2026-02-01T00:00:00.000Z"),
  },
  batches: { a: batch("a", 170, 30), b: batch("b", 90, 10) },
};

describe("sizing an enquiry", () => {
  const fishScale = {
    pricing: [
      { colours: 1, pricePerSqm: 310 },
      { colours: 2, pricePerSqm: 325 },
      { colours: 3, pricePerSqm: 340 },
    ],
    mesh: "optional" as const,
  };
  const wave = {
    pricing: [
      { colours: 2, pricePerSqm: 430 },
      { colours: 3, pricePerSqm: 460 },
      { colours: 5, pricePerSqm: 500 },
    ],
    mesh: "none" as const,
  };

  test("adds a tenth for cuts", () => {
    expect(piecesFor(2, { piecesPerSqm: 115 })).toBe(253);
    expect(priceFor(2, fishScale, 1, false)).toBe(682);
  });

  test("prices by the highest tier at or under the colours chosen", () => {
    expect(tierFor(fishScale, 2).pricePerSqm).toBe(325);
    expect(tierFor(wave, 4).pricePerSqm).toBe(460);
    expect(tierFor(wave, 6).pricePerSqm).toBe(500);
    expect(tierFor(wave, 1).pricePerSqm).toBe(430);
    expect(leastColours(wave)).toBe(2);
    expect(priceFor(1, wave, 4, false)).toBe(506);
  });

  test("adds mesh backing only where the tile offers it", () => {
    expect(priceFor(1, fishScale, 1, true)).toBe(374);
    expect(priceFor(1, wave, 2, true)).toBe(473);
  });
});

describe("predicting the kiln", () => {
  test("falls back to defaults before anything has shipped", () => {
    expect(kilnYield(noProduction)).toBe(0.85);
    expect(daysPerPiece(noProduction)).toBe(0.01);
    expect(piecesToMake(noProduction, 253)).toBe(298);
    expect(leadTimeDays(noProduction, 253)).toBe(45);
  });

  test("learns yield and pace from firings and shipped orders", () => {
    expect(kilnYield(history)).toBeCloseTo(260 / 300);
    expect(daysPerPiece(history)).toBeCloseTo(0.2);
    expect(piecesToMake(history, 100)).toBe(116);
    expect(leadTimeDays(history, 100)).toBe(42 + Math.ceil((50 + 116) * 0.2));
  });
});

describe("minding stock", () => {
  const clay = {
    materialId: "m",
    name: "Clay",
    unit: "kg",
    perPiece: 0.6,
    reorderLevel: 60,
  };

  test("reports what a batch is short of", () => {
    expect(shortfall({ ...clay, onHand: 240 }, 500)).toBe(60);
    expect(shortfall({ ...clay, onHand: 240 }, 100)).toBe(0);
  });

  test("suggests an order once stock reaches the reorder level", () => {
    expect(reorderQuantity({ ...clay, onHand: 240 })).toBeUndefined();
    expect(reorderQuantity({ ...clay, onHand: 60 })).toBe(60);
    expect(reorderQuantity({ ...clay, onHand: 10 })).toBe(110);
  });
});
