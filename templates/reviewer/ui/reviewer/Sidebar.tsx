import { useEffect, useRef, useState, type CSSProperties } from "react";
import { FileTree, useFileTree } from "@pierre/trees/react";
import type { Chunk, RequestStatus } from "../../events/projection.ts";
import type { Category, Part } from "../../events/schema.ts";

export interface ChunkView {
  chunk: Chunk;
  stale: boolean;
  status?: RequestStatus;
}
export interface TreeFile {
  treePath: string;
  part: Part;
  path: string;
}

export type Tab = Exclude<Category, "done">;

export const CATEGORIES: readonly { id: Category; label: string }[] = [
  { id: "review", label: "Review" },
  { id: "done", label: "Done" },
  { id: "explain", label: "Explain" },
  { id: "refactor", label: "Refactor" },
];
export const TABS = CATEGORIES.filter(
  (category): category is { id: Tab; label: string } => category.id !== "done",
);

export function summaryStatus(views: readonly ChunkView[]): RequestStatus | undefined {
  const statuses = new Set(views.map((view) => view.status));
  if (statuses.has("requested") || statuses.has("running")) return "running";
  if (statuses.has("failed")) return "failed";
  return statuses.has("done") ? "done" : undefined;
}

export function StatusDot({ status }: { status?: RequestStatus }) {
  if (!status) return null;
  const label = status === "requested" ? "waiting" : status;
  return <span className={`dot dot-${status}`} role="img" aria-label={label} title={label} />;
}

export function chunkLabel(chunk: Chunk): string {
  const [first] = chunk.ranges;
  if (!first) return "empty chunk";
  const name = first.file.split("/").at(-1);
  const lines = first.start === first.end ? `${first.start}` : `${first.start}–${first.end}`;
  const more = chunk.ranges.length > 1 ? ` +${chunk.ranges.length - 1}` : "";
  return `${name}:${lines}${more}`;
}

export function ChunkControls({
  view,
  onOpen,
  onMove,
}: {
  view: ChunkView;
  onOpen: (chunkId: string) => void;
  onMove: (chunkId: string, category: Category) => void;
}) {
  const { chunk } = view;
  return (
    <span className="chunk-controls">
      <button className="chunk-open" onClick={() => onOpen(chunk.chunkId)} title="Open chunk">
        <StatusDot status={view.status} />
        <span className="chunk-name">{chunkLabel(chunk)}</span>
        {view.stale && <span className="badge stale">stale</span>}
      </button>
      <select
        className="move-to"
        aria-label="Move to"
        value=""
        onChange={(event) => onMove(chunk.chunkId, event.target.value as Category)}
      >
        <option value="" disabled>
          Move to…
        </option>
        {CATEGORIES.filter((category) => category.id !== chunk.category).map((category) => (
          <option key={category.id} value={category.id}>
            {category.label}
          </option>
        ))}
      </select>
    </span>
  );
}

const MIN_WIDTH = 224;
const MAX_WIDTH = 640;
const WIDTH_KEY = "reviewer.sidebarWidth";

function useSidebarWidth(): [number, (width: number) => void] {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 288);
  return [
    width,
    (next) => {
      const clamped = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, next)));
      localStorage.setItem(WIDTH_KEY, String(clamped));
      setWidth(clamped);
    },
  ];
}

function Resizer({ width, onResize }: { width: number; onResize: (width: number) => void }) {
  const drag = useRef<{ x: number; width: number } | undefined>(undefined);
  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width };
      }}
      onPointerMove={(event) => {
        if (drag.current) onResize(drag.current.width + event.clientX - drag.current.x);
      }}
      onPointerUp={() => (drag.current = undefined)}
      onPointerCancel={() => (drag.current = undefined)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") onResize(width - 16);
        if (event.key === "ArrowRight") onResize(width + 16);
      }}
    />
  );
}

const INDENT_GUIDES = `[data-item-section="spacing-item"] { opacity: 1; }`;

function Tree({
  files,
  active,
  style,
  onSelect,
}: {
  files: readonly TreeFile[];
  active: boolean;
  style: CSSProperties;
  onSelect: (file: TreeFile) => void;
}) {
  const paths = files.map((file) => file.treePath);
  const select = useRef(onSelect);
  const byPath = useRef(new Map<string, TreeFile>());
  useEffect(() => {
    select.current = onSelect;
    byPath.current = new Map(files.map((file) => [file.treePath, file]));
  });
  const { model } = useFileTree({
    paths,
    initialExpansion: "open",
    density: "compact",
    unsafeCSS: INDENT_GUIDES,
    onSelectionChange: (selected) => {
      const file = byPath.current.get(selected.at(-1) ?? "");
      if (file) select.current(file);
    },
  });
  const key = paths.join("\0");
  useEffect(() => {
    model.resetPaths(key ? key.split("\0") : []);
  }, [model, key]);
  useEffect(() => {
    if (!active) for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
  }, [model, active]);
  return <FileTree model={model} className="file-tree" style={style} />;
}

export function Sidebar({
  tab,
  onTab,
  counts,
  dots,
  files,
  done,
  chunks,
  selected,
  inDone,
  treeStyles,
  onSelectFile,
  onSelectDone,
  onOpenChunk,
  onMove,
}: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  counts: Record<Tab, number>;
  dots: Partial<Record<Tab, RequestStatus>>;
  files: readonly TreeFile[];
  done: readonly TreeFile[];
  chunks: readonly ChunkView[];
  selected?: TreeFile;
  inDone: boolean;
  treeStyles: Record<string, string>;
  onSelectFile: (file: TreeFile) => void;
  onSelectDone: (file: TreeFile) => void;
  onOpenChunk: (chunkId: string) => void;
  onMove: (chunkId: string, category: Category) => void;
}) {
  const inFile = selected
    ? chunks.filter((view) =>
        view.chunk.ranges.some(
          (range) => range.part === selected.part && range.file === selected.path,
        ),
      )
    : [];
  const listed = inFile.length ? inFile : chunks;
  const [width, setWidth] = useSidebarWidth();
  return (
    <aside className="sidebar" style={{ width }}>
      <Resizer width={width} onResize={setWidth} />
      <nav className="tabs" role="tablist">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "tab active" : "tab"}
            onClick={() => onTab(id)}
          >
            <span className="tab-label">{label}</span>
            <span className="count">{counts[id]}</span>
            <StatusDot status={dots[id]} />
          </button>
        ))}
      </nav>
      {files.length ? (
        <Tree key={tab} files={files} active={!inDone} style={treeStyles} onSelect={onSelectFile} />
      ) : (
        <p className="empty">No files in {tab}.</p>
      )}
      {tab === "review" && done.length > 0 && (
        <section className="done" aria-labelledby="done-title">
          <h2 id="done-title" className="section-title">
            Done <span className="count">{done.length}</span>
          </h2>
          <Tree files={done} active={inDone} style={treeStyles} onSelect={onSelectDone} />
        </section>
      )}
      {(tab === "explain" || tab === "refactor") && listed.length > 0 && (
        <ul className="chunk-list">
          {listed.map((view) => (
            <li key={view.chunk.chunkId}>
              <ChunkControls view={view} onOpen={onOpenChunk} onMove={onMove} />
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
