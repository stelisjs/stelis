import { useEffect, useRef } from "react";
import { CirclePause, CircleStop, Info, StepBack, StepForward } from "lucide-react";
import type { Breakpoint } from "../../../events/schema.ts";
import type { BreakpointMark, BreakpointView } from "../guides/Guide.tsx";
import { Markdown } from "../shared/Markdown.tsx";
import type { GutterChange } from "../shared/patch-model.ts";
import { useTheme, type ResolvedTheme } from "../shared/theme.ts";
import { useCommands } from "../store/store.ts";
import {
  attachDefinitionClicks,
  breakpointDecorations,
  EDITOR_THEMES,
  editor,
  gutterDecorations,
  languageOf,
  type DefinitionClick,
} from "./monaco.ts";

function SourceEditor({
  text,
  breakpoint,
  marks,
  changes,
  highlight,
  theme,
  onDefinition,
  onMark,
}: {
  text: string;
  breakpoint: Breakpoint;
  marks: readonly BreakpointMark[];
  changes: readonly GutterChange[];
  highlight: boolean;
  theme: ResolvedTheme;
  onDefinition: (click: DefinitionClick) => void;
  onMark: (mark: BreakpointMark) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const open = useRef(onDefinition);
  const jump = useRef(onMark);
  useEffect(() => {
    open.current = onDefinition;
    jump.current = onMark;
  });

  useEffect(() => {
    editor.setTheme(EDITOR_THEMES[theme]);
  }, [theme]);

  useEffect(() => {
    const language = languageOf(breakpoint.file);
    const model = editor.createModel(text, language);
    const view = editor.create(host.current!, {
      model,
      readOnly: true,
      automaticLayout: true,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
      glyphMargin: true,
    });
    view.createDecorationsCollection(gutterDecorations(model, changes));
    if (highlight) {
      view.createDecorationsCollection(breakpointDecorations(model, breakpoint, marks, language));
    }
    view.setPosition({ lineNumber: breakpoint.line, column: 1 });
    view.revealLineInCenter(breakpoint.line);
    view.focus();
    const unlink = attachDefinitionClicks(view, (click) => open.current(click));
    const clicks = view.onMouseDown(({ target }) => {
      if (!highlight || target.type !== editor.MouseTargetType.GUTTER_GLYPH_MARGIN) {
        return;
      }
      const mark = marks.find(
        (candidate) =>
          candidate.line === target.position.lineNumber && candidate.line !== breakpoint.line,
      );
      if (mark) {
        jump.current(mark);
      }
    });
    return () => {
      clicks.dispose();
      unlink();
      view.dispose();
      model.dispose();
    };
  }, [text, breakpoint, marks, changes, highlight]);

  return <div ref={host} className="source-view" />;
}

function DebugToolbar({ index, count }: { index: number; count: number }) {
  const { CloseGuide, ShowGuideStep } = useCommands();
  return (
    <nav className="debug-toolbar" aria-label="Debugger">
      <button
        className="icon-button"
        disabled={index === 0}
        onClick={() => ShowGuideStep({ index: index - 1 })}
        aria-label="Previous breakpoint"
        title="Previous breakpoint"
      >
        <StepBack size={15} />
      </button>
      <span className="debug-position" aria-label={`Breakpoint ${index + 1} of ${count}`}>
        {index + 1} / {count}
      </span>
      <button
        className="icon-button"
        disabled={index >= count - 1}
        onClick={() => ShowGuideStep({ index: index + 1 })}
        aria-label="Next breakpoint"
        title="Next breakpoint"
      >
        <StepForward size={15} />
      </button>
      <button
        className="icon-button debug-stop"
        onClick={CloseGuide}
        aria-label="Stop debugging"
        title="Stop debugging"
      >
        <CircleStop size={15} />
      </button>
    </nav>
  );
}

function BreakpointNotice({ view }: { view: BreakpointView }) {
  const { guide, index, title, body } = view;
  const last = index >= guide.steps.length - 1;
  const writing = guide.status === "requested" || guide.status === "running";
  return (
    <aside className="breakpoint-notice" role="note" aria-label={`Breakpoint: ${title}`}>
      <Info size={15} aria-hidden className="breakpoint-notice-icon" />
      <div className="breakpoint-notice-text">
        <strong>{title}</strong>
        <Markdown text={body} />
        {guide.scenario && (
          <details className="breakpoint-scenario">
            <summary>Scenario</summary>
            <Markdown text={guide.scenario} />
          </details>
        )}
        {last && guide.status === "done" && <p className="muted guide-end">The run ends here.</p>}
        {last && writing && <p className="muted guide-end">More breakpoints on the way…</p>}
      </div>
      <DebugToolbar index={index} count={guide.steps.length} />
    </aside>
  );
}

export function BreakpointPane({ view }: { view: BreakpointView }) {
  const theme = useTheme().resolved;
  const { GoToDefinition, ReadSource, ShowGuideStep } = useCommands();
  const { reviewId, snapshotId, part, title, breakpoint, marks, changes, outdated, source } = view;
  const { file, line } = breakpoint;
  useEffect(() => {
    if (!source) {
      ReadSource({ reviewId, snapshotId, path: file });
    }
  }, [ReadSource, source, reviewId, snapshotId, file]);
  return (
    <section className="breakpoint-pane" aria-label={`Breakpoint: ${title}`}>
      <header className="file-header">
        <CirclePause size={14} aria-hidden className="breakpoint-icon" />
        <span className="file-path">
          {file}:{line}
        </span>
        {outdated && (
          <span className="badge stale" title="The code changed after this session was written">
            outdated
          </span>
        )}
      </header>
      <BreakpointNotice view={view} />
      <div className="breakpoint-body">
        {source?.status === "read" && source.text !== undefined ? (
          <SourceEditor
            text={source.text}
            breakpoint={breakpoint}
            marks={marks}
            changes={changes}
            highlight={!outdated}
            theme={theme}
            onMark={(mark) => ShowGuideStep({ index: mark.index })}
            onDefinition={(click) =>
              GoToDefinition({
                reviewId,
                snapshotId,
                origin: { part, side: "additions" },
                path: file,
                ...click,
              })
            }
          />
        ) : source?.status === "failed" ? (
          <p className="empty" role="alert">
            {source.error}
          </p>
        ) : (
          <p className="empty">Reading {file}…</p>
        )}
      </div>
    </section>
  );
}
