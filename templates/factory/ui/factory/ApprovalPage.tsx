import { cn } from "cn";
import { useEffect } from "react";
import { Commit } from "../../commands/commands.ts";
import type { FileDiff } from "../../events/schema.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import { labelOf } from "../../projections/status.ts";
import { ApproveButton, OpenInVsCodeButton, RejectButton } from "./actions.tsx";
import { Output } from "./Output.tsx";
import { useCommands, useStore } from "./store.ts";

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

export function ApprovalPage({
  issue,
  approval,
}: {
  issue: Issue;
  approval: Step;
}) {
  const { issueNum } = issue;
  const files = useStore((state) => state.diffs[issueNum]);
  const { LoadDiff } = useCommands();
  useEffect(() => {
    LoadDiff({ issueNum });
  }, [issueNum, approval.stepId, LoadDiff]);
  const summary = issue.steps.findLast(
    ({ stage, sessionId }) => sessionId !== undefined && stage !== Commit.name,
  );
  return (
    <div className="grid gap-6">
      <section className="flex items-center gap-3">
        <h2 className="flex-1 text-lg font-semibold">
          Waiting for your approval
        </h2>
        {issue.worktree !== undefined && (
          <OpenInVsCodeButton issueNum={issueNum} />
        )}
        <RejectButton issue={issue} />
        <ApproveButton issueNum={issueNum} />
      </section>
      {summary?.message && (
        <section className="grid gap-2">
          <h3 className="font-medium">{labelOf(summary.stage)}</h3>
          <Output text={summary.message} className="font-sans text-sm" />
        </section>
      )}
      <section className="grid gap-2">
        <h3 className="font-medium">
          Changed files{files ? ` (${files.length})` : ""}
        </h3>
        {files?.map((file) => (
          <FileView key={file.path} file={file} />
        ))}
      </section>
    </div>
  );
}
