# {{name}}

A code review desk. `scripts/review-git.ts` loads a commit, a range or a pull request from a git repo into a review; the reviewer UI on port 1236 shows the diff, lets you select chunks and ask about them. Two Claude bots answer: the agent explains selected lines and proposes refactors, and the debugger writes a step-through guide of the change with breakpoints and the values held at each one. Both record their answers through the MCP tools in `config.ts`.
