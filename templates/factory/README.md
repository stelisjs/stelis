# Stelis Factory

```sh
pnpm install
pnpm stelis start
```

Open http://localhost:4246, or http://localhost:4248 for the Stelis chat alone. `FACTORY_PORT`, `FACTORY_UI_PORT`, `FACTORY_CHAT_UI_PORT` and `FACTORY_DB` override the server port, the two UI ports and the event log, a file path or a Postgres URL.

## Tests

```sh
pnpm test        # scenarios and components in the test process
pnpm test:e2e    # the pages in Chromium
pnpm typecheck
```

The page tests need a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
