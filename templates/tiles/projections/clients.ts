import { eventUnion, projection } from "stelisjs/events";
import {
  CustomerRegistered,
  CustomerUpdated,
  NoteAdded,
  SampleRequested,
  SampleShipped,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import { patch } from "../utils/patch.ts";

export const ClientEvent = eventUnion(
  CustomerRegistered,
  CustomerUpdated,
  NoteAdded,
  SampleRequested,
  SampleShipped,
);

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

export interface Clients {
  customers: Record<string, Customer>;
  notes: Note[];
  samples: Record<string, Sample>;
}

export const noClients: Clients = { customers: {}, notes: [], samples: {} };

export function reduceClients(state: Clients, event: DomainEvent): Clients {
  switch (event.type) {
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
    default:
      return state;
  }
}

export const clients = projection(ClientEvent, {
  initial: () => noClients,
  reduce: reduceClients,
});
