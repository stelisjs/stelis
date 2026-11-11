import { uiHandlers, type PendingCommand, type UiSendCommand } from "stelisjs/events";
import { app } from "stelisjs/testing";
import * as commands from "../commands/commands.ts";
import * as handlers from "../ui/reviewer/store/handlers.ts";
import { initial, reduce, StoreEvent, type State } from "../ui/reviewer/store/state.ts";

const known = new Set(StoreEvent.events.map((def) => def.name));

export function apply(state: State, ...events: StoreEvent[]): State {
  return events.reduce((next, event) => reduce(next, event), state);
}

export function foldStore(from: State = initial): State {
  return app()
    .log.filter((envelope) => envelope.kind === "event" && known.has(envelope.type))
    .reduce((state, envelope) => reduce(state, StoreEvent.parse(envelope), envelope), from);
}

export async function uiDispatch(state: State, command: PendingCommand): Promise<State> {
  let next = state;
  await uiHandlers(Object.values(handlers), commands).dispatch(command, {
    emit: async (event) => {
      next = reduce(next, StoreEvent.parse(event));
    },
    sendCommand: ((sent: PendingCommand) => app().send(sent)) as unknown as UiSendCommand,
    query: (asked) => app().query(asked),
  });
  return next;
}
