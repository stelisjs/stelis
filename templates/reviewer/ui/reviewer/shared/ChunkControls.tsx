import type { ReactNode } from "react";
import type { Chunk, RequestStatus } from "../../../events/projection.ts";
import type { Range } from "../../../events/schema.ts";
import type { ChunkView } from "../store/chunks.ts";
import { useCommands } from "../store/store.ts";

export function StatusDot({ status }: { status?: RequestStatus }) {
  if (!status) {
    return null;
  }
  const label = status === "requested" ? "waiting" : status;
  return <span className={`dot dot-${status}`} role="img" aria-label={label} title={label} />;
}

export function rangesLabel(ranges: readonly Range[]): string {
  const [first] = ranges;
  if (!first) {
    return "no lines";
  }
  const name = first.file.split("/").at(-1);
  const lines = first.start === first.end ? `${first.start}` : `${first.start}–${first.end}`;
  const more = ranges.length > 1 ? ` +${ranges.length - 1}` : "";
  return `${name}:${lines}${more}`;
}

export function chunkLabel(chunk: Chunk): string {
  return rangesLabel(chunk.ranges);
}

export function ChunkControls({
  view,
  open,
  children,
}: {
  view: ChunkView;
  open: boolean;
  children?: ReactNode;
}) {
  const { chunk } = view;
  const { OpenChunk } = useCommands();
  return (
    <span className="chunk-controls">
      <button
        className="chunk-open"
        onClick={() => OpenChunk({ chunkId: chunk.chunkId })}
        aria-current={open}
        title="Open chunk"
      >
        <StatusDot status={view.status} />
        <span className="chunk-text">
          <span className="chunk-name">{chunkLabel(chunk)}</span>
          {children}
        </span>
        {view.stale && <span className="badge stale">stale</span>}
      </button>
    </span>
  );
}
