import { cn } from "cn";
import { LoaderIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Graph, useGraph } from "./Graph.tsx";
import { GROUPS, LIST, open as isOpen, rowHeight } from "./graph.ts";
import { Button } from "./components/ui/button.tsx";
import type { Issue } from "../../projections/issuesProjection.ts";
import { runsOf } from "../../projections/issuesSelectors.ts";
import { useCommands, useStore } from "./store.ts";
import { statusLabel } from "./view.ts";

export function Timeline({ selected }: { selected?: number }) {
  const { sections, open } = useGraph();
  const [hovered, setHovered] = useState<number>();
  return (
    <section aria-label="Issues">
      {sections.map(({ group, issues }, index) => (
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
              issues={issues}
              metrics={LIST}
              onSelect={open}
              onHover={setHovered}
            />
            <Rows
              issues={issues}
              selected={selected}
              hovered={hovered}
              onSelect={open}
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
  issues,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  issues: readonly Issue[];
  selected?: number;
  hovered?: number;
  onSelect: (issue: Issue) => void;
  onHover: (issueNum?: number) => void;
}) {
  return (
    <ol className="text-[13px]">
      {issues.map((issue) => {
        const current = issue.issueNum === selected;
        return (
          <li
            key={issue.issueNum}
            className="group relative flex cursor-pointer items-center pr-2"
            style={{ height: rowHeight(LIST, issue), paddingLeft: EDGE }}
            aria-current={current ? "true" : undefined}
            onClick={() => onSelect(issue)}
            onPointerEnter={() => onHover(issue.issueNum)}
            onPointerLeave={() => onHover(undefined)}
          >
            <div
              className={cn(
                "flex h-[calc(100%-4px)] min-w-0 flex-1 items-center gap-2 rounded-lg pr-2",
                hovered === issue.issueNum && "bg-muted/60",
                current && "bg-muted",
              )}
              style={{ paddingLeft: TEXT }}
            >
              {isOpen(issue) ? (
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{issue.title || "New issue"}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    #{issue.issueNum} · {statusLabel(issue)}
                  </div>
                </div>
              ) : (
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {issue.title || "New issue"}
                </span>
              )}
              <DeleteButton issueNum={issue.issueNum} />
            </div>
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
