import { uiHandlers, type PendingCommand, type UiSend } from "stelisjs/events";
import type { TestApp } from "stelisjs/testing";
import * as commands from "../commands/commands.ts";
import * as handlers from "../ui/reviewer/store/handlers.ts";
import { initial, reduce, StoreEvent, type State } from "../ui/reviewer/store/state.ts";

const known = new Set(StoreEvent.events.map((def) => def.name));

export function apply(state: State, ...events: StoreEvent[]): State {
  return events.reduce((next, event) => reduce(next, event), state);
}

export function foldStore(app: TestApp, from: State = initial): Promise<State> {
  return app.fold(
    (state: State, envelope) =>
      envelope.kind === "event" && known.has(envelope.type)
        ? reduce(state, StoreEvent.parse(envelope), envelope)
        : state,
    from,
  );
}

export async function dispatch(app: TestApp, state: State, command: PendingCommand) {
  let next = state;
  await uiHandlers(Object.values(handlers), commands).dispatch(command, {
    emit: async (event) => {
      next = reduce(next, StoreEvent.parse(event));
    },
    send: ((sent: PendingCommand) => app.send(sent)) as unknown as UiSend,
  });
  return next;
}
