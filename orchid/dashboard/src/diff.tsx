// What a task changed, from the contents a checkpoint captured: the two sides
// are fetched from `/changes/...` and diffed here, so the log keeps carrying refs
// rather than file contents.

import { useEffect, useState } from "react";
import { diffLines, type Change } from "diff";
import { useOrchidClient } from "event-orchid/react";
import { fetchContents, reason } from "./api.ts";
import type { CheckpointEvent } from "./fold.ts";

type CheckpointFile = CheckpointEvent["payload"]["files"][number];

export function FileDiff({ file }: { file: CheckpointFile }) {
  const client = useOrchidClient();
  const [changes, setChanges] = useState<Change[]>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || file.skipped !== undefined) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const [before, after] = await Promise.all([
          fetchContents(client.url, file.before, controller.signal),
          fetchContents(client.url, file.after, controller.signal),
        ]);
        setChanges(diffLines(before, after));
        setError(undefined);
      } catch (err) {
        if (!controller.signal.aborted) setError(reason(err));
      }
    })();
    return () => controller.abort();
  }, [client, open, file.before, file.after, file.skipped]);

  return (
    <details
      className="file"
      data-testid={`file-${file.path}`}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <span className={`status ${file.status}`}>{file.status}</span> {file.path}
      </summary>
      {file.skipped !== undefined && <p className="skipped">not captured: {file.skipped.reason}</p>}
      {error !== undefined && <p className="flag orphaned">{error}</p>}
      {changes !== undefined && <Unified changes={changes} />}
    </details>
  );
}

function Unified({ changes }: { changes: readonly Change[] }) {
  return (
    <pre className="diff" data-testid="diff">
      {changes.flatMap((change, index) =>
        lines(change.value).map((line, offset) => (
          <span key={`${index}:${offset}`} className={kind(change)}>
            {prefix(change)}
            {line}
            {"\n"}
          </span>
        )),
      )}
    </pre>
  );
}

// A change's value ends with the newline of its last line; splitting it would
// otherwise leave a blank line between every hunk.
function lines(value: string): string[] {
  const split = value.split("\n");
  if (split[split.length - 1] === "") split.pop();
  return split;
}

function kind(change: Change): string {
  if (change.added) return "added";
  if (change.removed) return "removed";
  return "context";
}

function prefix(change: Change): string {
  if (change.added) return "+";
  if (change.removed) return "-";
  return " ";
}
