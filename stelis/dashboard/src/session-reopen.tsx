import { useState } from "react";
import { useStelisClient } from "stelisjs/react";
import { failure, reason } from "./api.ts";

// The run poll is what brings the terminal up, so success only keeps the
// button disabled until the snapshot catches up and hides it.
export function ReopenButton({
  taskId,
  label = "reopen session",
  onReopened,
}: {
  taskId: string;
  label?: string;
  onReopened?(): void;
}) {
  const client = useStelisClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const reopen = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const path = `/api/runs/${encodeURIComponent(taskId)}/reopen`;
      const response = await fetch(`${client.url}${path}`, { method: "POST" });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error(failure(response, body));
      onReopened?.();
    } catch (err) {
      setError(reason(err));
      setBusy(false);
    }
  };

  return (
    <>
      <button
        data-testid={`reopen-${taskId}`}
        className="session"
        disabled={busy}
        onClick={() => void reopen()}
      >
        {busy ? "Reopening…" : label}
      </button>
      {error !== undefined && (
        <span role="alert" className="flag failed">
          {error}
        </span>
      )}
    </>
  );
}
