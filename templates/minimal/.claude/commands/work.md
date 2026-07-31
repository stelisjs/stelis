---
description: Claim one pending orchid task and work it in a subagent
---

Run `orchid claim`.

Exit code 2 means nothing is pending. Say so in one line and stop — do not
investigate, do not touch the project. Work arrives later; the next round picks it up.

Otherwise the first line of the output is `claimed <task-id> <task-type>` and the rest
is the prompt for the work. Then:

1. Spawn a subagent whose instructions are that prompt, plus: do the work, report back
   what you did and the fields the outcome needs, but do not complete the task yourself.
2. If the subagent comes back with decisions only the human can make, run
   `orchid ask --task <task-id> --q <key>="<question>"` with every open question in the
   one call — it blocks until the human answers, and a timeout resumes with
   `orchid wait <ask-id>` rather than asking again. Hand the answers back to the
   subagent and let it finish.
3. Complete the task: `orchid success --task <task-id> --data '{…}'`, whose fields are
   the ones the prompt asked for (`appendNote` wants `'{"line": "…"}'`). Rejected data
   means fix the `--data` and run it again. Work that cannot be done:
   `orchid fail --task <task-id> --data '{"reason": "…"}'`.

One task per run.
