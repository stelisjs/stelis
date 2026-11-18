import { BracesIcon, TerminalIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { Envelope } from "../core/events/event.js";
import {
  foldRuns,
  newestRuns,
  type RunList,
  type RunListCommand,
  type RunListStatus,
  type RunSummary,
} from "../core/runs/run-list.js";
import { ReopenRun, RunAgentSession } from "../core/system/stelis-events.js";
import { ChatCloseButton } from "./chat-header-buttons.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { useRuns } from "./chat-session.js";
import { ClaudeAvatar } from "./chat-session-types.js";
import type { ChatLabels } from "./chat.js";
import type { TerminalRun } from "./client.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { SessionTerminal } from "./terminal.js";
import { Button } from "./ui/button.js";

export interface RunLabels {
  runs: string;
  noRuns: string;
  runJustNow: string;
  claudeCodeRun: string;
  terminalRun: string;
  runsInProgress: string;
  runsIdle: string;
  runsExited: string;
}

export const runLabels: RunLabels = {
  runs: "Runs",
  noRuns: "No runs yet.",
  runJustNow: "now",
  claudeCodeRun: "Claude Code",
  terminalRun: "Terminal",
  runsInProgress: "In progress",
  runsIdle: "Idle",
  runsExited: "Exited",
};

const runGroups: readonly [RunListStatus, keyof RunLabels][] = [
  ["inProgress", "runsInProgress"],
  ["idle", "runsIdle"],
  ["exited", "runsExited"],
];

export interface RunFeed {
  runs: RunList;
  catchingUp: boolean;
}

const none: RunFeed = { runs: new Map(), catchingUp: true };

export function useRunList(enabled: boolean): RunFeed {
  const client = useStelisClient();
  const [feed, setFeed] = useState(none);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let folded = 0;
    let current = none.runs;
    return client.subscribe(({ events, catchingUp }) => {
      for (; folded < events.length; folded++) {
        current = foldRuns(current, events[folded]!);
      }
      setFeed({ runs: current, catchingUp });
    });
  }, [client, enabled]);
  return feed;
}

function useRunCommand(commandId: string | undefined): Envelope | undefined {
  const client = useStelisClient();
  const [command, setCommand] = useState<Envelope>();
  useEffect(() => {
    if (commandId === undefined) {
      return;
    }
    let scanned = 0;
    return client.subscribe(({ events }) => {
      for (; scanned < events.length; scanned++) {
        const entry = events[scanned]!;
        if (entry.kind === "command" && entry.id === commandId) {
          setCommand(entry);
        }
      }
    });
  }, [client, commandId]);
  return command;
}

