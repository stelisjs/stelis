import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  initial as emptyLedger,
  LedgerEvent,
  reduce as ledger,
  type Ledger,
} from "../../events/projection.ts";
import { ChatEvent, noChat, reduceChat, type Chat } from "./chat.ts";
import { CommandFailed, ErrorDismissed, Navigated, type Location } from "./ui.ts";

export const StoreEvent = eventUnion(
  LedgerEvent,
  ChatEvent,
  Navigated,
  CommandFailed,
  ErrorDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface State {
  ledger: Ledger;
  chat: Chat;
  location: Location;
  error?: string;
}

export const initial: State = {
  ledger: emptyLedger,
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
      return { ...state, ledger: ledger(state.ledger, event) };
  }
}
