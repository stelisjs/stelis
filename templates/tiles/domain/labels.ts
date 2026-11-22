import type { Faza } from "./stage.ts";
import type { Povrsina, StatusPonude } from "../events/schema.ts";

export const QUOTE_STATUS_NAMES: Record<StatusPonude, string> = {
  nacrt: "u pripremi",
  poslana: "poslana",
  prihvacena: "prihvaćena",
  odbijena: "odbijena",
};

export const STAGE_NAMES: Record<Faza, string> = {
  novo: "novo",
  "u pripremi": "ponuda u pripremi",
  ponudeno: "ponuda poslana",
  odbijeno: "odbijeno",
  "u izradi": "u izradi",
  isporuceno: "isporučeno",
  otkazano: "otkazano",
};

export const FINISH_NAMES: Record<Povrsina, string> = {
  mat: "mat",
  sjaj: "sjajno",
};
