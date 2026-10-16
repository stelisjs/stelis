import { useEffect, useRef, useState } from "react";
import type { Envelope, EventKind } from "../core/events/event.js";
import type { CommandOutcome, PendingCommand } from "../core/events/command.js";
import { useStelisClient } from "./provider.js";
import type { SendOptions } from "./client.js";

export { reason, StelisClient, StelisError } from "./client.js";
export type {
  SendOptions,
  StelisClientOptions,
  StelisListener,
  StelisSnapshot,
  TerminalRun,
  TerminalsListener,
} from "./client.js";
export { DEFAULT_STELIS_URL, StelisProvider, useStelisClient } from "./provider.js";
export type { StelisProviderProps } from "./provider.js";
export { createStore, useShallow } from "./store.js";
export type { StoreApi, StoreCommands, StoreSpec } from "./store.js";

export { Chat } from "./chat.js";
export type { ChatProps, ChatBot, ChatWidgetProps, ChatEntry, ChatLabels } from "./chat.js";

export { SessionTerminal } from "./terminal.js";
export type { SessionTerminalProps, TerminalProps } from "./terminal.js";

export type { Envelope, EventKind, PendingEvent, EventDef } from "../core/events/event.js";
export type { CommandDef, CommandOutcome, PendingCommand } from "../core/events/command.js";
export { isReservedEventName } from "../core/events/event.js";
export { foldRun, isTerminal } from "../core/runs/run-fold.js";
export type { RunMap, RunState, RunStatus, WarningHook } from "../core/runs/run-fold.js";
export { plainText } from "../shared/plain-text.js";
export type { RunView } from "../core/runs/run-view.js";
export { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../core/system/stelis-runs.js";
export * from "../core/system/stelis-events.js";

export interface Projection<State> {
  state: State;
  catchingUp: boolean;
}

/**
 * Folds the whole log through `reducer`. The reducer must be pure: it is
 * replayed over history on mount and, in development, invoked twice per event.
 */
export interface ProjectionOptions {
  kinds?: EventKind[];
}

export function useProjection<State>(
  reducer: (state: State, event: Envelope) => State,
  initialState: State,
  options: ProjectionOptions = {},
): Projection<State> {
  const client = useStelisClient();
  const kinds = useRef(new Set<EventKind>(options.kinds ?? ["event"]));
  const reducerRef = useRef(reducer);
  useEffect(() => {
    reducerRef.current = reducer;
  });

  const [projection, setProjection] = useState<Projection<State>>({
    state: initialState,
    catchingUp: true,
  });
  const initial = useRef(initialState);
  const folded = useRef(0);

  useEffect(() => {
    return client.subscribe(({ events, catchingUp }) => {
      const clientReplaced = events.length < folded.current;
      const from = clientReplaced ? 0 : folded.current;
      const snapshotLength = events.length;
      folded.current = snapshotLength;
      setProjection((previous) => {
        const unchanged =
          !clientReplaced && from === snapshotLength && previous.catchingUp === catchingUp;
        if (unchanged) return previous;
        let state = clientReplaced ? initial.current : previous.state;
        for (let i = from; i < snapshotLength; i++) {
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
  send(command: PendingCommand, options?: SendOptions & { await?: false }): Promise<Envelope>;
  send(command: PendingCommand, options: SendOptions & { await: true }): Promise<CommandOutcome>;
}

export function useStelis(): StelisWrites {
  const client = useStelisClient();
  return {
    send: ((command: PendingCommand, options?: SendOptions) =>
      client.send(command, options)) as StelisWrites["send"],
  };
}

export type { Attachment, BotAttachment } from "../core/bots/attachment.js";
export type { BotChatMessage } from "../core/bots/bot.js";
