import { cn } from "cn";
import { LoaderIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Graph, useGraph } from "./Graph.tsx";
import { GROUPS, LIST, open as isOpen, rowHeight, type Row } from "./graph.ts";
import { Button } from "./components/ui/button.tsx";
import { runsOf } from "../../projections/issuesSelectors.ts";
import { useCommands, useStore } from "./store.ts";
import { moreCommits, statusLabel } from "./view.ts";

export function Timeline({ selected }: { selected?: number }) {
  const { sections, open } = useGraph();
  const [hovered, setHovered] = useState<string>();
  return (
    <section aria-label="Issues and commits">
      {sections.map(({ group, rows }, index) => (
        <div key={group ?? "all"} role={group && "group"} aria-label={group && GROUPS[group]}>
          {group && (
            <h2
              className={cn(
                "sticky top-0 z-20 bg-card px-4 pb-1.5 text-xs font-medium text-muted-foreground",
                index > 0 && "pt-5",
              )}
            >
              {GROUPS[group]}
            </h2>
          )}
          <div className="relative">
            <Graph
              className="absolute top-0 z-10"
              left={CENTER - LIST.width / 2}
              rows={rows}
              metrics={LIST}
              onSelect={(row) => open(rows, row)}
              onHover={setHovered}
            />
            <Rows
              rows={rows}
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

const DOT = 6;
const EDGE = 8;
const INSET = 16;
const CENTER = EDGE + INSET;
const TEXT = INSET + DOT / 2 + 10;

function Rows({
  rows,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  rows: readonly Row[];
  selected?: number;
  hovered?: string;
  onSelect: (row: Row) => void;
  onHover: (key?: string) => void;
}) {
  return (
    <ol className="text-[13px]">
      {rows.map((row) => {
        const { issue } = row;
        const current = issue !== undefined && issue.issueNum === selected;
        const card = isOpen(row);
        return (
          <li
            key={row.key}
            className="group relative flex cursor-pointer items-center pr-2"
            style={{ height: rowHeight(LIST, row), paddingLeft: EDGE }}
            aria-current={current ? "true" : undefined}
            onClick={() => onSelect(row)}
            onPointerEnter={() => onHover(row.key)}
            onPointerLeave={() => onHover(undefined)}
          >
            {row.kind === "commits" ? (
              <span
                className="flex flex-1 items-center gap-3 text-xs text-muted-foreground/60"
                style={{ paddingLeft: TEXT - EDGE }}
              >
                <span className="h-px flex-1 bg-muted" />
                {moreCommits(row.commits.length)}
                <span className="h-px flex-1 bg-muted" />
              </span>
            ) : (
              <div
                className={cn(
                  "flex h-[calc(100%-4px)] min-w-0 flex-1 items-center gap-2 rounded-lg pr-2",
                  hovered === row.key && "bg-muted/60",
                  current && "bg-muted",
                )}
                style={{ paddingLeft: TEXT }}
              >
                {issue && card ? (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{issue.title || "New issue"}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        #{issue.issueNum} · {statusLabel(issue)}
                      </div>
                    </div>
                    <DeleteButton issueNum={issue.issueNum} />
                  </>
                ) : (
                  <>
                    <span className="flex min-w-0 flex-1 items-baseline gap-2 text-muted-foreground">
                      {row.kind === "commit" && (
                        <code className="shrink-0 font-mono text-xs">
                          {row.commit.sha.slice(0, 7)}
                        </code>
                      )}
                      <span className="truncate">
                        {issue?.title || (row.kind === "commit" && row.commit.subject)}
                      </span>
                    </span>
                    {issue && <DeleteButton issueNum={issue.issueNum} />}
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function DeleteButton({ issueNum }: { issueNum: number }) {
  const { DiscardIssue } = useCommands();
  const issue = useStore((state) => state.issues[issueNum]);
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      aria-label="Delete issue"
      title="Delete issue"
      disabled={DiscardIssue.isInFlight}
      onClick={(event) => {
        event.stopPropagation();
        DiscardIssue({ issueNum, runIds: issue ? runsOf(issue) : [] });
      }}
    >
      {DiscardIssue.isInFlight ? <LoaderIcon className="animate-spin" /> : <Trash2Icon />}
    </Button>
  );
}
