import {
  isQueryDef,
  type CommandDef,
  type CommandReceipt,
  type CommandRecord,
  type PendingCommand,
  type QueryDef,
  type UiCommandDef,
} from "../definitions/command.js";
import type { EventUnion } from "../definitions/event-union.js";
import type { Envelope } from "../definitions/event.js";
import {
  type PendingUiEvent,
  type UiHandlerContext,
  type UiHandlerDef,
  uiHandlers,
  type UiSendCommand,
} from "../definitions/ui-handler.js";
import {
  commandEnd,
  isHandlerEnd,
  type CommandEnd,
} from "../../system/projections/command-end.js";
import type { OpenStore, StoreClient } from "../ports/store-client.js";
import {
  pageBridge,
  type PageDispatch,
  type PageStore,
} from "../../../shared/page-bridge.js";
import { reason } from "../../../shared/reason.js";

type CommandDefs = CommandRecord;

export type SendStatus =
  | "idle"
  | "sending"
  | "acknowledged"
  | "succeeded"
  | "failed";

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
  ? ([Payload] extends [Record<string, never>]
      ? () => void
      : (payload: Payload) => void) &
      CommandStatus
  : never;

/** Queries are left out: a UI handler asks them through its `query`. */
export type StoreCommands<Defs extends CommandDefs> = {
  [Key in keyof Defs as Defs[Key] extends QueryDef ? never : Key]: Bound<
    Defs[Key]
  >;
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
  failed?: {
    name: string;
    create(payload: { reason: string }): PendingUiEvent;
  };
}

export type Owner = object;

interface Send {
  type: string;
  owner: Owner | undefined;
  status: SendStatus;
}

export interface OpenedStore<State, Defs extends CommandDefs> {
  client: StoreClient;
  bind: () => StoreCommands<Defs>;
  get: () => State;
  subscribe: (listener: () => void) => () => void;
  flights: (owner: Owner) => string;
  subscribeFlights: (listener: () => void) => () => void;
  connect: () => () => void;
  bridge: PageStore;
}

const inFlight = (status: SendStatus) =>
  status === "sending" || status === "acknowledged";

export function uiStore<State, Event, Defs extends CommandDefs>(
  spec: StoreSpec<State, Event, Defs>,
  system = false,
): {
  openStore(client: StoreClient): OpenedStore<State, Defs>;
  open(client: StoreClient): OpenStore;
} {
  const { events } = spec;
  const handlers = uiHandlers(spec.handlers, spec.commands);
  const known = new Set(events.events.map((def) => def.name));
  if (spec.failed && !known.has(spec.failed.name)) {
    throw new Error(
      `The failed event "${spec.failed.name}" is not one of the store's events.`,
    );
  }

  function openStore(client: StoreClient): OpenedStore<State, Defs> {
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
        if (
          send.owner === owner &&
          send.type === type &&
          !inFlight(send.status)
        ) {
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
      return {
        status,
        isSending: status === "sending",
        isInFlight: flying,
        isIdle: !flying,
      };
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
    const elsewhere = (type: string) =>
      pageBridge().stores.find(
        (store) =>
          store !== bridge && store.system && store.commands.includes(type),
      );
    const sendCommand: UiSendCommand = (async (
      pending: PendingCommand,
      options?: { await?: boolean },
    ) => {
      const other = elsewhere(pending.type);
      if (other !== undefined) {
        const routed = await other.dispatch(pending.type, pending.payload);
        if (options?.await === false) {
          return pending;
        }
        return "outcome" in routed && routed.outcome.status === "rejected"
          ? {
              command: pending,
              status: "rejected",
              reason: routed.outcome.reason,
              caused: [],
            }
          : { command: pending, status: "done", caused: [] };
      }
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
    const dispatch = async (
      command: PendingCommand,
      owner?: Owner,
    ): Promise<PageDispatch> => {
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
    const defs = new Map(
      sendable(spec.commands).map(([, def]) => [def.name, def]),
    );
    const bridge: PageStore = {
      commands: [...defs.keys()],
      system,
      dispatch(type, payload) {
        const def = defs.get(type);
        if (def === undefined) {
          throw new Error(`The store has no command "${type}".`);
        }
        return dispatch(def.create(payload as never));
      },
      state: get,
      position: () => position,
    };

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
      bridge,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      flights: (owner) =>
        [
          ...new Set(
            [...sends]
              .filter((send) => send.owner === owner)
              .map((send) => send.type),
          ),
        ]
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
              position = snapshot.start?.position ?? position;
              if (spec.snapshot !== undefined && snapshot.start !== undefined) {
                const loaded = snapshot.start.states[spec.snapshot];
                if (loaded === undefined) {
                  throw new Error(
                    `The UI's "snapshots" in the config has no "${spec.snapshot}".`,
                  );
                }
                next = { ...next, ...(loaded as Partial<State>) };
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
              if (!parsed.success) {
                throw new Error(
                  `Cannot fold the "${event.type}" ${event.kind} at position ${event.position}: ${reason(parsed.error)}`,
                  { cause: parsed.error },
                );
              }
              next = spec.reduce(next, parsed.data, event);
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

  function open(client: StoreClient): OpenStore {
    const opened = openStore(client);
    return { ...opened.bridge, close: opened.connect() };
  }

  return { openStore, open };
}

function sendable(defs: CommandDefs): [string, CommandDef | UiCommandDef][] {
  return Object.entries(defs).filter(
    (entry): entry is [string, CommandDef | UiCommandDef] =>
      !isQueryDef(entry[1]),
  );
}

function noFields(def: CommandDef | UiCommandDef): boolean {
  const { schema } = def;
  return "shape" in schema && Object.keys(schema.shape as object).length === 0;
}
