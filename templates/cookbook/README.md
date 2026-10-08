# {{name}}

A cookbook with the personalmagazine book design: a cover, contents, facing recipe
pages, and a pantry drawer. Guesteau researches recipes and manages the cookbook through commands.
On the first start with an empty event store, `seedData.ts` supplies the event that creates Guesteau as a dynamic bot.
Use **Settings** in its conversation to change its name, avatar, model, effort, tools, or prompts.
Restarts restore the saved settings without creating another bot. There is no editor desk.

## Run

Requires Node >= 24, pnpm, Postgres, and an installed, authenticated `claude` CLI
for the assistant. Reading the book and changing language do not require the CLI.

```sh
pnpm install
docker compose up -d
pnpm start
```

- Cookbook: http://localhost:1236
- Stelis dashboard: http://localhost:1235
- API and MCP: http://localhost:1234

Use `DATABASE_URL` for an existing database. Use a separate database for each
project. Guesteau's initial name, avatar, prompt, web access and model live in `seedData.ts`.
Use **Settings** to change its saved settings after the first start.

## Use the book

The config includes the Discord plugin through `plugins: [discord]`. To use its
`discord.SendMessage` and `discord.FetchMessages` commands, set `DISCORD_BOT_TOKEN`
before starting the server, and enable Message Content Intent in Discord's developer
portal. The plugin automatically records incoming DMs and server messages as
`discord.MessageReceived`. A token saved in **Settings > Plugins > discord** goes to
`secretManager["discord.token"]`, which `secrets.ts` keeps in `.stelis/secrets.json`; the
event log holds only `{ secretRef: "discord.token", version }`. The cookbook starts
without a token, with the listener disabled. Receiving an event does not automatically
open a Guesteau chat; configure a bot trigger or handler to react to it. In a bot's
**Triggers** panel, **Add from
template…** offers the plugin's channel message trigger; fill in the channel ID and the
bot receives each human message posted there. Its companion template posts the bot's
replies back to a channel. To let a cookbook bot call
these commands, import them from `stelisjs/plugins/discord/commands` and add them to
the host's `mcp.tools`, its template's `mcpTools`, and allowed tool choices.

Open Guesteau to paste a recipe or share a recipe URL. It can add recipes,
translate them, and edit existing ones. Name the recipe in your message when asking
for an edit or a pantry check. Chat is independent of the open cookbook page.
The assistant researches, translates and prepares the recipe in its own chat session.
It can search the web and read source pages for timings, techniques, ingredient details
and images. It verifies additions and cites their sources. It reads `ReadCookbook`, then
calls `AddRecipe` with the complete recipe data, or `EditRecipe` with the recipe ID,
expected revision and updated recipe. These commands validate and save data through
handlers and return results directly. They launch no worker sessions. An edit based on an old revision fails;
the assistant must read the latest recipe and reapply your changes.

If essential information is missing, the assistant asks you directly in chat and continues
from your answer on the next turn. It reports success only after the save completes.
After a pending or interrupted command, it reads the saved cookbook before retrying a
change. `WorkflowStatus` reads recorded outcomes of older workflow operations. An unfinished
workflow may have been interrupted by a restart.

The ingredient index is derived from saved recipes and pantry stock, so additions
and edits appear immediately. When asked to compare a recipe with pantry stock,
the assistant calls `ScanRecipe`. This command reads the latest saved recipe and
pantry together; it does not change either or record an ingredient index.

Tell the same assistant what you have, where you keep it, and how much is left.
It can check any saved recipe against the pantry, report missing ingredients, and
suggest recipes or substitutions. It updates only the items you mention. An item
being present does not guarantee you have enough for a recipe.

The ingredient index lists saved recipe ingredients and pantry stock. Each entry
has a checkbox for whether you currently have it; checking or unchecking it patches
that ingredient's pantry stock and is saved immediately. Click a recipe there to
open its pages. The pantry badge on an open recipe shows its available ingredient
count and opens its "For this recipe" tab, where each ingredient has the same
have/don't-have checkbox, patching the same pantry stock as the ingredient index.
Recipe and pantry changes appear as their events arrive.

Each ingredient entry shows its picture when one is saved, falling back to a
letter otherwise. Ask the assistant to find pictures. It searches the web itself for
one stock photo per ingredient that has none, favoring a clean, well-lit picture of the
ingredient alone. It checks direct image URLs and skips unsuitable results, then calls
`PictureIngredients` with ingredient IDs, image URLs and source page URLs. The command
saves only known ingredients that still have no picture and returns the saved IDs and sources.

The conversation is restored from the event log, including replies and failed sessions.
The shared chat discovers saved bots and restores each bot's latest API conversation
from events. Recipe shortcuts prepare a draft in the selected bot's composer.
`config.mcp.tools` extends the main MCP server with the cookbook commands.
Each bot's `mcpTools` selects its allowed tools. The agent discovers their names and schemas
through MCP and calls them directly. `.mcp.json` passes the session's chat and run IDs as
headers, keeping command inputs free of routing fields.

