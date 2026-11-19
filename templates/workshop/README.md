# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:4236. A clone of the workshop manages one project, and `project.config.ts` is where its settings live: edit it before the first start. The workshop listens on port 4234, serves its UI on 4236 and keeps its events in the `workshop` database; `WORKSHOP_PORT`, `WORKSHOP_UI_PORT` and `WORKSHOP_DB` override those.

## Bots

The chat bar at the bottom of the UI talks to one bot, **Stelis**, which creates, writes, reads and deletes issues for you. It runs Claude Fable, and its model and effort can be changed in the chat's settings.

An issue's text stays editable, in the issue page or through the bot, until the issue is merged. The issue page edits only the text; the title shows in the sidebar and the issue's header, and the bot can change it. Starting an issue names its branch and worktree after its number and title, and they keep that name when the issue is retitled later. An issue that has no title when it starts gets the branch `issue-<num>`. An edit reaches the next session that reads the issue, not one already running.

## Titles

The workshop titles an issue in a Claude session of the `title` session type: when the issue starts, and again once its text has gone ten seconds without an edit. Its prompt holds the issue's text. The session writes the title with `WriteIssueTitle`, which cannot change the issue's text but works on a merged issue too, and is closed when its turn ends. It uses `prompts/titlePrompt.md` and runs Claude Haiku at medium effort; both can be changed under Settings, Session types.

## Workflows

`workflows` in `project.config.ts` lists the workflows the issue form offers, and the first one is the form's default. A workflow has a `name` and a list of `stages`:

```ts
{
  name: "Plan, approve, implement, review",
  stages: [
    { kind: "setup", command: "pnpm install && pnpm build" },
    { kind: "plan", model: "fable", sessionType: "plan" },
    { kind: "approval", type: "plan" },
    { kind: "implement", model: "opus", sessionType: "implementPlan" },
    { kind: "review", model: "fable", sessionType: "reviewPlan" },
    { kind: "format", command: "pnpm format" },
    {
      kind: "lint",
      command: "pnpm lint",
      onFail: { kind: "implement", session: "last", failure: true },
    },
    {
      kind: "test",
      command: "pnpm test",
      onFail: { kind: "implement", session: "last", failure: true },
    },
    { kind: "commit", sessionType: "commit" },
    { kind: "screenshots", model: "sonnet", sessionType: "screenshots" },
    { kind: "approval", type: "review", preview: "pnpm install && pnpm start" },
    {
      kind: "merge",
      command: "node scripts/merge.ts {{branch}} {{worktree}}",
      onFail: { kind: "commit" },
    },
  ],
}
```

`setup`, `format`, `lint` and `test` run their `command` in the issue's worktree. A workflow can leave any of them out, and the issue then goes on without that step. The stages have to be listed in the order the workshop runs them: `setup`, the agent stages, then `format`, `lint`, `test`, `commit`, `merge`. `screenshots` can stand anywhere after the agent stages and before `merge`. An `approval` can stand after any stage but another approval.

A `"review"` approval can set a `preview` command. Its page starts the command in the worktree and stops it whenever you like, and neither moves the workflow on. Any command works: a shell line, a bash script or a node script. `scripts/preview.ts` is one such script: it stops the preview that is already running, empties its preview database, and runs its start command with `WORKSHOP_DB`, `WORKSHOP_PORT` and `WORKSHOP_UI_PORT` set, so the previewed workshop runs beside this one on its own database and ports. The database, the ports and the start command are constants at the top of the script. Other approval types take no `preview`.

