import { attachmentSchema, command } from "stelisjs/events";
import { z } from "zod";
import {
  ColourCode,
  Count,
  Day,
  Email,
  EnquiryDraft,
  EnquiryForm,
  Finish,
  Id,
  Material,
  Quantity,
  QuoteTerms,
  SampleForm,
  Text,
  Tile,
} from "../events/schema.ts";

export const ReadStudio = command("ReadStudio", z.object({}));

export const ListTile = command("ListTile", Tile.omit({ tileId: true }), {
  result: z.object({ tileId: Id }),
});
export const UpdateTile = command(
  "UpdateTile",
  z.object({ tileId: Id, ...Tile.omit({ tileId: true }).partial().shape }),
);
export const RetireTile = command("RetireTile", z.object({ tileId: Id }));

export const AddMaterial = command("AddMaterial", Material.omit({ materialId: true }), {
  result: z.object({ materialId: Id }),
});
export const UpdateMaterial = command(
  "UpdateMaterial",
  z.object({ materialId: Id, ...Material.omit({ materialId: true }).partial().shape }),
);
export const ReceiveStock = command(
  "ReceiveStock",
  z.object({ materialId: Id, quantity: Quantity }),
);
export const CountStock = command(
  "CountStock",
  z.object({ materialId: Id, onHand: z.number().nonnegative() }),
);

export const RequestSample = command("RequestSample", SampleForm, {
  result: z.object({ customerId: Id, sampleId: Id }),
});
export const ShipSample = command("ShipSample", z.object({ sampleId: Id }));

export const SaveEnquiry = command("SaveEnquiry", EnquiryDraft);
export const SubmitEnquiry = command("SubmitEnquiry", EnquiryForm, {
  result: z.object({ customerId: Id, enquiryId: Id }),
});
export const UpdateCustomer = command(
  "UpdateCustomer",
  z.object({ customerId: Id, name: Text.optional(), email: Email.optional() }),
);
export const AddNote = command("AddNote", z.object({ customerId: Id, text: Text }), {
  result: z.object({ noteId: Id }),
});

export const DraftQuote = command("DraftQuote", z.object({ enquiryId: Id, ...QuoteTerms.shape }), {
  result: z.object({ quoteId: Id }),
});
export const ReviseQuote = command("ReviseQuote", z.object({ quoteId: Id, ...QuoteTerms.shape }));
export const SendQuote = command("SendQuote", z.object({ quoteId: Id }));
export const AcceptQuote = command("AcceptQuote", z.object({ quoteId: Id }), {
  result: z.object({ orderId: Id }),
});
export const DeclineQuote = command("DeclineQuote", z.object({ quoteId: Id }));

export const ScheduleBatch = command(
  "ScheduleBatch",
  z.object({ orderId: Id, pieces: Count.min(1), kilnDate: Day }),
  { result: z.object({ batchId: Id }) },
);
export const RecordFiring = command(
  "RecordFiring",
  z.object({ batchId: Id, good: Count, rejected: Count }),
);
export const ShipOrder = command("ShipOrder", z.object({ orderId: Id }));

export const RequestVisualisation = command(
  "RequestVisualisation",
  z.object({
    enquiryId: Id,
    clientId: Id,
    chatId: Id,
    tileId: Id,
    colours: z.array(ColourCode).min(1).max(6),
    finish: Finish,
    layout: Text.optional(),
    message: Text.describe("What the visualiser bot reads."),
    photo: attachmentSchema
      .optional()
      .describe("A photo already uploaded; without one the bot takes the chat's last photo."),
  }),
  { result: z.object({ visualisationId: Id }) },
);

export const GenerateImage = command(
  "GenerateImage",
  z.object({
    photoId: Id.describe("The attachment id of the client's photo in this chat."),
    tileId: Id,
    colours: z.array(ColourCode).min(1).max(6),
    finish: Finish,
    samples: z
      .array(Text)
      .min(1)
      .max(3)
      .describe(
        "The tile's samples by the names in backticks under the client's message, not their paths, the best first.",
      ),
    prompt: Text.describe(
      "The editing instruction for the image model, in English: the surface you chose for the tiles, what stays untouched, and the scale.",
    ),
  }),
  { result: z.object({ attachmentId: Id }) },
);
