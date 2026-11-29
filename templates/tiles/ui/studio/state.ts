import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import { DomainEvent } from "../../events/domainEvent.ts";
import type { Calendar } from "stelisjs/plugins/google-calendar/schemas";
import {
  noCatalogue,
  reduceCatalogue,
  type Katalog,
} from "../../projections/catalogue.ts";
import {
  noClients,
  reduceClients,
  type Klijenti,
} from "../../projections/clients.ts";
import {
  noEmployees,
  reduceEmployees,
  type Zaposlenici,
} from "../../projections/employees.ts";
import {
  noProduction,
  reduceProduction,
  type Proizvodnja,
} from "../../projections/production.ts";
import { noSales, reduceSales, type Prodaja } from "../../projections/sales.ts";
import { nothingHidden, type HiddenTasks } from "./calendarTasks.ts";
import { ChatEvent, noChat, reduceChat, type Chat } from "./chat.ts";
import { DEFAULT_PLAN_SETTINGS, type PlanSettings } from "./productionMock.ts";
import { DEFAULT_COLOUR, type Colour } from "./schemes.ts";
import {
  CalendarFiltered,
  CommandFailed,
  ErrorDismissed,
  GoogleCalendarRead,
  Navigated,
  ColourChanged,
  PlanSettingsChanged,
  type Location,
} from "./ui.ts";

export const StoreEvent = eventUnion(
  DomainEvent,
  ChatEvent,
  Navigated,
  CommandFailed,
  ErrorDismissed,
  CalendarFiltered,
  PlanSettingsChanged,
  ColourChanged,
  GoogleCalendarRead,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface State {
  catalogue: Katalog;
  clients: Klijenti;
  sales: Prodaja;
  production: Proizvodnja;
  zaposlenici: Zaposlenici;
  chat: Chat;
  location: Location;
  hiddenTasks: HiddenTasks;
  planSettings: PlanSettings;
  colour: Colour;
  google: Calendar | null;
  error?: string;
}

export const initial: State = {
  catalogue: noCatalogue,
  clients: noClients,
  sales: noSales,
  production: noProduction,
  zaposlenici: noEmployees,
  chat: noChat,
  location: { view: "enquiries" },
  hiddenTasks: nothingHidden,
  planSettings: DEFAULT_PLAN_SETTINGS,
  colour: DEFAULT_COLOUR,
  google: null,
};

export function reduce(
  state: State,
  event: StoreEvent,
  envelope?: Envelope,
): State {
  switch (event.type) {
    case "Navigated":
      return { ...state, location: event.payload.location, error: undefined };
    case "CommandFailed":
      return { ...state, error: event.payload.reason };
    case "ErrorDismissed":
      return { ...state, error: undefined };
    case "CalendarFiltered":
      return { ...state, hiddenTasks: event.payload.hidden };
    case "PlanSettingsChanged":
      return { ...state, planSettings: event.payload.settings };
    case "ColourChanged":
      return { ...state, colour: event.payload.colour };
    case "GoogleCalendarRead":
      return { ...state, google: event.payload.calendar };
    case "stelis.ChannelOpened":
    case "stelis.ChannelMessageReceived":
    case "stelis.ChannelMessageSent":
    case "stelis.ChannelToolStarted":
    case "stelis.ChannelToolFinished":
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
        zaposlenici: reduceEmployees(state.zaposlenici, event),
      };
  }
}
