// The launch panel: a tab strip of the entries `orchid start` launched, and one
// terminal per entry. Terminals stay mounted while another entry or tab is
// shown — surviving scrollback is the point of having them.

import type { LaunchHealth, Snapshot } from "./api.ts";
import { TerminalPane } from "./terminal.tsx";

export interface LaunchProps {
  snapshot: Snapshot<{ launch: LaunchHealth[] }>;
  shown: boolean;
  // Which entry's terminal is picked. Lifted to the app so a task's session
  // link can land on the terminal working it.
  selected?: string;
  onSelect(name: string): void;
}

export function Launch({ snapshot, shown, selected, onSelect }: LaunchProps) {
  const entries = snapshot.value.launch;
  // Falls back to the first entry until a tab is picked (or if one disappears).
  const current = entries.some((entry) => entry.name === selected)
    ? selected
    : entries[0]?.name;

  return (
    <section data-testid="launch">
      {snapshot.error !== undefined && (
        <p className="flag orphaned">Showing the last good read — refresh failed: {snapshot.error}</p>
      )}
      {entries.length === 0 && <p>This project declares no launch entries.</p>}
      <nav className="launch-tabs">
        {entries.map((entry) => (
          <button
            key={entry.name}
            data-testid={`launch-${entry.name}`}
            className={entry.name === current ? "tab current" : "tab"}
            onClick={() => onSelect(entry.name)}
          >
            <span className={`flag ${entry.status}`}>{entry.status}</span> {entry.name}
            {entry.restarts > 0 ? ` (${entry.restarts} restarts)` : null}
            {entry.status === "stopped" && entry.exitCode !== undefined
              ? ` — exit ${entry.exitCode}`
              : null}
          </button>
        ))}
      </nav>
      {entries.map((entry) => (
        <TerminalPane
          key={entry.name}
          path={`/api/launch/${encodeURIComponent(entry.name)}/terminal`}
          testId={`terminal-${entry.name}`}
          running={entry.status === "running"}
          visible={shown && entry.name === current}
        />
      ))}
    </section>
  );
}
