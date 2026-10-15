import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useReducer,
  useRef,
  type ReactElement,
  type ReactNode,
} from "react";
import type { CommandDef, PendingCommand, UiCommandDef } from "../core/events/command.js";
import type { EventUnion } from "../core/events/event-union.js";
import {
  type PendingUiEvent,
  type UiHandlerContext,
  type UiHandlerDef,
  uiHandlers,
} from "../core/events/ui-handler.js";
import { reason } from "../shared/reason.js";
import type { StelisClient } from "./client.js";
import { useStelisClient } from "./provider.js";

type CommandDefs = Record<string, CommandDef | UiCommandDef>;

type Bound<Def> = Def extends { create(payload: infer Payload): PendingCommand }
  ? Payload extends Record<string, never>
    ? () => void
    : (payload: Payload) => void
  : never;

export type StoreCommands<Defs extends CommandDefs> = { [Key in keyof Defs]: Bound<Defs[Key]> };

export type Store<State, Defs extends CommandDefs> = { state: State } & StoreCommands<Defs>;

export interface StoreSpec<State, Event, Defs extends CommandDefs> {
  commands: Defs;
  handlers: readonly UiHandlerDef[];
  events: EventUnion<Event>;
  initial: State;
  /** Pure: React replays it over the history on mount and, in development, runs it twice per event. */
  reduce: (state: State, event: Event) => State;
  /** Receives the reason when the server rejects a command or a UI handler throws. */
  failed?: { create(payload: { reason: string }): PendingUiEvent };
}

export interface StoreApi<State, Defs extends CommandDefs> {
  StoreProvider: (props: { children?: ReactNode }) => ReactElement;
  useStore: () => Store<State, Defs>;
}

const restart = Symbol("restart");

/**
 * A page's state machine: one reducer folds the server's events and the page's
 * own UI events, and every command in `commands` becomes a function on the
 * store. Calling one runs its UI handler, whose `emit` feeds the reducer, or
 * sends it to the server when no handler owns it.
 *
 * ```ts
 * export const { StoreProvider, useStore } = createStore({
 *   commands,
 *   handlers: [selectNote],
 *   events: eventUnion(NoteAdded, NoteSelected),
 *   initial: { notes: [], selected: undefined },
 *   reduce,
 *   failed: CommandFailed,
 * });
 * ```
 */
export function createStore<State, Event, Defs extends CommandDefs>(
  spec: StoreSpec<State, Event, Defs>,
): StoreApi<State, Defs> {
  const { events, initial } = spec;
  const handlers = uiHandlers(spec.handlers, spec.commands);
  const known = new Set(events.events.map((def) => def.name));
  const fold = (state: State, event: Event | typeof restart) =>
    event === restart ? initial : spec.reduce(state, event);
  const StoreContext = createContext<Store<State, Defs> | undefined>(undefined);

  function StoreProvider({ children }: { children?: ReactNode }) {
    const client = useStelisClient();
    const [state, apply] = useReducer(fold, initial);
    const folded = useRef<{ client: StelisClient; count: number }>({ client, count: 0 });

    useEffect(
      () =>
        client.subscribe((snapshot) => {
          if (folded.current.client !== client) {
            folded.current = { client, count: 0 };
            apply(restart);
          }
          for (const event of snapshot.events.slice(folded.current.count)) {
            if (event.kind !== "event" || !known.has(event.type)) continue;
            const parsed = events.safeParse(event);
            if (parsed.success) apply(parsed.data);
          }
          folded.current.count = snapshot.events.length;
        }),
      [client],
    );

    const fail = (text: string) => {
      if (spec.failed) apply(events.parse(spec.failed.create({ reason: text })));
      else console.error(text);
    };
    const sendToServer = async (command: PendingCommand) => {
      const outcome = await client.send(command, { await: true });
      if (outcome.status !== "done") fail(outcome.reason ?? `The command is ${outcome.status}.`);
    };
    const context: UiHandlerContext = {
      emit: async (event) => apply(events.parse(event)),
      send: client.send.bind(client),
    };
    const commands = bind(spec.commands, (command) => {
      handlers
        .dispatch(command, context)
        .then((handled) => (handled ? undefined : sendToServer(command)))
        .catch((error: unknown) => fail(reason(error)));
    });

    return createElement(StoreContext.Provider, { value: { state, ...commands } }, children);
  }

  function useStore(): Store<State, Defs> {
    const store = useContext(StoreContext);
    if (!store) throw new Error("useStore must be used inside its StoreProvider.");
    return store;
  }

  return { StoreProvider, useStore };
}

function bind<Defs extends CommandDefs>(
  defs: Defs,
  dispatch: (command: PendingCommand) => void,
): StoreCommands<Defs> {
  return Object.fromEntries(
    Object.entries(defs).map(([key, def]) => [
      key,
      noFields(def)
        ? () => dispatch(def.create({} as never))
        : (payload: never) => dispatch(def.create(payload)),
    ]),
  ) as StoreCommands<Defs>;
}

function noFields(def: CommandDef | UiCommandDef): boolean {
  const { schema } = def;
  return "shape" in schema && Object.keys(schema.shape as object).length === 0;
}
