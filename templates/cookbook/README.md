# {{name}}

A cookbook with the personalmagazine book design: a cover, contents, facing recipe
pages, and a pantry drawer. One cookbook assistant connects you to recipe and ingredient workflows. There is no editor desk.

## Run

Requires Node >= 24, pnpm, Postgres, and an installed, authenticated `claude` CLI
for the assistant and recipe workers. Reading the book and changing language do not require Claude.

```sh
pnpm install
docker compose up -d
pnpm start
```

- Cookbook: http://localhost:1236
- Stelis dashboard: http://localhost:1235
- API and MCP: http://localhost:1234

Use `DATABASE_URL` for an existing database. Use a separate database for each
project. Bot commands live in `bots/bots.ts`; recipe worker sessions and their model
live in `workflows/recipeAgent.ts`.

## Use the book

Open the cookbook assistant to paste a recipe or share a recipe URL. It can add recipes,
translate them, and edit existing ones. Open the assistant while viewing a recipe,
then choose **Edit this recipe** to include its title in the message. The message remains a draft until you send it.
The assistant starts `addRecipe` or `editRecipe` with your request. Each workflow
runs a separate Claude session to research, translate and prepare the recipe. That
worker can search the web and read pages for timings, techniques, ingredient details
and images. It verifies additions and returns their sources. The workflow validates
and saves the result. The assistant reports what changed with the source links.
The ingredient index is derived from saved recipes and pantry stock, so additions
and edits appear immediately. When asked to compare a recipe with pantry stock,
the assistant calls `scanRecipe`. This workflow reads the latest saved recipe and
pantry together; it does not change either or record an ingredient index.

If the worker needs clarification, it creates a durable Stelis Ask and waits. The
bot relays the questions into chat and records your answers against that Ask. The
same worker continues from the answer. You can also answer through the dashboard.

Ask the bot for progress or what went wrong. Its `workflowStatus` tool returns this
chat's recent workflow IDs, worker task IDs, results and failure reasons. It inspects
worker Asks and uses `stelis_wait` to distinguish pending work from failures and
workflows abandoned by a server restart. It offers a retry when needed; it does not
silently restart work or report a worker's result as saved before the workflow ends.
The dashboard shows each worker session and its terminal, with a reopen action.

Tell the same assistant what you have, where you keep it, and how much is left.
It can check any saved recipe against the pantry, report missing ingredients, and
suggest recipes or substitutions. It updates only the items you mention. An item
being present does not guarantee you have enough for a recipe.

The ingredient index lists saved recipe ingredients and pantry stock. Click a
recipe there to open its pages. The pantry badge on an open recipe shows its
available ingredient count. Recipe and pantry changes appear as their events arrive.
The conversation is restored from the event log, including replies and failed sessions.
The book keeps the first cookbook API chat on replay and while open. Creating another
chat through the CLI or API does not replace the book's conversation.
Each assistant turn starts a new Claude session with earlier messages from the Stelis
log and recovers workflow status through its tools. If a launch fails before Claude
saves a session, the next message can retry after the startup problem is fixed.

Arrow keys turn pages. The URL hash saves your place. On a phone the two pages stack.

## Languages and saved state

English is the default. The English / Hrvatski buttons send `ChangeLanguage`, whose
handler emits `LanguageChanged`. Replaying the event log restores the language.
The preference belongs to this cookbook and is shared by browsers using its database.
It is not stored in localStorage. Before launching each assistant turn, the
command builder reads `LanguageChanged` events from the running server and inserts
the latest language code into the prompt. With no language event, it uses the app's
default. Recipe workflows fold the event store before preparing their worker prompts.
Language instructions live in `prompts/language.ts`; personas do not name languages.
An already-running assistant refreshes the setting through its status or cookbook reads.

Interface strings live in `ui/cookbook/i18n.ts`. Recipe titles, ingredients, steps
and difficulty use `{ en, hr? }` text objects, with English as the fallback. Recipe
workers and the assistant provide both languages. Free-form quantities and supplied facts retain their text.
To add another language, extend `events/schema.ts`, the dictionary, and the language
buttons, then teach the recipe worker and assistant the new text field.

## Small pieces

- `events/schema.ts` validates recipe and pantry data.
- `events/events.ts` declares `RecipeSaved`, `PantryUpdated`, and `LanguageChanged`.
- `events/projection.ts` reconstructs the book, derives its ingredient index and compares ingredient presence.
- `commands/commands.ts` declares the requests. Recipe requests contain the user's
  words and, for edits, a recipe ID; the bot does not construct recipe data.
- `workflows/recipes.ts` runs `addRecipe` and `editRecipe`. Only validated worker
  results are saved. Edits recheck the revision after the worker finishes.
- `workflows/recipeAgent.ts` owns the recipe prompt, web access and result contract.
- `workflows/status.ts` reconstructs recent recipe work for bot status reports.
- `workflows/tools.ts` handles cookbook reads, pantry updates and ingredient checks.
- `bots/bots.ts` declares the single `cookbook` bot. It chooses workflows, relays
  worker questions and errors, and compares recipes with pantry stock when asked.
- `ui/cookbook/` renders the book, pantry and chat from the same log.

The template has no demo data, upload service, Discord connector, scheduled tasks,
or publishing workflow. Images use supplied HTTP(S) URLs. Unknown nutrition values
stay empty. User content is rendered as text, with no HTML execution.

```sh
pnpm typecheck
pnpm test
```

Tests exercise the real workflow handlers with controlled worker results, failures,
human-wait behavior, revision conflicts, status replay, ingredient catalog updates, pantry matching and conversation replay. They need neither Postgres nor a live model.
