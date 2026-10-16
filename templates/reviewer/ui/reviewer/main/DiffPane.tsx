import { useEffect, useRef } from "react";
import { Check, Layers, MessageSquareText, WandSparkles } from "lucide-react";
import type { Category } from "../../../events/schema.ts";
import { ChunkControls } from "../shared/ChunkControls.tsx";
import { fileKey, rangesFromSelection } from "../shared/patch-model.ts";
import { useTheme } from "../shared/theme.ts";
import { basketRanges, currentReview } from "../store/selectors.ts";
import { useCommands, useStore } from "../store/store.ts";
import { DiffView, type DiffViewHandle } from "./DiffView.tsx";
import type { Diff } from "./MainPane.tsx";

const ACTIONS = [
  { category: "done", label: "Done", Icon: Check },
  { category: "explain", label: "Explain", Icon: MessageSquareText },
  { category: "refactor", label: "Refactor", Icon: WandSparkles },
] as const;

export function DiffPane({ diff }: { diff: Diff }) {
  const { file, category: tab, chunks, readOnly } = diff;
  const theme = useTheme();
  const { diffStyle, unmodified } = useStore((state) => state.topbar.prefs);
  const { selection, sorting, sortError } = useStore((state) => state.main);
  const snapshotId = useStore((state) => currentReview(state)?.snapshot?.snapshotId);
  const reviewId = useStore((state) => state.app.reviewId);
  const basket = useStore(basketRanges);
  const { AddToBasket, SelectLines, SortLines } = useCommands();
  const diffView = useRef<DiffViewHandle>(null);

  useEffect(() => {
    if (!selection) diffView.current?.clearSelection();
  }, [selection]);

  const selectedRanges = () => (file && selection ? rangesFromSelection(file, selection) : []);
  const add = () => {
    if (snapshotId) AddToBasket({ snapshotId, ranges: selectedRanges() });
  };
  const sort = (category: Category) => {
    if (reviewId && snapshotId)
      SortLines({ reviewId, snapshotId, category, ranges: [...basket, ...selectedRanges()] });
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
          onSelect={readOnly ? undefined : (next) => SelectLines({ selection: next ?? undefined })}
        />
      ) : (
        <p className="empty">No text changes to show.</p>
      )}
      {selection && (
        <div className="selection-toolbar" role="toolbar" aria-label="Selected lines">
          <button onClick={add} disabled={sorting}>
            <Layers size={14} /> Add to selection
          </button>
          {ACTIONS.map(({ category, label, Icon }) => (
            <button key={category} onClick={() => sort(category)} disabled={sorting}>
              <Icon size={14} /> {label}
            </button>
          ))}
          {sortError && (
            <span className="toolbar-error" role="alert">
              {sortError}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
