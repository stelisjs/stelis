<!-- system-recap:start -->

<details>
<summary>System recap — <b>adds a primitive</b> (high risk)</summary>

**Mode:** recap · **Base:** `claude/cli-ask-wait-success-fail-litu37` @ `804ad1c` · **Head:** `9a40d83`

**Classification:** adds — a new prompt-generation primitive, exported from the public
barrel for three consumers. The agent-facing CLI surface and `ApiError` are extended;
the server, task service, event log and task board are untouched and only composed.

> No `docs/contributing/architecture/primitives.yaml` exists in this repository, so the
> primitives below are derived from `CONTEXT.md` and `plan.md` §7–§8 and nothing could be
> registered. There is also no PR yet — this block belongs in the PR description once one
> is opened.

### Primitives touched

| Primitive          | Group     | Impact                                                                                    |
| ------------------ | --------- | ----------------------------------------------------------------------------------------- |
| `cli-prompt`       | surfaces  | **adds** — `taskPrompt(task)`, the one prompt `claim`, `claude` and a future dashboard show |
| `cli-agent-surface`| surfaces  | extends — four new commands: `ask`, `wait`, `success`, `fail`, plus `claude`                |
| `cli-shared`       | surfaces  | extends — `ApiError.details` carries the server's zod issues; `isStringRecord` moves here   |
| `cli-claim`        | surfaces  | extends — `claimTask()` split out of `claim` so `claude` selects identically                |
| `http-api`         | surfaces  | composes — `/ask`, `/wait`, `/success`, `/fail` called as they already exist                |
| `task-service`     | tasks     | composes — no change; dispatch, wait and completion semantics used as-is                    |
| `event-log`        | core      | composes — reached only through the API                                                     |

### System map

```mermaid
flowchart LR
	session["agent session"]:::untouched
	cliAgent["cli-agent-surface<br/>ask · wait · success · fail · claude"]:::extended
	cliPrompt["cli-prompt"]:::added
	cliClaim["cli-claim"]:::extended
	cliShared["cli-shared"]:::extended
	httpApi["http-api"]:::touched
	taskService["task-service"]:::untouched
	eventLog["event-log"]:::untouched
	human["human · orchid answer / dashboard"]:::untouched

	session --> cliAgent
	cliAgent --> cliShared --> httpApi --> taskService --> eventLog
	cliClaim --> cliPrompt
	cliAgent --> cliPrompt
	human --> httpApi

	classDef touched fill:#1a7f37,color:#fff
	classDef extended fill:#9a6700,color:#fff
	classDef added fill:#cf222e,color:#fff
	classDef untouched fill:#57606a,color:#fff
```

### Change flow

```mermaid
sequenceDiagram
	participant A as agent session
	participant C as orchid CLI
	participant S as server
	participant H as human

	A->>C: orchid ask --task t-91 --q keep=… --q style=…
	C->>S: POST /api/tasks/t-91/ask
	S-->>C: 202 { askId: t-104 }
	C-->>A: asked t-104 (echoed before blocking)
	loop until answered
		C->>S: GET /api/tasks/t-104/wait
		S-->>C: 204 — re-enter
	end
	H->>S: orchid answer t-104 --keep … --style …
	S-->>C: 200 { status: succeeded, answers }
	C-->>A: keep: … / style: …
	Note over A,C: call killed mid-poll → orchid wait t-104<br/>resumes the same ask, never a second one
```

### Before / after

```diff
  orchid start | tasks | claim | answer            # before
+ orchid ask --task <id> --q <key>="question" …    # one ask task, N questions
+ orchid wait <ask-id>                             # resume the poll, no re-ask
+ orchid success --task <id> [--data '{…}']        # 400 → zod issues, non-zero
+ orchid fail    --task <id> [--data '{…}']
+ orchid claude  [task-id] [--type t] [--<field> v]# claim + spawn the session
```

| Surface                | Before                            | After                                                    |
| ---------------------- | --------------------------------- | -------------------------------------------------------- |
| `claim` output         | `input.prompt` + `input.context`  | + remaining input as JSON + reporting instructions        |
| `ApiError`             | `status`, `code`, `message`       | + `details` (the server already sent it; nobody read it)  |
| public barrel          | —                                 | + `taskPrompt`, `TaskSnapshot`                            |

### Invariants

- **The agent-facing CLI stays narrow** (ADR-0003, plan.md §13): no generic emit, no
  generic dispatch. Preserved — `ask` is the one fixed dispatch, and it goes through the
  server, which stamps the parent's correlation. Nothing here can fake an outcome event.
- **An ask is a task** (ADR-0005). Preserved — `wait` polls the ask's *task* outcome, so
  it works on any task id; an abandoned ask surfaces as that task failing.
- **No double dispatch on resume.** `ask` echoes the ask id before it blocks, and the
  generated prompt instructs `wait` rather than a second `ask`; a test kills the poll and
  asserts exactly one dispatched ask task in the log.
- **A claimed task is never silently lost.** `claude` failing to start a session prints
  the prompt and says the task is still claimed; an interrupt is left to the session
  rather than taking the wrapper down under it.

### Plan vs actual

No plan-mode block existed. Against the issue's deliverables, one deliberate deviation:

- **Shipped as specified:** prompt generation and its three consumers, `ask`/`wait`/
  `success`/`fail`, `claude` with git-inferred selection, all five acceptance criteria as
  integration tests against the built binary.
- **Drift — grace for a lagging fold.** The board folds a dispatch asynchronously, so a
  wait entered straight after `ask` can 404. Not in the issue; `ask` now tolerates
  `unknown_task` briefly, and `wait` does not (its id predates the server's replay).
- **Drift — failed-outcome wording.** The issue frames a failed wait as an abandoned ask.
  An ask's abandonment data is indistinguishable from an ordinary failed task's, so the
  message is generic and carries the server's reason verbatim.
- **Not addressed:** a dropped keep-alive socket mid-poll ends the wait with "cannot reach
  the server", indistinguishable from a genuinely dead one. The printed message names the
  `orchid wait` resume.
- **Out of scope, as stated:** `--code-checkpoint` (issues 16–17), dashboard rendering
  (issue 21).

</details>

<!-- system-recap:end -->
