import { SessionTerminal } from "stelisjs/react";
import { workflowOf } from "../../projections/jobSearch.ts";
import { useStore } from "./store.ts";

export function SessionWindow({ runId }: { runId: string }) {
  const step = useStore((state) =>
    Object.values(state.jobs)
      .flatMap((job) =>
        (workflowOf(state, job)?.steps ?? []).map(({ bot, runId }) => ({
          jobNum: job.jobNum,
          bot,
          runId,
        })),
      )
      .find((each) => each.runId === runId),
  );
  return (
    <main className="flex h-dvh flex-col bg-neutral-950 p-4 font-mono text-[0.8125rem] text-neutral-200">
      <p className="shrink-0 pb-2 text-neutral-500">
        {["claude", step?.bot, step && `job #${step.jobNum}`]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <div className="min-h-0 flex-1">
        <SessionTerminal runId={runId} />
      </div>
    </main>
  );
}
