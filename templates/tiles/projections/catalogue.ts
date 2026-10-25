import { eventUnion, projection } from "stelisjs/events";
import {
  MaterialAdded,
  MaterialUpdated,
  StockCounted,
  StockReceived,
  StockUsed,
  TileListed,
  TileRetired,
  TileUpdated,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Material, Tile } from "../events/schema.ts";
import { patch } from "../utils/patch.ts";

export const CatalogueEvent = eventUnion(
  TileListed,
  TileUpdated,
  TileRetired,
  MaterialAdded,
  MaterialUpdated,
  StockReceived,
  StockCounted,
  StockUsed,
);

export interface ListedTile extends Tile {
  retired: boolean;
}

export interface Stock extends Material {
  onHand: number;
}

export interface Catalogue {
  tiles: Record<string, ListedTile>;
  materials: Record<string, Stock>;
}

export const noCatalogue: Catalogue = { tiles: {}, materials: {} };

export function reduceCatalogue(state: Catalogue, event: DomainEvent): Catalogue {
  switch (event.type) {
    case "TileListed":
      return {
        ...state,
        tiles: {
          ...state.tiles,
          [event.payload.tileId]: { ...event.payload, retired: false },
        },
      };
    case "TileUpdated":
      return {
        ...state,
        tiles: patch(state.tiles, event.payload.tileId, event.payload),
      };
    case "TileRetired":
      return {
        ...state,
        tiles: patch(state.tiles, event.payload.tileId, { retired: true }),
      };
    case "MaterialAdded":
      return {
        ...state,
        materials: {
          ...state.materials,
          [event.payload.materialId]: { ...event.payload, onHand: 0 },
        },
      };
    case "MaterialUpdated":
      return {
        ...state,
        materials: patch(state.materials, event.payload.materialId, event.payload),
      };
    case "StockCounted":
      return {
        ...state,
        materials: patch(state.materials, event.payload.materialId, {
          onHand: event.payload.onHand,
        }),
      };
    case "StockReceived":
    case "StockUsed": {
      const material = state.materials[event.payload.materialId];
      if (!material) return state;
      const delta =
        event.type === "StockReceived" ? event.payload.quantity : -event.payload.quantity;
      return {
        ...state,
        materials: patch(state.materials, event.payload.materialId, {
          onHand: Math.round((material.onHand + delta) * 1000) / 1000,
        }),
      };
    }
    default:
      return state;
  }
}

export const catalogue = projection(CatalogueEvent, {
  initial: () => noCatalogue,
  reduce: reduceCatalogue,
});
