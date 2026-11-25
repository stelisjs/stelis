# Stelis Factory

```sh
pnpm install
pnpm stelis start
```

Open http://localhost:4246. `FACTORY_PORT`, `FACTORY_UI_PORT` and `FACTORY_DB` override the server port, the UI port and the event log, a file path or a Postgres URL.

## Tests

```sh
pnpm test        # scenarios and components in the test process
pnpm test:e2e    # the page in Chromium
pnpm typecheck
```

The page tests need a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
