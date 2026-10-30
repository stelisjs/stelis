import type { ListedTile } from "../../projections/catalogue.ts";
import type { Finish } from "../../events/schema.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import type { Layout, Shape } from "../../domain/shapes.ts";

export interface Choice {
  tile: ListedTile;
  colours: string[];
  finish: Finish;
  shape?: Shape;
  layout?: Layout;
}

export function request({ tile, colours, finish, shape, layout }: Choice, note = ""): string {
  return [
    `Pločica: ${tile.name} (${tile.tileId})`,
    `Boje: ${colours.join(", ")}`,
    `Završna obrada: ${FINISH_NAMES[finish]}`,
    ...(layout && shape && shape.layouts.length > 1 ? [`Slaganje: ${layout.name}`] : []),
    ...(shape?.motifs.length && colours.length > 1
      ? ["Prva boja je podloga, ostale su motiv."]
      : []),
    ...(note.trim() ? [`Napomena: ${note.trim()}`] : []),
  ].join("\n");
}
