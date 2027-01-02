export interface ThreadLabels {
  threads: string;
  noThreads: string;
  threadWorking: string;
  threadIdle: string;
  threadResolved: string;
  threadMessage: string;
  threadOptions: string;
  resolveThread: string;
  reopenThread: string;
  allThreads: string;
  openThread: string;
  threadAtWork: string;
  forwardedTo: string;
  forwardedBy: string;
  openRun: string;
  runOptions: string;
  stopRun: string;
  runWaiting: string;
  runDone: string;
  runFailed: string;
  runStopped: string;
  runStarted: string;
  runStartedNow: string;
  stepPending: string;
  stepSkipped: string;
  stepStartsAfter: string;
  stepAt: string;
  oneStep: string;
  stepCount: string;
  partsDone: string;
}

export const threadLabels: ThreadLabels = {
  threads: "Threads",
  noThreads: "No threads yet. Ask for some work and it will show up here.",
  threadWorking: "Working",
  threadIdle: "Idle",
  threadResolved: "Resolved",
  threadMessage: "Reply in thread",
  threadOptions: "Thread options",
  resolveThread: "Resolve",
  reopenThread: "Reopen",
  allThreads: "All threads",
  openThread: "Open thread",
  threadAtWork: "{bots} working…",
  forwardedTo: "Forwarded to",
  forwardedBy: "Forwarded by {bot}",
  openRun: "Open workflow",
  runOptions: "Workflow options",
  stopRun: "Stop the workflow",
  runWaiting: "Needs you",
  runDone: "Done",
  runFailed: "Failed",
  runStopped: "Stopped",
  runStarted: "Started {ago} ago",
  runStartedNow: "Started just now",
  stepPending: "Not started",
  stepSkipped: "Left out",
  stepStartsAfter: "Starts after {steps}",
  stepAt: "Step {at} of {total}",
  oneStep: "1 step",
  stepCount: "{count} steps",
  partsDone: "{done} of {total} done",
};
