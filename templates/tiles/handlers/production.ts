import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  IsporuciNarudzbu,
  IspeciBiskvit,
  IspeciGlazuru,
  IzreziPlocice,
  OtkaziNarudzbu,
  ZapocniGlaziranje,
  ZapocniIzradu,
} from "../commands/commands.ts";
import {
  BiskvitIspecen,
  GlaziranjeZapoceto,
  GlazuraIspecena,
  IzradaZapoceta,
  NarudzbaIsporucena,
  NarudzbaOtkazana,
  PlociceIzrezane,
  ZalihaOslobodena,
  ZalihaRezervirana,
  ZalihaPotrosena,
} from "../events/events.ts";
import type { Materijal } from "../events/schema.ts";
import { round, shortfall } from "../domain/stock.ts";
import { catalogue, type Katalog } from "../projections/catalogue.ts";
import {
  production,
  type Narudzba,
  type Proizvodnja,
} from "../projections/production.ts";

function openOrder(state: Proizvodnja, orderId: string): Narudzba {
  const order = state.narudzbe[orderId];
  if (!order) {
    throw new Error("Narudzba not found.");
  }
  if (order.isporucena) {
    throw new Error("Narudzba has already been shipped.");
  }
  if (order.otkazana) {
    throw new Error("Narudzba has been cancelled.");
  }
  return order;
}

function vrstaOf(state: Katalog, order: Narudzba): string {
  const tile = state.plocice[order.plocicaId];
  if (!tile) {
    throw new Error("Plocica of this narudzba not found.");
  }
  return tile.vrstaId;
}

export function finishedPieces(state: Proizvodnja, orderId: string): number {
  return Object.values(state.glaziranja)
    .filter((glaziranje) => glaziranje.narudzbaId === orderId)
    .reduce((sum, glaziranje) => sum + (glaziranje.pecenje?.ispravnih ?? 0), 0);
}

function reservations(
  state: Katalog,
  usedIn: Materijal["koristiSeZa"],
  vrstaId: string,
  komada: number,
) {
  return Object.values(state.materijali).flatMap((material) => {
    const perPiece = material.poKomadu[vrstaId];
    if (material.koristiSeZa !== usedIn || perPiece === undefined) {
      return [];
    }
    const missing = shortfall(material, vrstaId, komada);
    if (missing > 0) {
      throw new Error(
        `${material.naziv}: ${missing} ${material.jedinica} short.`,
      );
    }
    return [
      { materijalId: material.materijalId, kolicina: round(komada * perPiece) },
    ];
  });
}

function usedBy(state: Katalog, serijaId: string) {
  return Object.values(state.materijali).flatMap((material) => {
    const kolicina = material.rezervirano[serijaId];
    return kolicina === undefined
      ? []
      : [{ materijalId: material.materijalId, kolicina, serijaId }];
  });
}

function checkFiring(
  komada: number,
  fired: { ispravnih: number; skartiranih: number },
) {
  if (fired.ispravnih + fired.skartiranih !== komada) {
    throw new Error(
      `Serija has ${komada} pieces; ispravnih and skartiranih must add up to that.`,
    );
  }
}

export const zapocniIzradu = defineHandler({
  trigger: ZapocniIzradu,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(catalogue);
    const vrsta = state.vrste[payload.vrstaId];
    if (!vrsta) {
      throw new Error("Vrsta not found.");
    }
    if (vrsta.povucena) {
      throw new Error("Vrsta has been retired.");
    }
    if (payload.narudzbaId) {
      const order = openOrder(await getState(production), payload.narudzbaId);
      if (vrstaOf(state, order) !== vrsta.vrstaId) {
        throw new Error("Narudzba is for a different vrsta.");
      }
    }
    const reserved = reservations(
      state,
      "izrada",
      vrsta.vrstaId,
      payload.komada,
    );
    const serijaId = randomUUID();
    await emit(
      IzradaZapoceta.create({
        serijaId,
        ...payload,
        timestamp: new Date().toISOString(),
      }),
    );
    for (const stock of reserved) {
      await emit(ZalihaRezervirana.create({ ...stock, serijaId }));
    }
    return { serijaId };
  },
});

