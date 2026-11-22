import { eventUnion, projection } from "stelisjs/events";
import {
  UpitZaprimljen,
  UpitSpremljen,
  NarudzbaZaprimljena,
  PonudaPrihvacena,
  PonudaOdbijena,
  PonudaSastavljena,
  PonudaIzmijenjena,
  PonudaPoslana,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type {
  Izbor,
  NacrtUpita,
  StatusPonude,
  UvjetiPonude,
} from "../events/schema.ts";
import { patch } from "../utils/patch.ts";

export const SalesEvent = eventUnion(
  UpitSpremljen,
  UpitZaprimljen,
  PonudaSastavljena,
  PonudaIzmijenjena,
  PonudaPoslana,
  PonudaPrihvacena,
  PonudaOdbijena,
  NarudzbaZaprimljena,
);

export interface Upit extends Izbor {
  upitId: string;
  klijentId: string;
  plocicaId: string;
  povrsinaM2: number;
  adresa?: string;
  poruka: string;
  zaprimljen: string;
  ponudaId?: string;
}

export interface Nacrt extends NacrtUpita {
  spremljen: string;
}

export interface Ponuda extends UvjetiPonude {
  ponudaId: string;
  upitId: string;
  status: StatusPonude;
  poslana?: string;
  odlucena?: string;
  narudzbaId?: string;
}

export interface Prodaja {
  nacrti: Record<string, Nacrt>;
  upiti: Record<string, Upit>;
  ponude: Record<string, Ponuda>;
}

export const noSales: Prodaja = { nacrti: {}, upiti: {}, ponude: {} };

export function reduceSales(state: Prodaja, event: DomainEvent): Prodaja {
  switch (event.type) {
    case "UpitSpremljen": {
      const { timestamp: at, ...draft } = event.payload;
      if (state.upiti[draft.upitId]) {
        return state;
      }
      return {
        ...state,
        nacrti: {
          ...state.nacrti,
          [draft.upitId]: { ...draft, spremljen: at },
        },
      };
    }
    case "UpitZaprimljen": {
      const { timestamp: at, ...enquiry } = event.payload;
      const { [enquiry.upitId]: _sent, ...drafts } = state.nacrti;
      return {
        ...state,
        nacrti: drafts,
        upiti: {
          ...state.upiti,
          [event.payload.upitId]: { ...enquiry, zaprimljen: at },
        },
      };
    }
    case "PonudaSastavljena":
      return {
        ...state,
        upiti: patch(state.upiti, event.payload.upitId, {
          ponudaId: event.payload.ponudaId,
        }),
        ponude: {
          ...state.ponude,
          [event.payload.ponudaId]: { ...event.payload, status: "nacrt" },
        },
      };
    case "PonudaIzmijenjena":
      return {
        ...state,
        ponude: patch(state.ponude, event.payload.ponudaId, event.payload),
      };
    case "PonudaPoslana":
      return {
        ...state,
        ponude: patch(state.ponude, event.payload.ponudaId, {
          status: "poslana",
          poslana: event.payload.timestamp,
        }),
      };
    case "PonudaPrihvacena":
      return {
        ...state,
        ponude: patch(state.ponude, event.payload.ponudaId, {
          status: "prihvacena",
          odlucena: event.payload.timestamp,
        }),
      };
    case "PonudaOdbijena":
      return {
        ...state,
        ponude: patch(state.ponude, event.payload.ponudaId, {
          status: "odbijena",
          odlucena: event.payload.timestamp,
        }),
      };
    case "NarudzbaZaprimljena":
      return {
        ...state,
        ponude: patch(state.ponude, event.payload.ponudaId, {
          narudzbaId: event.payload.narudzbaId,
        }),
      };
    default:
      return state;
  }
}

export const sales = projection(SalesEvent, {
  initial: () => noSales,
  reduce: reduceSales,
});
