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
  type CommandReceipt,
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
  type UiSendCommand,
} from "../core/events/ui-handler.js";
import { commandEnd, isHandlerEnd, type CommandEnd } from "../core/system/command-end.js";
import type { OpenStore, StoreClient } from "../core/events/store-client.js";
import { pageBridge, type PageDispatch, type PageStore } from "../shared/page-bridge.js";
import { reason } from "../shared/reason.js";
import { useStelisClient } from "./provider.js";
import { shallow } from "./zustand/shallow.js";

type CommandDefs = CommandRecord;

export type SendStatus = "idle" | "sending" | "acknowledged" | "succeeded" | "failed";

/**
 * Where the calling component's latest send of this command stands. A server
 * command is `acknowledged` once it is in the log and ends when the store folds
 * the entry that ends it; a UI command ends when its handler returns or throws.
 * Another component's call to the same command never shows here.
 */
export interface CommandStatus {
  readonly status: SendStatus;
  readonly isSending: boolean;
  /** Any of the component's sends of this command is sending or acknowledged. */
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
   * The page sees the history only once the client has caught up with the log, folded in one pass.
   * A throw on a server event stops the store, and `useStore` rethrows it to the nearest error boundary.
   * A server event also comes with the `envelope` it was logged in; a UI event has none.
   */
  reduce: (state: State, event: Event, envelope?: Envelope) => State;
  /**
   * The name under the UI's `snapshots` in the config whose state the store starts from,
   * merged over `initial`, when the stream begins with snapshots.
   */
  snapshot?: string;
  /** Receives the reason when a command the page sent is rejected or fails, or a UI handler throws. */
  failed?: { name: string; create(payload: { reason: string }): PendingUiEvent };
}

export interface StoreApi<State, Defs extends CommandDefs> {
  StoreProvider: (props: { children?: ReactNode }) => ReactElement;
  useStore: {
    /** Re-renders only when `select` returns a value that is not `Object.is` the previous one. */
    <Selected>(select: (state: State) => Selected): Selected;
    (): State;
  };
  /** The store's commands, bound to the calling component; re-renders only when the status of one of its own sends changes. */
  useCommands: () => StoreCommands<Defs>;
  /** Runs the store without React against `client`, as `setupApp(config, hooks, { store })` does. */
  open: (client: StoreClient) => OpenStore;
}

type Owner = object;

interface Send {
  type: string;
  owner: Owner | undefined;
  status: SendStatus;
}

interface Opened<State, Defs extends CommandDefs> {
  client: StoreClient;
  bind: () => StoreCommands<Defs>;
  get: () => State;
  subscribe: (listener: () => void) => () => void;
  flights: (owner: Owner) => string;
  subscribeFlights: (listener: () => void) => () => void;
  connect: () => () => void;
  bridge: PageStore;
}

