import { XIcon } from "lucide-react";
import { useState } from "react";
import type {
  WorkflowRuns,
  WorkflowStep,
} from "../core/workflows/projections/workflows.js";
import type { WorkflowDescription } from "../core/system/events/stelis-events.js";
import type { ChatLabels } from "./chat.js";
import { ChatCloseButton } from "./chat-header-buttons.js";
import { ChatMarkdown } from "./chat-markdown.js";
import { ChatResizeHandle } from "./chat-resize-handle.js";
import { TerminalIcon, useRuns } from "./chat-session.js";
import { ChatTerminalModal } from "./chat-terminal-modal.js";
import {
  needingUser,
  runsSummary,
  WorkflowRunList,
  WorkflowTile,
  workflowTitle,
} from "./chat-workflows.js";
import { Button } from "./ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog.js";

export type StageNotices = ReadonlyMap<string, { bot: string; text: string }>;

const STEP_LINK =
  "st:flex st:items-center st:gap-1 st:rounded-sm st:border-0 st:bg-transparent st:p-0 st:text-xs st:text-muted-foreground st:underline-offset-2 st:outline-none st:hover:text-foreground st:hover:underline st:focus-visible:underline";

function StepMessage({
  step,
  notice,
  labels,
}: {
  step: WorkflowStep;
  notice: { bot: string; text: string } | undefined;
  labels: ChatLabels;
}) {
  const asked =
    step.status === "running" && step.waiting ? step.question : undefined;
  const failed =
    step.status === "failed" && !step.stopped ? step.output : undefined;
  const text = notice?.text ?? asked ?? failed;
  const [open, setOpen] = useState(false);
  if (text === undefined) {
    return null;
  }
  const title =
    notice === undefined
      ? labels.stepDetails
      : labels.stepNoticeSent.replace("{bot}", () => notice.bot);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={STEP_LINK}>{title}</DialogTrigger>
      <DialogContent className="stelis-chat-workflow-message st:max-h-[min(36rem,calc(100dvh-4rem))] st:w-[36rem] st:gap-3 st:overflow-y-auto st:p-5 st:text-sm">
        <header className="st:flex st:items-center st:justify-between st:gap-3">
          <DialogTitle className="st:m-0 st:text-sm">{title}</DialogTitle>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={labels.closeStepMessage}
            title={labels.closeStepMessage}
            onClick={() => setOpen(false)}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </header>
        <ChatMarkdown text={text} />
      </DialogContent>
    </Dialog>
  );
}

interface Shown {
  workflow?: string;
  run?: string;
}

export function ChatWorkflowsScreen({
  workflows,
  runs,
  notices,
  catchingUp,
  shown,
  labels,
  onShow,
  onClose,
}: {
  workflows: readonly WorkflowDescription[];
  runs: WorkflowRuns;
  notices: StageNotices;
  catchingUp: boolean;
  shown: Shown;
  labels: ChatLabels;
  onShow(shown: Shown): void;
  onClose(): void;
}) {
  const workflow =
    workflows.find(({ id }) => id === shown.workflow) ?? workflows[0];
  const terminals = useRuns(shown.run !== undefined);
  const [watching, setWatching] = useState<{
    runId: string;
    trigger: HTMLElement;
  }>();
  const live = (runId: string) => terminals.get(runId)?.status === "running";
  const stepAction = (step: WorkflowStep) => {
    const { runId } = step;
    return (
      <>
        <StepMessage
          step={step}
          notice={notices.get(step.stepId)}
          labels={labels}
        />
        {runId === undefined || !live(runId) ? null : (
          <button
            type="button"
            className={STEP_LINK}
            onClick={(event) =>
              setWatching({ runId, trigger: event.currentTarget })
            }
          >
            <TerminalIcon />
            {labels.openStepSession}
          </button>
        )}
      </>
    );
  };
  return (
    <div className="stelis-chat-screen stelis-chat-workflows-screen">
      <aside className="stelis-chat-sidebar" aria-label={labels.workflows}>
        <ChatResizeHandle label={labels.resizeBots} />
        <div className="stelis-chat-sections">
          <section className="stelis-chat-section">
            <header className="stelis-chat-header stelis-chat-list-header">
              <strong>{labels.workflows}</strong>
            </header>
            <div className="stelis-chat-bots">
              {workflows.map((each) => {
                const waiting = needingUser(runs, each.id);
                return (
                  <Button
                    key={each.id}
                    variant="ghost"
                    className="stelis-chat-bot-row"
                    aria-current={each.id === workflow?.id ? "true" : undefined}
                    onClick={() => onShow({ workflow: each.id })}
                  >
                    <WorkflowTile />
                    <span className="stelis-chat-bot-summary">
                      <strong>{workflowTitle(each)}</strong>
                      <span className="stelis-chat-preview">
                        {runsSummary(runs, each.id, labels)}
                      </span>
                    </span>
                    {waiting === 0 ? null : (
                      <span
                        className="stelis-chat-row-unread"
                        aria-label={`${waiting} ${labels.needsYou}`}
                      >
                        {waiting}
                      </span>
                    )}
                  </Button>
                );
              })}
            </div>
            {workflows.length === 0 ? (
              <p className="stelis-chat-empty" role="status">
                {labels.noWorkflows}
              </p>
            ) : null}
          </section>
        </div>
      </aside>
      <div className="stelis-chat-workspace">
        {workflow === undefined ? (
          <header className="stelis-chat-header stelis-chat-toolbar stelis-chat-toolbar-empty">
            <ChatCloseButton label={labels.close} onClick={onClose} />
          </header>
        ) : (
          <>
            <header className="stelis-chat-header stelis-chat-toolbar">
              <WorkflowTile />
              <div className="stelis-chat-title">
                <strong>{workflowTitle(workflow)}</strong>
                <small>{runsSummary(runs, workflow.id, labels)}</small>
              </div>
              <ChatCloseButton label={labels.close} onClick={onClose} />
            </header>
            <WorkflowRunList
              workflow={workflow}
              runs={runs}
              open={shown.run}
              disabled={catchingUp}
              labels={labels}
              stepAction={stepAction}
              onOpen={(run) =>
                onShow({
                  workflow: workflow.id,
                  ...(run === undefined ? {} : { run }),
                })
              }
            />
          </>
        )}
      </div>
      {watching === undefined ? null : (
        <ChatTerminalModal
          session={{ runId: watching.runId }}
          running={live(watching.runId)}
          labels={labels}
          returnFocus={watching.trigger}
          onClose={() => setWatching(undefined)}
        />
      )}
    </div>
  );
}