`plan`, `implement` and `review` each run Claude in the stage's session, started the first time the stage runs with the stage's `sessionType`, which names one of the session types in `sessions/sessionTypes.ts`. `commit` names its session type the same way: the workshop stages the worktree's changes and has Claude commit them and rebase the branch onto the main branch in one turn, resolving any conflicts. It runs in the session the last commit ran in, or in a new one the first time. The step fails when the turn ends with uncommitted changes, a rebase still in progress or a branch that does not contain the main branch, and is skipped when there is nothing to commit and the branch already contains the main branch. A workflow without a `commit` stage skips the commit step and leaves committing to you. A stage is done when Claude ends its turn. A stage followed by a `"plan"` approval, or by an agent stage that a `"sketch"` approval follows, is done only once Claude saves a plan, and one followed by a `"markdown"` approval only once Claude saves a document, so a turn that ends with a question leaves you in its session rather than on the approval. Claude keeps running in the session's terminal, so you can go on working with it there. Resuming the session, by hand or from a later stage, restarts Claude with `--resume`. Merging or deleting the issue closes its sessions. Each time Claude ends its turn, the workshop records a `git diff --stat` of what changed in the worktree since that Claude run started, so changes made before it are left out; the session's page shows it beside the CLI command, and the stage page shows the summary line of it. The stage page says whether the stage is in progress or how it ended and in which session, with a button that opens that session.

`screenshots` records what the change looks like in the UI, so that a `"review"` approval after it can show it. The workshop empties the directories listed under `recordings` in `project.config.ts`, each relative to the worktree, and has Claude take one turn in a session of the stage's `sessionType`: the session the last recording ran in, or a new one the first time. `prompts/screenshotsPrompt.md` asks Claude to read the issue and what the worktree changes, pick the scenarios that show the change and run `pnpm record` on them, which saves a screenshot of the page after each of a scenario's commands. The stage is done when Claude ends its turn, with or without screenshots. It can set `model`, `effort` and `permissionMode` like an agent stage, and the ones in `project.config.ts` run Claude Sonnet.

`merge` runs its `command` in the project's checkout of the main branch, with `{{branch}}` filled with the issue's branch and `{{worktree}}` with its worktree. Its page starts it with a Rebase and merge button. `scripts/merge.ts` rebases the branch onto the main branch in the worktree and, when that goes through without conflicts, fast-forwards the main branch to it. On a conflict it aborts the rebase and fails, and with `onFail` as above the commit stage runs again, so the commit session rebases the branch and resolves the conflicts. The stages after the commit are then due again: the review approval before you merge once more, or the merge itself when the approval comes before the commit. An issue whose workflow has no `merge` stage has no Merge page.

A session type starts its sessions with a prompt from `prompts/`, read when the server starts: `plan` with `prompts/planPrompt.md`. The `session` type has no prompt, so you write the first one yourself. Every session of an issue, from a stage, the session menu or a commit, is a `RunIssueSession`: its `stage` ends that stage at its turn end and resumes the stage's session when the stage already has one, and `session` resumes the last session or a chosen one, or with `"new"` starts a new one. It and `UpdateIssueTitle` start Claude by sending `stelis.RunAgentSession`, and `RunProjectCommand`, `MergeIssue` and `PreviewIssue` run their command lines by sending `stelis.ExecuteCliCommand`. The stelis chat's Runs screen lists the runs of both in one list, the latest started first. Each row shows the command's name, or a session's title once Claude has given it one, and how long ago it started, then a session's type, model and effort, such as `implement · opus · medium`, or a command's line, such as `pnpm lint`. Clicking one opens its terminal. Under Settings, Session types opens a type's prompt, model, effort and permission mode. A saved change survives a restart and applies to the sessions started after it. A stage's `model`, `effort` and `permissionMode`, and the issue's own choice, win over the type's.

A prompt fills `{{name}}` placeholders when the workshop sends it. Every prompt gets `{{issueNum}}`, the issue's number, and `{{issue}}`, its text as it is when the prompt is sent. Once a plan is saved, a prompt also gets `{{plan}}`, the last one saved. The prompt of a commit or a screenshots session also gets `{{mainBranch}}`. `prompts/failurePrompt.md`, which an `onFail` sends, also gets `{{mainBranch}}`, `{{step}}`, the kind of the stage that failed, `{{output}}`, the end of its output, and `{{log}}`, the file that holds all of it. A placeholder the workshop does not set fails the step and names it, and starting an issue fails when a stage names a session type that does not exist.

A stage can set `model`, `effort` and `permissionMode`, which override the ones chosen in the form.