const inFlight = (status: SendStatus) => status === "sending" || status === "acknowledged";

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

  function openStore(client: StoreClient): Opened<State, Defs> {
    const listeners = new Set<() => void>();
    let state = spec.initial;
    let started = false;
    let folded = 0;
    let position = 0;
    let history: readonly Envelope[] = [];
    let broken: { error: unknown } | undefined;
    const sends = new Set<Send>();
    const flightListeners = new Set<() => void>();
    const following = new Map<string, (end: CommandEnd) => void>();
    const early = new Map<string, CommandEnd>();
    let posting = 0;

    const notify = () => {
      for (const listener of listeners) {
        listener();
      }
    };
    const publish = (next: State) => {
      if (next === state) {
        return;
      }
      state = next;
      notify();
    };
    const apply = (event: Event) => publish(spec.reduce(state, event));
    const fail = (text: string) => {
      if (spec.failed) {
        apply(events.parse(spec.failed.create({ reason: text })));
      } else {
        console.error(text);
      }
    };
    const moved = () => {
      for (const listener of flightListeners) {
        listener();
      }
    };
    const begin = (type: string, owner: Owner | undefined): Send => {
      for (const send of sends) {
        if (send.owner === owner && send.type === type && !inFlight(send.status)) {
          sends.delete(send);
        }
      }
      const send: Send = { type, owner, status: "sending" };
      sends.add(send);
      moved();
      return send;
    };
    const move = (send: Send, status: SendStatus) => {
      send.status = status;
      if (send.owner === undefined && !inFlight(status)) {
        sends.delete(send);
      }
      moved();
    };
    const statusOf = (owner: Owner, type: string): CommandStatus => {
      let status: SendStatus = "idle";
      let flying = false;
      for (const send of sends) {
        if (send.owner !== owner || send.type !== type) {
          continue;
        }
        status = send.status;
        flying ||= inFlight(send.status);
      }
      return { status, isSending: status === "sending", isInFlight: flying, isIdle: !flying };
    };
    const ended = (commandId: string, end: CommandEnd) => {
      const follower = following.get(commandId);
      if (follower !== undefined) {
        following.delete(commandId);
        follower(end);
      } else if (posting > 0 && !early.has(commandId)) {
        early.set(commandId, end);
      }
    };
    const follow = (commandId: string, follower: (end: CommandEnd) => void) => {
      const end = early.get(commandId);
      if (end === undefined) {
        following.set(commandId, follower);
      } else {
        follower(end);
      }
    };
    const post = async (
      command: PendingCommand,
      received: (receipt: CommandReceipt) => void,
    ): Promise<CommandReceipt> => {
      posting++;
      try {
        const receipt = await client.send(command, { await: false });
        received(receipt);
        return receipt;
      } finally {
        if (--posting === 0) {
          early.clear();
        }
      }
    };
    const reported = (end: CommandEnd) => {
      if (end.status !== "done" && !end.cancelled) {
        fail(end.reason);
      }
    };
    const sendCommand: UiSendCommand = (async (
      pending: PendingCommand,
      options?: { await?: boolean },
    ) => {
      let ending: Promise<CommandEnd> | undefined;
      const { command } = await post(pending, ({ command, handled }) => {
        if (!handled) {
          return;
        }
        if (options?.await === false) {
          follow(command.id, reported);
        } else {
          ending = new Promise((resolve) => follow(command.id, resolve));
        }
      });
      if (options?.await === false) {
        return command;
      }
      if (ending === undefined) {
        return { command, status: "pending", caused: [] };
      }
      const end = await ending;
      const caused = history.filter(
        (entry) => entry.causationId === command.id && !isHandlerEnd(entry),
      );
      if (end.status === "done") {
        return { command, ...end, caused };
      }
      if (end.status === "rejected") {
        return { command, ...end, caused: [] };
      }
      return { command, status: "failed", reason: end.reason, caused };
    }) as UiSendCommand;
    const context: UiHandlerContext = {
      emit: async (event) => apply(events.parse(event)),
      sendCommand,
      query: (pending) => client.query(pending),
    };
    const dispatch = async (command: PendingCommand, owner?: Owner): Promise<PageDispatch> => {
      const sending = begin(command.type, owner);
      try {
        if (await handlers.dispatch(command, context)) {
          move(sending, "succeeded");
          return { outcome: { status: "done" } };
        }
        const { command: sent, handled } = await post(command, (receipt) => {
          move(sending, "acknowledged");
          if (!receipt.handled) {
            return;
          }
          follow(receipt.command.id, (end) => {
            move(sending, end.status === "done" ? "succeeded" : "failed");
            reported(end);
          });
        });
        return { commandId: sent.id, handled };
      } catch (error) {
        const why = reason(error);
        move(sending, "failed");
        fail(why);
        return { outcome: { status: "rejected", reason: why } };
      }
    };
    const get = () => {
      if (broken) {
        throw broken.error;
      }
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
          const status = () => statusOf(owner, def.name);
          Object.defineProperties(call, {
            status: { get: () => status().status, enumerable: true },
            isSending: { get: () => status().isSending, enumerable: true },
            isInFlight: { get: () => status().isInFlight, enumerable: true },
            isIdle: { get: () => status().isIdle, enumerable: true },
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
          if (def === undefined) {
            throw new Error(`The store has no command "${type}".`);
          }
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
        [...new Set([...sends].filter((send) => send.owner === owner).map((send) => send.type))]
          .sort()
          .map((type) => {
            const { status, isInFlight } = statusOf(owner, type);
            return `${type}:${status}:${isInFlight}`;
          })
          .join(","),
      subscribeFlights: (listener) => {
        flightListeners.add(listener);
        return () => flightListeners.delete(listener);
      },
      connect: () =>
        client.subscribe((snapshot) => {
          if (broken || snapshot.catchingUp) {
            return;
          }
          let next = state;
          const ends: { commandId: string; end: CommandEnd }[] = [];
          try {
            if (!started) {
              started = true;
              if (spec.snapshot !== undefined && snapshot.start !== undefined) {
                const loaded = snapshot.start.states[spec.snapshot];
                if (loaded === undefined) {
                  throw new Error(`The UI's "snapshots" in the config has no "${spec.snapshot}".`);
                }
                next = { ...next, ...(loaded as Partial<State>) };
                position = snapshot.start.position;
              }
            }
            for (const event of snapshot.events.slice(folded)) {
              const ending = commandEnd(event);
              if (ending !== undefined) {
                ends.push(ending);
              }
              if (!known.has(event.type)) {
                continue;
              }
              const parsed = events.safeParse(event);
              if (parsed.success) {
                next = spec.reduce(next, parsed.data, event);
              }
            }
          } catch (error) {
            broken = { error };
            notify();
            return;
          }
          folded = snapshot.events.length;
          history = snapshot.events;
          position = snapshot.events.at(-1)?.position ?? position;
          publish(next);
          for (const { commandId, end } of ends) {
            ended(commandId, end);
          }
        }),
    };
  }

  function StoreProvider({ children }: { children?: ReactNode }) {
    const client = useStelisClient();
    const [opened, reopen] = useState(() => openStore(client));
    if (opened.client !== client) {
      reopen(openStore(client));
    }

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
    if (!opened) {
      throw new Error(`${hook} must be used inside its StoreProvider.`);
    }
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
    if (bound.opened !== opened) {
      rebind({ opened, commands: opened.bind() });
    }
    useSyncExternalStore(
      opened.subscribeFlights,
      () => opened.flights(bound.commands),
      () => "",
    );
    return bound.commands;
  }

  function open(client: StoreClient): OpenStore {
    const opened = openStore(client);
    return { ...opened.bridge, close: opened.connect() };
  }

  return { StoreProvider, useStore, useCommands, open };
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
    if (shallow(previous.current, next)) {
      return previous.current as Selected;
    }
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
    if (last?.whole !== whole) {
      last = { whole, selected: select(whole) };
    }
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
