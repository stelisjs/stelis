import { stageLabel } from "stelisjs/events";
import { SessionTerminal } from "stelisjs/react";
import { workflowOf } from "../../projections/jobSearch.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import { useCommands, useStore } from "./store.ts";

function useSessionTitle(runId: string) {
  const step = useStore((state) =>
    Object.values(state.jobs)
      .flatMap((job) =>
        (workflowOf(state, job)?.steps ?? []).map(({ stage, runId }) => ({
          jobNum: job.jobNum,
          stage,
          runId,
        })),
      )
      .find((each) => each.runId === runId),
  );
  return [
    "claude",
    step && stageLabel(step.stage),
    step && `job #${step.jobNum}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function SessionWindow({ runId }: { runId: string }) {
  const title = useSessionTitle(runId);
  return (
    <main className="flex h-dvh flex-col bg-neutral-950 p-4 font-mono text-[0.8125rem] text-neutral-200">
      <p className="shrink-0 pb-2 text-neutral-500">{title}</p>
      <div className="min-h-0 flex-1">
        <SessionTerminal runId={runId} />
      </div>
    </main>
  );
}

function SessionPopup({ runId }: { runId: string }) {
  const title = useSessionTitle(runId);
  return (
    <DialogContent className="flex h-[min(40rem,calc(100dvh-4rem))] flex-col gap-2 bg-neutral-950 font-mono text-[0.8125rem] text-neutral-200 sm:max-w-5xl">
      <DialogTitle className="text-[0.8125rem] font-normal text-neutral-500">
        {title}
      </DialogTitle>
      <DialogDescription className="sr-only">
        The terminal of the claude session.
      </DialogDescription>
      <div className="min-h-0 flex-1">
        <SessionTerminal runId={runId} />
      </div>
    </DialogContent>
  );
}

export function SessionDialog() {
  const runId = useStore((state) => state.watching);
  const { CloseSession } = useCommands();
  return (
    <Dialog
      open={runId !== undefined}
      onOpenChange={(open) => {
        if (!open) {
          CloseSession();
        }
      }}
    >
      {runId !== undefined && <SessionPopup runId={runId} />}
    </Dialog>
  );
}
