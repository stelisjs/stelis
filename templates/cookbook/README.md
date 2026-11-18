# {{name}}

A cookbook with a recipe assistant, built on Stelis. The assistant needs an authenticated Claude CLI.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

Open http://localhost:1236.

## Tests

```sh
pnpm test        # scenarios in the test process
pnpm test:e2e    # scenarios in Chromium
pnpm record      # scenarios in Chromium, with a screenshot after each command
pnpm typecheck
```

The page tests need a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
