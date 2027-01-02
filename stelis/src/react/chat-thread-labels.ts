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
  showThreads: string;
  hideThreads: string;
  openThread: string;
  threadAtWork: string;
}

export const threadLabels: ThreadLabels = {
  threads: "Threads",
  noThreads: "No threads yet.",
  threadWorking: "Working",
  threadIdle: "Idle",
  threadResolved: "Resolved",
  threadMessage: "Reply in thread",
  threadOptions: "Thread options",
  resolveThread: "Resolve",
  reopenThread: "Reopen",
  allThreads: "All threads",
  showThreads: "Show threads",
  hideThreads: "Hide threads",
  openThread: "Open thread",
  threadAtWork: "{bots} working…",
};