export const izreziPlocice = defineHandler({
  trigger: IzreziPlocice,
  handler: async ({ payload }, { getState, emit }) => {
    const izrada = (await getState(production)).izrade[payload.serijaId];
    if (!izrada) {
      throw new Error("Serija not found.");
    }
    if (izrada.otkazana) {
      throw new Error("Serija has been cancelled.");
    }
    if (izrada.izrezana) {
      throw new Error("Serija has already been cut.");
    }
    await emit(
      PlociceIzrezane.create({
        ...payload,
        timestamp: new Date().toISOString(),
      }),
    );
  },
});

export const ispeciBiskvit = defineHandler({
  trigger: IspeciBiskvit,
  handler: async ({ payload }, { getState, emit }) => {
    const izrada = (await getState(production)).izrade[payload.serijaId];
    if (!izrada) {
      throw new Error("Serija not found.");
    }
    if (izrada.otkazana) {
      throw new Error("Serija has been cancelled.");
    }
    if (!izrada.izrezana) {
      throw new Error("Serija has not been cut yet.");
    }
    if (izrada.pecenje) {
      throw new Error("Serija has already been fired.");
    }
    checkFiring(izrada.komada, payload);
    await emit(
      BiskvitIspecen.create({
        ...payload,
        timestamp: new Date().toISOString(),
      }),
    );
    for (const stock of usedBy(await getState(catalogue), izrada.serijaId)) {
      await emit(ZalihaPotrosena.create(stock));
    }
  },
});

export const zapocniGlaziranje = defineHandler({
  trigger: ZapocniGlaziranje,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(production);
    const order = openOrder(state, payload.narudzbaId);
    const materials = await getState(catalogue);
    const vrstaId = vrstaOf(materials, order);
    const onShelf = state.biskvit[vrstaId] ?? 0;
    if (payload.komada > onShelf) {
      throw new Error(`Only ${onShelf} pieces of biskvit are on the shelf.`);
    }
    const reserved = reservations(
      materials,
      "glaziranje",
      vrstaId,
      payload.komada,
    );
    const serijaId = randomUUID();
    await emit(
      GlaziranjeZapoceto.create({
        serijaId,
        ...payload,
        vrstaId,
        timestamp: new Date().toISOString(),
      }),
    );
    for (const stock of reserved) {
      await emit(ZalihaRezervirana.create({ ...stock, serijaId }));
    }
    return { serijaId };
  },
});

export const ispeciGlazuru = defineHandler({
  trigger: IspeciGlazuru,
  handler: async ({ payload }, { getState, emit }) => {
    const glaziranje = (await getState(production)).glaziranja[
      payload.serijaId
    ];
    if (!glaziranje) {
      throw new Error("Serija not found.");
    }
    if (glaziranje.otkazana) {
      throw new Error("Serija has been cancelled.");
    }
    if (glaziranje.pecenje) {
      throw new Error("Serija has already been fired.");
    }
    checkFiring(glaziranje.komada, payload);
    await emit(
      GlazuraIspecena.create({
        ...payload,
        timestamp: new Date().toISOString(),
      }),
    );
    for (const stock of usedBy(
      await getState(catalogue),
      glaziranje.serijaId,
    )) {
      await emit(ZalihaPotrosena.create(stock));
    }
  },
});

export const otkaziNarudzbu = defineHandler({
  trigger: OtkaziNarudzbu,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(production);
    const order = openOrder(state, payload.narudzbaId);
    const stopped = [
      ...Object.values(state.izrade),
      ...Object.values(state.glaziranja),
    ].filter(
      (serija) => serija.narudzbaId === order.narudzbaId && !serija.pecenje,
    );
    await emit(
      NarudzbaOtkazana.create({
        narudzbaId: order.narudzbaId,
        timestamp: new Date().toISOString(),
      }),
    );
    const materials = await getState(catalogue);
    for (const { serijaId } of stopped) {
      for (const stock of usedBy(materials, serijaId)) {
        await emit(ZalihaOslobodena.create(stock));
      }
    }
  },
});

export const shipOrder = defineHandler({
  trigger: IsporuciNarudzbu,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(production);
    const order = openOrder(state, payload.narudzbaId);
    const finished = finishedPieces(state, order.narudzbaId);
    if (finished < order.komada) {
      throw new Error(
        `Only ${finished} of ${order.komada} pieces have come out of the glaze firing.`,
      );
    }
    await emit(
      NarudzbaIsporucena.create({
        narudzbaId: order.narudzbaId,
        timestamp: new Date().toISOString(),
      }),
    );
  },
});
