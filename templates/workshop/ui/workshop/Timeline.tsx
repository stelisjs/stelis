import { cn } from "cn";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Graph, useGraph } from "./Graph.tsx";
import { GROUPS, LIST, rowHeight, type Row } from "./graph.ts";
import { Button } from "./components/ui/button.tsx";
import { useCommands } from "./store.ts";
import { moreCommits } from "./view.ts";

export function Timeline({ selected }: { selected?: number }) {
  const { sections, lanes, graph, open } = useGraph();
  const [hovered, setHovered] = useState<string>();
  return (
    <section aria-label="Issues and commits">
      {sections.map(({ group, rows }) => (
        <div key={group ?? "all"} role={group && "group"} aria-label={group && GROUPS[group]}>
          {group && (
            <h2 className="sticky top-0 z-20 bg-card px-4 pt-5 pb-1.5 text-xs font-medium text-muted-foreground">
              {GROUPS[group]}
            </h2>
          )}
          <div className="relative">
            {graph && (
              <Graph
                className="absolute top-0 left-2 z-10"
                rows={rows}
                lanes={lanes}
                metrics={LIST}
                selected={selected}
                hovered={hovered}
                onSelect={(row) => open(rows, row)}
                onHover={setHovered}
              />
            )}
            <Rows
              rows={rows}
              gutter={graph ? lanes * LIST.lane + 8 : 0}
              ruleLast={!group}
              selected={selected}
              hovered={hovered}
              onSelect={(row) => open(rows, row)}
              onHover={setHovered}
            />
          </div>
        </div>
      ))}
    </section>
  );
}

function Rows({
  rows,
  gutter,
  ruleLast,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  rows: readonly Row[];
  gutter: number;
  ruleLast: boolean;
  selected?: number;
  hovered?: string;
  onSelect: (row: Row) => void;
  onHover: (key?: string) => void;
}) {
  const { DeleteIssue } = useCommands();
  return (
    <ol className="text-[13px]">
      {rows.map((row, at) => {
        const { issue } = row;
        const commit = row.kind === "commit" ? row.commit : undefined;
        const current = issue !== undefined && issue.issueNum === selected;
        const next = rows[at + 1];
        const ruled = row.kind !== "commits" && (next ? next.kind !== "commits" : ruleLast);
        return (
          <li
            key={row.key}
            className={cn(
              "group relative flex cursor-pointer items-center gap-3 py-0 pr-2",
              !issue && "text-muted-foreground",
              hovered === row.key && "bg-muted/60",
              current && "bg-muted",
            )}
            style={{ height: rowHeight(LIST, row), paddingLeft: gutter + 12 }}
            aria-current={current ? "true" : undefined}
            onClick={() => onSelect(row)}
            onPointerEnter={() => onHover(row.key)}
            onPointerLeave={() => onHover(undefined)}
          >
            {ruled && (
              <span
                className="absolute right-0 bottom-0 h-px bg-muted"
                style={{ left: gutter }}
                aria-hidden="true"
              />
            )}
            {issue ? (
              <>
                <span className="truncate">{issue.title || "New issue"}</span>
                {issue.status !== "merged" && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label="Delete issue"
                    title="Delete issue"
                    onClick={(event) => {
                      event.stopPropagation();
                      DeleteIssue({ issueNum: issue.issueNum });
                    }}
                  >
                    <Trash2Icon />
                  </Button>
                )}
              </>
            ) : row.kind === "commits" ? (
              <span className="flex flex-1 items-center gap-3 text-xs text-muted-foreground/60">
                <span className="h-px flex-1 bg-muted" />
                {moreCommits(row.commits.length)}
                <span className="h-px flex-1 bg-muted" />
              </span>
            ) : (
              <span className="truncate">{commit?.subject}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
