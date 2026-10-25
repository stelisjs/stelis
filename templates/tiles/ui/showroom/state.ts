import { eventUnion } from "stelisjs/events";
import type { z } from "zod";
import { DomainEvent } from "../../events/domainEvent.ts";
import { noCatalogue, reduceCatalogue, type Catalogue } from "../../projections/catalogue.ts";
import { noClients, reduceClients, type Clients } from "../../projections/clients.ts";
import { noProduction, reduceProduction, type Production } from "../../projections/production.ts";
import { noSales, reduceSales, type Sales } from "../../projections/sales.ts";
import { reduceRooms, RoomEvent, type Rooms } from "./room.ts";
import { CommandFailed, ErrorDismissed, Navigated, type Location } from "./ui.ts";

export const StoreEvent = eventUnion(
  DomainEvent,
  RoomEvent,
  Navigated,
  CommandFailed,
  ErrorDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface State {
  catalogue: Catalogue;
  clients: Clients;
  sales: Sales;
  production: Production;
  rooms: Rooms;
  location: Location;
  error?: string;
}

export const initial: State = {
  catalogue: noCatalogue,
  clients: noClients,
  sales: noSales,
  production: noProduction,
  rooms: {},
  location: { page: "home" },
};

export function reduce(state: State, event: StoreEvent): State {
  switch (event.type) {
    case "Navigated":
      return { ...state, location: event.payload.location, error: undefined };
    case "CommandFailed":
      return { ...state, error: event.payload.reason };
    case "ErrorDismissed":
      return { ...state, error: undefined };
    case "stelis.ChatMessageReceived":
    case "stelis.ChatMessageSent":
    case "stelis.ChatToolStarted":
    case "stelis.RunStarted":
    case "stelis.RunSucceeded":
    case "stelis.RunFailed":
      return { ...state, rooms: reduceRooms(state.rooms, event) };
    default:
      return {
        ...state,
        catalogue: reduceCatalogue(state.catalogue, event),
        clients: reduceClients(state.clients, event),
        sales: reduceSales(state.sales, event),
        production: reduceProduction(state.production, event),
      };
  }
}
