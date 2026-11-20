import { cn } from "cn";
import { LoaderIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { useShallow } from "stelisjs/react";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.tsx";
import {
  GROUPS,
  grouped,
  layout,
  listed,
  open as isOpen,
  rowHeight,
  type Group,
} from "./sidebar.ts";
import type { IssueCard } from "../../projections/issueProjection.ts";
import { runsOf } from "../../projections/issuesSelectors.ts";
import { useCommands, useStore } from "./store.ts";
import { DOT, statusLabel, tone, type Shade } from "./view.ts";

function useSections() {
  const { issues, sidebar } = useStore(
    useShallow((state) => ({ issues: state.issues, sidebar: state.sidebar })),
  );
  const sections: { group?: Group; issues: IssueCard[] }[] = sidebar.grouped
    ? grouped(issues).filter((section) => section.issues.length > 0)
    : [{ issues: listed(issues) }];
  return sections;
}

export function Sidebar({ selected }: { selected?: number }) {
  const sections = useSections();
  const { SelectIssue } = useCommands();
  const [hovered, setHovered] = useState<number>();
  const open = (issue: IssueCard) => SelectIssue({ issueNum: issue.issueNum });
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
            <Dots issues={issues} onSelect={open} onHover={setHovered} />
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

const DOT_SIZE = 6;
const DOTS_WIDTH = 20;
const EDGE = 8;
const INSET = 16;
const CENTER = EDGE + INSET;
const TEXT = INSET + DOT_SIZE / 2 + 10;

function shadeOf(issue: IssueCard): Shade {
  const shade = tone(issue);
  return shade === "planned" && issue.status !== "new" ? "waiting" : shade;
}

function Dots({
  issues,
  onSelect,
  onHover,
}: {
  issues: readonly IssueCard[];
  onSelect: (issue: IssueCard) => void;
  onHover: (issueNum?: number) => void;
}) {
  const { centers, height } = layout(issues);
  return (
    <div
      className="pointer-events-none absolute top-0 z-10 shrink-0"
      style={{ left: CENTER - DOTS_WIDTH / 2, width: DOTS_WIDTH, height }}
    >
      {issues.map((issue, at) => {
        const label = issue.title || "New issue";
        return (
          <Tooltip key={issue.issueNum}>
            <TooltipTrigger
              aria-label={label}
              className={cn(
                "pointer-events-auto absolute size-1.5 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
                DOT[shadeOf(issue)],
              )}
              style={{ left: DOTS_WIDTH / 2, top: centers[at] ?? 0 }}
              onClick={() => onSelect(issue)}
              onPointerEnter={() => onHover(issue.issueNum)}
              onPointerLeave={() => onHover(undefined)}
            />
            <TooltipContent side="right" className="flex-wrap">
              <span>{label}</span>
              <Badge variant="outline" className="border-background/30 text-background">
                {statusLabel(issue)}
              </Badge>
              {issue.branch && <code className="font-mono">{issue.branch}</code>}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

function Rows({
  issues,
  selected,
  hovered,
  onSelect,
  onHover,
}: {
  issues: readonly IssueCard[];
  selected?: number;
  hovered?: number;
  onSelect: (issue: IssueCard) => void;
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
            style={{ height: rowHeight(issue), paddingLeft: EDGE }}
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
