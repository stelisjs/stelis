import type { TreeFile } from "../../../events/schema.ts";
import { ChunkControls } from "../shared/ChunkControls.tsx";
import { useTheme } from "../shared/theme.ts";
import { inFile, type ChunkView } from "../store/chunks.ts";
import { useCommands, useStore } from "../store/store.ts";
import { Tree } from "./Tree.tsx";

export function ChunkTab({
  name,
  tab,
}: {
  name: string;
  tab: { tree: TreeFile[]; chunks: ChunkView[] };
}) {
  const selected = useStore((state) => state.sidebar.selected);
  const { SelectFile } = useCommands();
  const theme = useTheme();
  const forFile = selected ? inFile(tab.chunks, selected) : [];
  const listed = forFile.length ? forFile : tab.chunks;
  return (
    <>
      {tab.tree.length ? (
        <Tree
          files={tab.tree}
          active
          style={theme.treeStyles}
          onSelect={(file) => SelectFile({ file, inDone: false })}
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
