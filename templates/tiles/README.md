# {{name}}

Pločica, a handmade ceramic tile workshop: a public showroom for clients and a studio for the owners, both in Croatian.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

| Page     | Address               |
| -------- | --------------------- |
| Showroom | http://localhost:2222 |
| Studio   | http://localhost:2221 |

## Google Calendar

The studio's calendar can show an owner's Google Calendar. It needs an OAuth client:

1. In the Google Cloud console, enable the Google Calendar API for a project.
2. Under Google Auth Platform, set up the consent screen as External and add each owner's Google address as a test user.
3. Create an OAuth client of type Web application with `http://localhost:2221/` as an authorised redirect URI.
4. Generate a key once with `openssl rand -base64 32` and keep it: a different key disconnects every calendar.
5. Start the server with them:

```sh
GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… GOOGLE_TOKEN_KEY=… pnpm stelis start
```

## OpenRouter

The room visualiser needs an OpenRouter API key. Create one at openrouter.ai/keys and start the server with it:

```sh
OPENROUTER_API_KEY=… pnpm stelis start
```

## Tests

```sh
pnpm test        # scenarios in the test process
pnpm test:e2e    # scenarios in Chromium
pnpm record      # scenarios in Chromium, with a screenshot after each command
pnpm typecheck
```

The page tests need a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
