import type { PlocicaUKatalogu } from "../../projections/catalogue.ts";
import type { Povrsina } from "../../events/schema.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import type { Layout, Shape } from "../../domain/shapes.ts";

export interface Choice {
  tile: PlocicaUKatalogu;
  colours: string[];
  finish: Povrsina;
  shape?: Shape;
  layout?: Layout;
}

export function request(
  { tile, colours, finish, shape, layout }: Choice,
  note = "",
): string {
  return [
    `Pločica: ${tile.naziv} (${tile.plocicaId})`,
    `Boje: ${colours.join(", ")}`,
    `Završna obrada: ${FINISH_NAMES[finish]}`,
    ...(layout && shape && shape.layouts.length > 1
      ? [`Slaganje: ${layout.name}`]
      : []),
    ...(shape?.motifs.length && colours.length > 1
      ? ["Prva boja je podloga, ostale su motiv."]
      : []),
    ...(note.trim() ? [`Napomena: ${note.trim()}`] : []),
  ].join("\n");
}
