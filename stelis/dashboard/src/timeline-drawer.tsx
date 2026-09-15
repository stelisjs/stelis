import { useEffect, useRef } from "react";
import type { TaskState } from "stelisjs/react";
import type { SessionHealth } from "./api.ts";
import { TimelineSession } from "./timeline-session.tsx";
import type { DashboardState } from "./fold.ts";
import { EntryContext } from "./timeline-context.tsx";
import { EntryDetails } from "./timeline-details.tsx";
import {
  entryKind,
  entrySummary,
  cappedTitle,
  shellCommand,
  entryOutcome,
  type TimelineEntry,
} from "./timeline-data.ts";
import type { NavigateTimeline } from "./timeline-links.tsx";

export function TimelineDrawer({
  entry,
  entries,
  entriesById,
  state,
  sessions,
  liveTasks,
  onNavigate,
  onClose,
}: {
  entry: TimelineEntry;
  entries: readonly TimelineEntry[];
  entriesById: ReadonlyMap<string, TimelineEntry>;
  state: DashboardState;
  sessions: readonly SessionHealth[];
  liveTasks: ReadonlyMap<string, TaskState>;
  onNavigate: NavigateTimeline;
  onClose(): void;
}) {
  const command = shellCommand(entry);
  const session = sessions.find((run) => run.taskId === entry.taskId);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [entry.id]);
  return (
    <aside
      ref={scroller}
      className="timeline-drawer"
      id="timeline-drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby="timeline-drawer-title"
      data-testid="timeline-drawer"
    >
      <header className="timeline-drawer-header">
        <div>
          <span className="timeline-drawer-kind">
            {entryKind(entry)}
            {entry.event ? ` · #${entry.event.position}` : ""}
          </span>
          <h2 id="timeline-drawer-title" ref={heading} tabIndex={-1}>
            {command !== undefined ? (
              <>
                Run <code>{cappedTitle(command)}</code> {entryOutcome(entry)}
              </>
            ) : (
              entrySummary(entry)
            )}
          </h2>
        </div>
        <button onClick={onClose} aria-label="Close details" className="timeline-drawer-close">
          ×
        </button>
      </header>
      <div className="timeline-drawer-body">
        {entry.taskId && (
          <TimelineSession
            key={entry.taskId}
            session={session}
            task={liveTasks.get(entry.taskId)}
          />
        )}
        {command !== undefined && (
          <section className="timeline-detail-section timeline-command-section">
            <h3>
              Command <span className="timeline-code-language">Bash</span>
            </h3>
            <pre className="timeline-command" data-testid="timeline-command">
              <code className="language-bash">{command}</code>
            </pre>
          </section>
        )}
        <section className="timeline-detail-section">
          <h3>Overview</h3>
          <EntryContext entry={entry} onNavigate={onNavigate} />
        </section>
        <EntryDetails
          key={entry.id}
          entry={entry}
          entries={entries}
          entriesById={entriesById}
          state={state}
          onNavigate={onNavigate}
        />
      </div>
    </aside>
  );
}
