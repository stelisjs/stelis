# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
WORKSHOP_TARGET=~/code/my-app pnpm stelis start
```

Open http://localhost:4236. `WORKSHOP_TARGET` names the repository the workshop manages. It must be a git repository; its checked-out branch is the trunk tasks branch off, shown in the header. The workshop serves on 4234 and 4236 and keeps its event log in its own Postgres on 5433, so it runs beside the target's own `stelis start` on 1234, 1236 and 5432. `WORKSHOP_DATABASE_URL` points it at another Postgres.

## Previews

The preview step runs the target from the task's worktree through `scripts/preview.ts`. The script stops the preview that is still running, if any, empties the `preview` database on the workshop's Postgres, then runs `WORKSHOP_PREVIEW` in the worktree's root with `DATABASE_URL` pointing at that database. The command is `pnpm install && pnpm start` unless set. It is the same command you would use to start the target by hand, with whatever its config reads from the environment to keep it off the trunk's ports; cd into the app first if it lives in a subdirectory. The terminal in the Preview step shows what the target prints.

The workshop itself reads `WORKSHOP_PORT`, `WORKSHOP_UI_PORT` and `WORKSHOP_DATABASE_URL`, so a worktree of this repository previews with

```sh
WORKSHOP_PREVIEW='pnpm install && pnpm build && cd templates/workshop && WORKSHOP_PORT=4334 WORKSHOP_UI_PORT=4336 WORKSHOP_DATABASE_URL=$DATABASE_URL WORKSHOP_TARGET=. node ../../stelis/dist/cli/index.js start'
```

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives a task through the flat test harness against a throwaway git repository that `vitest.config.ts` creates. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real.
