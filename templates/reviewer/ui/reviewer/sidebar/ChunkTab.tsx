import { ChunkControls } from "../shared/ChunkControls.tsx";
import { inFile, type ChunkView, type TreeFile } from "../store/chunks.ts";
import { useReviewer } from "../store/store.ts";
import { Tree } from "./Tree.tsx";

export function ChunkTab({
  name,
  tab,
}: {
  name: string;
  tab: { tree: TreeFile[]; chunks: ChunkView[] };
}) {
  const { state, dispatch, theme } = useReviewer();
  const { selected } = state.sidebar;
  const forFile = selected ? inFile(tab.chunks, selected) : [];
  const listed = forFile.length ? forFile : tab.chunks;
  return (
    <>
      {tab.tree.length ? (
        <Tree
          files={tab.tree}
          active
          style={theme.treeStyles}
          onSelect={(file) => dispatch({ type: "fileSelected", file, inDone: false })}
        />
      ) : (
        <p className="empty">No files in {name}.</p>
      )}
      {listed.length > 0 && (
        <ul className="chunk-list">
          {listed.map((view) => (
            <li key={view.chunk.chunkId}>
              <ChunkControls view={view} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
