# {{name}}

Pločica, a two-person workshop in Samobor that makes ceramic tiles by hand. Clients browse the catalogue, try tiles on a photo of their own room, ask for samples and quotes, and accept them in a public showroom. The owners work through enquiries, notes, the production plan, its priorities, step durations and days off, a calendar of its tasks per day and per person, and clay stock in a studio, the Radiona. Both pages are in Croatian and read the same event log. The handlers' refusals are in English, and either page shows them as they come.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

| Page     | Address               | Who uses it                          |
| -------- | --------------------- | ------------------------------------ |
| Showroom | http://localhost:1238 | Clients                              |
| Studio   | http://localhost:1237 | The owner and anyone in the workshop |

The log starts with the workshop's 2026 catalogue from `seedData.ts`: seven shapes across the Oblici and Ručno oslikane collections, two relief tiles, a stoneware clay, two glaze bases, and the crew's skills: Lorena glazes and paints, Mihael forms and cuts. `demoData.ts` follows it with a working month: eight clients with accepted orders, bisque on the shelf from five fired runs, four runs still in production, and a pigment stock. The tests seed only the catalogue. The colour chart lives in `domain/colourChart.ts`, as code and hex: white base glaze `000` and the 28 colours of the printed chart.

## Where things live

| Piece                             | File                             |
| --------------------------------- | -------------------------------- |
| Events                            | `events/events.ts`               |
| Commands                          | `commands/commands.ts`           |
| Tile types, tiles and stock       | `projections/catalogue.ts`       |
| Clients, notes and samples        | `projections/clients.ts`         |
| Enquiries and quotes              | `projections/sales.ts`           |
| Orders, runs and the bisque shelf | `projections/production.ts`      |
| Crew skills and leave             | `projections/employees.ts`       |
| Room visualisations               | `projections/visualisations.ts`  |
| Production plan, mocked           | `ui/studio/productionMock.ts`    |
| Plan view                         | `ui/studio/Plan.tsx`             |
| Enquiry stages                    | `domain/stage.ts`                |
| Prices, yield and lead times      | `domain/estimate.ts`             |
| Bisque per tile type and needs    | `domain/stock.ts`                |
| The colour chart                  | `domain/colourChart.ts`          |
| Tile shapes and layouts           | `domain/shapes.ts`               |
| Croatian names for statuses       | `domain/labels.ts`               |
| Money and date formatting         | `utils/format.ts`                |
| Tile drawings for both pages      | `ui/TileDrawing.tsx`             |
| Server handlers                   | `handlers/`                      |
| Studio assistant                  | `bots/assistant.ts`              |
| Room visualiser                   | `bots/visualiser.ts`             |
| Image generation                  | `handlers/visualiser.ts`         |
| Visualiser sessions that end      | `process-managers/visualiser.ts` |
| Studio page                       | `ui/studio/`                     |
| Showroom page                     | `ui/showroom/`                   |

