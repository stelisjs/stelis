import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import { DomainEvent } from "../../events/domainEvent.ts";
import { noCatalogue, reduceCatalogue, type Katalog } from "../../projections/catalogue.ts";
import { noClients, reduceClients, type Klijenti } from "../../projections/clients.ts";
import { noProduction, reduceProduction, type Proizvodnja } from "../../projections/production.ts";
import { noSales, reduceSales, type Prodaja } from "../../projections/sales.ts";
import { ChatEvent, noChat, reduceChat, type Chat } from "./chat.ts";
import { CommandFailed, ErrorDismissed, Navigated, type Location } from "./ui.ts";

export const StoreEvent = eventUnion(
  DomainEvent,
  ChatEvent,
  Navigated,
  CommandFailed,
  ErrorDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface State {
  catalogue: Katalog;
  clients: Klijenti;
  sales: Prodaja;
  production: Proizvodnja;
  chat: Chat;
  location: Location;
  error?: string;
}

export const initial: State = {
  catalogue: noCatalogue,
  clients: noClients,
  sales: noSales,
  production: noProduction,
  chat: noChat,
  location: { view: "enquiries" },
};

export function reduce(state: State, event: StoreEvent, envelope?: Envelope): State {
  switch (event.type) {
    case "Navigated":
      return { ...state, location: event.payload.location, error: undefined };
    case "CommandFailed":
      return { ...state, error: event.payload.reason };
    case "ErrorDismissed":
      return { ...state, error: undefined };
    case "stelis.ChatOpened":
    case "stelis.ChatMessageReceived":
    case "stelis.ChatMessageSent":
    case "stelis.ChatToolStarted":
    case "stelis.ChatToolFinished":
    case "stelis.RunStarted":
    case "stelis.RunSucceeded":
    case "stelis.RunFailed":
      return { ...state, chat: reduceChat(state.chat, event, envelope) };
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
