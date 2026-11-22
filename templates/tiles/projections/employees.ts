import { eventUnion, projection } from "stelisjs/events";
import {
  GodisnjiOdobren,
  GodisnjiOtkazan,
  GodisnjiPomaknut,
  VjestinaDodijeljena,
  VjestinaOduzeta,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Vjestina } from "../events/schema.ts";

export const EmployeeEvent = eventUnion(
  VjestinaDodijeljena,
  VjestinaOduzeta,
  GodisnjiOdobren,
  GodisnjiPomaknut,
  GodisnjiOtkazan,
);

export interface Godisnji {
  godisnjiId: string;
  zaposlenik: string;
  od: string;
  do: string;
}

export interface Zaposlenici {
  vjestine: Record<string, Vjestina[]>;
  godisnji: Record<string, Godisnji>;
}

export const noEmployees: Zaposlenici = { vjestine: {}, godisnji: {} };

export const knows = (
  { vjestine }: Zaposlenici,
  zaposlenik: string,
  vjestina: Vjestina,
) => (vjestine[zaposlenik] ?? []).includes(vjestina);

export function reduceEmployees(
  state: Zaposlenici,
  event: DomainEvent,
): Zaposlenici {
  switch (event.type) {
    case "VjestinaDodijeljena": {
      const { zaposlenik, vjestina } = event.payload;
      return {
        ...state,
        vjestine: {
          ...state.vjestine,
          [zaposlenik]: [...(state.vjestine[zaposlenik] ?? []), vjestina],
        },
      };
    }
    case "VjestinaOduzeta": {
      const { zaposlenik, vjestina } = event.payload;
      return {
        ...state,
        vjestine: {
          ...state.vjestine,
          [zaposlenik]: (state.vjestine[zaposlenik] ?? []).filter(
            (known) => known !== vjestina,
          ),
        },
      };
    }
    case "GodisnjiOdobren":
      return {
        ...state,
        godisnji: {
          ...state.godisnji,
          [event.payload.godisnjiId]: event.payload,
        },
      };
    case "GodisnjiPomaknut": {
      const { godisnjiId, od, do: do_ } = event.payload;
      const leave = state.godisnji[godisnjiId];
      if (!leave) {
        return state;
      }
      return {
        ...state,
        godisnji: {
          ...state.godisnji,
          [godisnjiId]: { ...leave, od, do: do_ },
        },
      };
    }
    case "GodisnjiOtkazan": {
      const { [event.payload.godisnjiId]: _, ...godisnji } = state.godisnji;
      return { ...state, godisnji };
    }
    default:
      return state;
  }
}

export const employees = projection(EmployeeEvent, {
  initial: () => noEmployees,
  reduce: reduceEmployees,
});
