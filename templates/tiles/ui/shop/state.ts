import { eventUnion } from "stelisjs/events";
import type { z } from "zod";
import {
  initial as emptyLedger,
  LedgerEvent,
  reduce as ledger,
  type Ledger,
} from "../../events/projection.ts";
import { reduceRooms, RoomEvent, type Rooms } from "./room.ts";
import { CommandFailed, ErrorDismissed, Navigated, type Location } from "./ui.ts";

export const StoreEvent = eventUnion(
  LedgerEvent,
  RoomEvent,
  Navigated,
  CommandFailed,
  ErrorDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface State {
  ledger: Ledger;
  rooms: Rooms;
  location: Location;
  error?: string;
}

export const initial: State = {
  ledger: emptyLedger,
  rooms: {},
  location: { page: "catalogue" },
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
      return { ...state, ledger: ledger(state.ledger, event) };
  }
}
