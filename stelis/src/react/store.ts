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
import type { CommandRecord } from "../core/eventsourcing/definitions/command.js";
import type {
  OpenStore,
  StoreClient,
} from "../core/eventsourcing/ports/store-client.js";
import {
  uiStore,
  type CommandStatus,
  type OpenedStore,
  type SendStatus,
  type StoreCommands,
  type StoreSpec,
} from "../core/eventsourcing/services/ui-store.js";
import { pageBridge } from "../shared/page-bridge.js";
import { useStelisClient } from "./provider.js";
import { shallow } from "./zustand/shallow.js";

type CommandDefs = CommandRecord;

export type { CommandStatus, SendStatus, StoreCommands, StoreSpec };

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
  return storeOf(spec, false);
}

export function createSystemStore<State, Event, Defs extends CommandDefs>(
  spec: StoreSpec<State, Event, Defs>,
): StoreApi<State, Defs> {
  return storeOf(spec, true);
}

function storeOf<State, Event, Defs extends CommandDefs>(
  spec: StoreSpec<State, Event, Defs>,
  system: boolean,
): StoreApi<State, Defs> {
  const { openStore, open } = uiStore(spec, system);
  const StoreContext = createContext<OpenedStore<State, Defs> | undefined>(
    undefined,
  );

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

  function useOpened(hook: string): OpenedStore<State, Defs> {
    const opened = useContext(StoreContext);
    if (!opened) {
      throw new Error(`${hook} must be used inside its StoreProvider.`);
    }
    return opened;
  }

  function useStore<Selected>(
    select: (state: State) => Selected = (state) =>
      state as unknown as Selected,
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
    const [bound, rebind] = useState(() => ({
      opened,
      commands: opened.bind(),
    }));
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

export function selection<Whole, Selected>(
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
