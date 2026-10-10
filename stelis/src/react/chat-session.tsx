import { EllipsisIcon, SquareTerminalIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";
import { Button } from "./ui/button.js";
import { useEffect, useRef, useState } from "react";
import type { ChatLabels } from "./chat.js";
import type { ChatSession } from "./run-session.js";
import { useStelisClient } from "./provider.js";

export interface Run {
  runId: string;
  status: "running" | "exited";
  reopenable?: boolean;
}

const none: ReadonlyMap<string, Run> = new Map();

export function describeSession(session: ChatSession, labels: ChatLabels): string {
  return `${session.workflow ?? labels.botSession}${session.step ? ` · ${labels.step} ${session.step}` : ""}`;
}

export function TerminalIcon() {
  return <SquareTerminalIcon className="st:size-4" aria-hidden="true" focusable="false" />;
}

export function useRuns(enabled: boolean): ReadonlyMap<string, Run> {
  const client = useStelisClient();
  const [runs, setRuns] = useState(none);
  const [source, setSource] = useState({ client, enabled });
  if (source.client !== client || source.enabled !== enabled) {
    setSource({ client, enabled });
    setRuns(none);
  }
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/terminals`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Could not list terminals: ${response.status}`);
        const snapshot = (await response.json()) as { terminals: Run[] };
        if (!controller.signal.aborted) {
          setRuns(new Map(snapshot.terminals.map((run) => [run.runId, run])));
        }
      } catch {
        if (!controller.signal.aborted) setRuns(none);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(), 1_000);
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, enabled]);
  return runs;
}

export function SessionMenu({
  live,
  reopenable,
  labels,
  onAttach,
  onReopen,
}: {
  live: boolean;
  reopenable: boolean;
  labels: ChatLabels;
  onAttach(trigger: HTMLButtonElement): void;
  onReopen(trigger: HTMLButtonElement): void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            ref={trigger}
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={labels.sessionOptions}
            title={labels.sessionOptions}
          />
        }
      >
        <EllipsisIcon className="st:size-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" aria-label={labels.sessionOptions}>
        <DropdownMenuItem disabled={!live} onClick={() => onAttach(trigger.current!)}>
          {labels.attachSession}
        </DropdownMenuItem>
        {!live && reopenable && (
          <DropdownMenuItem onClick={() => onReopen(trigger.current!)}>
            {labels.reopenSession}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