function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function runAge(startedAt: Date, now: number, labels: RunLabels): string {
  const minutes = Math.floor((now - startedAt.getTime()) / 60_000);
  if (minutes < 1) {
    return labels.runJustNow;
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function runStatus(run: RunSummary, terminal: TerminalRun | undefined): RunListStatus {
  if (terminal?.status === "exited") {
    return "exited";
  }

  if (terminal?.status === "running" && run.status === "exited") {
    return "idle";
  }
  return run.status;
}

function commandName(command: string): string {
  return command.slice(command.indexOf(".") + 1);
}

function RunIcon({ command, labels }: { command: RunListCommand; labels: RunLabels }) {
  const claude = command === RunAgentSession.name;
  return (
    <span
      className="stelis-chat-run-kind"
      role="img"
      aria-label={claude ? labels.claudeCodeRun : labels.terminalRun}
    >
      {claude ? (
        <ClaudeAvatar />
      ) : (
        <span className="stelis-chat-avatar stelis-chat-run-icon" aria-hidden="true">
          <TerminalIcon strokeWidth={1.8} focusable="false" />
        </span>
      )}
    </span>
  );
}

export function ChatRuns({
  feed: { runs, catchingUp },
  labels,
  onClose,
}: {
  feed: RunFeed;
  labels: ChatLabels;
  onClose(): void;
}) {
  const now = useMinuteClock();
  const terminals = useRuns(true);
  const [selected, setSelected] = useState<string>();
  const viewed = selected === undefined ? undefined : runs.get(selected);
  const newest = newestRuns(runs);
  return (
    <div className="stelis-chat-screen stelis-chat-runs">
      <aside className="stelis-chat-sidebar" aria-label={labels.runs}>
        <ChatResizeHandle label={labels.resizeBots} />
        <header className="stelis-chat-header stelis-chat-list-header">
          <strong>{labels.runs}</strong>
        </header>
        <nav className="stelis-chat-bots stelis-chat-run-list" aria-label={labels.runs}>
          {runGroups.map(([status, label]) => {
            const group = newest.filter(
              (run) => runStatus(run, terminals.get(run.runId)) === status,
            );
            return group.length === 0 ? null : (
              <section key={status} className="stelis-chat-run-group" aria-label={labels[label]}>
                <h3 className="stelis-chat-run-group-title">{labels[label]}</h3>
                {group.map((run) => (
                  <Button
                    key={run.runId}
                    variant="ghost"
                    type="button"
                    className="stelis-chat-bot-row stelis-chat-run-row"
                    aria-current={viewed?.runId === run.runId ? "true" : undefined}
                    onClick={() => setSelected(run.runId)}
                  >
                    <RunIcon command={run.command} labels={labels} />
                    <span className="stelis-chat-run-text">
                      <span className="stelis-chat-run-line">
                        <span className="stelis-chat-run-name">
                          {run.title ?? commandName(run.command)}
                        </span>
                        <span className="stelis-chat-preview">
                          {runAge(run.startedAt, now, labels)}
                        </span>
                      </span>
                      <span className="stelis-chat-run-detail">{run.detail}</span>
                    </span>
                  </Button>
                ))}
              </section>
            );
          })}
        </nav>
        {runs.size === 0 ? (
          <p className="stelis-chat-empty" role="status">
            {catchingUp ? labels.loading : labels.noRuns}
          </p>
        ) : null}
      </aside>
      <div className="stelis-chat-workspace">
        {viewed ? (
          <ChatRunTerminal
            key={viewed.runId}
            run={viewed}
            terminal={terminals.get(viewed.runId)}
            labels={labels}
            onClose={onClose}
          />
        ) : (
          <header className="stelis-chat-header stelis-chat-toolbar stelis-chat-toolbar-empty">
            <ChatCloseButton label={labels.close} onClick={onClose} />
          </header>
        )}
      </div>
    </div>
  );
}

function ChatRunTerminal({
  run,
  terminal,
  labels,
  onClose,
}: {
  run: RunSummary;
  terminal: TerminalRun | undefined;
  labels: ChatLabels;
  onClose(): void;
}) {
  const client = useStelisClient();
  const live = terminal?.status === "running";
  const [error, setError] = useState<string>();
  const command = useRunCommand(run.commandId);
  const [payloadShown, setPayloadShown] = useState(false);
  const reopen = async () => {
    try {
      await sendForResult(client, ReopenRun.create({ runId: run.runId }));
      setError(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <>
      <header className="stelis-chat-header stelis-chat-toolbar">
        <RunIcon command={run.command} labels={labels} />
        <div className="stelis-chat-title">
          <strong>{run.title ?? run.detail}</strong>
        </div>
        {!live && terminal?.reopenable ? (
          <Button variant="ghost" type="button" onClick={() => void reopen()}>
            {labels.reopenTerminal}
          </Button>
        ) : null}
        <ChatCloseButton label={labels.close} onClick={onClose} />
      </header>
      <div className="stelis-chat-run-terminal">
        {error !== undefined ? (
          <p className="stelis-chat-error" role="alert">
            {error}
          </p>
        ) : null}
        <SessionTerminal runId={run.runId} running={live} />
        {command ? (
          <div className="stelis-chat-run-payload">
            <button
              type="button"
              aria-expanded={payloadShown}
              onClick={() => setPayloadShown(!payloadShown)}
            >
              <BracesIcon aria-hidden="true" focusable="false" />
              {commandName(command.type)}
            </button>
            {payloadShown ? <pre>{JSON.stringify(command.payload, null, 2)}</pre> : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
