import { useEffect, useRef } from "react";
import { Check, Layers, MessageSquareText, Undo2, WandSparkles } from "lucide-react";
import type { Category, Range } from "../../../events/schema.ts";
import { rangesFromSelection, type LineSelection } from "../shared/patch-model.ts";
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
  const { file, category: tab } = diff;
  const inDone = tab === "done";
  const theme = useTheme();
  const { diffStyle, unmodified } = useStore((state) => state.topbar.prefs);
  const { selection, sorting, sortError } = useStore((state) => state.main);
  const snapshotId = useStore((state) => currentReview(state)?.snapshot?.snapshotId);
  const reviewId = useStore((state) => state.app.reviewId);
  const basket = useStore(basketRanges);
  const { AddToBasket, SelectLines, SortLines, UnsortLines } = useCommands();
  const diffView = useRef<DiffViewHandle>(null);

  useEffect(() => {
    if (!selection) diffView.current?.clearSelection();
  }, [selection]);

  const selectedRanges = () => (file && selection ? rangesFromSelection(file, selection) : []);
  const add = () => {
    if (snapshotId) AddToBasket({ snapshotId, ranges: selectedRanges() });
  };
  const sort = (category: Category, ranges = selectedRanges()) => {
    if (reviewId && snapshotId && !sorting)
      SortLines({ reviewId, snapshotId, category, ranges: [...basket, ...ranges] });
  };
  const unsort = (ranges = selectedRanges()) => {
    if (reviewId && snapshotId && !sorting) UnsortLines({ reviewId, snapshotId, ranges });
  };
  const rangesOf = (lines: LineSelection[]): Range[] =>
    file ? lines.flatMap((picked) => rangesFromSelection(file, picked)) : [];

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
  return (
    <section className="diff-pane">
      <header className="file-header">
        <span className="file-path">
          {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
        </span>
      </header>
      {file.hunks.length ? (
        <DiffView
          ref={diffView}
          file={file}
          theme={theme.resolved}
          sideBySide={diffStyle === "split"}
          hideUnchanged={unmodified === "hide"}
          className="diff-view"
          onSelect={(next) => SelectLines({ selection: next ?? undefined })}
          gutter={
            inDone
              ? { action: "review", run: (lines) => unsort(rangesOf(lines)) }
              : { action: "done", run: (lines) => sort("done", rangesOf(lines)) }
          }
        />
      ) : (
        <p className="empty">No text changes to show.</p>
      )}
      {selection && (
        <div className="selection-toolbar" role="toolbar" aria-label="Selected lines">
          {inDone ? (
            <button onClick={() => unsort()} disabled={sorting}>
              <Undo2 size={14} /> Return to review
            </button>
          ) : (
            <>
              <button onClick={add} disabled={sorting}>
                <Layers size={14} /> Add to selection
              </button>
              {ACTIONS.map(({ category, label, Icon }) => (
                <button key={category} onClick={() => sort(category)} disabled={sorting}>
                  <Icon size={14} /> {label}
                </button>
              ))}
            </>
          )}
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