An `approval` holds the workflow until you approve it on its page, and its `type` decides what that page shows. `"default"` shows the last message of the stage before it as rendered markdown, with syntax-highlighted code blocks. `"plan"` shows the plan a session saved last instead, waits until there is one, and sends your feedback to the session of the stage before it, so you can revise the plan before approving it. `"sketch"` shows the slides a session drew in tabs beside the plan, sends your feedback to the session of the stage before it the same way, and can be approved once there is a plan and at least one slide. `"markdown"` shows the document a session saved last, with its sketches drawn in place, sends your feedback the same way, and can be approved once there is a document. `"review"` shows its page in tabs. Screenshots lists the scenarios that have screenshots in the worktree's `recordings` directories, each with its commands in the order they ran, and shows the screenshot taken after the command you click. Files shows the worktree, the lines it adds and removes since it branched from the main branch, and the commit, with a link that opens the worktree in VS Code. Preview is there when the approval sets a `preview`. The page opens on Screenshots, or on Files when the worktree holds none. Approving a stage again is due once the stage before it runs again.

Starting an issue creates its worktree and starts the first stage. A workflow that sets `worktree: false` creates none: its sessions run in the project's checkout of the main branch, and it can hold only agent stages and approvals. Each stage after it starts on its own once the stage before it succeeds, except `approval`, which waits for you. A stage you run again by hand goes on to the stage after it the same way. Once you take a turn in one of the issue's sessions, by typing into its terminal or sending it a prompt from the page, the issue stops when the stage in progress ends, and goes on only after you run or approve a stage. `onSuccess` names the stage that runs after a success in place of the next one in the list, and `onFail` names the stage that runs after a failure; without `onFail`, the issue waits on the failure. Both take a `kind`, which picks the closest stage of that kind before this one, or else the first one after it. When `onFail` names an agent stage and passes the `failure`, the workshop sends `prompts/failurePrompt.md` to a session: `session: "last"`, the default, resumes the latest session that worked on the issue, and `session: "new"` starts a new one of its `sessionType` with that stage's `model`, `effort` and `permissionMode`. Without the `failure`, it runs the stage again.

Every session a `RunIssueSession` starts can call two of the workshop's MCP tools for the issue number it is given. `GetIssue` returns the issue's text as `issue`, the plan a session saved last as `plan` when there is one, and `updates`, what has happened to the issue so far, oldest first: each has a `time` and a `status`, one of `issue created`, `issue updated`, `issue started`, `plan created` and `plan updated`. A status that repeats the one before it replaces it, so edits or plan revisions in a row show as one row at the time of the last. `UpsertPlan` saves the whole plan and replaces the one before it. The page of the stage that writes the plan lists every saved version, oldest first, with the time it was saved and the lines it added and removed; opening one shows how it differs from the version before it. `prompts/planPrompt.md` asks Claude to call it with the first plan and again after every revision.

The `sketch` session type, which runs Claude Opus unless a stage or the issue picks another model, draws the plan as a slideshow before you approve it. `prompts/sketchPrompt.md` asks Claude to build it with four more tools. `AddSlide` adds a slide with a `title`, a short explanation of the part of the plan it draws as `plan`, and its `elements`, at the end or at the place `slide` names, counting from 1. `UpdateSlide` replaces any of a slide's title, explanation and elements, `DeleteSlide` removes one and moves the ones after it up, and `GetSlides` reads them all. The elements are [Excalidraw](https://github.com/excalidraw/excalidraw) element skeletons: `rectangle`, `ellipse` and `diamond` with an optional `label`, `text`, and `arrow` and `line`, whose `start` and `end` bind to the `id` of a shape on the same slide. A slide whose arrow binds to no shape, or with two elements of one id, is refused. The approval page fills its Sketch tab with one slide at a time: its explanation in a narrow column on the left, and the slide drawn with Excalidraw in view mode and zoomed to fit on the right, redrawn as the session changes it. The buttons below it step to the previous and next slide, and Full screen beside the slide's title shows it on the whole screen, where the arrow keys and Page Up and Page Down step through the slides too.

