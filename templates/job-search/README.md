# Stelis Job Search

```sh
pnpm install
pnpm stelis start
```

Open http://localhost:4256, or http://localhost:4258 for the Stelis chat. `JOB_SEARCH_TARGET` sets the git repository of your job search, created if missing; without it the repository is `stelis-job-search/job-search` in your user data directory. `JOB_SEARCH_PORT`, `JOB_SEARCH_UI_PORT`, `JOB_SEARCH_CHAT_UI_PORT` and `JOB_SEARCH_DB` override the server port, the two UI ports and the event log, a file path or a Postgres URL.

## Tests

```sh
pnpm test        # scenarios and components in the test process
pnpm test:e2e    # the pages in Chromium
pnpm typecheck
```

The page tests need a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