Guesteau's first turn starts a Claude conversation with earlier chat messages from the
last five minutes plus all pending requests in its prompt, selected by
`session.getMessages({ withinMs: 5 * 60_000 })` in each bot's `state`; pending requests are
included regardless of age and messages queued for later sessions are excluded.
Follow-ups less than `reopenSession.withinMs` milliseconds after the preceding chat
message resume that conversation with `reopenSession.command`, sending only the messages
returned by `getPendingMessages().toString()`.
The configured window is five minutes. Later messages use `newSession` and become the
resume target for subsequent follow-ups. Stelis lists only sessions that succeeded, so a
launch that failed before Claude saved anything is skipped and the next message starts
afresh. Bots receive all pending user messages and instructions to use the built-in
`stelis_chat_history` MCP tool for older context. Its description explains how to read
pages of 10, newest first, starting before the earliest inline message ID when available.
With no recent messages in the prompt, the tool can be called with no arguments.
The connection supplies the chat ID, and the tool returns a `nextCursor` for further pages.
Guesteau reads the saved cookbook when recovering interrupted changes.
Every session is interactive, so its dashboard terminal takes keystrokes; the Stop hook in
`.claude/bot-hooks.json` runs `stelis end-session` when a turn ends, which closes the session
and shows the chat idle. If the session has not replied in the chat within a few seconds,
a "Session finished" completion bubble follows.

Arrow keys turn pages. The URL hash saves your place. On a phone the two pages stack.

## Languages and saved state

English is the default. The English / Hrvatski buttons send `ChangeLanguage`, whose
handler emits `LanguageChanged`. Replaying the event log restores the language.
The preference belongs to this cookbook and is shared by browsers using its database.
It is not stored in localStorage. Before launching each assistant turn, the
Claude template reads `LanguageChanged` events from the running server and inserts
the latest language code into the prompt. With no language event, it uses the app's
default. The assistant refreshes this setting when it reads the cookbook.
Guesteau's initial language instructions live in `seedData.ts`.

Cookbook and pantry interface strings live in `ui/cookbook/i18n.ts`. The chat widget
and its settings always use English. Recipe titles, ingredients, steps
and difficulty use `{ en, hr? }` text objects, with English as the fallback. The assistant
fills the selected language and English fallback, and updates existing translations when
content changes. Free-form quantities and supplied facts retain their text.
To add another language, extend `events/schema.ts`, the dictionary, and the language
buttons, then teach the assistant the new text field.

## Small pieces

- `events/schema.ts` validates recipe and pantry data.
- `events/events.ts` declares `RecipeSaved`, `PantryUpdated`, `LanguageChanged`, and `IngredientImagesUpdated`.
- `events/projection.ts` reconstructs the book, derives its ingredient index and compares ingredient presence.
- `commands/commands.ts` declares structured recipe and ingredient-picture inputs,
  pantry updates and the remaining requests.
- `handlers/recipes.ts` validates and saves recipes supplied by the assistant.
  Edits check the expected revision before saving.
- `handlers/ingredients.ts` saves supplied pictures for ingredients that have none.
- `handlers/status.ts` reconstructs recorded recipe workflows for bot status reports.
- `handlers/tools.ts` handles cookbook reads, pantry updates and ingredient checks.
- `seedData.ts` lists the initial events, including Guesteau's creation, settings and cooking instructions.
- `bots/claude-template.ts` defines the session state, commands and tools shared by Guesteau and other dynamic Claude bots.
- `ui/cookbook/` renders the book, pantry and chat from the same log.

The template starts with Guesteau and no recipes or pantry stock. It has no upload service, scheduled tasks,
or publishing workflow. Images use supplied HTTP(S) URLs. Unknown nutrition values
stay empty. User content is rendered as text, with no HTML execution.

```sh
pnpm typecheck
pnpm test
```

Tests exercise command validation, saves without worker sessions, revision conflicts,
status replay, ingredient pictures, pantry matching and bot session commands.
The tests need neither Postgres nor a live model.

## Commands and workflows

The bots list command definitions directly for cookbook reads, recipe saves, pantry
updates, scans, ingredient pictures and workflow status. Their handlers live in
`handlers/` and return results in the tool response. A `done` status confirms completion;
`rejected` or `failed` includes a reason. After a pending or interrupted command, read
the saved cookbook before retrying a change.

### Create another cookbook bot

Open chat and choose **New bot** beside the bot list. Name the bot, select the Claude
template, and choose its model, effort and allowed tools. Edit the new-session prompt, which starts
with short cookbook instructions. Sessions are reused within a five-minute window; check
**New session per message** to always start a new session. Reopened sessions use the template's
`{{pendingMessages}}` prompt. Keep `{{recentMessages}}` and
`{{pendingMessages}}` in the prompt to include chat context, and `{{languageCode}}` for
the saved language. The prompt label lists available state variables, and the info boxes
at the bottom of the panel show commands that update as settings change. Commands reference `{{newSessionPrompt}}` and
`{{reopenedSessionPrompt}}` instead of repeating their contents. Session IDs are placeholders;
no command runs during preview.

**Create bot** saves the prompts and settings and opens its conversation. The bot uses
the cookbook commands and session completion hook. Cookbook MCP commands remain available regardless of the
optional tools selected in the form.

`bots/claude-template.ts` exports `claudeTemplate`; `config.ts` registers it in
`dynamicBotTemplates`. Creation records `stelis.DynamicBotCreated`, so bots and their
chat history survive reloads and server restarts. The form and dynamic conversation
handling belong to the shared `Chat` component, enabled with its `dynamicBots` prop.
