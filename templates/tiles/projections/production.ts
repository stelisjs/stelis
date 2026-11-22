import { eventUnion, projection } from "stelisjs/events";
import {
  BiskvitIspecen,
  GlaziranjeZapoceto,
  GlazuraIspecena,
  IzradaZapoceta,
  NarudzbaZaprimljena,
  NarudzbaIsporucena,
  NarudzbaOtkazana,
  PlociceIzrezane,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Povrsina, Tehnika } from "../events/schema.ts";
import { patch } from "../utils/patch.ts";

export const ProductionEvent = eventUnion(
  NarudzbaZaprimljena,
  IzradaZapoceta,
  PlociceIzrezane,
  BiskvitIspecen,
  GlaziranjeZapoceto,
  GlazuraIspecena,
  NarudzbaOtkazana,
  NarudzbaIsporucena,
);

export interface Narudzba {
  narudzbaId: string;
  ponudaId: string;
  klijentId: string;
  plocicaId: string;
  boje: string[];
  povrsina: Povrsina;
  komada: number;
  zaprimljena: string;
  isporucena?: string;
  otkazana?: string;
}

export interface Pecenje {
  ispravnih: number;
  skartiranih: number;
  timestamp: string;
}

export interface Izrada {
  serijaId: string;
  vrstaId: string;
  komada: number;
  narudzbaId?: string;
  zapoceta: string;
  izrezana?: string;
  pecenje?: Pecenje;
  otkazana?: string;
}

export interface Glaziranje {
  serijaId: string;
  narudzbaId: string;
  vrstaId: string;
  komada: number;
  tehnika: Tehnika;
  zapoceto: string;
  pecenje?: Pecenje;
  otkazana?: string;
}

export interface Proizvodnja {
  narudzbe: Record<string, Narudzba>;
  izrade: Record<string, Izrada>;
  glaziranja: Record<string, Glaziranje>;
  biskvit: Record<string, number>;
}

export const noProduction: Proizvodnja = {
  narudzbe: {},
  izrade: {},
  glaziranja: {},
  biskvit: {},
};

export function reduceProduction(
  state: Proizvodnja,
  event: DomainEvent,
): Proizvodnja {
  switch (event.type) {
    case "NarudzbaZaprimljena": {
      const { timestamp: at, ...order } = event.payload;
      return {
        ...state,
        narudzbe: {
          ...state.narudzbe,
          [event.payload.narudzbaId]: { ...order, zaprimljena: at },
        },
      };
    }
    case "IzradaZapoceta": {
      const { timestamp, ...izrada } = event.payload;
      return {
        ...state,
        izrade: {
          ...state.izrade,
          [izrada.serijaId]: { ...izrada, zapoceta: timestamp },
        },
      };
    }
    case "PlociceIzrezane":
      return {
        ...state,
        izrade: patch(state.izrade, event.payload.serijaId, {
          izrezana: event.payload.timestamp,
        }),
      };
    case "BiskvitIspecen": {
      const { serijaId, ...pecenje } = event.payload;
      const izrada = state.izrade[serijaId];
      if (!izrada) {
        return state;
      }
      return {
        ...state,
        izrade: patch(state.izrade, serijaId, { pecenje }),
        biskvit: {
          ...state.biskvit,
          [izrada.vrstaId]:
            (state.biskvit[izrada.vrstaId] ?? 0) + pecenje.ispravnih,
        },
      };
    }
    case "GlaziranjeZapoceto": {
      const { timestamp, ...glaziranje } = event.payload;
      return {
        ...state,
        glaziranja: {
          ...state.glaziranja,
          [glaziranje.serijaId]: { ...glaziranje, zapoceto: timestamp },
        },
        biskvit: {
          ...state.biskvit,
          [glaziranje.vrstaId]:
            (state.biskvit[glaziranje.vrstaId] ?? 0) - glaziranje.komada,
        },
      };
    }
    case "GlazuraIspecena": {
      const { serijaId, ...pecenje } = event.payload;
      return {
        ...state,
        glaziranja: patch(state.glaziranja, serijaId, { pecenje }),
      };
    }
    case "NarudzbaOtkazana": {
      const { narudzbaId, timestamp } = event.payload;
      const stops = <Serija extends { narudzbaId?: string; pecenje?: Pecenje }>(
        serije: Record<string, Serija>,
      ) =>
        Object.fromEntries(
          Object.entries(serije).map(([serijaId, serija]) => [
            serijaId,
            serija.narudzbaId === narudzbaId && !serija.pecenje
              ? { ...serija, otkazana: timestamp }
              : serija,
          ]),
        );
      return {
        ...state,
        narudzbe: patch(state.narudzbe, narudzbaId, { otkazana: timestamp }),
        izrade: stops(state.izrade),
        glaziranja: stops(state.glaziranja),
      };
    }
    case "NarudzbaIsporucena":
      return {
        ...state,
        narudzbe: patch(state.narudzbe, event.payload.narudzbaId, {
          isporucena: event.payload.timestamp,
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
