import type { Chunk, RequestStatus } from "../../../events/projection.ts";
import type { ChunkView } from "../store/chunks.ts";
import { useCommands } from "../store/store.ts";

export function StatusDot({ status }: { status?: RequestStatus }) {
  if (!status) return null;
  const label = status === "requested" ? "waiting" : status;
  return <span className={`dot dot-${status}`} role="img" aria-label={label} title={label} />;
}

export function chunkLabel(chunk: Chunk): string {
  const [first] = chunk.ranges;
  if (!first) return "empty chunk";
  const name = first.file.split("/").at(-1);
  const lines = first.start === first.end ? `${first.start}` : `${first.start}–${first.end}`;
  const more = chunk.ranges.length > 1 ? ` +${chunk.ranges.length - 1}` : "";
  return `${name}:${lines}${more}`;
}

export function ChunkControls({ view }: { view: ChunkView }) {
  const { chunk } = view;
  const { OpenChunk } = useCommands();
  return (
    <span className="chunk-controls">
      <button
        className="chunk-open"
        onClick={() => OpenChunk({ chunkId: chunk.chunkId })}
        title="Open chunk"
      >
        <StatusDot status={view.status} />
        <span className="chunk-name">{chunkLabel(chunk)}</span>
        {view.stale && <span className="badge stale">stale</span>}
      </button>
    </span>
  );
}
