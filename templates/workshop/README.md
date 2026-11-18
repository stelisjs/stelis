# Stelis Workshop

A workshop for one developer building another project with agents.

Edit `project.config.ts` before the first start: it names the project the workshop manages and holds its workflows.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:4236. `WORKSHOP_PORT`, `WORKSHOP_UI_PORT` and `WORKSHOP_DB` override the server port, the UI port and the database.

## Tests

```sh
pnpm test        # scenarios in the test process
pnpm test:e2e    # scenarios in Chromium
pnpm record      # scenarios in Chromium, with a screenshot after each command
pnpm typecheck
```

The page tests need a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
