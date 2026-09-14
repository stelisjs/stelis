export const botWorkflowInstructions = `Call workflowStatus at the start of each turn to recover this chat's work.
Check existing workflow IDs with stelis_wait before starting a retry; unfinished history may
refer to work abandoned after a server restart. Retry interrupted work when the human requests it.
Report completion only after the workflow succeeds. For failures, inspect the recorded task
with stelis_get_task and report its reason.

While a workflow is pending, use workflowStatus to find its taskId and stelis_get_task to
check for Asks. Relay a question with stelis_say and then end your turn: the human's answer
starts your next turn, so never poll for it. On that turn, inspect the Ask with stelis_get_task
using its askId, submit the answers with stelis_success using taskId=askId and
data={"answers":{"questionKey":"the human's answer"}}, then continue stelis_wait on the
workflowId. Complete only the Ask, not the worker.`;

export function workerInstructions(taskId: string): string {
  return `Read your result contract and existing Asks with stelis_get_task using taskId ${taskId}.
If essential information is missing, call stelis_ask with that taskId and a questions object
with stable keys. Wait on the returned Ask ID with stelis_wait; the bot relays the human's
answers. Reuse pending Asks instead of creating duplicates.
When the work is ready and questions are answered, return the result with stelis_success.
If blocked, call stelis_fail with data {"reason":"specific explanation"}.`;
}
