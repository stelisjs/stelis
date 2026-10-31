import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  PrihvatiPonudu,
  OdbijiPonudu,
  SastaviPonudu,
  IzmijeniPonudu,
  PosaljiPonudu,
} from "../commands/commands.ts";
import {
  NarudzbaZaprimljena,
  PonudaPrihvacena,
  PonudaOdbijena,
  PonudaSastavljena,
  PonudaIzmijenjena,
  PonudaPoslana,
} from "../events/events.ts";
import { sales, type Ponuda, type Prodaja } from "../projections/sales.ts";
import type { StatusPonude } from "../events/schema.ts";

function quoteIn(state: Prodaja, quoteId: string, status: StatusPonude): Ponuda {
  const quote = state.ponude[quoteId];
  if (!quote) throw new Error("Ponuda not found.");
  if (quote.status !== status)
    throw new Error(`Ponuda must be ${status}, but it is ${quote.status}.`);
  return quote;
}

export const draftQuote = defineHandler({
  trigger: SastaviPonudu,
  handler: async ({ payload }, { fold, emit }) => {
    const enquiry = (await fold(sales)).upiti[payload.upitId];
    if (!enquiry) throw new Error("Upit not found.");
    if (enquiry.ponudaId) throw new Error("Upit already has a ponuda.");
    const quoteId = randomUUID();
    await emit(PonudaSastavljena.create({ ponudaId: quoteId, ...payload }));
    return { ponudaId: quoteId };
  },
});

export const reviseQuote = defineHandler({
  trigger: IzmijeniPonudu,
  handler: async ({ payload }, { fold, emit }) => {
    quoteIn(await fold(sales), payload.ponudaId, "nacrt");
    await emit(PonudaIzmijenjena.create(payload));
  },
});

export const sendQuote = defineHandler({
  trigger: PosaljiPonudu,
  handler: async ({ payload }, { fold, emit }) => {
    quoteIn(await fold(sales), payload.ponudaId, "nacrt");
    await emit(
      PonudaPoslana.create({
        ponudaId: payload.ponudaId,
        timestamp: new Date().toISOString(),
      }),
    );
  },
});

export const acceptQuote = defineHandler({
  trigger: PrihvatiPonudu,
  handler: async ({ payload }, { fold, emit }) => {
    const state = await fold(sales);
    const quote = quoteIn(state, payload.ponudaId, "poslana");
    const enquiry = state.upiti[quote.upitId];
    if (!enquiry) throw new Error("Upit of this ponuda not found.");
    const at = new Date().toISOString();
    await emit(PonudaPrihvacena.create({ ponudaId: quote.ponudaId, timestamp: at }));
    const orderId = randomUUID();
    await emit(
      NarudzbaZaprimljena.create({
        narudzbaId: orderId,
        ponudaId: quote.ponudaId,
        klijentId: enquiry.klijentId,
        plocicaId: enquiry.plocicaId,
        boje: enquiry.boje,
        povrsina: enquiry.povrsina,
        komada: quote.komada,
        timestamp: at,
      }),
    );
    return { narudzbaId: orderId };
  },
});

export const declineQuote = defineHandler({
  trigger: OdbijiPonudu,
  handler: async ({ payload }, { fold, emit }) => {
    quoteIn(await fold(sales), payload.ponudaId, "poslana");
    await emit(
      PonudaOdbijena.create({
        ponudaId: payload.ponudaId,
        timestamp: new Date().toISOString(),
      }),
    );
  },
});
