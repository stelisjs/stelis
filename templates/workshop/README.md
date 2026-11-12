# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:4236. A clone of the workshop manages one project, and `project.config.ts` is where its settings live: edit it before the first start. The workshop listens on port 4234, serves its UI on 4236 and keeps its events in the `workshop` database; `WORKSHOP_PORT`, `WORKSHOP_UI_PORT` and `WORKSHOP_DB` override those.

## Workflows

`workflows` in `project.config.ts` lists the workflows the issue form offers, and the first one is the form's default. A workflow has a `name` and a list of `stages`:

```ts
{
  name: "Plan, approve, implement, review",
  stages: [
    { kind: "setup", command: "pnpm install && pnpm build" },
    { kind: "plan", model: "fable", prompt: "planPrompt" },
    { kind: "approval" },
    { kind: "implement", model: "opus", prompt: "implementPlanPrompt" },
    { kind: "review", model: "fable", prompt: "reviewPlanPrompt" },
    { kind: "format", command: "pnpm format" },
    { kind: "lint", command: "pnpm lint" },
    { kind: "test", command: "pnpm test" },
    { kind: "preview", command: "pnpm install && pnpm start" },
    { kind: "commit", prompt: "commitPrompt" },
    { kind: "merge", command: "git merge --no-edit {{branch}}", prompt: "rebasePrompt" },
  ],
}
```

`setup`, `format`, `lint` and `test` run their `command` in the issue's worktree. A workflow can leave any of them out, and the workshop then skips that step. The stages have to be listed in the order the workshop runs them: `setup`, the agent stages and approvals, then `format`, `lint`, `test`, `preview`, `commit`, `merge`.

`preview` is the command the Preview page starts in the worktree, any time after the issue starts, and stops again. Any command works: a shell line, a bash script or a node script. `scripts/preview.ts` is one such script: it stops the preview that is already running, empties its preview database, and runs its start command with `WORKSHOP_DB`, `WORKSHOP_PORT` and `WORKSHOP_UI_PORT` set, so the previewed workshop runs beside this one on its own database and ports. The database, the ports and the start command are constants at the top of the script. An issue whose workflow has no `preview` stage has no Preview page.

`plan`, `implement` and `review` each start Claude in a new session with the stage's `prompt`, which names a file in `prompts/`: `"planPrompt"` is `prompts/planPrompt.md`. `commit` names its prompt the same way: the workshop stages the worktree's changes and has Claude commit them with that prompt, in a session you pick. A workflow without a `commit` stage skips the commit step and leaves committing to you. The prompt the workshop sends to Claude for a failed check lives in `prompts/` too, as `failurePrompt.md`.

`merge` runs its `command` in the project's checkout of the main branch, with `{{branch}}` filled with the issue's branch. When the command fails, the workshop starts Claude in a new session in the worktree with the stage's `prompt`, which asks it to rebase the branch. That session takes the place of the agent stages, so format, lint and tests are due again before you merge once more. An issue whose workflow has no `merge` stage has no Merge page.

A prompt fills `{{name}}` placeholders when the workshop sends it. A stage's prompt can use `{{issue}}`, the issue's text, and `{{plan}}`, the last message of the plan stage. A commit stage's prompt gets `{{issue}}` and `{{mainBranch}}`, a merge stage's prompt gets `{{issue}}`, `{{mainBranch}}` and the merge command's `{{output}}`, and `failurePrompt.md` gets `{{step}}`, `{{log}}` and `{{output}}`. A placeholder the workshop does not set fails the step and names it, and starting an issue fails when a stage names a prompt file that does not exist.

A stage can set `model`, `effort` and `permissionMode`, which override the ones chosen in the form. `approval` shows the last message of the stage before it, sends your feedback to that stage's session, and holds the workflow until you approve. Agent stages follow each other without a click.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives an issue through the flat test harness against a throwaway git repository that `tests/setup.ts` creates and substitutes into a mock of `project.config.ts`. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real, and so do the setup, format, lint and test commands a test sets on the mocked config.
