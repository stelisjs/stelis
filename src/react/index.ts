// `event-orchid/react` — the two primitives every Orchid UI is built on: fold
// the log with a pure reducer, emit validated events back.
//
// Written with `createElement` rather than JSX so this entrypoint compiles with
// the rest of the package and needs no JSX toolchain of its own.

import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Envelope, PendingEvent } from "../event-store/event.js";
import { OrchidClient } from "./client.js";

export { OrchidClient, OrchidError } from "./client.js";
export type { OrchidClientOptions, OrchidListener, OrchidSnapshot } from "./client.js";

// The parts of the server half a UI folds and renders with. Re-exported here
// rather than reached for through `event-orchid`, whose barrel pulls in the
// store and so `pg`: a browser gets the same fold, the same prompt and the same
// event definitions the CLI works from, and nothing that cannot be bundled.
export type { Envelope, PendingEvent, EventDef } from "../event-store/event.js";
export { foldTask, isTerminal } from "../tasks/task-fold.js";
export type { TaskMap, TaskState, TaskStatus, WarningHook } from "../tasks/task-fold.js";
export { taskPrompt } from "../cli/prompt.js";
export type { TaskSnapshot } from "../cli/prompt.js";
export { commandHint } from "../cli/task-format.js";
export type { TaskView } from "../cli/task-format.js";
export { ASK_TASK_TYPE } from "../orchidTasks.js";
export * from "../orchidEvents.js";

// Where a UI looks for the server when nothing says otherwise.
export const DEFAULT_ORCHID_URL = "http://localhost:1234";

const OrchidContext = createContext<OrchidClient | undefined>(undefined);

export interface OrchidProviderProps {
  // Base URL of the Orchid server. Defaults to `VITE_ORCHID_URL`, then
  // `http://localhost:1234`.
  url?: string;
  // Names this UI in the `origin` of everything it emits (`ui:<app>`).
  app?: string;
  children?: ReactNode;
}

/**
 * Carries the server connection every hook below uses. One `EventSource` per
 * provider, shared by every projection mounted under it.
 */
export function OrchidProvider(props: OrchidProviderProps) {
  const { url = defaultUrl(), app } = props;
  const client = useMemo(() => new OrchidClient({ url, app }), [url, app]);
  useEffect(() => () => client.close(), [client]);
  return createElement(OrchidContext.Provider, { value: client }, props.children);
}

export interface Projection<State> {
  state: State;
  // True until the server has finished replaying history, so a UI can show a
  // loading state rather than a convincingly empty one.
  catchingUp: boolean;
}

/**
 * Folds the whole log through `reducer`. The reducer must be pure — it is
 * replayed over history on mount and, in development, invoked twice per event.
 */
export function useProjection<State>(
  reducer: (state: State, event: Envelope) => State,
  initialState: State,
): Projection<State> {
  const client = useOrchidClient();
  // Held in a ref so an inline reducer (the common case) does not restart the
  // fold on every render.
  const reducerRef = useRef(reducer);
  reducerRef.current = reducer;

  const [projection, setProjection] = useState<Projection<State>>({
    state: initialState,
    catchingUp: true,
  });
  // What the fold starts from again if it has to start over.
  const initial = useRef(initialState);
  // How much of the shared log this projection has already folded.
  const folded = useRef(0);

  useEffect(() => {
    return client.subscribe(({ events, catchingUp }) => {
      // A client whose log is shorter than what this projection has folded is a
      // different client (the provider's url changed): its events are not a
      // continuation, so the fold restarts rather than resuming into them.
      const restarted = events.length < folded.current;
      const from = restarted ? 0 : folded.current;
      // Read once, here: the snapshot's array is mutated in place as frames
      // arrive, and the updater below runs later. Folding to a length read at
      // render time would fold past the cursor and then fold it again.
      const to = events.length;
      folded.current = to;
      setProjection((previous) => {
        // A snapshot that adds nothing must not re-render — the flush that
        // announces catch-up carries no events, and neither does the first one.
        if (!restarted && from === to && previous.catchingUp === catchingUp) return previous;
        let state = restarted ? initial.current : previous.state;
        for (let i = from; i < to; i++) state = reducerRef.current(state, events[i]!);
        return { state, catchingUp };
      });
    });
  }, [client]);

  return projection;
}

export interface OrchidWrites {
  // Appends an event: the type must be in the server's registry and the payload
  // must validate. Rejects with an `OrchidError` whose `details` are the zod
  // issues when it does not.
  emit(event: PendingEvent, options?: { origin?: string }): Promise<Envelope>;
  // Completes a task — how a UI answers an ask, since `emit` refuses lifecycle
  // events. Same rejection shape as `emit`.
  succeed(taskId: string, data?: Record<string, unknown>): Promise<{ orphaned: boolean }>;
}

export function useOrchid(): OrchidWrites {
  const client = useOrchidClient();
  return useMemo(
    () => ({
      emit: (event: PendingEvent, options?: { origin?: string }) => client.emit(event, options),
      succeed: (taskId: string, data?: Record<string, unknown>) => client.succeed(taskId, data),
    }),
    [client],
  );
}

// The provider's client. Exported because a UI that needs the raw connection
// (the dashboard's event log) should share it rather than open a second one.
export function useOrchidClient(): OrchidClient {
  const client = useContext(OrchidContext);
  if (client === undefined) {
    throw new Error("Orchid hooks must be used inside an <OrchidProvider>.");
  }
  return client;
}

// Vite substitutes `import.meta.env` at build time; under plain Node (a test, a
// server-side import) there is nothing there to read.
function defaultUrl(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return env?.VITE_ORCHID_URL ?? DEFAULT_ORCHID_URL;
}
