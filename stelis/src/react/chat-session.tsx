import { EllipsisIcon, SquareTerminalIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";
import { Button } from "./ui/button.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.js";
import { useEffect, useRef, useState } from "react";
import type { ChatLabels } from "./chat.js";
import type { ChatSession } from "../core/runs/projections/run-session.js";
import { useStelisClient } from "./provider.js";
import type { TerminalRun } from "./client.js";

const none: ReadonlyMap<string, TerminalRun> = new Map();

export function describeSession(
  session: ChatSession,
  labels: ChatLabels,
): string {
  return `${session.handler ?? labels.botSession}${session.step ? ` · ${labels.step} ${session.step}` : ""}`;
}

export function TerminalIcon() {
  return (
    <SquareTerminalIcon
      className="st:size-4"
      aria-hidden="true"
      focusable="false"
    />
  );
}

export function useRuns(enabled: boolean): ReadonlyMap<string, TerminalRun> {
  const client = useStelisClient();
  const [runs, setRuns] = useState(none);
  const [source, setSource] = useState({ client, enabled });
  if (source.client !== client || source.enabled !== enabled) {
    setSource({ client, enabled });
    setRuns(none);
  }
  useEffect(() => {
    if (!enabled) {
      return;
    }
    return client.subscribeTerminals((terminals) =>
      setRuns(new Map(terminals.map((run) => [run.runId, run]))),
    );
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
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <Button
                  ref={trigger}
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label={labels.sessionOptions}
                />
              }
            />
          }
        >
          <EllipsisIcon className="st:size-4" aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent>{labels.sessionOptions}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="top"
        align="start"
        aria-label={labels.sessionOptions}
      >
        <DropdownMenuItem
          disabled={!live}
          onClick={() => onAttach(trigger.current!)}
        >
          {labels.attachSession}
        </DropdownMenuItem>
        {!live && reopenable && (
          <DropdownMenuItem onClick={() => onReopen(trigger.current!)}>
            {labels.reopenTerminal}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
