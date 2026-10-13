import { useRef, useState } from "react";
import { Check, Layers, MessageSquareText, WandSparkles } from "lucide-react";
import type { Category, Range } from "../../events/schema.ts";
import { DiffView, type DiffViewHandle } from "./DiffView.tsx";
import { fileKey, rangesFromSelection, type LineSelection, type PatchFile } from "./patch-model.ts";
import type { ResolvedTheme } from "./theme.ts";
import { ChunkControls, type ChunkView } from "./Sidebar.tsx";

export type DiffStyle = "split" | "unified";
export type Unmodified = "show" | "hide";

const ACTIONS = [
  { category: "done", label: "Done", Icon: Check },
  { category: "explain", label: "Explain", Icon: MessageSquareText },
  { category: "refactor", label: "Refactor", Icon: WandSparkles },
] as const;

export function DiffPane({
  tab,
  file,
  chunks,
  readOnly = false,
  diffStyle,
  unmodified,
  theme,
  onAdd,
  onCreate,
  onOpenChunk,
  onMove,
}: {
  tab: Category;
  file?: PatchFile;
  chunks: readonly ChunkView[];
  readOnly?: boolean;
  diffStyle: DiffStyle;
  unmodified: Unmodified;
  theme: ResolvedTheme;
  onAdd: (ranges: Range[]) => void;
  onCreate: (category: Category, ranges: Range[]) => Promise<string | undefined>;
  onOpenChunk: (chunkId: string) => void;
  onMove: (chunkId: string, category: Category) => void;
}) {
  const diffView = useRef<DiffViewHandle>(null);
  const [selection, setSelection] = useState<LineSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const selectedRanges = () => (file && selection ? rangesFromSelection(file, selection) : []);
  const clear = () => {
    setSelection(null);
    diffView.current?.clearSelection();
  };
  const add = () => {
    onAdd(selectedRanges());
    clear();
  };
  const create = async (category: Category) => {
    setBusy(true);
    setError(undefined);
    const failure = await onCreate(category, selectedRanges());
    setBusy(false);
    if (failure) setError(failure);
    else clear();
  };

  if (!file)
    return (
      <section className="diff-pane">
        <p className="empty">
          {tab === "review"
            ? "Nothing left to review in this file."
            : `No lines from this file in ${tab}.`}
        </p>
      </section>
    );
  const key = fileKey(file.part, file.path);
  const listed = chunks.filter((view) =>
    view.chunk.ranges.some((range) => fileKey(range.part, range.file) === key),
  );
  return (
    <section className="diff-pane">
      <header className="file-header">
        <span className="file-path">
          {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
        </span>
        {listed.length > 0 && (
          <span className="header-chunks">
            {listed.map((view) => (
              <ChunkControls
                key={view.chunk.chunkId}
                view={view}
                onOpen={onOpenChunk}
                onMove={onMove}
              />
            ))}
          </span>
        )}
      </header>
      {file.hunks.length ? (
        <DiffView
          ref={diffView}
          file={file}
          theme={theme}
          sideBySide={diffStyle === "split"}
          hideUnchanged={unmodified === "hide"}
          className="diff-view"
          onSelect={
            readOnly
              ? undefined
              : (next) => {
                  setSelection(next);
                  setError(undefined);
                }
          }
        />
      ) : (
        <p className="empty">No text changes to show.</p>
      )}
      {selection && (
        <div className="selection-toolbar" role="toolbar" aria-label="Selected lines">
          <button onClick={add} disabled={busy}>
            <Layers size={14} /> Add to selection
          </button>
          {ACTIONS.map(({ category, label, Icon }) => (
            <button key={category} onClick={() => void create(category)} disabled={busy}>
              <Icon size={14} /> {label}
            </button>
          ))}
          {error && (
            <span className="toolbar-error" role="alert">
              {error}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
