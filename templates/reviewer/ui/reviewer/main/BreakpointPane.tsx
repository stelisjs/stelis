import { useEffect, useRef } from "react";
import { CirclePause } from "lucide-react";
import type { Breakpoint } from "../../../events/schema.ts";
import type { BreakpointMark, BreakpointView } from "../guides/Guide.tsx";
import { useTheme, type ResolvedTheme } from "../shared/theme.ts";
import { useCommands } from "../store/store.ts";
import {
  attachDefinitionClicks,
  breakpointDecorations,
  EDITOR_THEMES,
  editor,
  languageOf,
  type DefinitionClick,
} from "./monaco.ts";

function SourceEditor({
  text,
  breakpoint,
  marks,
  highlight,
  theme,
  onDefinition,
  onMark,
}: {
  text: string;
  breakpoint: Breakpoint;
  marks: readonly BreakpointMark[];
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
    if (highlight)
      view.createDecorationsCollection(breakpointDecorations(model, breakpoint, marks, language));
    view.setPosition({ lineNumber: breakpoint.line, column: 1 });
    view.revealLineInCenter(breakpoint.line);
    view.focus();
    const unlink = attachDefinitionClicks(view, (click) => open.current(click));
    const clicks = view.onMouseDown(({ target }) => {
      if (!highlight || target.type !== editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
      const mark = marks.find(
        (candidate) =>
          candidate.line === target.position.lineNumber && candidate.line !== breakpoint.line,
      );
      if (mark) jump.current(mark);
    });
    return () => {
      clicks.dispose();
      unlink();
      view.dispose();
      model.dispose();
    };
  }, [text, breakpoint, marks, highlight]);

  return <div ref={host} className="source-view" />;
}

export function BreakpointPane({ view }: { view: BreakpointView }) {
  const theme = useTheme().resolved;
  const { GoToDefinition, ReadSource, ShowGuideStep } = useCommands();
  const { reviewId, snapshotId, part, guide, index, title, breakpoint, marks, outdated, source } =
    view;
  const { file, line } = breakpoint;
  useEffect(() => {
    if (!source) ReadSource({ reviewId, snapshotId, path: file });
  }, [ReadSource, source, reviewId, snapshotId, file]);
  return (
    <section className="breakpoint-pane" aria-label={`Breakpoint: ${title}`}>
      <header className="file-header">
        <CirclePause size={14} aria-hidden className="breakpoint-icon" />
        <span className="file-path">
          {file}:{line}
        </span>
        <span className="badge">
          breakpoint {index + 1} / {guide.steps.length}
        </span>
        {outdated && (
          <span className="badge stale" title="The code changed after this session was written">
            outdated
          </span>
        )}
      </header>
      {source?.status === "read" && source.text !== undefined ? (
        <SourceEditor
          text={source.text}
          breakpoint={breakpoint}
          marks={marks}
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
    </section>
  );
}
