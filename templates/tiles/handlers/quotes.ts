import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  AcceptQuote,
  DeclineQuote,
  DraftQuote,
  ReviseQuote,
  SendQuote,
} from "../commands/commands.ts";
import {
  OrderPlaced,
  QuoteAccepted,
  QuoteDeclined,
  QuoteDrafted,
  QuoteRevised,
  QuoteSent,
} from "../events/events.ts";
import { ledger, type Ledger, type Quote } from "../events/projection.ts";
import { QUOTE_STATUS_NAMES } from "../domain/labels.ts";
import type { QuoteStatus } from "../events/schema.ts";

function quoteIn(state: Ledger, quoteId: string, status: QuoteStatus): Quote {
  const quote = state.quotes[quoteId];
  if (!quote) throw new Error("Ta ponuda ne postoji.");
  if (quote.status !== status)
    throw new Error(
      `Ponuda mora biti ${QUOTE_STATUS_NAMES[status]}, a ${QUOTE_STATUS_NAMES[quote.status]} je.`,
    );
  return quote;
}

export const draftQuote = defineHandler({
  trigger: DraftQuote,
  handler: async ({ payload }, { fold, emit }) => {
    const enquiry = (await fold(ledger)).enquiries[payload.enquiryId];
    if (!enquiry) throw new Error("Taj upit ne postoji.");
    if (enquiry.quoteId) throw new Error("Upit već ima ponudu.");
    const quoteId = randomUUID();
    await emit(QuoteDrafted.create({ quoteId, ...payload }));
    return { quoteId };
  },
});

export const reviseQuote = defineHandler({
  trigger: ReviseQuote,
  handler: async ({ payload }, { fold, emit }) => {
    quoteIn(await fold(ledger), payload.quoteId, "draft");
    await emit(QuoteRevised.create(payload));
  },
});

export const sendQuote = defineHandler({
  trigger: SendQuote,
  handler: async ({ payload }, { fold, emit }) => {
    quoteIn(await fold(ledger), payload.quoteId, "draft");
    await emit(
      QuoteSent.create({
        quoteId: payload.quoteId,
        at: new Date().toISOString(),
      }),
    );
  },
});

export const acceptQuote = defineHandler({
  trigger: AcceptQuote,
  handler: async ({ payload }, { fold, emit }) => {
    const state = await fold(ledger);
    const quote = quoteIn(state, payload.quoteId, "sent");
    const enquiry = state.enquiries[quote.enquiryId];
    if (!enquiry) throw new Error("Upit iz ponude ne postoji.");
    const at = new Date().toISOString();
    await emit(QuoteAccepted.create({ quoteId: quote.quoteId, at }));
    const orderId = randomUUID();
    await emit(
      OrderPlaced.create({
        orderId,
        quoteId: quote.quoteId,
        customerId: enquiry.customerId,
        tileId: enquiry.tileId,
        colours: enquiry.colours,
        finish: enquiry.finish,
        pieces: quote.pieces,
        at,
      }),
    );
    return { orderId };
  },
});

export const declineQuote = defineHandler({
  trigger: DeclineQuote,
  handler: async ({ payload }, { fold, emit }) => {
    quoteIn(await fold(ledger), payload.quoteId, "sent");
    await emit(
      QuoteDeclined.create({
        quoteId: payload.quoteId,
        at: new Date().toISOString(),
      }),
    );
  },
});
