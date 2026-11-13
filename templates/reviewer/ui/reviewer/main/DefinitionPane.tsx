import { useEffect, useRef } from "react";
import { ArrowLeft, X } from "lucide-react";
import type { DefinitionTarget } from "../../../events/schema.ts";
import { useTheme, type ResolvedTheme } from "../shared/theme.ts";
import type { Definition, State } from "../store/state.ts";
import { useCommands } from "../store/store.ts";
import {
  attachDefinitionClicks,
  EDITOR_THEMES,
  editor,
  languageOf,
  type DefinitionClick,
} from "./monaco.ts";

export function openDefinition(state: State): Definition | undefined {
  return state.main.definitions.at(-1);
}

function SourceView({
  text,
  target,
  theme,
  onDefinition,
}: {
  text: string;
  target: DefinitionTarget;
  theme: ResolvedTheme;
  onDefinition?: (click: DefinitionClick) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const open = useRef(onDefinition);
  const { path, line, column, endColumn } = target;
  useEffect(() => {
    open.current = onDefinition;
  });

  useEffect(() => {
    editor.setTheme(EDITOR_THEMES[theme]);
  }, [theme]);

  useEffect(() => {
    const model = editor.createModel(text, languageOf(path));
    const view = editor.create(host.current!, {
      model,
      readOnly: true,
      automaticLayout: true,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
    });
    const name = { startLineNumber: line, startColumn: column, endLineNumber: line, endColumn };
    view.createDecorationsCollection([
      { range: name, options: { isWholeLine: true, className: "definition-line" } },
      { range: name, options: { inlineClassName: "definition-name" } },
    ]);
    view.setPosition({ lineNumber: line, column });
    view.revealRangeInCenter(name);
    view.focus();
    const unlink = open.current && attachDefinitionClicks(view, (click) => open.current?.(click));
    return () => {
      unlink?.();
      view.dispose();
      model.dispose();
    };
  }, [text, path, line, column, endColumn]);

  return <div ref={host} className="source-view" />;
}

export function DefinitionPane({ definition }: { definition: Definition }) {
  const theme = useTheme().resolved;
  const { CloseDefinitions, GoBack, GoToDefinition, ShowDefinition } = useCommands();
  const { id, lookup, targets, files, index, status, error } = definition;
  const { word, reviewId, snapshotId } = lookup;
  const target = targets[index];
  const text = target && files[target.path];
  return (
    <section
      className="definition-pane"
      aria-label={`Definition of ${word}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          GoBack();
        }
      }}
    >
      <header className="file-header">
        <button className="icon-button" onClick={() => GoBack()} aria-label="Back" title="Back">
          <ArrowLeft size={14} />
        </button>
        <code>{word}</code>
        {target && (
          <span className="file-path">
            {target.path}:{target.line}
          </span>
        )}
        {target?.origin !== "disk" && target?.origin.side === "deletions" && (
          <span className="badge">old code</span>
        )}
        <button
          className="icon-button close"
          onClick={() => CloseDefinitions()}
          aria-label="Close"
          title="Close"
        >
          <X size={14} />
        </button>
      </header>
      <div className="definition-body">
        {targets.length > 1 && (
          <ol className="definition-list" aria-label="Definitions">
            {targets.map((candidate, position) => (
              <li key={`${candidate.path}:${candidate.line}:${candidate.column}`}>
                <button
                  aria-current={position === index}
                  onClick={() => ShowDefinition({ id, index: position })}
                >
                  <span className="file-path">
                    {candidate.path}:{candidate.line}
                  </span>
                  <code>{candidate.text.trim()}</code>
                </button>
              </li>
            ))}
          </ol>
        )}
        {status === "failed" ? (
          <p className="empty" role="alert">
            {error}
          </p>
        ) : target && text !== undefined ? (
          <SourceView
            key={`${target.path}:${target.line}:${target.column}`}
            text={text}
            target={target}
            theme={theme}
            onDefinition={
              target.inRepo
                ? (click) =>
                    GoToDefinition({
                      reviewId,
                      snapshotId,
                      origin: target.origin,
                      path: target.path,
                      ...click,
                    })
                : undefined
            }
          />
        ) : (
          <p className="empty">Looking for {word}…</p>
        )}
      </div>
    </section>
  );
}
