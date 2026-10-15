import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { reason, useStelisClient, type PendingCommand, type StelisClient } from "stelisjs/react";
import type { Theme } from "../shared/theme.ts";
import type { Action, Dispatch } from "./actions.ts";
import type { Commands, Send } from "./commands.ts";
import { reviewer, type State } from "./reducer.ts";

const restart = Symbol("restart");

export function useStore(init: () => State): {
  state: State;
  dispatch: Dispatch;
  catchingUp: boolean;
} {
  const client = useStelisClient();
  const [state, dispatch] = useReducer(
    (current: State, action: Action | typeof restart) =>
      action === restart ? init() : reviewer(current, action),
    undefined,
    init,
  );
  const [catchingUp, setCatchingUp] = useState(true);
  const folded = useRef<{ client: StelisClient; count: number }>({ client, count: 0 });
  useEffect(
    () =>
      client.subscribe((snapshot) => {
        if (folded.current.client !== client) {
          folded.current = { client, count: 0 };
          dispatch(restart);
        }
        for (const event of snapshot.events.slice(folded.current.count))
          if (event.kind === "event") dispatch(event);
        folded.current.count = snapshot.events.length;
        setCatchingUp(snapshot.catchingUp);
      }),
    [client],
  );
  return { state, dispatch, catchingUp };
}

export function useSend(): Send {
  const client = useStelisClient();
  return useCallback(
    (command: PendingCommand) =>
      client.send(command, { await: true }).catch((error: unknown) => ({
        status: "failed" as const,
        reason: reason(error),
      })),
    [client],
  );
}

export interface Reviewer {
  state: State;
  dispatch: Dispatch;
  run: Commands;
  theme: Theme;
  catchingUp: boolean;
}

const ReviewerContext = createContext<Reviewer | undefined>(undefined);
export const ReviewerProvider = ReviewerContext.Provider;

export function useReviewer(): Reviewer {
  const reviewer = useContext(ReviewerContext);
  if (!reviewer) throw new Error("useReviewer needs the ReviewerProvider that App renders.");
  return reviewer;
}
