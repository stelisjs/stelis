import { eventUnion, projection } from "stelisjs/events";
import {
  MaterijalDodan,
  MaterijalIzmijenjen,
  ZalihaZaprimljena,
  ZalihaRezervirana,
  ZalihaOslobodena,
  ZalihaPotrosena,
  PlocicaDodana,
  PlocicaPovucena,
  PlocicaIzmijenjena,
  VrstaPlociceDodana,
  VrstaPlociceIzmijenjena,
  VrstaPlocicePovucena,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Materijal, Plocica, VrstaPlocice } from "../events/schema.ts";
import { round } from "../domain/stock.ts";
import { patch } from "../utils/patch.ts";

export const CatalogueEvent = eventUnion(
  VrstaPlociceDodana,
  VrstaPlociceIzmijenjena,
  VrstaPlocicePovucena,
  PlocicaDodana,
  PlocicaIzmijenjena,
  PlocicaPovucena,
  MaterijalDodan,
  MaterijalIzmijenjen,
  ZalihaZaprimljena,
  ZalihaRezervirana,
  ZalihaOslobodena,
  ZalihaPotrosena,
);

export interface Vrsta extends VrstaPlocice {
  povucena: boolean;
}

export interface PlocicaUKatalogu extends Plocica {
  povucena: boolean;
}

export interface Zaliha extends Materijal {
  naStanju: number;
  uUpotrebi: number;
  rezervirano: Record<string, number>;
}

export interface Katalog {
  vrste: Record<string, Vrsta>;
  plocice: Record<string, PlocicaUKatalogu>;
  materijali: Record<string, Zaliha>;
}

export const noCatalogue: Katalog = { vrste: {}, plocice: {}, materijali: {} };

export function reduceCatalogue(state: Katalog, event: DomainEvent): Katalog {
  switch (event.type) {
    case "VrstaPlociceDodana":
      return {
        ...state,
        vrste: {
          ...state.vrste,
          [event.payload.vrstaId]: { ...event.payload, povucena: false },
        },
      };
    case "VrstaPlociceIzmijenjena":
      return {
        ...state,
        vrste: patch(state.vrste, event.payload.vrstaId, event.payload),
      };
    case "VrstaPlocicePovucena":
      return {
        ...state,
        vrste: patch(state.vrste, event.payload.vrstaId, { povucena: true }),
      };
    case "PlocicaDodana":
      return {
        ...state,
        plocice: {
          ...state.plocice,
          [event.payload.plocicaId]: { ...event.payload, povucena: false },
        },
      };
    case "PlocicaIzmijenjena":
      return {
        ...state,
        plocice: patch(state.plocice, event.payload.plocicaId, event.payload),
      };
    case "PlocicaPovucena":
      return {
        ...state,
        plocice: patch(state.plocice, event.payload.plocicaId, {
          povucena: true,
        }),
      };
    case "MaterijalDodan":
      return {
        ...state,
        materijali: {
          ...state.materijali,
          [event.payload.materijalId]: {
            ...event.payload,
            naStanju: 0,
            uUpotrebi: 0,
            rezervirano: {},
          },
        },
      };
    case "MaterijalIzmijenjen":
      return {
        ...state,
        materijali: patch(
          state.materijali,
          event.payload.materijalId,
          event.payload,
        ),
      };
    case "ZalihaZaprimljena": {
      const material = state.materijali[event.payload.materijalId];
      if (!material) {
        return state;
      }
      return {
        ...state,
        materijali: patch(state.materijali, event.payload.materijalId, {
          naStanju: round(material.naStanju + event.payload.kolicina),
        }),
      };
    }
    case "ZalihaRezervirana": {
      const material = state.materijali[event.payload.materijalId];
      if (!material) {
        return state;
      }
      return {
        ...state,
        materijali: patch(state.materijali, event.payload.materijalId, {
          uUpotrebi: round(material.uUpotrebi + event.payload.kolicina),
          rezervirano: {
            ...material.rezervirano,
            [event.payload.serijaId]: event.payload.kolicina,
          },
        }),
      };
    }
    case "ZalihaOslobodena": {
      const material = state.materijali[event.payload.materijalId];
      if (!material) {
        return state;
      }
      const { [event.payload.serijaId]: _freed, ...reserved } =
        material.rezervirano;
      return {
        ...state,
        materijali: patch(state.materijali, event.payload.materijalId, {
          uUpotrebi: Math.max(
            0,
            round(material.uUpotrebi - event.payload.kolicina),
          ),
          rezervirano: reserved,
        }),
      };
    }
    case "ZalihaPotrosena": {
      const material = state.materijali[event.payload.materijalId];
      if (!material) {
        return state;
      }
      const { [event.payload.serijaId]: _used, ...reserved } =
        material.rezervirano;
      return {
        ...state,
        materijali: patch(state.materijali, event.payload.materijalId, {
          naStanju: round(material.naStanju - event.payload.kolicina),
          uUpotrebi: Math.max(
            0,
            round(material.uUpotrebi - event.payload.kolicina),
          ),
          rezervirano: reserved,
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
