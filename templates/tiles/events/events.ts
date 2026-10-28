import { event } from "stelisjs/events";
import { z } from "zod";
import {
  Choice,
  ColourCode,
  Count,
  Day,
  EnquiryDraft,
  Finish,
  Id,
  Material,
  Quantity,
  QuoteTerms,
  Text,
  Tile,
  Timestamp,
} from "./schema.ts";

export const TileListed = event("TileListed", Tile);
export const TileUpdated = event("TileUpdated", Tile);
export const TileRetired = event("TileRetired", z.object({ tileId: Id }));

export const MaterialAdded = event("MaterialAdded", Material);
export const MaterialUpdated = event("MaterialUpdated", Material);
export const StockReceived = event(
  "StockReceived",
  z.object({ materialId: Id, quantity: Quantity }),
);
export const StockCounted = event(
  "StockCounted",
  z.object({ materialId: Id, onHand: z.number().nonnegative(), at: Timestamp }),
);
export const StockUsed = event(
  "StockUsed",
  z.object({ materialId: Id, quantity: Quantity, batchId: Id }),
);

export const CustomerRegistered = event(
  "CustomerRegistered",
  z.object({ customerId: Id, name: Text, email: Text }),
);
export const CustomerUpdated = event(
  "CustomerUpdated",
  z.object({ customerId: Id, name: Text, email: Text }),
);
export const NoteAdded = event(
  "NoteAdded",
  z.object({ noteId: Id, customerId: Id, text: Text, at: Timestamp }),
);

export const SampleRequested = event(
  "SampleRequested",
  z.object({ sampleId: Id, customerId: Id, tileId: Id, at: Timestamp }),
);
export const SampleShipped = event("SampleShipped", z.object({ sampleId: Id, at: Timestamp }));

export const EnquirySaved = event(
  "EnquirySaved",
  z.object({ ...EnquiryDraft.shape, at: Timestamp }),
);
export const EnquiryReceived = event(
  "EnquiryReceived",
  z.object({
    enquiryId: Id,
    customerId: Id,
    tileId: Id,
    areaSqm: Quantity,
    ...Choice.shape,
    address: Text.optional(),
    message: z.string().trim(),
    at: Timestamp,
  }),
);

export const QuoteDrafted = event(
  "QuoteDrafted",
  z.object({ quoteId: Id, enquiryId: Id, ...QuoteTerms.shape }),
);
export const QuoteRevised = event("QuoteRevised", z.object({ quoteId: Id, ...QuoteTerms.shape }));
export const QuoteSent = event("QuoteSent", z.object({ quoteId: Id, at: Timestamp }));
export const QuoteAccepted = event("QuoteAccepted", z.object({ quoteId: Id, at: Timestamp }));
export const QuoteDeclined = event("QuoteDeclined", z.object({ quoteId: Id, at: Timestamp }));

export const OrderPlaced = event(
  "OrderPlaced",
  z.object({
    orderId: Id,
    quoteId: Id,
    customerId: Id,
    tileId: Id,
    colours: z.array(ColourCode).min(1),
    finish: Finish,
    pieces: Count.min(1),
    at: Timestamp,
  }),
);
export const BatchScheduled = event(
  "BatchScheduled",
  z.object({ batchId: Id, orderId: Id, pieces: Count.min(1), kilnDate: Day }),
);
export const BatchFired = event(
  "BatchFired",
  z.object({ batchId: Id, good: Count, rejected: Count, at: Timestamp }),
);
export const OrderShipped = event("OrderShipped", z.object({ orderId: Id, at: Timestamp }));

export const VisualisationRequested = event(
  "VisualisationRequested",
  z.object({
    visualisationId: Id,
    enquiryId: Id,
    clientId: Id,
    chatId: Id,
    tileId: Id,
    colours: z.array(ColourCode).min(1),
    finish: Finish,
    layout: Text.optional(),
    at: Timestamp,
  }),
);
export const VisualisationRendered = event(
  "VisualisationRendered",
  z.object({
    visualisationId: Id,
    enquiryId: Id,
    clientId: Id,
    photoId: Id,
    imageId: Id,
    at: Timestamp,
  }),
);
export const VisualisationFailed = event(
  "VisualisationFailed",
  z.object({ visualisationId: Id, enquiryId: Id, clientId: Id, reason: Text, at: Timestamp }),
);
