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
};
