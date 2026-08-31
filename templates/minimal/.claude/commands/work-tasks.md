---
description: Claim pending stelis work, carry it out, and report the outcome
---

Check for pending stelis work: run `stelis claim`. It auto-filters to this repository's
owner/repo/branch from git context.

If it exits non-zero there is no work right now, so do nothing this round. A task may
appear later.

Otherwise note the task id and the generated prompt from its output, and spawn a subagent to
carry out that prompt in this repository.

If the subagent hits questions only a human can answer, run

```
stelis ask --task <id> --q <key>="<question>"
```

with every outstanding question in the one call. It prints an ask id and blocks until a human
answers; if the call times out, resume with `stelis wait <ask-id>`. Pass the answers back to
the subagent and let it continue.

When the work is done and verified, run `stelis success --task <id> --data '{...}'`. Fix and
retry if schema validation rejects the data. If it cannot be completed, run
`stelis fail --task <id> --data '{"reason": "..."}'`.

Handle one task per iteration.
