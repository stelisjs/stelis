import { randomUUID } from "node:crypto";
import { defineHandler, type HandlerContext } from "stelisjs";
import {
  DodajBiljesku,
  ZatraziUzorak,
  SpremiUpit,
  PosaljiUzorak,
  PosaljiUpit,
  IzmijeniKlijenta,
} from "../commands/commands.ts";
import {
  KlijentRegistriran,
  KlijentIzmijenjen,
  UpitZaprimljen,
  UpitSpremljen,
  BiljeskaDodana,
  UzorakZatrazen,
  UzorakPoslan,
} from "../events/events.ts";
import { chartColour } from "../domain/colourChart.ts";
import { leastColours } from "../domain/estimate.ts";
import { catalogue, type Katalog } from "../projections/catalogue.ts";
import { clients, type Klijenti } from "../projections/clients.ts";
import { sales } from "../projections/sales.ts";
import type { Kontakt } from "../events/schema.ts";

function listedTile({ plocice: tiles }: Katalog, tileId: string) {
  const tile = tiles[tileId];
  if (!tile || tile.povucena) {
    throw new Error("Plocica is not in the catalogue.");
  }
  return tile;
}

async function customerFor(
  { klijenti: customers }: Klijenti,
  contact: Kontakt,
  emit: HandlerContext["emit"],
): Promise<string> {
  const known = Object.values(customers).find(
    (customer) => customer.email === contact.email,
  );
  if (known) {
    return known.klijentId;
  }
  const customerId = randomUUID();
  await emit(KlijentRegistriran.create({ klijentId: customerId, ...contact }));
  return customerId;
}

export const requestSample = defineHandler({
  trigger: ZatraziUzorak,
  handler: async ({ payload }, { getState, emit }) => {
    const tile = listedTile(await getState(catalogue), payload.plocicaId);
    const customerId = await customerFor(
      await getState(clients),
      payload,
      emit,
    );
    const sampleId = randomUUID();
    await emit(
      UzorakZatrazen.create({
        uzorakId: sampleId,
        klijentId: customerId,
        plocicaId: tile.plocicaId,
        timestamp: new Date().toISOString(),
      }),
    );
    return { klijentId: customerId, uzorakId: sampleId };
  },
});

export const shipSample = defineHandler({
  trigger: PosaljiUzorak,
  handler: async ({ payload }, { getState, emit }) => {
    const sample = (await getState(clients)).uzorci[payload.uzorakId];
    if (!sample) {
      throw new Error("Uzorak not found.");
    }
    if (sample.poslan) {
      throw new Error("Uzorak has already been sent.");
    }
    await emit(
      UzorakPoslan.create({
        uzorakId: sample.uzorakId,
        timestamp: new Date().toISOString(),
      }),
    );
  },
});

export const saveEnquiry = defineHandler({
  trigger: SpremiUpit,
  handler: async ({ payload }, { getState, emit }) => {
    if ((await getState(sales)).upiti[payload.upitId]) {
      return;
    }
    await emit(
      UpitSpremljen.create({ ...payload, timestamp: new Date().toISOString() }),
    );
  },
});

export const submitEnquiry = defineHandler({
  trigger: PosaljiUpit,
  handler: async ({ payload }, { getState, emit }) => {
    const tile = listedTile(await getState(catalogue), payload.plocicaId);
    const unknown = payload.boje.find(
      (code) => chartColour(code) === undefined,
    );
    if (unknown) {
      throw new Error(`Colour ${unknown} is not on the colour chart.`);
    }
    if (new Set(payload.boje).size < payload.boje.length) {
      throw new Error("Each colour can be chosen only once.");
    }
    if (payload.boje.length < leastColours(tile)) {
      throw new Error(
        `${tile.naziv} takes at least ${leastColours(tile)} colours.`,
      );
    }
    if (payload.boje.length > tile.najviseBoja) {
      throw new Error(
        `${tile.naziv} takes at most ${tile.najviseBoja} colours.`,
      );
    }
    if ((await getState(sales)).upiti[payload.upitId]) {
      throw new Error("Upit has already been sent.");
    }
    const { ime: _name, email: _email, uzorak: sample, ...enquiry } = payload;
    const customerId = await customerFor(
      await getState(clients),
      payload,
      emit,
    );
    const at = new Date().toISOString();
    await emit(
      UpitZaprimljen.create({
        ...enquiry,
        klijentId: customerId,
        plocicaId: tile.plocicaId,
        timestamp: at,
      }),
    );
    if (sample) {
      await emit(
        UzorakZatrazen.create({
          uzorakId: randomUUID(),
          klijentId: customerId,
          plocicaId: tile.plocicaId,
          timestamp: at,
        }),
      );
    }
    return { klijentId: customerId, upitId: payload.upitId };
  },
});

export const updateCustomer = defineHandler({
  trigger: IzmijeniKlijenta,
  handler: async ({ payload }, { getState, emit }) => {
    const { klijenti: customers } = await getState(clients);
    const known = customers[payload.klijentId];
    if (!known) {
      throw new Error("Klijent not found.");
    }
    const customer = { ...known, ...payload };
    if (
      Object.values(customers).some(
        (other) =>
          other.klijentId !== customer.klijentId &&
          other.email === customer.email,
      )
    ) {
      throw new Error("Another klijent already uses this email address.");
    }
    await emit(KlijentIzmijenjen.create(customer));
  },
});

export const addNote = defineHandler({
  trigger: DodajBiljesku,
  handler: async ({ payload }, { getState, emit }) => {
    if (!(await getState(clients)).klijenti[payload.klijentId]) {
      throw new Error("Klijent not found.");
    }
    const noteId = randomUUID();
    await emit(
      BiljeskaDodana.create({
        biljeskaId: noteId,
        ...payload,
        timestamp: new Date().toISOString(),
      }),
    );
    return { biljeskaId: noteId };
  },
});
