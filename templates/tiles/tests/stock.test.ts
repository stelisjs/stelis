import { describe, expect, test } from "vitest";
import { availableOf, bucketOf, needFor, shortfall } from "../domain/stock.ts";
import type { Zaliha } from "../projections/catalogue.ts";
import type { Narudzba, Proizvodnja } from "../projections/production.ts";

const clay: Zaliha = {
  materijalId: "m",
  naziv: "Clay",
  jedinica: "kg",
  koristiSeZa: "izrada",
  poKomadu: { arabesque: 0.5 },
  naStanju: 40,
  uUpotrebi: 10,
  rezervirano: {},
};

const glaze: Zaliha = {
  ...clay,
  materijalId: "g",
  koristiSeZa: "glaziranje",
  poKomadu: { arabesque: 0.1 },
};

const tiles = { t: { vrstaId: "arabesque" }, o: { vrstaId: "oval" } };

const order = (
  orderId: string,
  pieces: number,
  placedAt: string,
  shippedAt?: string,
): Narudzba => ({
  narudzbaId: orderId,
  ponudaId: "q",
  klijentId: `c-${orderId}`,
  plocicaId: "t",
  boje: ["004"],
  povrsina: "sjaj",
  komada: pieces,
  zaprimljena: placedAt,
  isporucena: shippedAt,
});

const production: Proizvodnja = {
  narudzbe: {
    later: order("later", 50, "2026-01-02T00:00:00.000Z"),
    first: order("first", 100, "2026-01-01T00:00:00.000Z"),
    shipped: order("shipped", 30, "2025-12-01T00:00:00.000Z", "2025-12-20T00:00:00.000Z"),
  },
  izrade: {
    unfired: { serijaId: "unfired", vrstaId: "arabesque", komada: 20, zapoceta: "" },
    fired: {
      serijaId: "fired",
      vrstaId: "arabesque",
      komada: 50,
      zapoceta: "",
      pecenje: { ispravnih: 47, skartiranih: 3, timestamp: "" },
    },
  },
  glaziranja: {
    glazing: {
      serijaId: "glazing",
      narudzbaId: "first",
      vrstaId: "arabesque",
      komada: 10,
      tehnika: "sprej",
      zapoceto: "",
    },
  },
  biskvit: { arabesque: 37 },
};

describe("minding stock", () => {
  test("keeps what is in use out of the free stock", () => {
    expect(availableOf(clay)).toBe(30);
    expect(shortfall(clay, "arabesque", 100)).toBe(20);
    expect(shortfall(clay, "arabesque", 60)).toBe(0);
    expect(shortfall(clay, "oval", 1000)).toBe(0);
  });

  test("hands the bisque on the shelf to open orders, oldest first", () => {
    const bucket = bucketOf(production, tiles, "arabesque");
    expect(bucket).toMatchObject({ naStanju: 37, uIzradi: 20 });
    expect(bucket.udjeli).toEqual([
      {
        narudzbaId: "first",
        klijentId: "c-first",
        komada: 90,
        naStanju: 37,
        uIzradi: 20,
        nedostaje: 33,
      },
      {
        narudzbaId: "later",
        klijentId: "c-later",
        komada: 50,
        naStanju: 0,
        uIzradi: 0,
        nedostaje: 50,
      },
    ]);
  });

  test("needs clay for the pieces still to make and glaze for every piece still to glaze", () => {
    expect(needFor(clay, bucketOf(production, tiles, "arabesque"))).toBe(41.5);
    expect(needFor(glaze, bucketOf(production, tiles, "arabesque"))).toBe(14);
    expect(needFor(clay, bucketOf(production, tiles, "oval"))).toBe(0);
  });
});
