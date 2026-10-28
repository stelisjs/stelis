import { z } from "zod";

export const ASSISTANT = "assistant";
export const VISUALISER = "visualiser";
export const VISUALISATION_FAILED = "Vizualizacija nije uspjela. Pokušajte ponovno.";

export const Id = z.uuid();
export const Text = z.string().trim().min(1);
export const Email = z.email().trim().toLowerCase();
export const Quantity = z.number().positive();
export const Count = z.number().int().nonnegative();
export const Timestamp = z.iso.datetime();
export const Day = z.iso.date();
export const Colour = z.string().regex(/^#[0-9a-f]{6}$/i);

export const Collection = z.enum(["oblici", "oslikane", "reljefne"]);
export type Collection = z.infer<typeof Collection>;

export const Finish = z.enum(["mat", "sjaj"]);
export type Finish = z.infer<typeof Finish>;

export const Mesh = z.enum(["none", "optional", "included"]);
export type Mesh = z.infer<typeof Mesh>;

export const ColourCode = z.string().regex(/^\d{3}$/);

export const PriceTier = z.object({
  colours: Count.min(1),
  pricePerSqm: Quantity,
});
export type PriceTier = z.infer<typeof PriceTier>;

export const Tile = z.object({
  tileId: Id,
  name: Text,
  collection: Collection,
  size: Text,
  colour: Colour,
  pricing: z.array(PriceTier).min(1),
  maxColours: Count.min(1),
  mesh: Mesh,
  piecesPerSqm: Quantity,
  clayId: Id,
  glazeId: Id,
  description: z.string().trim(),
});
export type Tile = z.infer<typeof Tile>;

export const Material = z.object({
  materialId: Id,
  name: Text,
  unit: Text,
  perPiece: z.number().nonnegative(),
  reorderLevel: z.number().nonnegative(),
});
export type Material = z.infer<typeof Material>;

export const Contact = z.object({ name: Text, email: Email });
export type Contact = z.infer<typeof Contact>;

export const Choice = z.object({
  colours: z.array(ColourCode).min(1).max(6),
  finish: Finish,
  mesh: z.boolean(),
  customColour: Text.optional(),
  layout: Text.optional(),
});
export type Choice = z.infer<typeof Choice>;

export const EnquiryForm = z.object({
  ...Contact.shape,
  enquiryId: Id,
  tileId: Id,
  areaSqm: Quantity,
  ...Choice.shape,
  address: Text.optional(),
  sample: z.boolean().optional(),
  message: z.string().trim(),
});
export type EnquiryForm = z.infer<typeof EnquiryForm>;

export const Delivery = z.enum(["courier", "pickup"]);
export type Delivery = z.infer<typeof Delivery>;

export const EnquiryDraft = z.object({
  enquiryId: Id,
  tileId: Id.optional(),
  colours: z.array(ColourCode).max(6),
  finish: Finish,
  layout: Text.optional(),
  mesh: z.boolean(),
  customColour: z.string().trim(),
  areaSqm: z.number().nonnegative(),
  delivery: Delivery,
  address: z.string().trim(),
  sample: z.boolean(),
  name: z.string().trim(),
  email: z.string().trim(),
  message: z.string().trim(),
});
export type EnquiryDraft = z.infer<typeof EnquiryDraft>;

export const SampleForm = z.object({ ...Contact.shape, tileId: Id });
export type SampleForm = z.infer<typeof SampleForm>;

export const QuoteTerms = z.object({
  pieces: Count.min(1),
  total: Quantity,
  leadTimeDays: Count.min(1),
  message: Text,
});
export type QuoteTerms = z.infer<typeof QuoteTerms>;

export const QuoteStatus = z.enum(["draft", "sent", "accepted", "declined"]);
export type QuoteStatus = z.infer<typeof QuoteStatus>;
