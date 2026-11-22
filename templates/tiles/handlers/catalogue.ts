import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  DodajMaterijal,
  DodajVrstuPlocice,
  IzmijeniVrstuPlocice,
  DodajPlocicu,
  PovuciVrstuPlocice,
  ZaprimiZalihu,
  PovuciPlocicu,
  IzmijeniMaterijal,
  IzmijeniPlocicu,
} from "../commands/commands.ts";
import {
  MaterijalDodan,
  MaterijalIzmijenjen,
  ZalihaZaprimljena,
  PlocicaDodana,
  PlocicaPovucena,
  PlocicaIzmijenjena,
  VrstaPlociceDodana,
  VrstaPlociceIzmijenjena,
  VrstaPlocicePovucena,
} from "../events/events.ts";
import { catalogue, type Katalog } from "../projections/catalogue.ts";

function requireMaterials(state: Katalog, ...materialIds: string[]) {
  for (const materialId of materialIds) {
    if (!state.materijali[materialId]) {
      throw new Error("Materijal not found.");
    }
  }
}

function requireVrste(state: Katalog, vrstaIds: string[]) {
  for (const vrstaId of vrstaIds) {
    if (!state.vrste[vrstaId]) {
      throw new Error("Vrsta not found.");
    }
  }
}

function requireActiveVrsta(state: Katalog, vrstaId: string) {
  const vrsta = state.vrste[vrstaId];
  if (!vrsta) {
    throw new Error("Vrsta not found.");
  }
  if (vrsta.povucena) {
    throw new Error("Vrsta has been retired.");
  }
  return vrsta;
}

export const dodajVrstuPlocice = defineHandler({
  trigger: DodajVrstuPlocice,
  handler: async ({ payload }, { emit }) => {
    const vrstaId = randomUUID();
    await emit(VrstaPlociceDodana.create({ vrstaId, ...payload }));
    return { vrstaId };
  },
});

export const izmijeniVrstuPlocice = defineHandler({
  trigger: IzmijeniVrstuPlocice,
  handler: async ({ payload }, { getState, emit }) => {
    const added = (await getState(catalogue)).vrste[payload.vrstaId];
    if (!added) {
      throw new Error("Vrsta not found.");
    }
    const { povucena: _retired, ...vrsta } = { ...added, ...payload };
    await emit(VrstaPlociceIzmijenjena.create(vrsta));
  },
});

export const povuciVrstuPlocice = defineHandler({
  trigger: PovuciVrstuPlocice,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(catalogue);
    const vrsta = requireActiveVrsta(state, payload.vrstaId);
    if (
      Object.values(state.plocice).some(
        (tile) => !tile.povucena && tile.vrstaId === vrsta.vrstaId,
      )
    ) {
      throw new Error("Plocice in the catalogue still use this vrsta.");
    }
    await emit(VrstaPlocicePovucena.create({ vrstaId: vrsta.vrstaId }));
  },
});

export const listTile = defineHandler({
  trigger: DodajPlocicu,
  handler: async ({ payload }, { getState, emit }) => {
    requireActiveVrsta(await getState(catalogue), payload.vrstaId);
    const tileId = randomUUID();
    await emit(PlocicaDodana.create({ plocicaId: tileId, ...payload }));
    return { plocicaId: tileId };
  },
});

export const updateTile = defineHandler({
  trigger: IzmijeniPlocicu,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(catalogue);
    const listed = state.plocice[payload.plocicaId];
    if (!listed) {
      throw new Error("Plocica not found.");
    }
    if (payload.vrstaId) {
      requireActiveVrsta(state, payload.vrstaId);
    }
    const { povucena: _retired, ...tile } = { ...listed, ...payload };
    await emit(PlocicaIzmijenjena.create(tile));
  },
});

export const retireTile = defineHandler({
  trigger: PovuciPlocicu,
  handler: async ({ payload }, { getState, emit }) => {
    const tile = (await getState(catalogue)).plocice[payload.plocicaId];
    if (!tile) {
      throw new Error("Plocica not found.");
    }
    if (tile.povucena) {
      throw new Error("Plocica has already been retired.");
    }
    await emit(PlocicaPovucena.create({ plocicaId: tile.plocicaId }));
  },
});

export const addMaterial = defineHandler({
  trigger: DodajMaterijal,
  handler: async ({ payload }, { getState, emit }) => {
    requireVrste(await getState(catalogue), Object.keys(payload.poKomadu));
    const materialId = randomUUID();
    await emit(MaterijalDodan.create({ materijalId: materialId, ...payload }));
    return { materijalId: materialId };
  },
});

export const updateMaterial = defineHandler({
  trigger: IzmijeniMaterijal,
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(catalogue);
    const stock = state.materijali[payload.materijalId];
    if (!stock) {
      throw new Error("Materijal not found.");
    }
    const {
      naStanju: _onHand,
      rezervirano: _reserved,
      ...material
    } = { ...stock, ...payload };
    requireVrste(state, Object.keys(material.poKomadu));
    await emit(MaterijalIzmijenjen.create(material));
  },
});

export const receiveStock = defineHandler({
  trigger: ZaprimiZalihu,
  handler: async ({ payload }, { getState, emit }) => {
    requireMaterials(await getState(catalogue), payload.materijalId);
    await emit(ZalihaZaprimljena.create(payload));
  },
});
