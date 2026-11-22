import type { Zaliha } from "../projections/catalogue.ts";
import type { Proizvodnja } from "../projections/production.ts";
import type { Plocica } from "../events/schema.ts";

export const round = (value: number) => Math.round(value * 1000) / 1000;

export const availableOf = (stock: Zaliha) =>
  round(stock.naStanju - stock.uUpotrebi);

export interface Udio {
  narudzbaId: string;
  klijentId: string;
  komada: number;
  naStanju: number;
  uIzradi: number;
  nedostaje: number;
}

export interface StanjeVrste {
  vrstaId: string;
  naStanju: number;
  uIzradi: number;
  udjeli: Udio[];
}

export function bucketOf(
  production: Proizvodnja,
  tiles: Record<string, Pick<Plocica, "vrstaId">>,
  vrstaId: string,
): StanjeVrste {
  const onHand = Math.max(0, production.biskvit[vrstaId] ?? 0);
  const inProgress = Object.values(production.izrade)
    .filter(
      (izrada) =>
        izrada.vrstaId === vrstaId && !izrada.pecenje && !izrada.otkazana,
    )
    .reduce((sum, izrada) => sum + izrada.komada, 0);
  const glazed = (orderId: string) =>
    Object.values(production.glaziranja)
      .filter((glaziranje) => glaziranje.narudzbaId === orderId)
      .reduce(
        (sum, glaziranje) =>
          sum + (glaziranje.pecenje?.ispravnih ?? glaziranje.komada),
        0,
      );
  let stock = onHand;
  let making = inProgress;
  const shares = Object.values(production.narudzbe)
    .filter(
      (order) =>
        !order.isporucena &&
        !order.otkazana &&
        tiles[order.plocicaId]?.vrstaId === vrstaId,
    )
    .sort((a, b) => a.zaprimljena.localeCompare(b.zaprimljena))
    .flatMap(
      ({ narudzbaId: orderId, klijentId: customerId, komada: ordered }) => {
        const pieces = Math.max(0, ordered - glazed(orderId));
        if (pieces === 0) {
          return [];
        }
        const have = Math.min(pieces, stock);
        stock -= have;
        const fromKiln = Math.min(pieces - have, making);
        making -= fromKiln;
        return [
          {
            narudzbaId: orderId,
            klijentId: customerId,
            komada: pieces,
            naStanju: have,
            uIzradi: fromKiln,
            nedostaje: pieces - have - fromKiln,
          },
        ];
      },
    );
  return { vrstaId, naStanju: onHand, uIzradi: inProgress, udjeli: shares };
}

export const missingOf = (bucket: StanjeVrste) =>
  bucket.udjeli.reduce((sum, share) => sum + share.nedostaje, 0);

const unglazedOf = (bucket: StanjeVrste) =>
  bucket.udjeli.reduce((sum, share) => sum + share.komada, 0);

export const needFor = (stock: Zaliha, bucket: StanjeVrste) =>
  round(
    (stock.poKomadu[bucket.vrstaId] ?? 0) *
      (stock.koristiSeZa === "izrada" ? missingOf(bucket) : unglazedOf(bucket)),
  );

export const shortfall = (stock: Zaliha, vrstaId: string, pieces: number) =>
  Math.max(
    0,
    round(pieces * (stock.poKomadu[vrstaId] ?? 0) - availableOf(stock)),
  );