Each page keeps its own UI commands and events in its `ui.ts`: navigation, errors, the studio calendar's filters, the studio's Plan settings (the orders' priority, the steps each one goes through and how many days each takes, and the day it may start), the studio's Postavke (the colour the plan and calendar derive their order colours from) and, in the showroom, the order submission that moves the client to their page afterwards. The order form's room visualising, the photo, the chat with the bot and the pictures that come back, lives in `ui/showroom/useVisualiser.ts`. The enquiry's id is made in the browser when the client opens the order form and kept in local storage until they send it, so the pictures they ask for before sending already belong to it. The browser uploads the photo first, then sends one `RequestVisualisation`, whose handler records a `VisualisationRequested` event, carrying that id and the client's id, kept in the `plocica_client` cookie, and only then hands the message and photo to the bot; `VisualisationRendered` or `VisualisationFailed` closes it. When the bot's session ends before `GenerateImage` starts, the `visualiserSessionEnded` process manager sends `EndVisualiserSession`, whose handler records `VisualisationFailed`. The order form shows every picture of its enquiry from those events, and the time a pending one has taken since it was asked for, so both survive a reload. Its store in `store.ts` merges them with the server commands, and its reducer in `state.ts` hands every server event to the six projection reducers. Navigation follows the address bar, so a client can bookmark their page or a quote and the owner can link straight to an enquiry or client.

The Plan view works on the mocked plan in `ui/studio/productionMock.ts`. Each order goes through its steps in turn, forming, cutting, drying, bisque firing, glazing or painting, glaze firing and shipping. Hand work goes to the first qualified person free at the station, skipping weekends and that person's godišnji, so leave stretches the step and everything after it waits. Godišnji is recorded in the log: Novo, Godišnji in the Kalendar opens a dialog that lists every order with the ship date and the days of delay the chosen span would cost it, and Spremi sends `OdobriGodisnji`, whose handler refuses a span that ends before it starts or overlaps that person's other leave and records `GodisnjiOdobren`; `PomakniGodisnji` moves a span to new dates under the same checks and records `GodisnjiPomaknut`; `OtkaziGodisnji` records `GodisnjiOtkazan`. The assistant bot has all three as tools. Who does what is recorded the same way: the Postavke, Zaposlenici grid sends `DodijeliVjestinu` and `OduzmiVjestinu`, whose handlers record `VjestinaDodijeljena` and `VjestinaOduzeta` and refuse a skill the person already has or lacks. The `zaposlenici` projection folds skills and leave, and the Kalendar, the Gantt chart, the Plan table and the plan itself all read it. Orders take the stations in priority order. A step's days default from the order's size and tile. The owner can change them, drop or add a step, move the start, drag a row to another priority (or press the arrow keys on its grip), and the Gantt chart below the table shows the resulting days per station or per person. The Kalendar reads the same settings.

Some reads are queries: their handlers answer and nothing reaches the log. The assistant calls `ReadStudio` for the current records. The studio calendar asks `ReadGoogleCalendar` each time it opens and shows an owner's Google Calendar beside the plan once one is connected.

```sh
pnpm test
pnpm typecheck
```

Every test that is commands and the state they leave is a scenario, one per file under `tests/scenarios/studio/` or `tests/scenarios/showroom/`, by the page that sends the commands: a plain object with the `given` events, the `when` commands, the reason the last one is `rejected` with, and the `expectProjection` or `expectUiState` they lead to. `tests/history.ts` builds the events an order, a shape run or a glaze run leaves in the log, so a scenario starts from any step with ids of its own. `pnpm test` runs the scenarios through each page's store (`ui/studio/store.ts`, `ui/showroom/store.ts`) with no browser.

`pnpm test:e2e` runs the scenarios again with each page open in Chromium against an in-memory log (`tests/e2e/studio.setup.ts`, `tests/e2e/showroom.setup.ts`). It needs a browser once: `npx playwright-core install chromium`, or an installed Google Chrome. `pnpm record` runs the scenarios in Chromium and keeps a screenshot after each command in `.stelis/recordings/<scenario>/`; `pnpm record tests/scenarios/studio/receives-stock.ts` runs one.

## Google Calendar

The calendar comes from the `stelisjs/plugins/google-calendar` plugin, listed under `plugins` in `config.ts`. An owner connects their calendar from the studio's Kalendar view with Poveži Google kalendar. The studio asks the plugin's `ReadConsentUrl` query for Google's consent page for read-only access, sends the owner there, and Google sends them back to the studio's address with a code. The plugin's `Connect` command trades the code for a refresh token and records `google-calendar.Connected`. The event holds the token encrypted with `GOOGLE_TOKEN_KEY`, so the key must stay the same across restarts: with a different key the calendar shows as not connected until the owner connects again. Odspoji revokes the token and records `google-calendar.Disconnected`. `ReadEvents` answers with the primary calendar's events for the plan's days.

The plugin needs an OAuth client of its own:

1. In the Google Cloud console, enable the Google Calendar API for a project.
2. Under Google Auth Platform, set up the consent screen as External and add each owner's Google address as a test user.
3. Create an OAuth client of type Web application with `http://localhost:1237/` as an authorised redirect URI.
4. Generate a key for the refresh token once with `openssl rand -base64 32` and keep it.
5. Start the server with the client's id and secret and that key:

```sh
GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… GOOGLE_TOKEN_KEY=… pnpm stelis start
```
