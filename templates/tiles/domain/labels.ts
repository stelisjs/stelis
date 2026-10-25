import type { Stage } from "../events/projection.ts";
import type { Finish, QuoteStatus } from "../events/schema.ts";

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

export const FINISH_NAMES: Record<Finish, string> = { mat: "mat", sjaj: "sjajno" };
