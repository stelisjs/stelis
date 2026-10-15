import { useRef, useState } from "react";
import { Check, Layers, MessageSquareText, WandSparkles } from "lucide-react";
import type { Category } from "../../../events/schema.ts";
import { ChunkControls } from "../shared/ChunkControls.tsx";
import { fileKey, rangesFromSelection, type LineSelection } from "../shared/patch-model.ts";
import { useBasket, usePrefs, useReview } from "../store/hooks.ts";
import { useReviewer } from "../store/store.ts";
import { DiffView, type DiffViewHandle } from "./DiffView.tsx";
import type { Diff } from "./MainPane.tsx";

const ACTIONS = [
  { category: "done", label: "Done", Icon: Check },
  { category: "explain", label: "Explain", Icon: MessageSquareText },
  { category: "refactor", label: "Refactor", Icon: WandSparkles },
] as const;

export function DiffPane({ diff }: { diff: Diff }) {
  const { state, dispatch, run, theme } = useReviewer();
  const { file, category: tab, chunks, readOnly } = diff;
  const { diffStyle, unmodified } = usePrefs();
  const { reviewId } = state.app;
  const snapshotId = useReview()?.snapshot?.snapshotId;
  const basket = useBasket();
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
    if (snapshotId) dispatch({ type: "rangesAdded", snapshotId, ranges: selectedRanges() });
    clear();
  };
  const create = async (category: Category) => {
    setBusy(true);
    setError(undefined);
    const failure =
      reviewId && snapshotId
        ? await run.createChunk(reviewId, snapshotId, category, [...basket, ...selectedRanges()])
        : "Load the diff first.";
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
              <ChunkControls key={view.chunk.chunkId} view={view} />
            ))}
          </span>
        )}
      </header>
      {file.hunks.length ? (
        <DiffView
          ref={diffView}
          file={file}
          theme={theme.resolved}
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
