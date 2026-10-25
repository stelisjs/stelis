import type { Stage } from "./projection.ts";
import type { QuoteStatus } from "./schema.ts";

export const QUOTE_STATUS_NAMES: Record<QuoteStatus, string> = {
  draft: "u pripremi",
  sent: "poslana",
  accepted: "prihvaćena",
  declined: "odbijena",
};

export const STAGE_NAMES: Record<Stage, string> = {
  new: "novo",
  drafting: "ponuda u pripremi",
  quoted: "ponuda poslana",
  declined: "odbijeno",
  "in production": "u izradi",
  shipped: "isporučeno",
};
