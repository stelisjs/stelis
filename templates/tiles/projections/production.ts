import { eventUnion, projection } from "stelisjs/events";
import { BatchFired, BatchScheduled, OrderPlaced, OrderShipped } from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Finish } from "../events/schema.ts";
import { patch } from "../utils/patch.ts";

export const ProductionEvent = eventUnion(OrderPlaced, BatchScheduled, BatchFired, OrderShipped);

export interface Order {
  orderId: string;
  quoteId: string;
  customerId: string;
  tileId: string;
  colours: string[];
  finish: Finish;
  pieces: number;
  placedAt: string;
  shippedAt?: string;
}

export interface Batch {
  batchId: string;
  orderId: string;
  pieces: number;
  kilnDate: string;
  good?: number;
  rejected?: number;
  firedAt?: string;
}

export interface Production {
  orders: Record<string, Order>;
  batches: Record<string, Batch>;
}

export const noProduction: Production = { orders: {}, batches: {} };

export function reduceProduction(state: Production, event: DomainEvent): Production {
  switch (event.type) {
    case "OrderPlaced": {
      const { at, ...order } = event.payload;
      return {
        ...state,
        orders: {
          ...state.orders,
          [event.payload.orderId]: { ...order, placedAt: at },
        },
      };
    }
    case "BatchScheduled":
      return {
        ...state,
        batches: { ...state.batches, [event.payload.batchId]: event.payload },
      };
    case "BatchFired":
      return {
        ...state,
        batches: patch(state.batches, event.payload.batchId, {
          good: event.payload.good,
          rejected: event.payload.rejected,
          firedAt: event.payload.at,
        }),
      };
    case "OrderShipped":
      return {
        ...state,
        orders: patch(state.orders, event.payload.orderId, {
          shippedAt: event.payload.at,
        }),
      };
    default:
      return state;
  }
}

export const production = projection(ProductionEvent, {
  initial: () => noProduction,
  reduce: reduceProduction,
});
