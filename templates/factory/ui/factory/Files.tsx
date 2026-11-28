import { cn } from "cn";
import { RefreshCwIcon } from "lucide-react";
import { useEffect } from "react";
import type { FileDiff } from "../../events/schema.ts";
import type { Issue } from "../../projections/issues.ts";
import { OpenInVsCodeButton } from "./actions.tsx";
import { Button } from "../../shared/components/ui/button.tsx";
import { useCommands, useStore } from "../../shared/store.ts";

const LINE: Record<string, string> = {
  "+": "bg-done/10 text-done",
  "-": "bg-destructive/10 text-destructive",
  "@": "text-muted-foreground",
};

function FileView({ file }: { file: FileDiff }) {
  return (
    <details open className="overflow-hidden rounded-lg border">
      <summary className="cursor-pointer bg-muted px-3 py-1.5 font-mono text-xs">
        {file.path}
      </summary>
      <pre className="overflow-x-auto py-1 font-mono text-xs">
        {file.patch.split("\n").map((line, at) => (
          <div key={at} className={cn("px-3", LINE[line[0] ?? ""])}>
            {line || " "}
          </div>
        ))}
      </pre>
    </details>
  );
}

function RefreshButton({ issueNum }: { issueNum: number }) {
  const { LoadDiff } = useCommands();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Refresh"
      disabled={LoadDiff.isInFlight}
      onClick={() => LoadDiff({ issueNum })}
    >
      <RefreshCwIcon className={cn(LoadDiff.isInFlight && "animate-spin")} />
    </Button>
  );
}

function Changes({ issueNum }: { issueNum: number }) {
  const files = useStore((state) => state.diffs[issueNum]);
  const { LoadDiff } = useCommands();
  useEffect(() => {
    LoadDiff({ issueNum });
  }, [issueNum, LoadDiff]);
  return (
    <section aria-label="Changed files" className="grid gap-2 px-5 py-4">
      <div className="flex items-center gap-1.5">
        <h3 className="min-w-0 flex-1 font-medium">
          Changed files{files ? ` (${files.length})` : ""}
        </h3>
        <RefreshButton issueNum={issueNum} />
        <OpenInVsCodeButton issueNum={issueNum} />
      </div>
      {files?.length === 0 && (
        <p className="text-muted-foreground">
          No changes against the main branch.
        </p>
      )}
      {files?.map((file) => (
        <FileView key={file.path} file={file} />
      ))}
    </section>
  );
}

export function Files({ issue }: { issue: Issue }) {
  if (issue.worktree === undefined) {
    return (
      <p className="px-5 py-4 text-muted-foreground">
        This issue has not started, so it has no changes.
      </p>
    );
  }
  return <Changes issueNum={issue.issueNum} />;
}
