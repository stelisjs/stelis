import { eventUnion, projection } from "stelisjs/events";
import type { z } from "zod";
import {
  BatchFired,
  BatchScheduled,
  CustomerRegistered,
  CustomerUpdated,
  EnquiryReceived,
  MaterialAdded,
  MaterialUpdated,
  NoteAdded,
  OrderPlaced,
  OrderShipped,
  QuoteAccepted,
  QuoteDeclined,
  QuoteDrafted,
  QuoteRevised,
  QuoteSent,
  SampleRequested,
  SampleShipped,
  StockCounted,
  StockReceived,
  StockUsed,
  TileListed,
  TileRetired,
  TileUpdated,
} from "./events.ts";
import type { Choice, Finish, Material, QuoteStatus, QuoteTerms, Tile } from "./schema.ts";

export const LedgerEvent = eventUnion(
  TileListed,
  TileUpdated,
  TileRetired,
  MaterialAdded,
  MaterialUpdated,
  StockReceived,
  StockCounted,
  StockUsed,
  CustomerRegistered,
  CustomerUpdated,
  NoteAdded,
  SampleRequested,
  SampleShipped,
  EnquiryReceived,
  QuoteDrafted,
  QuoteRevised,
  QuoteSent,
  QuoteAccepted,
  QuoteDeclined,
  OrderPlaced,
  BatchScheduled,
  BatchFired,
  OrderShipped,
);
export type LedgerEvent = z.infer<typeof LedgerEvent>;

export interface ListedTile extends Tile {
  retired: boolean;
}

export interface Stock extends Material {
  onHand: number;
}

export interface Customer {
  customerId: string;
  name: string;
  email: string;
}

export interface Note {
  noteId: string;
  customerId: string;
  text: string;
  at: string;
}

export interface Sample {
  sampleId: string;
  customerId: string;
  tileId: string;
  requestedAt: string;
  shippedAt?: string;
}

export interface Enquiry extends Choice {
  enquiryId: string;
  customerId: string;
  tileId: string;
  areaSqm: number;
  message: string;
  receivedAt: string;
  quoteId?: string;
}

export interface Quote extends QuoteTerms {
  quoteId: string;
  enquiryId: string;
  status: QuoteStatus;
  sentAt?: string;
  decidedAt?: string;
  orderId?: string;
}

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

export interface Ledger {
  tiles: Record<string, ListedTile>;
  materials: Record<string, Stock>;
  customers: Record<string, Customer>;
  notes: Note[];
  samples: Record<string, Sample>;
  enquiries: Record<string, Enquiry>;
  quotes: Record<string, Quote>;
  orders: Record<string, Order>;
  batches: Record<string, Batch>;
}

export const initial: Ledger = {
  tiles: {},
  materials: {},
  customers: {},
  notes: [],
  samples: {},
  enquiries: {},
  quotes: {},
  orders: {},
  batches: {},
};

function patch<Item>(
  items: Record<string, Item>,
  id: string,
  change: Partial<Item>,
): Record<string, Item> {
  const item = items[id];
  return item === undefined ? items : { ...items, [id]: { ...item, ...change } };
}

export function reduce(state: Ledger, event: LedgerEvent): Ledger {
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
    case "CustomerRegistered":
      return {
        ...state,
        customers: {
          ...state.customers,
          [event.payload.customerId]: event.payload,
        },
      };
    case "CustomerUpdated":
      return {
        ...state,
        customers: patch(state.customers, event.payload.customerId, event.payload),
      };
    case "NoteAdded":
      return { ...state, notes: [...state.notes, event.payload] };
    case "SampleRequested": {
      const { at, ...sample } = event.payload;
      return {
        ...state,
        samples: {
          ...state.samples,
          [event.payload.sampleId]: { ...sample, requestedAt: at },
        },
      };
    }
    case "SampleShipped":
      return {
        ...state,
        samples: patch(state.samples, event.payload.sampleId, {
          shippedAt: event.payload.at,
        }),
      };
    case "EnquiryReceived": {
      const { at, ...enquiry } = event.payload;
      return {
        ...state,
        enquiries: {
          ...state.enquiries,
          [event.payload.enquiryId]: { ...enquiry, receivedAt: at },
        },
      };
    }
    case "QuoteDrafted":
      return {
        ...state,
        enquiries: patch(state.enquiries, event.payload.enquiryId, {
          quoteId: event.payload.quoteId,
        }),
        quotes: {
          ...state.quotes,
          [event.payload.quoteId]: { ...event.payload, status: "draft" },
        },
      };
    case "QuoteRevised":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, event.payload),
      };
    case "QuoteSent":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          status: "sent",
          sentAt: event.payload.at,
        }),
      };
    case "QuoteAccepted":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          status: "accepted",
          decidedAt: event.payload.at,
        }),
      };
    case "QuoteDeclined":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          status: "declined",
          decidedAt: event.payload.at,
        }),
      };
    case "OrderPlaced": {
      const { at, ...order } = event.payload;
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          orderId: event.payload.orderId,
        }),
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

export const ledger = projection(LedgerEvent, {
  initial: () => initial,
  reduce,
});

export type Stage = "new" | "drafting" | "quoted" | "declined" | "in production" | "shipped";

export function stageOf(state: Ledger, enquiry: Enquiry): Stage {
  const quote = enquiry.quoteId ? state.quotes[enquiry.quoteId] : undefined;
  if (!quote) return "new";
  if (quote.status === "draft") return "drafting";
  if (quote.status === "sent") return "quoted";
  if (quote.status === "declined") return "declined";
  const order = quote.orderId ? state.orders[quote.orderId] : undefined;
  return order?.shippedAt ? "shipped" : "in production";
}
