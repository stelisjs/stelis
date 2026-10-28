import { randomUUID } from "node:crypto";
import { defineHandler, type HandlerContext } from "stelisjs";
import {
  AddNote,
  RequestSample,
  SaveEnquiry,
  ShipSample,
  SubmitEnquiry,
  UpdateCustomer,
} from "../commands/commands.ts";
import {
  CustomerRegistered,
  CustomerUpdated,
  EnquiryReceived,
  EnquirySaved,
  NoteAdded,
  SampleRequested,
  SampleShipped,
} from "../events/events.ts";
import { chartColour } from "../domain/colourChart.ts";
import { leastColours } from "../domain/estimate.ts";
import { catalogue, type Catalogue } from "../projections/catalogue.ts";
import { clients, type Clients } from "../projections/clients.ts";
import { sales } from "../projections/sales.ts";
import type { Contact } from "../events/schema.ts";

function listedTile({ tiles }: Catalogue, tileId: string) {
  const tile = tiles[tileId];
  if (!tile || tile.retired) throw new Error("Te pločice nema u katalogu.");
  return tile;
}

async function customerFor(
  { customers }: Clients,
  contact: Contact,
  emit: HandlerContext["emit"],
): Promise<string> {
  const known = Object.values(customers).find((customer) => customer.email === contact.email);
  if (known) return known.customerId;
  const customerId = randomUUID();
  await emit(CustomerRegistered.create({ customerId, ...contact }));
  return customerId;
}

export const requestSample = defineHandler({
  trigger: RequestSample,
  handler: async ({ payload }, { fold, emit }) => {
    const tile = listedTile(await fold(catalogue), payload.tileId);
    const customerId = await customerFor(await fold(clients), payload, emit);
    const sampleId = randomUUID();
    await emit(
      SampleRequested.create({
        sampleId,
        customerId,
        tileId: tile.tileId,
        at: new Date().toISOString(),
      }),
    );
    return { customerId, sampleId };
  },
});

export const shipSample = defineHandler({
  trigger: ShipSample,
  handler: async ({ payload }, { fold, emit }) => {
    const sample = (await fold(clients)).samples[payload.sampleId];
    if (!sample) throw new Error("Taj zahtjev za uzorak ne postoji.");
    if (sample.shippedAt) throw new Error("Uzorak je već poslan.");
    await emit(
      SampleShipped.create({
        sampleId: sample.sampleId,
        at: new Date().toISOString(),
      }),
    );
  },
});

export const saveEnquiry = defineHandler({
  trigger: SaveEnquiry,
  handler: async ({ payload }, { fold, emit }) => {
    if ((await fold(sales)).enquiries[payload.enquiryId]) return;
    await emit(EnquirySaved.create({ ...payload, at: new Date().toISOString() }));
  },
});

export const submitEnquiry = defineHandler({
  trigger: SubmitEnquiry,
  handler: async ({ payload }, { fold, emit }) => {
    const tile = listedTile(await fold(catalogue), payload.tileId);
    const unknown = payload.colours.find((code) => chartColour(code) === undefined);
    if (unknown) throw new Error(`Boje ${unknown} nema na karti boja.`);
    if (new Set(payload.colours).size < payload.colours.length)
      throw new Error("Svaku boju možete odabrati samo jednom.");
    if (payload.colours.length < leastColours(tile))
      throw new Error(`${tile.name}: najmanji broj boja je ${leastColours(tile)}.`);
    if (payload.colours.length > tile.maxColours)
      throw new Error(`${tile.name}: najveći broj boja je ${tile.maxColours}.`);
    if (payload.mesh && tile.mesh !== "optional")
      throw new Error(`${tile.name} ne dolazi s mrežicom po izboru.`);
    if ((await fold(sales)).enquiries[payload.enquiryId])
      throw new Error("Taj je upit već poslan.");
    const { name: _name, email: _email, sample, ...enquiry } = payload;
    const customerId = await customerFor(await fold(clients), payload, emit);
    const at = new Date().toISOString();
    await emit(EnquiryReceived.create({ ...enquiry, customerId, tileId: tile.tileId, at }));
    if (sample)
      await emit(
        SampleRequested.create({ sampleId: randomUUID(), customerId, tileId: tile.tileId, at }),
      );
    return { customerId, enquiryId: payload.enquiryId };
  },
});

export const updateCustomer = defineHandler({
  trigger: UpdateCustomer,
  handler: async ({ payload }, { fold, emit }) => {
    const { customers } = await fold(clients);
    const known = customers[payload.customerId];
    if (!known) throw new Error("Taj klijent ne postoji.");
    const customer = { ...known, ...payload };
    if (
      Object.values(customers).some(
        (other) => other.customerId !== customer.customerId && other.email === customer.email,
      )
    )
      throw new Error("Tu e-mail adresu već koristi drugi klijent.");
    await emit(CustomerUpdated.create(customer));
  },
});

export const addNote = defineHandler({
  trigger: AddNote,
  handler: async ({ payload }, { fold, emit }) => {
    if (!(await fold(clients)).customers[payload.customerId])
      throw new Error("Taj klijent ne postoji.");
    const noteId = randomUUID();
    await emit(NoteAdded.create({ noteId, ...payload, at: new Date().toISOString() }));
    return { noteId };
  },
});
