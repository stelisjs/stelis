import { cn } from "cn";
import { useEffect } from "react";
import type { FileDiff } from "../../events/schema.ts";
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

export function Diff({ issueNum }: { issueNum: number }) {
  const files = useStore((state) => state.diffs[issueNum]);
  const { LoadDiff } = useCommands();
  useEffect(() => {
    LoadDiff({ issueNum });
  }, [issueNum, LoadDiff]);
  return (
    <section className="grid gap-2">
      <h3 className="font-medium">
        Changed files{files ? ` (${files.length})` : ""}
      </h3>
      {files?.map((file) => (
        <FileView key={file.path} file={file} />
      ))}
    </section>
  );
}
