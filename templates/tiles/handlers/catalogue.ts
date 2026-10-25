import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  AddMaterial,
  CountStock,
  ListTile,
  ReceiveStock,
  RetireTile,
  UpdateMaterial,
  UpdateTile,
} from "../commands/commands.ts";
import {
  MaterialAdded,
  MaterialUpdated,
  StockCounted,
  StockReceived,
  TileListed,
  TileRetired,
  TileUpdated,
} from "../events/events.ts";
import { catalogue, type Catalogue } from "../projections/catalogue.ts";

function requireMaterials(state: Catalogue, ...materialIds: string[]) {
  for (const materialId of materialIds) {
    if (!state.materials[materialId]) throw new Error("Taj materijal ne postoji.");
  }
}

export const listTile = defineHandler({
  trigger: ListTile,
  handler: async ({ payload }, { fold, emit }) => {
    requireMaterials(await fold(catalogue), payload.clayId, payload.glazeId);
    const tileId = randomUUID();
    await emit(TileListed.create({ tileId, ...payload }));
    return { tileId };
  },
});

export const updateTile = defineHandler({
  trigger: UpdateTile,
  handler: async ({ payload }, { fold, emit }) => {
    const state = await fold(catalogue);
    const listed = state.tiles[payload.tileId];
    if (!listed) throw new Error("Ta pločica ne postoji.");
    const { retired: _retired, ...tile } = { ...listed, ...payload };
    requireMaterials(state, tile.clayId, tile.glazeId);
    await emit(TileUpdated.create(tile));
  },
});

export const retireTile = defineHandler({
  trigger: RetireTile,
  handler: async ({ payload }, { fold, emit }) => {
    const tile = (await fold(catalogue)).tiles[payload.tileId];
    if (!tile) throw new Error("Ta pločica ne postoji.");
    if (tile.retired) throw new Error("Pločica je već povučena.");
    await emit(TileRetired.create({ tileId: tile.tileId }));
  },
});

export const addMaterial = defineHandler({
  trigger: AddMaterial,
  handler: async ({ payload }, { emit }) => {
    const materialId = randomUUID();
    await emit(MaterialAdded.create({ materialId, ...payload }));
    return { materialId };
  },
});

export const updateMaterial = defineHandler({
  trigger: UpdateMaterial,
  handler: async ({ payload }, { fold, emit }) => {
    const stock = (await fold(catalogue)).materials[payload.materialId];
    if (!stock) throw new Error("Taj materijal ne postoji.");
    const { onHand: _onHand, ...material } = { ...stock, ...payload };
    await emit(MaterialUpdated.create(material));
  },
});

export const receiveStock = defineHandler({
  trigger: ReceiveStock,
  handler: async ({ payload }, { fold, emit }) => {
    requireMaterials(await fold(catalogue), payload.materialId);
    await emit(StockReceived.create(payload));
  },
});

export const countStock = defineHandler({
  trigger: CountStock,
  handler: async ({ payload }, { fold, emit }) => {
    requireMaterials(await fold(catalogue), payload.materialId);
    await emit(StockCounted.create({ ...payload, at: new Date().toISOString() }));
  },
});
