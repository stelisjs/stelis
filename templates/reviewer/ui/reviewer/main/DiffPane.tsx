import { useRef } from "react";
import { MessageSquareText, X } from "lucide-react";
import type { Range } from "../../../events/schema.ts";
import { rangesLabel } from "../shared/ChunkControls.tsx";
import { rangesFromSelection, type LineSelection } from "../shared/patch-model.ts";
import { useTheme } from "../shared/theme.ts";
import { selectedRanges, currentReview, openQuestion } from "../store/selectors.ts";
import { useCommands, useStore } from "../store/store.ts";
import { DiffView } from "./DiffView.tsx";
import type { Diff } from "./MainPane.tsx";
import type { GutterAction } from "./monaco.ts";

const PRESETS = [
  {
    id: "explain",
    label: "Explain",
    prompt: "Explain what this does and why it is there.",
  },
  {
    id: "refactor",
    label: "Refactor",
    prompt: "Propose a refactor that makes this simpler or clearer.",
  },
];

const EMPTY = {
  review: "Nothing left to review in this file.",
  done: "None of this file's lines are done.",
  agent: "None of this file's lines went to the agent.",
};

function QuestionBox({
  ranges,
  sending,
  error,
  onSend,
  onClose,
}: {
  ranges: readonly Range[];
  sending: boolean;
  error?: string;
  onSend: (prompt: string) => void;
  onClose: () => void;
}) {
  const text = useRef<HTMLTextAreaElement>(null);
  return (
    <form
      className="floating question"
      aria-label="Ask the agent"
      onSubmit={(event) => {
        event.preventDefault();
        const prompt = text.current?.value.trim();
        if (prompt) onSend(prompt);
      }}
    >
      <header>
        <MessageSquareText size={14} aria-hidden />
        <span className="chunk-name">{rangesLabel(ranges)}</span>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <X size={14} />
        </button>
      </header>
      <div className="presets" role="radiogroup" aria-label="Kind of question">
        {PRESETS.map((preset, index) => (
          <label key={preset.id}>
            <input
              type="radio"
              name="preset"
              value={preset.id}
              defaultChecked={index === 0}
              onChange={() => {
                if (!text.current) return;
                text.current.value = preset.prompt;
                text.current.focus();
              }}
            />
            {preset.label}
          </label>
        ))}
      </div>
      <textarea
        ref={text}
        defaultValue={PRESETS[0]!.prompt}
        rows={3}
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
            event.currentTarget.form?.requestSubmit();
        }}
      />
      <footer>
        <button type="submit" className="primary" disabled={sending}>
          Send
        </button>
        {error && (
          <span className="toolbar-error" role="alert">
            {error}
          </span>
        )}
      </footer>
    </form>
  );
}

export function DiffPane({ diff }: { diff: Diff }) {
  const { file, category: tab } = diff;
  const inDone = tab === "done";
  const theme = useTheme();
  const { diffStyle, unmodified } = useStore((state) => state.topbar.prefs);
  const { sorting, sortError } = useStore((state) => state.main);
  const question = useStore(openQuestion);
  const snapshotId = useStore((state) => currentReview(state)?.snapshot?.snapshotId);
  const reviewId = useStore((state) => state.app.reviewId);
  const selection = useStore(selectedRanges);
  const { AddToSelection, CloseQuestion, OpenQuestion, SortLines, UnsortLines } = useCommands();

  const run = (action: GutterAction, lines: LineSelection[]) => {
    if (!file || !reviewId || !snapshotId) return;
    const ranges = lines.flatMap((picked) => rangesFromSelection(file, picked));
    switch (action) {
      case "done":
        if (!sorting)
          SortLines({ reviewId, snapshotId, category: "done", ranges: [...selection, ...ranges] });
        return;
      case "ask":
        OpenQuestion({ snapshotId, ranges });
        return;
      case "add":
        AddToSelection({ snapshotId, ranges });
        return;
      case "return":
        if (!sorting) UnsortLines({ reviewId, snapshotId, ranges });
    }
  };
  const ask = (prompt: string) => {
    if (reviewId && snapshotId && question && !sorting)
      SortLines({
        reviewId,
        snapshotId,
        category: "agent",
        ranges: [...selection, ...question.ranges],
        prompt,
      });
  };

  if (!file)
    return (
      <section className="diff-pane">
        <p className="empty">{EMPTY[tab]}</p>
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
          file={file}
          theme={theme.resolved}
          sideBySide={diffStyle === "split"}
          hideUnchanged={unmodified === "hide"}
          className="diff-view"
          gutter={{ actions: inDone ? ["return"] : ["done", "ask", "add"], run }}
          picked={question ? [...selection, ...question.ranges] : selection}
        />
      ) : (
        <p className="empty">No text changes to show.</p>
      )}
      {question ? (
        <QuestionBox
          key={question.ranges.map((range) => `${range.file}:${range.start}`).join()}
          ranges={question.ranges}
          sending={sorting}
          error={sortError}
          onSend={ask}
          onClose={CloseQuestion}
        />
      ) : (
        sortError && (
          <p className="floating toolbar-error" role="alert">
            {sortError}
          </p>
        )
      )}
    </section>
  );
}
