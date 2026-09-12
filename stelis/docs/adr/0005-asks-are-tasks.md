# Asks are tasks

> Agent interface guidance is updated by [ADR 0012](./0012-agents-use-mcp-scripts-keep-the-cli.md).
> Agents use MCP; scripts and humans retain the CLI without standalone `ask` or `wait`.

An Ask is not a concept the Task model knows about. It *is* a Task. Stelis ships one task
definition of its own, registered under the reserved type `stelis.ask` beside the user's
`config.tasks`. It takes the parent task's id and a keyed map of questions; its success
outcome carries the answers under the same keys:

```ts
// dispatched by the server, registered without the user declaring anything
stelisAsk({
  parentTaskId: "t-1",
  questions: { base: "which base?", strategy: "rebase or merge?" },
});
// → stelis.AskAnswered { parentTaskId, answers: { base: "origin/main", strategy: "rebase" } }
// → stelis.AskAbandoned { parentTaskId, reason } when the parent completes first
```

A human claims and completes it through the same commands as any other task. `TaskSpec` is
therefore `input`/`onSuccess`/`onFail`, with no `onAsk`, and the task board carries no
`awaiting_human` status and no open-ask slot. "This task needs a human" is derived from a
pending ask task naming it as parent, which the existing board query already expresses
(`fields: { parentTaskId }`), so the derived view costs no new machinery.

The dispatch above is the *server's*, not the agent's. An agent session has no runtime and
so cannot dispatch (`dispatchTask` throws without one); it still runs
`stelis ask --task <id> --q <key>="…"` and the server turns that into the ask task's
dispatch. `stelis.ask` is the one fixed dispatch an agent can trigger, so the agent-facing
CLI stays exactly as narrow as ADR-0003 requires: no generic dispatch, no generic emit.

The server stamps that dispatch with the parent's correlation and no `workflowId`. Correlation is
what makes the question part of the same story as the work that raised it. `workflowId` would make
it the workflow's own work item, which it is not: the workflow dispatched a task, not a question,
and it is the parent's outcome it waits for.

Blocking semantics from ADR-0003 are unchanged: the agent session still waits in place and
resumes with `stelis wait`. The wait simply generalises from *await this task's answer* to
*await this task's outcome*, which any task can use.

One open ask at a time is emergent rather than enforced. Independent questions are
batched into a single ask task, so one is in flight. Dependent questions ("which base?" →
`origin/main` → "rebase onto it or merge?") cannot be batched, so the agent dispatches the
second only once the first returns. One in flight again, because the agent is sequential.

Completing a task abandons any ask still pending against it: the parent's outcome makes the
question moot, so the server fails the child ask rather than leaving it on the board for a
human to answer into the void.

## Considered options

- An open-ask slot on task state with an enforced one-open-ask invariant. Rejected: the
  invariant existed only because a single field holds a single question. Nothing in the
  domain forbids an agent from having two questions outstanding.
- Multiple concurrent asks per task. Rejected: independent questions belong in one form,
  dependent ones are inherently sequential, so concurrency buys nothing and costs the
  human an extra round trip.
- A positional `questions` array. Rejected in favour of a keyed map, so an agent reads
  `answers.base` rather than `answers[0]` and reordering the form is harmless. The keys buy
  legibility, not type safety: the outcome event's schema is fixed at definition time, so
  that the answer keys match the asked ones is checked at completion, not statically.

## Consequences

Humans become another kind of worker. The dashboard is a claimant of a task type, not a
bespoke question screen, and anything that can claim a task can answer a question.

A duplicate ask degrades instead of failing: two cards appear for a human to answer, worth
a warning but not a rejection. So asks need none of the in-process read-your-writes state
that claim and completion require to enforce their invariants against the lagging board
fold (ADR-0001).

Abandonment lives with that same lag. A parent's pending asks are found by querying the board,
so an ask whose dispatch has not yet folded when its parent completes is absent from the result
set and stays pending, a stale question left for a human after the work it belonged to is
done. The window is bounded on the far side: an ask cannot start once the parent's terminal
event is appended, because dispatching one requires a non-terminal parent. What is left is the
log's dispatch-to-fold distance under ADR-0001's single global log and in-memory bus, accepted
on the same terms as the duplicate ask above: a stale question degrades.

Ask lifecycle events already in the log fold to nothing under the new model, and reading
them is safe because the event registry is consulted on append only, so a stored event whose
type is no longer defined still deserialises. Historical tasks replay as succeeded or
failed without their intermediate ask transitions; no migration is required.
