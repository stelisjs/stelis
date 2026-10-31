import { describe, expect, test } from "vitest";
import {
  daysPerPiece,
  kilnYield,
  leadTimeDays,
  leastColours,
  piecesFor,
  piecesToMake,
  priceFor,
  tierFor,
} from "../domain/estimate.ts";
import { noProduction, type Narudzba, type Proizvodnja } from "../projections/production.ts";

const order = (
  orderId: string,
  pieces: number,
  placedAt: string,
  shippedAt?: string,
): Narudzba => ({
  narudzbaId: orderId,
  ponudaId: "q",
  klijentId: "c",
  plocicaId: "t",
  boje: ["004"],
  povrsina: "sjaj",
  komada: pieces,
  zaprimljena: placedAt,
  isporucena: shippedAt,
});

const pecenje = (ispravnih: number, skartiranih: number) => ({
  ispravnih,
  skartiranih,
  timestamp: "2026-01-06T00:00:00.000Z",
});

const history: Proizvodnja = {
  narudzbe: {
    shipped: order("shipped", 100, "2026-01-01T00:00:00.000Z", "2026-01-21T00:00:00.000Z"),
    open: order("open", 50, "2026-02-01T00:00:00.000Z"),
  },
  izrade: {
    a: { serijaId: "a", vrstaId: "v", komada: 200, zapoceta: "", pecenje: pecenje(180, 20) },
  },
  glaziranja: {
    b: {
      serijaId: "b",
      narudzbaId: "shipped",
      vrstaId: "v",
      komada: 100,
      tehnika: "sprej",
      zapoceto: "",
      pecenje: pecenje(95, 5),
    },
  },
  biskvit: {},
};

describe("sizing an enquiry", () => {
  const fishScale = {
    cijene: [
      { brojBoja: 1, cijenaPoM2: 310 },
      { brojBoja: 2, cijenaPoM2: 325 },
      { brojBoja: 3, cijenaPoM2: 340 },
    ],
  };
  const wave = {
    cijene: [
      { brojBoja: 2, cijenaPoM2: 430 },
      { brojBoja: 3, cijenaPoM2: 460 },
      { brojBoja: 5, cijenaPoM2: 500 },
    ],
  };

  test("adds a tenth for cuts", () => {
    expect(piecesFor(2, { komadaPoM2: 115 })).toBe(253);
    expect(priceFor(2, fishScale, 1)).toBe(682);
  });

  test("prices by the highest tier at or under the colours chosen", () => {
    expect(tierFor(fishScale, 2).cijenaPoM2).toBe(325);
    expect(tierFor(wave, 4).cijenaPoM2).toBe(460);
    expect(tierFor(wave, 6).cijenaPoM2).toBe(500);
    expect(tierFor(wave, 1).cijenaPoM2).toBe(430);
    expect(leastColours(wave)).toBe(2);
    expect(priceFor(1, wave, 4)).toBe(506);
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
    expect(kilnYield(history)).toBeCloseTo(0.9 * 0.95);
    expect(daysPerPiece(history)).toBeCloseTo(0.2);
    expect(piecesToMake(history, 100)).toBe(117);
    expect(leadTimeDays(history, 100)).toBe(42 + Math.ceil((50 + 117) * 0.2));
  });
});
