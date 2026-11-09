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
import {
  isQueryDef,
  type CommandDef,
  type CommandRecord,
  type PendingCommand,
  type QueryDef,
  type UiCommandDef,
} from "../core/events/command.js";
import type { EventUnion } from "../core/events/event-union.js";
import type { Envelope } from "../core/events/event.js";
import {
  type PendingUiEvent,
  type UiHandlerContext,
  type UiHandlerDef,
  uiHandlers,
  type UiSend,
} from "../core/events/ui-handler.js";
import { pageBridge, type PageOutcome, type PageStore } from "../shared/page-bridge.js";
import { reason } from "../shared/reason.js";
import type { StelisClient } from "./client.js";
import { useStelisClient } from "./provider.js";
import { shallow } from "./zustand/shallow.js";

type CommandDefs = CommandRecord;

/**
 * In flight from a call by the component that holds this command until its
 * outcome is in and the reducer has folded every event it caused, so a
 * spinner keyed on it clears in the render that shows the result. Another
 * component's call to the same command never shows here.
 */
export interface CommandStatus {
  readonly isInFlight: boolean;
  readonly isIdle: boolean;
}

type Bound<Def> = Def extends { create(payload: infer Payload): PendingCommand }
  ? (Payload extends Record<string, never> ? () => void : (payload: Payload) => void) &
      CommandStatus
  : never;

/** Queries are left out: a UI handler asks them through its `query`. */
export type StoreCommands<Defs extends CommandDefs> = {
  [Key in keyof Defs as Defs[Key] extends QueryDef ? never : Key]: Bound<Defs[Key]>;
};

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
  /** The store's commands, bound to the calling component; re-renders only when one of its own takes off or lands. */
  useCommands: () => StoreCommands<Defs>;
}

type Owner = object;

interface Opened<State, Defs extends CommandDefs> {
  client: StelisClient;
  bind: () => StoreCommands<Defs>;
  get: () => State;
  subscribe: (listener: () => void) => () => void;
  flights: (owner: Owner) => string;
  subscribeFlights: (listener: () => void) => () => void;
  connect: () => () => void;
  bridge: PageStore;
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
    let position = 0;
    let broken: { error: unknown } | undefined;
    let dispatches = 0;
    const holds = new Set<{ until: number; release: () => void }>();
    const inflight = new Map<number, { type: string; owner: Owner | undefined }>();
    const flightListeners = new Set<() => void>();

    const notify = () => {
      for (const listener of listeners) listener();
    };
    const publish = (next: State) => {
      if (next === state) return;
      state = next;
      notify();
    };
    const apply = (event: Event) => publish(spec.reduce(state, event));
    const track = (id: number, flight: { type: string; owner?: Owner } | undefined) => {
      if (flight) inflight.set(id, { type: flight.type, owner: flight.owner });
      else inflight.delete(id);
      for (const listener of flightListeners) listener();
    };
    const flying = (owner: Owner, type: string) => {
      for (const flight of inflight.values()) {
        if (flight.owner === owner && flight.type === type) return true;
      }
      return false;
    };
    const folding = (until: number) =>
      until <= position
        ? Promise.resolve()
        : new Promise<void>((release) => holds.add({ until, release }));
    const release = () => {
      for (const hold of holds) {
        if (hold.until > position) continue;
        holds.delete(hold);
        hold.release();
      }
    };
    const fail = (text: string) => {
      if (spec.failed) apply(events.parse(spec.failed.create({ reason: text })));
      else console.error(text);
    };
    const dispatch = async (command: PendingCommand, owner?: Owner): Promise<PageOutcome> => {
      const id = ++dispatches;
      let caused = 0;
      const send: UiSend = (async (pending: PendingCommand, options?: { await?: boolean }) => {
        const sent = await client.send(pending, options as { await: true });
        if ("caused" in sent) caused = Math.max(caused, ...sent.caused.map((e) => e.position));
        return sent;
      }) as UiSend;
      const context: UiHandlerContext = {
        emit: async (event) => apply(events.parse(event)),
        send,
        query: (pending) => client.query(pending),
      };
      track(id, { type: command.type, owner });
      let outcome: PageOutcome;
      try {
        if (await handlers.dispatch(command, context)) outcome = { status: "done" };
        else {
          const { status, result, reason: why } = await send(command, { await: true });
          outcome = { status, result, reason: why };
        }
      } catch (error) {
        outcome = { status: "rejected", reason: reason(error) };
      }
      await folding(caused);
      track(id, undefined);
      if (outcome.status !== "done") fail(outcome.reason ?? `The command is ${outcome.status}.`);
      return outcome;
    };
    const get = () => {
      if (broken) throw broken.error;
      return state;
    };
    const defs = new Map(sendable(spec.commands).map(([, def]) => [def.name, def]));

    return {
      client,
      bind: () => {
        const owner: Record<string, unknown> = {};
        for (const [key, def] of sendable(spec.commands)) {
          const call = noFields(def)
            ? () => void dispatch(def.create({} as never), owner)
            : (payload: never) => void dispatch(def.create(payload), owner);
          Object.defineProperties(call, {
            isInFlight: { get: () => flying(owner, def.name), enumerable: true },
            isIdle: { get: () => !flying(owner, def.name), enumerable: true },
          });
          owner[key] = call;
        }
        return owner as StoreCommands<Defs>;
      },
      get,
      bridge: {
        commands: [...defs.keys()],
        dispatch(type, payload) {
          const def = defs.get(type);
          if (def === undefined) throw new Error(`The store has no command "${type}".`);
          return dispatch(def.create(payload as never));
        },
        state: get,
        position: () => position,
      },
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      flights: (owner) =>
        [...inflight.values()]
          .filter((flight) => flight.owner === owner)
          .map((flight) => flight.type)
          .sort()
          .join(","),
      subscribeFlights: (listener) => {
        flightListeners.add(listener);
        return () => flightListeners.delete(listener);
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
          position = snapshot.events.at(-1)?.position ?? position;
          publish(next);
          release();
        }),
    };
  }

  function StoreProvider({ children }: { children?: ReactNode }) {
    const client = useStelisClient();
    const [opened, reopen] = useState(() => open(client));
    if (opened.client !== client) reopen(open(client));

    useEffect(() => {
      const disconnect = opened.connect();
      const { stores } = pageBridge();
      stores.push(opened.bridge);
      return () => {
        stores.splice(stores.indexOf(opened.bridge), 1);
        disconnect();
      };
    }, [opened]);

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
    const opened = useOpened("useCommands");
    const [bound, rebind] = useState(() => ({ opened, commands: opened.bind() }));
    if (bound.opened !== opened) rebind({ opened, commands: opened.bind() });
    useSyncExternalStore(
      opened.subscribeFlights,
      () => opened.flights(bound.commands),
      () => "",
    );
    return bound.commands;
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

function sendable(defs: CommandDefs): [string, CommandDef | UiCommandDef][] {
  return Object.entries(defs).filter(
    (entry): entry is [string, CommandDef | UiCommandDef] => !isQueryDef(entry[1]),
  );
}

function noFields(def: CommandDef | UiCommandDef): boolean {
  const { schema } = def;
  return "shape" in schema && Object.keys(schema.shape as object).length === 0;
}
