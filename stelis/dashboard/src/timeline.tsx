import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import type { SessionHealth } from "./api.ts";
import type { DashboardState } from "./fold.ts";
import { TimelineDrawer } from "./timeline-drawer.tsx";
import {
  cappedTitle,
  entryKind,
  entryOutcome,
  entrySummary,
  shellCommand,
  timelineEntries,
  type TimelineEntry,
} from "./timeline-data.ts";

const ROW_HEIGHT_ESTIMATE = 62;

function columnStyle(id: string, size: number): CSSProperties {
  return id === "summary" ? { flex: "1 1 0", minWidth: 0 } : { flex: `0 0 ${size}px`, width: size };
}

const columns: ColumnDef<TimelineEntry>[] = [
  {
    id: "timestamp",
    header: "Time · UTC",
    size: 144,
    meta: { className: "timeline-time" },
    cell: ({ row }) => {
      const stamp = row.original.timestamp.toISOString();
      return (
        <time dateTime={stamp}>
          <span>{stamp.slice(0, 10)}</span>
          {stamp.slice(11, 23)}
        </time>
      );
    },
  },
  {
    id: "kind",
    header: "Type",
    size: 112,
    cell: ({ row }) => (
      <span className={`timeline-kind timeline-kind-${row.original.kind}`}>
        {entryKind(row.original)}
      </span>
    ),
  },
  {
    id: "summary",
    header: "What happened",
    size: 600,
    meta: { className: "timeline-content" },
    cell: ({ row, table }) => {
      const entry = row.original;
      const open =
        (table.options.meta as { selectedId?: string } | undefined)?.selectedId === entry.id;
      return (
        <button
          className="timeline-open"
          aria-label={entrySummary(entry)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="timeline-drawer"
        >
          {shellCommand(entry) !== undefined ? (
            <code className="timeline-row-title timeline-shell-command">
              {cappedTitle(entry.title)}
            </code>
          ) : (
            <span className="timeline-row-title">{cappedTitle(entry.title)}</span>
          )}
          <span className={`timeline-row-outcome ${entry.failure ? "failed" : ""}`}>
            {entryOutcome(entry)}
          </span>
        </button>
      );
    },
  },
];

export function Timeline({
  state,
  catchingUp = false,
  sessions = [],
}: {
  state: DashboardState;
  catchingUp?: boolean;
  sessions?: readonly SessionHealth[];
}) {
  const [visible, setVisible] = useState<DashboardState>();
  const [selectedId, setSelectedId] = useState<string>();
  const [highlightedId, setHighlightedId] = useState<string>();
  const root = useRef<HTMLElement>(null);
  const lastSelectedId = useRef<string | undefined>(undefined);
  const ready = !catchingUp;
  const visibleState = visible ?? state;
  const entries = useMemo(() => timelineEntries(visibleState), [visibleState]);
  const incomingEntries = useMemo(() => timelineEntries(state), [state]);
  const entriesById = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries]);
  const pendingCount =
    visible === undefined
      ? 0
      : incomingEntries.reduce((count, entry) => count + (entriesById.has(entry.id) ? 0 : 1), 0);
  const selected = selectedId ? entriesById.get(selectedId) : undefined;
  const highlighted = highlightedId ? entriesById.get(highlightedId) : undefined;

  // Show the initial history as it arrives, then keep that view stable until
  // the user chooses to add rows recorded after it.
  useLayoutEffect(() => {
    if (visible === undefined && ready) setVisible(state);
  }, [ready, state, visible]);

  const showPending = () => setVisible(state);

  const closeDrawer = () => {
    setSelectedId(undefined);
  };

  useEffect(() => {
    if (!selectedId) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDrawer();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [selectedId]);

  const table = useReactTable({
    data: entries,
    columns,
    getRowId: (entry) => entry.id,
    getCoreRowModel: getCoreRowModel(),
    meta: { selectedId },
  });
  const rows = table.getRowModel().rows;
  const body = useRef<HTMLTableSectionElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const rowVirtualizer = useWindowVirtualizer<HTMLTableRowElement>({
    count: rows.length,
    estimateSize: () => ROW_HEIGHT_ESTIMATE,
    getItemKey: (index) => rows[index]?.id ?? index,
    measureElement: (element) => element.getBoundingClientRect().height || ROW_HEIGHT_ESTIMATE,
    overscan: 12,
    scrollMargin,
    scrollPaddingStart: 64,
    directDomUpdates: true,
  });
  const setBody = useCallback(
    (node: HTMLTableSectionElement | null) => {
      body.current = node;
      rowVirtualizer.containerRef(node);
    },
    [rowVirtualizer],
  );

  // Window virtualization preserves the page as the only timeline scroller.
  // Recalculate the list's document offset whenever content above it changes.
  useLayoutEffect(() => {
    if (!body.current) return;
    const nextMargin = body.current.getBoundingClientRect().top + window.scrollY;
    setScrollMargin((current) => (current === nextMargin ? current : nextMargin));
  });

  const navigate = (id: string) => {
    setHighlightedId(id);
    setSelectedId(id);
  };

  useEffect(() => {
    if (!highlightedId) return;
    const index = rows.findIndex((row) => row.original.id === highlightedId);
    if (index >= 0) rowVirtualizer.scrollToIndex(index, { align: "center" });
  }, [highlightedId, rowVirtualizer, rows]);

  useEffect(() => {
    if (selectedId) {
      lastSelectedId.current = selectedId;
      return;
    }
    const id = lastSelectedId.current;
    if (!id) return;
    const focus = () => {
      const button = root.current?.querySelector<HTMLElement>(
        `[id="${CSS.escape(`timeline-${id}`)}"] .timeline-open`,
      );
      button?.focus({ preventScroll: true });
      return button !== undefined && button !== null;
    };
    if (focus()) return;
    const index = rows.findIndex((row) => row.original.id === id);
    if (index < 0) return;
    rowVirtualizer.scrollToIndex(index, { align: "center" });
    const frame = requestAnimationFrame(focus);
    return () => cancelAnimationFrame(frame);
  }, [rowVirtualizer, rows, selectedId]);

  return (
    <section
      ref={root}
      className={`timeline ${selected ? "timeline-with-drawer" : ""}`}
      data-testid="timeline"
    >
      <header className="timeline-heading">
        <div>
          <h1>Timeline</h1>
          <p>Newest activity first. Select a row to inspect its details and log.</p>
        </div>
      </header>
      <div className="timeline-status">
        <span className="count">{entries.length} rows</span>
        {highlighted && (
          <span className="timeline-navigation" role="status">
            Highlighted: {entrySummary(highlighted)}.
            <button onClick={() => setHighlightedId(undefined)}>Clear highlight</button>
          </span>
        )}
      </div>
      <p className="timeline-note">Times are UTC. Runs stay at their start time.</p>
      {pendingCount > 0 && (
        <button
          className="timeline-pending"
          data-testid="timeline-pending"
          onClick={showPending}
          aria-live="polite"
        >
          <strong>
            {pendingCount} new {pendingCount === 1 ? "row" : "rows"} happened in the meantime
          </strong>
          <span>Show now</span>
        </button>
      )}
      {entries.length === 0 && ready && <p role="status">No activity recorded yet.</p>}
      <div className="timeline-scroll">
        <table className="timeline-table" aria-rowcount={rows.length}>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => (
                  <th
                    key={header.id}
                    style={columnStyle(header.column.id, header.column.getSize())}
                  >
                    {flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody ref={setBody}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const row = rows[virtualRow.index]!;
              const entry = row.original;
              const open = selectedId === entry.id;
              return (
                <tr
                  key={row.id}
                  id={`timeline-${entry.id}`}
                  data-testid={`timeline-${entry.id}`}
                  data-index={virtualRow.index}
                  aria-rowindex={virtualRow.index + 2}
                  ref={rowVirtualizer.measureElement}
                  tabIndex={-1}
                  aria-current={open ? "true" : undefined}
                  onClick={() => setSelectedId(entry.id)}
                  className={`${entry.failure ? "timeline-failure" : ""} ${open ? "timeline-selected" : ""} ${highlightedId === entry.id ? "timeline-highlighted" : ""}`}
                >
                  {row.getVisibleCells().map((cell) => (
                    <td
                      key={cell.id}
                      className={cell.column.columnDef.meta?.className}
                      style={columnStyle(cell.column.id, cell.column.getSize())}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {selected && (
        <TimelineDrawer
          entry={selected}
          entries={entries}
          entriesById={entriesById}
          state={visibleState}
          sessions={sessions}
          liveTasks={state.tasks}
          onNavigate={navigate}
          onClose={closeDrawer}
        />
      )}
    </section>
  );
}
