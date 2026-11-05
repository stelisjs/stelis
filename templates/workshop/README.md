# Stelis Workshop

A workshop for one developer building another project with agents. The home screen is the target's commit graph with one rail per task. A task is a prompt; **Implement** cuts a branch and a worktree for it and runs `claude` there with the prompt, in a terminal you watch and type into from the task view.

```sh
pnpm install
docker compose up -d
WORKSHOP_TARGET=~/code/my-app pnpm stelis start
```

Open http://localhost:4236. `WORKSHOP_TARGET` names the repository the workshop manages. It must be a git repository; its checked-out branch is the trunk tasks branch off, shown in the header. The workshop serves on 4234 and 4236 and keeps its event log in its own Postgres on 5433, so it runs beside the target's own `stelis start` on 1234, 1236 and 5432. `WORKSHOP_DATABASE_URL` points it at another Postgres.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives a task through the flat test harness against a throwaway git repository that `vitest.config.ts` creates. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real.
