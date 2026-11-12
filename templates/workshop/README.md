# Stelis Workshop

A workshop for one developer building another project with agents.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:4236. A clone of the workshop manages one project, and `project.config.ts` is where its settings live: edit it before the first start.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/` drives an issue through the flat test harness against a throwaway git repository that `tests/setup.ts` creates and substitutes into a mock of `project.config.ts`. A scripted step stands in for `claude`; the git work of cutting the branch and the worktree runs for real, and so do the setup, format, lint and test commands a test sets on the mocked config.
