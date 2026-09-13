// `stelisjs/react`: the two calls every Stelis UI is built on. Fold the log
// with a pure reducer, send commands back. Everything else the entrypoint offers
// is re-exported through here: the provider a UI mounts under, the terminals it
// renders, and the server's own fold and event definitions.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Envelope, EventKind, PendingEvent } from "../event-store/event.js";
import type { CommandOutcome, PendingCommand } from "../event-store/command.js";
import { useStelisClient } from "./provider.js";
import type { SendOptions } from "./client.js";

export { StelisClient, StelisError } from "./client.js";
export type { SendOptions, StelisClientOptions, StelisListener, StelisSnapshot } from "./client.js";
export { DEFAULT_STELIS_URL, StelisProvider, useStelisClient } from "./provider.js";
export type { StelisProviderProps } from "./provider.js";

// The terminal the server streams: what a UI shows behind a task claimed by a
// session. A live PTY; a recorded log is text, which is what `plainText` below
// is for. xterm loads with the first terminal mounted, so a UI that renders none
// never pays for it.
export { Chat } from "./chat.js";
export type { ChatProps, ChatBot, ChatWidgetProps, ChatEntry, ChatLabels } from "./chat.js";

export { SessionTerminal } from "./terminal.js";
export type { SessionTerminalProps, TerminalProps } from "./terminal.js";

// The parts of the server half a UI folds and renders with. Re-exported here
// rather than reached for through `stelis`, whose barrel pulls in the
// store and so `pg`: a browser gets the same fold and the same event definitions
// the CLI works from, and nothing that cannot be bundled.
//
// A task's prompt is not among them; a UI fetches it from
// `GET /api/tasks/:id/prompt`.
export type { Envelope, EventKind, PendingEvent, EventDef } from "../event-store/event.js";
export type { CommandDef, CommandOutcome, PendingCommand } from "../event-store/command.js";
export { isReservedEventName } from "../event-store/event.js";
export { foldTask, isTerminal } from "../tasks/task-fold.js";
export type { TaskMap, TaskState, TaskStatus, WarningHook } from "../tasks/task-fold.js";
// Recorded session output as text, for a UI showing a task log rather than a
// terminal.
export { plainText } from "../logs/plain-text.js";
export { commandHint } from "../tasks/task-view.js";
export type { TaskView } from "../tasks/task-view.js";
export { ASK_TASK_TYPE, BOT_SESSION_TASK_TYPE, WORKFLOW_STEP_TASK_TYPE } from "../stelisTasks.js";
export * from "../stelisEvents.js";

export interface Projection<State> {
  state: State;
  // True until the server has finished replaying history, so a UI can show a
  // loading state rather than a convincingly empty one.
  catchingUp: boolean;
}

/**
 * Folds the whole log through `reducer`. The reducer must be pure: it is
 * replayed over history on mount and, in development, invoked twice per event.
 */
export interface ProjectionOptions {
  // Which kinds of envelope reach the reducer. Defaults to events only; a
  // provider must also be told to stream commands for them to arrive at all.
  kinds?: EventKind[];
}

export function useProjection<State>(
  reducer: (state: State, event: Envelope) => State,
  initialState: State,
  options: ProjectionOptions = {},
): Projection<State> {
  const client = useStelisClient();
  const kinds = useRef(new Set<EventKind>(options.kinds ?? ["event"]));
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
        // A snapshot that adds nothing must not re-render. The flush that
        // announces catch-up carries no events, and neither does the first one.
        if (!restarted && from === to && previous.catchingUp === catchingUp) return previous;
        let state = restarted ? initial.current : previous.state;
        for (let i = from; i < to; i++) {
          const event = events[i]!;
          if (kinds.current.has(event.kind)) state = reducerRef.current(state, event);
        }
        return { state, catchingUp };
      });
    });
  }, [client]);

  return projection;
}

export interface StelisWrites {
  // Rejects with a `StelisError` whose `details` are the zod issues when the
  // server refuses the command.
  send(command: PendingCommand, options?: SendOptions & { await?: false }): Promise<Envelope>;
  send(command: PendingCommand, options: SendOptions & { await: true }): Promise<CommandOutcome>;
  // Appends an event this UI is itself the source of. Same rejection shape as
  // `send`.
  emit(event: PendingEvent, options?: { origin?: string }): Promise<Envelope>;
  // Completes a task, which is how a UI answers an ask, since `emit` refuses
  // lifecycle events. Same rejection shape as `send`.
  succeed(taskId: string, data?: Record<string, unknown>): Promise<{ orphaned: boolean }>;
}

export function useStelis(): StelisWrites {
  const client = useStelisClient();
  return useMemo(
    () => ({
      send: ((command: PendingCommand, options?: SendOptions) =>
        client.send(command, options)) as StelisWrites["send"],
      emit: (event: PendingEvent, options?: { origin?: string }) => client.emit(event, options),
      succeed: (taskId: string, data?: Record<string, unknown>) => client.succeed(taskId, data),
    }),
    [client],
  );
}
