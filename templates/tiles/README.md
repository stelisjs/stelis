# {{name}}

Pločica, a two-person workshop in Samobor that makes ceramic tiles by hand. Clients browse the catalogue, try tiles on a photo of their own room, ask for samples and quotes, and accept them in a public showroom. The owners work through enquiries, notes, kiln batches and clay stock in a studio, the Radiona. Both pages are in Croatian and read the same event log; so are the handlers' refusals, which either page shows as they come.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

| Page     | Address               | Who uses it                          |
| -------- | --------------------- | ------------------------------------ |
| Showroom | http://localhost:1238 | Clients                              |
| Studio   | http://localhost:1237 | The owner and anyone in the workshop |

The log starts with the workshop's 2026 catalogue from `seedData.ts`: seven shapes across the Oblici and Ručno oslikane collections, two relief tiles, a stoneware clay and two glaze bases. The colour chart lives in `domain/colourChart.ts`, as code and hex: white base glaze `000` and the 28 colours of the printed chart.

## Where things live

| Piece                        | File                        |
| ---------------------------- | --------------------------- |
| Events                       | `events/events.ts`          |
| Commands                     | `commands/commands.ts`      |
| Tiles and stock              | `projections/catalogue.ts`  |
| Clients, notes and samples   | `projections/clients.ts`    |
| Enquiries and quotes         | `projections/sales.ts`      |
| Orders and kiln batches      | `projections/production.ts` |
| Enquiry stages               | `domain/stage.ts`           |
| Prices, yield and lead times | `domain/estimate.ts`        |
| The colour chart             | `domain/colourChart.ts`     |
| Croatian names for statuses  | `domain/labels.ts`          |
| Money and date formatting    | `utils/format.ts`           |
| Server handlers              | `handlers/`                 |
| Studio assistant             | `bots/assistant.ts`         |
| Room visualiser              | `bots/visualiser.ts`        |
| Image generation             | `handlers/visualiser.ts`    |
| Studio page                  | `ui/studio/`                |
| Showroom page                | `ui/showroom/`              |

Each page keeps its own UI commands and events in its `ui.ts`: navigation, errors and, in the showroom, the order submission that moves the client to their page afterwards. The order form's room visualising, the photo, the chat with the bot and the pictures that come back, lives in `ui/showroom/useVisualiser.ts`. Its store in `store.ts` merges them with the server commands, and its reducer in `state.ts` hands every server event to the four projection reducers. Navigation follows the address bar, so a client can bookmark their page or a quote and the owner can link straight to an enquiry or client.

```sh
pnpm test
pnpm typecheck
```

`pnpm test` checks the handlers against an in-memory log and the estimates as plain functions. `pnpm test:e2e` opens each page in Chromium against an in-memory log and drives it through its store. It needs a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.
