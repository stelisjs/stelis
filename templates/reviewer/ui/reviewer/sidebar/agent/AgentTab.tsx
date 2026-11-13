import { latestRequest, type RequestStatus } from "../../../../events/projection.ts";
import { ChunkControls } from "../../shared/ChunkControls.tsx";
import { TimeAgo } from "../../shared/TimeAgo.tsx";
import { inCategory, requestDot, type ChunkView } from "../../store/chunks.ts";
import { chunkViews } from "../../store/selectors.ts";
import type { State } from "../../store/state.ts";
import { useStore } from "../../store/store.ts";

export interface AgentTabData {
  chunks: ChunkView[];
  count: number;
  dot?: RequestStatus;
}

export function agentTab(state: State): AgentTabData {
  const chunks = inCategory(chunkViews(state), "agent").sort((a, b) =>
    askedAt(b).localeCompare(askedAt(a)),
  );
  return { chunks, count: chunks.length, dot: requestDot(chunks) };
}

function askedAt(view: ChunkView): string {
  return latestRequest(view.chunk)?.askedAt ?? "";
}

export function AgentTab() {
  const { chunks } = useStore(agentTab);
  const openChunkId = useStore((state) => state.main.openChunkId);
  if (!chunks.length) {
    return <p className="empty">Nothing has been asked yet.</p>;
  }
  return (
    <ul className="chunk-list">
      {chunks.map((view) => (
        <li key={view.chunk.chunkId}>
          <ChunkControls view={view} open={view.chunk.chunkId === openChunkId}>
            {askedAt(view) && <TimeAgo at={askedAt(view)} />}
          </ChunkControls>
        </li>
      ))}
    </ul>
  );
}
