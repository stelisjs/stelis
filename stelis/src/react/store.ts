import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import type { CommandDef, PendingCommand, UiCommandDef } from "../core/events/command.js";
import type { EventUnion } from "../core/events/event-union.js";
import type { Envelope } from "../core/events/event.js";
import {
  type PendingUiEvent,
  type UiHandlerContext,
  type UiHandlerDef,
  uiHandlers,
} from "../core/events/ui-handler.js";
import { reason } from "../shared/reason.js";
import type { StelisClient } from "./client.js";
import { useStelisClient } from "./provider.js";
import { shallow } from "./zustand/shallow.js";

type CommandDefs = Record<string, CommandDef | UiCommandDef>;

type Bound<Def> = Def extends { create(payload: infer Payload): PendingCommand }
  ? Payload extends Record<string, never>
    ? () => void
    : (payload: Payload) => void
  : never;

export type StoreCommands<Defs extends CommandDefs> = { [Key in keyof Defs]: Bound<Defs[Key]> };

export interface StoreSpec<State, Event, Defs extends CommandDefs> {
  commands: Defs;
  handlers: readonly UiHandlerDef[];
  events: EventUnion<Event>;
  initial: State;
  /**
   * Pure: it is replayed over the history whenever the provider mounts or its client changes.
   * A throw on a server event stops the store, and `useStore` rethrows it to the nearest error boundary.
   * A server event also comes with the `envelope` it was logged in; a UI event has none.
   */
  reduce: (state: State, event: Event, envelope?: Envelope) => State;
  /** Receives the reason when the server rejects a command or a UI handler throws. */
  failed?: { name: string; create(payload: { reason: string }): PendingUiEvent };
}

export interface StoreApi<State, Defs extends CommandDefs> {
  StoreProvider: (props: { children?: ReactNode }) => ReactElement;
  useStore: {
    /** Re-renders only when `select` returns a value that is not `Object.is` the previous one. */
    <Selected>(select: (state: State) => Selected): Selected;
    (): State;
  };
  /** The store's commands, without subscribing to its state. */
  useCommands: () => StoreCommands<Defs>;
}

interface Opened<State, Defs extends CommandDefs> {
  client: StelisClient;
  commands: StoreCommands<Defs>;
  get: () => State;
  subscribe: (listener: () => void) => () => void;
  connect: () => () => void;
}

/**
 * A page's state machine: one reducer folds the server's events and the page's
 * own UI events, and every command in `commands` becomes a function on the
 * store. Calling one runs its UI handler, whose `emit` feeds the reducer, or
 * sends it to the server when no handler owns it.
 *
 * ```ts
 * export const { StoreProvider, useStore, useCommands } = createStore({
 *   commands,
 *   handlers: [selectNote],
 *   events: eventUnion(NoteAdded, NoteSelected),
 *   initial: { notes: [], selected: undefined },
 *   reduce,
 *   failed: CommandFailed,
 * });
 *
 * const selected = useStore((state) => state.selected);
 * const { SelectNote } = useCommands();
 * ```
 */
export function createStore<State, Event, Defs extends CommandDefs>(
  spec: StoreSpec<State, Event, Defs>,
): StoreApi<State, Defs> {
  const { events } = spec;
  const handlers = uiHandlers(spec.handlers, spec.commands);
  const known = new Set(events.events.map((def) => def.name));
  if (spec.failed && !known.has(spec.failed.name)) {
    throw new Error(`The failed event "${spec.failed.name}" is not one of the store's events.`);
  }
  const StoreContext = createContext<Opened<State, Defs> | undefined>(undefined);

  function open(client: StelisClient): Opened<State, Defs> {
    const listeners = new Set<() => void>();
    let state = spec.initial;
    let folded = 0;
    let broken: { error: unknown } | undefined;

    const notify = () => {
      for (const listener of listeners) listener();
    };
    const publish = (next: State) => {
      if (next === state) return;
      state = next;
      notify();
    };
    const apply = (event: Event) => publish(spec.reduce(state, event));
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

    return {
      client,
      commands,
      get: () => {
        if (broken) throw broken.error;
        return state;
      },
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      connect: () =>
        client.subscribe((snapshot) => {
          if (broken) return;
          let next = state;
          try {
            for (const event of snapshot.events.slice(folded)) {
              if (event.kind !== "event" || !known.has(event.type)) continue;
              const parsed = events.safeParse(event);
              if (parsed.success) next = spec.reduce(next, parsed.data, event);
            }
          } catch (error) {
            broken = { error };
            notify();
            return;
          }
          folded = snapshot.events.length;
          publish(next);
        }),
    };
  }

  function StoreProvider({ children }: { children?: ReactNode }) {
    const client = useStelisClient();
    const [opened, reopen] = useState(() => open(client));
    if (opened.client !== client) reopen(open(client));

    useEffect(() => opened.connect(), [opened]);

    return createElement(StoreContext.Provider, { value: opened }, children);
  }

  function useOpened(hook: string): Opened<State, Defs> {
    const opened = useContext(StoreContext);
    if (!opened) throw new Error(`${hook} must be used inside its StoreProvider.`);
    return opened;
  }

  function useStore<Selected>(
    select: (state: State) => Selected = (state) => state as unknown as Selected,
  ): Selected {
    const opened = useOpened("useStore");
    return useSyncExternalStore(
      opened.subscribe,
      selection(opened.get, select),
      selection(() => spec.initial, select),
    );
  }

  function useCommands(): StoreCommands<Defs> {
    return useOpened("useCommands").commands;
  }

  return { StoreProvider, useStore, useCommands };
}

/**
 * Wraps a selector so it keeps returning its previous result while the new one
 * is shallowly equal: the same own keys, array items or Map and Set entries,
 * each `Object.is` the same. A selector can then build an object without
 * re-rendering on each change:
 *
 * ```ts
 * const { notes, selected } = useStore(
 *   useShallow((state) => ({ notes: state.notes, selected: state.selected })),
 * );
 * ```
 */
export function useShallow<Input, Selected>(
  select: (input: Input) => Selected,
): (input: Input) => Selected {
  const previous = useRef<Selected>(undefined);
  return (input) => {
    const next = select(input);
    if (shallow(previous.current, next)) return previous.current as Selected;
    previous.current = next;
    return next;
  };
}

function selection<Whole, Selected>(
  get: () => Whole,
  select: (whole: Whole) => Selected,
): () => Selected {
  let last: { whole: Whole; selected: Selected } | undefined;
  return () => {
    const whole = get();
    if (last?.whole !== whole) last = { whole, selected: select(whole) };
    return last.selected;
  };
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
