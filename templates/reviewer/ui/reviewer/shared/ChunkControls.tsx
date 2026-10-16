import type { Chunk, RequestStatus } from "../../../events/projection.ts";
import type { Category } from "../../../events/schema.ts";
import type { ChunkView } from "../store/chunks.ts";
import { useCommands, useStore } from "../store/store.ts";

const CATEGORIES: readonly { id: Category; label: string }[] = [
  { id: "review", label: "Review" },
  { id: "done", label: "Done" },
  { id: "explain", label: "Explain" },
  { id: "refactor", label: "Refactor" },
];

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
  const reviewId = useStore((state) => state.app.reviewId);
  const { MoveChunk, OpenChunk } = useCommands();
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
      <select
        className="move-to"
        aria-label="Move to"
        value=""
        onChange={(event) =>
          reviewId &&
          MoveChunk({ reviewId, chunkId: chunk.chunkId, category: event.target.value as Category })
        }
      >
        <option value="" disabled>
          Move to…
        </option>
        {CATEGORIES.filter((category) => category.id !== chunk.category).map((category) => (
          <option key={category.id} value={category.id}>
            {category.label}
          </option>
        ))}
      </select>
    </span>
  );
}
