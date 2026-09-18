# {{name}}

A cookbook with the personalmagazine book design: a cover, contents, facing recipe
pages, and a pantry drawer. Guesteau researches recipes and manages the cookbook through commands. There is no editor desk.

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
project. Set the bot's name and avatar in `bots/config.ts`; registration and UI use the name unchanged in every language.
The recipe agent's prompt, web access and model live in `bots/bots.ts`.
`bots/template.ts` declares ProgrammerBot;
its coding worker and verification step live in `workflows/template.ts`.

## Change the template

Open the bot picker and choose **ProgrammerBot** to request changes to the
cookbook's design, features, workflows, bot instructions, tests or documentation.
For example, ask it to add recipe search or change the book layout. You can also
open its chat with `pnpm exec stelis chat "ProgrammerBot"`.

The bot clarifies your request in chat before starting `changeTemplate`. A separate Claude coding worker
reads and edits this local cookbook project's source files, preserving existing edits
and saved event compatibility. The
workflow then runs TypeScript checking and the test suite before reporting success,
with a summary, changed files and any required server restart. Changes run one at a time.

This workflow edits files in place. A failed check or interrupted worker can leave
partial edits; the bot reports the failure and can help retry from the current files.
It does not commit, publish or restart the server. Restart it yourself when the result
requires it. In a generated project, changes affect that project, not the installed
Stelis package or other copies of the template.

ProgrammerBot and Guesteau have separate conversations in the picker. Use
Guesteau for recipe and pantry content. ProgrammerBot always uses English for its
chat interface, replies and coding worker reports, regardless of the cookbook language.

## Use the book

Open Guesteau to paste a recipe or share a recipe URL. It can add recipes,
translate them, and edit existing ones. Open the assistant while viewing a recipe,
then choose **Edit this recipe** to include its title in the message. The message remains a draft until you send it.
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
The book keeps the first API chat for each bot on replay and while open. Creating another
chat through the CLI or API does not replace the book's conversation.
`config.mcp.tools` extends the main MCP server with the cookbook commands and `changeTemplate`.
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
afresh. ProgrammerBot starts a new session per turn with the same five-minute history window.
Both bots receive all pending user messages and instructions to use the built-in
`stelis_chat_history` MCP tool for older context. Its description explains how to read
pages of 10, newest first, starting before the earliest inline message ID when available.
With no recent messages in the prompt, the tool can be called with no arguments.
The connection supplies the chat ID, and the tool returns a `nextCursor` for further pages.
Guesteau reads the saved cookbook when recovering interrupted changes.
Every session is interactive, so its dashboard terminal takes keystrokes; the Stop hook in
`.claude/bot-hooks.json` runs `stelis say --done` when a turn ends, which closes the session
and shows the chat idle.

Arrow keys turn pages. The URL hash saves your place. On a phone the two pages stack.

## Languages and saved state

English is the default. The English / Hrvatski buttons send `ChangeLanguage`, whose
handler emits `LanguageChanged`. Replaying the event log restores the language.
The preference belongs to this cookbook and is shared by browsers using its database.
It is not stored in localStorage. Before launching each assistant turn, the
Guesteau command builder reads `LanguageChanged` events from the running server and inserts
the latest language code into the prompt. With no language event, it uses the app's
default. The assistant refreshes this setting when it reads the cookbook.
Language instructions live with the bots in `bots/bots.ts` and `bots/template.ts`.
The coding worker's English instructions live in `workflows/template.ts`.

Interface strings live in `ui/cookbook/i18n.ts`. Recipe titles, ingredients, steps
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
- `handlers/status.ts` reconstructs recent recipe and template work for bot status reports.
- `workflows/template.ts` runs the coding worker and verifies template changes.
- `handlers/tools.ts` handles cookbook reads, pantry updates and ingredient checks.
- `bots/template.ts` includes ProgrammerBot's workflow recovery and question handling instructions.
- `bots/config.ts` sets both bot names, Guesteau's chef avatar and ProgrammerBot's keyboard avatar. Names are shared with the UI and never translated.
- `bots/bots.ts` declares Guesteau and its chat session commands. Guesteau researches
  and prepares recipes, asks questions, and calls commands to manage cookbook content.
- `bots/template.ts` declares ProgrammerBot and coordinates source changes.
- `bots/claude-template.ts` defines the dynamic Claude template independently, with its own state, prompts, commands and tools.
- `ui/cookbook/` renders the book, pantry and chat from the same log.

The template has no demo data, upload service, Discord connector, scheduled tasks,
or publishing workflow. Images use supplied HTTP(S) URLs. Unknown nutrition values
stay empty. User content is rendered as text, with no HTML execution.

```sh
pnpm typecheck
pnpm test
```

Tests exercise command validation, saves without worker sessions, revision conflicts,
status replay, ingredient pictures, pantry matching and conversation replay. ProgrammerBot
tests use controlled worker results to check source-change verification and failures.
The tests need neither Postgres nor a live model.

## Commands and workflows

The bots list command definitions directly for cookbook reads, recipe saves, pantry
updates, scans, ingredient pictures and workflow status. Their handlers live in
`handlers/` and return results in the tool response. A `done` status confirms completion;
`rejected` or `failed` includes a reason. After a pending or interrupted command, read
the saved cookbook before retrying a change.

`changeTemplate` remains a workflow because it runs a coding worker and verification
steps. Its tool response returns a workflow ID. Use `WorkflowStatus` to read its recorded
outcome and `stelis_get_task` to inspect its worker's status and completion contract.

### Create another cookbook bot

Open chat and choose **New bot** beside the bot list. Name the bot, select the Claude
template, and choose its model and allowed tools. Edit the new-session prompt, which starts
with short cookbook instructions. Expand **Advanced options** to edit the reopened-session
prompt and `withinMs`. The default reopen window is 300000 milliseconds, or five minutes;
set it to 0 to always start a new session. The reopened command is visible only while
Advanced options is expanded. Keep `{{recentMessages}}` and
`{{pendingMessages}}` in the prompts to include chat context, and `{{languageCode}}` for
the saved language. The right pane lists available state variables and shows commands that
update as settings change. Commands reference `{{newSessionPrompt}}` and
`{{reopenedSessionPrompt}}` instead of repeating their contents. Session IDs are placeholders;
no command runs during preview.

**Create bot** saves the prompts and settings and opens its conversation. The bot uses
the cookbook commands and session completion hook. Cookbook MCP commands remain available regardless of the
optional tools selected in the form.

`bots/claude-template.ts` exports `claudeTemplate`; `config.ts` registers it in
`dynamicBotTemplates`. Creation records `stelis.DynamicBotCreated`, so bots and their
chat history survive reloads and server restarts. The form and dynamic conversation
handling belong to the shared `Chat` component, enabled with its `dynamicBots` prop.