An agent stage has one session, named after the stage, a session the commit stage starts is Commit, and one the screenshots stage starts is Screenshots. A session started with `session: "new"` for a stage that already has one is numbered, such as Implement (2), and an `onFail` that starts one can give it a `name` of its own. Once Claude titles the conversation, the session goes by that title instead, or by the one you set with `/rename` in its terminal. Stelis reads the title from Claude's transcript 10 seconds after Claude starts, then at growing intervals (10, 20, 30, 50 seconds and so on), at every turn end, and when Claude exits. A session's terminal shows only under Agents. The page of an agent stage, the commit stage or the screenshots stage shows whether its session is in progress, or when it completed, failed or was skipped with the summary line of the changes its last turn made, and opens the session. A stage is retryable unless its config sets `retryable: false`, as the `implement` stages in `project.config.ts` do; once a stage has run, only a retryable one offers Run again, and `RunStage` refuses to run any other again. Run again resumes the stage's session with the stage's prompt, or for the commit and screenshots stages the session the stage last ran in, and its menu runs the stage in a new session instead. The page of an agent stage, and its row under Steps, mark the stage stale when another session's turn changed the code after the stage's session last ended its turn; commit turns do not count, since their rebase brings in the main branch. The new session menu under Agents lists the agent stages that have no session yet, and Empty session, which starts Claude without a prompt, so you write the first one yourself.

The `Markdown` workflow in `project.config.ts` sets `worktree: false` and has two stages: `document`, a session of the `markdown` session type, and `read`, a `"markdown"` approval. It changes no code and has nothing to merge, so approving the document ends the issue. `prompts/markdownPrompt.md` asks Claude to write the document and save it with `UpsertMarkdown`, which takes the whole `markdown` and replaces the one before it. A fenced code block with the language `excalidraw` and a sketch's name as its only line draws that sketch in its place, and `sketches` maps names to Excalidraw element skeletons, the same ones a slide takes. A name passed in `sketches` replaces the sketch saved under it, the ones left out keep what was saved before, and the ones the markdown no longer draws are dropped. A document that draws a name with no sketch is refused. The approval page draws each sketch in view mode inside the document, zoomed to fit; scrolling over it scrolls the document, and clicking it or its Full screen button shows it on the whole screen, where it can be panned and zoomed. The page of the `document` stage lists every saved version with the lines it added and removed, as the plan's does.

## Tests

```sh
pnpm test
pnpm typecheck
```

The tests run against a throwaway git repository that `tests/project.ts` creates and each setup file substitutes into a mock of `project.config.ts`.

`tests/scenarios/` holds the tests: one file per test, each default-exporting a plain object that `tests/scenarios.setup.ts` turns into a test. Under `pnpm test`, `tests/store.setup.ts` runs the store from `ui/workshop/store.ts` in the test process against an in-memory log and the same mocked config, with happy-dom standing in for the browser's `location`. Under `pnpm test:e2e`, `tests/e2e/setup.ts` serves `ui/workshop` against the app and opens it in Chromium, and the same commands go through the page's store as a click would send them.

```ts
export default {
  description: "deletes the open issue from the sidebar and says so",
  given: [IssueCreated.create({ issueNum: 1 }), IssueCreated.create({ issueNum: 2 })],
  when: [SelectIssue.create({ issueNum: 2 }), DiscardIssue.create({ issueNum: 2, runIds: [] })],
  expectUiState: {
    selected: undefined,
    notices: [{ type: "info", message: "Issue #2 was deleted." }],
  },
} satisfies Scenario<State>;
```

`given` holds the events in the log before the scenario starts, `when` the commands the store dispatches in order, `rejected` the reason the last one is rejected with, and `expectProjection` or `expectUiState` what they leave behind, matching only what they name. A scenario that needs a started issue puts `WorktreeCreated` in `given` with a worktree path of its own; `SetupWorktree` in `when` cuts a real branch and worktree.

```sh
pnpm test                                         # every scenario, in the test process
pnpm test:e2e                                     # every scenario, in Chromium
pnpm record                                       # every scenario in Chromium, with a screenshot after each command
pnpm record tests/scenarios/creates-an-issue.ts   # only this one
```

`pnpm record` writes the screenshots to `.stelis/recordings/<scenario file name>/`, as `01-SelectIssue.png`, `02-DiscardIssue.png` and on. The page tests need a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
