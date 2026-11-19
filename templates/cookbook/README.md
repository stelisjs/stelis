# {{name}}

## Discord

The Discord plugin reads its bot token from `DISCORD_BOT_TOKEN`:

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create a new application.
2. On the **Bot** page, select **Reset Token** and copy the token. On the same page, turn on **Message Content Intent**.
3. On the **OAuth2** page, under **OAuth2 URL Generator**, select the `bot` scope and the **View Channels**, **Send Messages** and **Read Message History** permissions. Open the generated URL and add the bot to your server.
4. Start the app with the token:

   ```sh
   DISCORD_BOT_TOKEN=<your token> pnpm start
   ```

Then open the plugin settings in the chat and pick the channel and the bot that answers it.

## Tests

```sh
pnpm test
pnpm typecheck
```

`tests/scenarios/` tests the cookbook against an in-memory log, with no Postgres. Each file is one test: a plain object with the events already in the log (`given`), the commands the page dispatches in order (`when`), UI commands such as `TurnPage` and `SetStock` included, and what the page's store (`expectUiState`) or a server projection (`expectProjection`) holds afterwards. `pnpm test` runs each scenario through the store from `ui/cookbook/store.ts` in the test process, with happy-dom standing in for the `window` its handlers read; `pnpm test:e2e` runs the same files in Chromium, where the page renders. The page needs a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.

```sh
pnpm test                                              # every scenario, in the test process
pnpm test:e2e                                          # every scenario, in Chromium
pnpm record                                            # every scenario in Chromium, with screenshots
pnpm record tests/scenarios/changes-the-language.ts    # only this one
```

A recording is one screenshot after each `when` command, in `.stelis/recordings/<scenario file name>/`: `01-TurnPage.png`, `02-TurnPage.png` and on.

The commands the chat agent calls, `AddRecipe`, `EditRecipe`, `PictureIngredients` and the rest, are scenarios too, with the recipe they share in `tests/recipe.ts`.
