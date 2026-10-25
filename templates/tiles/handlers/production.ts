import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import { RecordFiring, ScheduleBatch, ShipOrder } from "../commands/commands.ts";
import { BatchFired, BatchScheduled, OrderShipped, StockUsed } from "../events/events.ts";
import { shortfall } from "../domain/estimate.ts";
import { catalogue } from "../projections/catalogue.ts";
import { production, type Order, type Production } from "../projections/production.ts";

function openOrder(state: Production, orderId: string): Order {
  const order = state.orders[orderId];
  if (!order) throw new Error("Ta narudžba ne postoji.");
  if (order.shippedAt) throw new Error("Narudžba je već isporučena.");
  return order;
}

export function goodPieces(state: Production, orderId: string): number {
  return Object.values(state.batches)
    .filter((batch) => batch.orderId === orderId)
    .reduce((sum, batch) => sum + (batch.good ?? 0), 0);
}

export const scheduleBatch = defineHandler({
  trigger: ScheduleBatch,
  handler: async ({ payload }, { fold, emit }) => {
    const order = openOrder(await fold(production), payload.orderId);
    const { tiles, materials } = await fold(catalogue);
    const tile = tiles[order.tileId];
    if (!tile) throw new Error("Pločica iz narudžbe ne postoji.");
    const used = [tile.clayId, tile.glazeId].flatMap((materialId) => {
      const material = materials[materialId];
      if (!material) throw new Error("Materijal pločice ne postoji.");
      const missing = shortfall(material, payload.pieces);
      if (missing > 0) throw new Error(`${material.name}: nedostaje ${missing} ${material.unit}.`);
      const quantity = payload.pieces * material.perPiece;
      return quantity > 0 ? [{ materialId, quantity }] : [];
    });
    const batchId = randomUUID();
    await emit(BatchScheduled.create({ batchId, ...payload }));
    for (const stock of used) await emit(StockUsed.create({ ...stock, batchId }));
    return { batchId };
  },
});

export const recordFiring = defineHandler({
  trigger: RecordFiring,
  handler: async ({ payload }, { fold, emit }) => {
    const batch = (await fold(production)).batches[payload.batchId];
    if (!batch) throw new Error("Ta serija ne postoji.");
    if (batch.firedAt) throw new Error("Serija je već pečena.");
    if (payload.good + payload.rejected !== batch.pieces)
      throw new Error(`Serija ima ${batch.pieces} komada; upišite svaki.`);
    await emit(BatchFired.create({ ...payload, at: new Date().toISOString() }));
  },
});

export const shipOrder = defineHandler({
  trigger: ShipOrder,
  handler: async ({ payload }, { fold, emit }) => {
    const state = await fold(production);
    const order = openOrder(state, payload.orderId);
    const good = goodPieces(state, order.orderId);
    if (good < order.pieces)
      throw new Error(`Iz peći je ispravno izašlo tek ${good} od ${order.pieces} komada.`);
    await emit(
      OrderShipped.create({
        orderId: order.orderId,
        at: new Date().toISOString(),
      }),
    );
  },
});
