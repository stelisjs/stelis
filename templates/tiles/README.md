# {{name}}

Pločica, a two-person workshop in Samobor that makes ceramic tiles by hand. Clients browse the catalogue, try tiles on a photo of their own room, ask for samples and quotes, and accept them in a public showroom. The owners work through enquiries, notes, the production plan, a calendar of its tasks per day and per person, and clay stock in a studio, the Radiona. Both pages are in Croatian and read the same event log. The handlers' refusals are in English, and either page shows them as they come.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

| Page     | Address               | Who uses it                          |
| -------- | --------------------- | ------------------------------------ |
| Showroom | http://localhost:1238 | Clients                              |
| Studio   | http://localhost:1237 | The owner and anyone in the workshop |

The log starts with the workshop's 2026 catalogue from `seedData.ts`: seven shapes across the Oblici and Ručno oslikane collections, two relief tiles, a stoneware clay and two glaze bases. `demoData.ts` follows it with a working month: eight clients with accepted orders, bisque on the shelf from five fired runs, four runs still in production, and a pigment stock. The tests seed only the catalogue. The colour chart lives in `domain/colourChart.ts`, as code and hex: white base glaze `000` and the 28 colours of the printed chart.

## Where things live

| Piece                             | File                            |
| --------------------------------- | ------------------------------- |
| Events                            | `events/events.ts`              |
| Commands                          | `commands/commands.ts`          |
| Tile types, tiles and stock       | `projections/catalogue.ts`      |
| Clients, notes and samples        | `projections/clients.ts`        |
| Enquiries and quotes              | `projections/sales.ts`          |
| Orders, runs and the bisque shelf | `projections/production.ts`     |
| Room visualisations               | `projections/visualisations.ts` |
| Production plan, mocked           | `ui/studio/productionMock.ts`   |
| Enquiry stages                    | `domain/stage.ts`               |
| Prices, yield and lead times      | `domain/estimate.ts`            |
| Bisque per tile type and needs    | `domain/stock.ts`               |
| The colour chart                  | `domain/colourChart.ts`         |
| Tile shapes and layouts           | `domain/shapes.ts`              |
| Croatian names for statuses       | `domain/labels.ts`              |
| Money and date formatting         | `utils/format.ts`               |
| Tile drawings for both pages      | `ui/TileDrawing.tsx`            |
| Server handlers                   | `handlers/`                     |
| Studio assistant                  | `bots/assistant.ts`             |
| Room visualiser                   | `bots/visualiser.ts`            |
| Image generation                  | `handlers/visualiser.ts`        |
| Studio page                       | `ui/studio/`                    |
| Showroom page                     | `ui/showroom/`                  |

Each page keeps its own UI commands and events in its `ui.ts`: navigation, errors, the studio calendar's filters and, in the showroom, the order submission that moves the client to their page afterwards. The order form's room visualising, the photo, the chat with the bot and the pictures that come back, lives in `ui/showroom/useVisualiser.ts`. The enquiry's id is made in the browser when the client opens the order form and kept in local storage until they send it, so the pictures they ask for before sending already belong to it. The browser uploads the photo first, then sends one `RequestVisualisation`, whose handler records a `VisualisationRequested` event, carrying that id and the client's id, kept in the `plocica_client` cookie, and only then hands the message and photo to the bot; `VisualisationRendered` or `VisualisationFailed` closes it. The order form shows every picture of its enquiry from those events, and the time a pending one has taken since it was asked for, so both survive a reload. Its store in `store.ts` merges them with the server commands, and its reducer in `state.ts` hands every server event to the five projection reducers. Navigation follows the address bar, so a client can bookmark their page or a quote and the owner can link straight to an enquiry or client.

Some reads are queries: their handlers answer and nothing reaches the log. The assistant calls `ReadStudio` for the current records. The studio calendar asks `ReadGoogleCalendar` each time it opens and shows an owner's Google Calendar beside the plan once one is connected.

```sh
pnpm test
pnpm typecheck
```

`pnpm test` checks the handlers against an in-memory log and the estimates as plain functions. `pnpm test:e2e` opens each page in Chromium against an in-memory log and drives it through its store. It needs a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.

## Google Calendar

The calendar comes from the `stelisjs/plugins/google-calendar` plugin, listed under `plugins` in `config.ts`. An owner connects their calendar from the studio's Kalendar view with Poveži Google kalendar. The studio asks the plugin's `ReadConsentUrl` query for Google's consent page for read-only access, sends the owner there, and Google sends them back to the studio's address with a code. The plugin's `Connect` command trades the code for a refresh token and records `google-calendar.Connected`. The token is a `secret()` field, so the log keeps only a reference and the value goes to `.stelis/secrets.json` through `secretManager` in `config.ts`, which also keeps the OAuth client secret. Odspoji revokes the token and records `google-calendar.Disconnected`. `ReadEvents` answers with the primary calendar's events for the plan's days.

The plugin needs an OAuth client of its own:

1. In the Google Cloud console, enable the Google Calendar API for a project.
2. Under Google Auth Platform, set up the consent screen as External and add each owner's Google address as a test user.
3. Create an OAuth client of type Web application with `http://localhost:1237/` as an authorised redirect URI.
4. Save the client's id and secret under Settings > Plugins > google-calendar, or start the server with them:

```sh
GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… pnpm stelis start
```
