import { eventUnion, projection } from "stelisjs/events";
import {
  KlijentRegistriran,
  KlijentIzmijenjen,
  BiljeskaDodana,
  UzorakZatrazen,
  UzorakPoslan,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import { patch } from "../utils/patch.ts";

export const ClientEvent = eventUnion(
  KlijentRegistriran,
  KlijentIzmijenjen,
  BiljeskaDodana,
  UzorakZatrazen,
  UzorakPoslan,
);

export interface Klijent {
  klijentId: string;
  ime: string;
  email: string;
}

export interface Biljeska {
  biljeskaId: string;
  klijentId: string;
  tekst: string;
  timestamp: string;
}

export interface Uzorak {
  uzorakId: string;
  klijentId: string;
  plocicaId: string;
  zatrazen: string;
  poslan?: string;
}

export interface Klijenti {
  klijenti: Record<string, Klijent>;
  biljeske: Biljeska[];
  uzorci: Record<string, Uzorak>;
}

export const noClients: Klijenti = { klijenti: {}, biljeske: [], uzorci: {} };

export function reduceClients(state: Klijenti, event: DomainEvent): Klijenti {
  switch (event.type) {
    case "KlijentRegistriran":
      return {
        ...state,
        klijenti: {
          ...state.klijenti,
          [event.payload.klijentId]: event.payload,
        },
      };
    case "KlijentIzmijenjen":
      return {
        ...state,
        klijenti: patch(state.klijenti, event.payload.klijentId, event.payload),
      };
    case "BiljeskaDodana":
      return { ...state, biljeske: [...state.biljeske, event.payload] };
    case "UzorakZatrazen": {
      const { timestamp: at, ...sample } = event.payload;
      return {
        ...state,
        uzorci: {
          ...state.uzorci,
          [event.payload.uzorakId]: { ...sample, zatrazen: at },
        },
      };
    }
    case "UzorakPoslan":
      return {
        ...state,
        uzorci: patch(state.uzorci, event.payload.uzorakId, {
          poslan: event.payload.timestamp,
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
