# {{name}}

Pločica, a two-person workshop in Samobor that makes ceramic tiles by hand. Clients browse the catalogue, pick colours from the colour chart, ask for samples and quotes, and accept them on a public shop. The owners work through enquiries, notes, kiln batches and clay stock in a studio, the Radiona. Both pages are in Croatian and read the same event log; so are the handlers' refusals, which either page shows as they come.

```sh
pnpm install
docker compose up -d
pnpm stelis start
```

| Page     | Address               | Who uses it                          |
| -------- | --------------------- | ------------------------------------ |
| Shop     | http://localhost:1236 | Clients                              |
| Studio   | http://localhost:1237 | The owner and anyone in the workshop |
| Showroom | http://localhost:1238 | Clients who start from a photo       |

The log starts with the workshop's 2026 catalogue from `seedData.ts`: seven shapes across the Oblici and Ručno oslikane collections, two relief tiles, a stoneware clay and two glaze bases. The colour chart lives in `events/colourChart.ts`, as code and hex: white base glaze `000` and the 28 colours of the printed chart.

## The shop

The home page is the catalogue: the collections with a photo, size and price per tile, the colour chart, the order process in five steps, the questions clients ask most, who the owners are and how to reach them. **Proces narudžbe** at `#/proces` walks through the five steps the workshop works in:

| Step | What happens                                                                                            |
| ---- | ------------------------------------------------------------------------------------------------------- |
| 01   | Pick a collection and a shape, or ask the workshop to help choose                                       |
| 02   | Pick colours from the chart and a matte or gloss finish; a custom shade can be developed at a surcharge |
| 03   | A quote on the client's page, accepted there                                                            |
| 04   | Handmade in the Samobor workshop, usually within six to eight weeks for up to 15 to 20 m²               |
| 05   | Delivery through a courier or collection at the workshop                                                |

A client's page shows each enquiry against those five steps, with the current one marked.

## Tiles in the client's own room

Step 02 ends with **Pogledajte pločice u svom prostoru**. The client uploads a photo of their kitchen or bathroom and, optionally, says which wall the tiles go on. The shop opens a chat with the visualiser bot and sends the photo along with the tile, the colour codes, the finish and the laying pattern. The picture shows up under the form when it is ready. Later messages in the same panel ask for changes, such as "samo zid iza štednjaka" or a different colour, and they reuse the last photo unless the client uploads a new one.

The visualiser is a Claude Code session defined in `bots/visualiser.ts`. Under each message from the shop it gets the samples of the chosen tile, listed in `samples.ts`: the catalogue and room photos and the colourway shots, each with the glaze it shows. It looks at the client's photo and those samples, decides which surface to tile and at what scale, picks up to three samples that show the outline and the laying best, and writes the editing instruction. Its only project tool is `GenerateImage`. The handler in `handlers/visualiser.ts` checks that the photo was uploaded to that chat and that the samples belong to the tile, then sends the instruction, the photo and the samples to Meta's Muse Image model (`meta/muse-image`) through OpenRouter. It tells the model which glaze each sample shows, and adds the tile's size and the exact hex of each chosen colour to use instead. The picture that comes back is stored like an upload and posted into the chat as the bot's reply. The bot itself writes nothing to the client. When the handler fails, it posts one of a fixed set of Croatian messages instead: the reason, if the client can do something about it (a colour that is not on the chart, a tile that cannot be shown yet), and otherwise _Vizualizacija nije uspjela. Pokušajte ponovno._ The full reason stays on the command's outcome. The shop shows the same message when the session ends without a picture.

The handler needs an OpenRouter API key:

```sh
OPENROUTER_API_KEY=... pnpm stelis start
```

Without one, `GenerateImage` fails and the client sees the general message. The visualiser may read only the uploads and the shop's images; it has no shell.

## The showroom

The showroom is the workshop's public page: the shop's hero, collections, ordering process, questions, the story of Lorena and Mihael, and contact details. Each collection shows the catalogue photo of every shape with its starting price; **Više informacija** opens the full details over the page, with dimensions, laying patterns, price tiers and the colourways already made.

**Isprobajte u svom prostoru** opens the visualiser, which starts with a drop zone for a photo of the client's own wall. Once a photo is in, a panel beside it asks for one thing at a time. First comes the shape, chosen from the catalogue photos, each with a button for its details. Then come the colours. Each shape comes with colours already chosen, so **Prikaži u mom prostoru** works straight away. The client taps a colour to swap it for one from the chart, adds or removes colours within the tile's range, and picks the finish and, where the shape has more than one, the laying pattern.

While the visualiser works, the photo blurs under a progress card. The finished picture sits over the original with a slider between them, and earlier pictures from the same visit stay as thumbnails below. **Zatražite ponudu** opens the enquiry over the page with the colours on screen; the same form can ask for a sample instead.

The showroom shares the shop's store, routes and visualiser chat, so `#/plocice/<id>` opens it with that shape chosen and enquiries land on the same client page. Its default colours per shape are in `ui/showroom/defaults.ts`.

## One order, end to end

1. A client opens a tile in the shop, picks its colours from the chart, a finish, mesh backing where the tile offers it, and enters the area to cover. The page shows the piece count, a guide price at the tier for that many colours and a ready-by estimate before anything is sent.
2. **Zatraži ponudu** dispatches `SendEnquiry`, a UI command. Its handler in `ui/shop/ui.ts` sends `SubmitEnquiry` to the server and, once it succeeds, moves the page to the client's own page.
3. `handlers/customers.ts` checks the colours against the chart and the tile's combination limits, registers the client by email the first time they appear, then appends `EnquiryReceived`.
4. The enquiry shows up in the studio under **Upiti** with a suggested quote and a drafted email in Croatian. The owner adjusts pieces, price, lead time and wording, saves a draft with `DraftQuote` and edits it with `ReviseQuote` until it reads right.
5. **Pošalji klijentu** appends `QuoteSent`. The client's page now links to the quote, and the studio shows the address to email them.
6. The client presses **Prihvaćam ponudu** on the quote page. `AcceptQuote` appends `QuoteAccepted` and `OrderPlaced` together.
7. Under **Proizvodnja** the owner schedules kiln batches. `ScheduleBatch` refuses a batch the clay or glaze on hand cannot cover, and otherwise appends `BatchScheduled` with a `StockUsed` per material.
8. After each firing, **Upiši pečenje** stores how many pieces came out sound. `ShipOrder` refuses until the sound pieces cover the order.

## The studio assistant

The studio has a chat in its corner. The owner writes what they would otherwise change by hand, such as "Anna Keller sad ima e-mail anna@keller.studio", "prebrojali smo 212 kg gline" or "podigni Arabesque na 320 po kvadratu", and the assistant makes the change with the same commands the studio's buttons send. It answers questions about the records too, always in Croatian.

The assistant is a Claude Code session defined in `bots/assistant.ts`. It runs `claude` on your machine, so Claude Code has to be installed and signed in. Its tools are the studio's commands, served to it over MCP from `.mcp.json`, plus `ReadStudio`, which returns the whole ledger so it can look up ids by name. It can call nothing else: no shell and no files. A command it sends is checked by the same handler as a button press, and when a handler refuses, the assistant passes the reason on. Each call shows in the chat as it runs.

Some commands exist only for the assistant, for corrections the studio has no form for:

| Command          | What it changes                                                |
| ---------------- | -------------------------------------------------------------- |
| `UpdateCustomer` | A client's name or email; refuses an email another client uses |
| `UpdateTile`     | Any field of a listing, such as price tiers or description     |
| `UpdateMaterial` | A material's name, unit, use per piece or reorder level        |
| `CountStock`     | Sets what is on hand to a counted figure, after a stocktake    |

The settings button in the chat picks the model and effort.

## How the estimates work

`events/estimate.ts` holds every number the two pages predict, as plain functions over the folded ledger:

- **Pieces** add a tenth for cutting waste.
- **Price** is the tile's tier for the number of colours chosen, the highest tier at or under that count, plus mesh backing per square metre where the client asked for it and the tile offers it.
- **Kiln yield** is sound pieces over fired pieces across every recorded firing, so the studio knows to make 298 pieces to deliver 253 when 15% of a load cracks.
- **Lead time** is a base of six weeks plus the pieces already queued and the pieces to make, times the days per piece measured from orders that have shipped.
- **Reorder** flags a material at or below its reorder level and suggests topping it up to twice that level.

Until something has been fired or shipped the functions fall back to defaults, and each firing and shipment sharpens them.

## Where things live

| Piece                        | File                     |
| ---------------------------- | ------------------------ |
| Events                       | `events/events.ts`       |
| Commands                     | `commands/commands.ts`   |
| The ledger both pages fold   | `events/projection.ts`   |
| Prices, yield and lead times | `events/estimate.ts`     |
| The colour chart             | `events/colourChart.ts`  |
| Server handlers              | `handlers/`              |
| Studio assistant             | `bots/assistant.ts`      |
| Room visualiser              | `bots/visualiser.ts`     |
| Image generation             | `handlers/visualiser.ts` |
| Shop page                    | `ui/shop/`               |
| Studio page                  | `ui/studio/`             |
| Showroom page                | `ui/showroom/`           |

Each page keeps its own UI commands and events in its `ui.ts`: navigation, errors and, in the shop, the two form submissions that move the client to their page afterwards. Its store in `store.ts` merges them with the server commands, and its reducer in `state.ts` hands every server event to the shared ledger reducer. Navigation follows the address bar, so a client can bookmark their page or a quote and the owner can link straight to an enquiry or client.

```sh
pnpm test
pnpm typecheck
```

`pnpm test` checks the handlers against an in-memory log and the estimates as plain functions. `pnpm test:e2e` opens each page in Chromium against an in-memory log and drives it through its store. It needs a browser once: `npx playwright-core install chromium`, or an installed Google Chrome.

## Where to take it next

The template covers enquiries through shipping. A real workshop would add:

- Design approval with a drawing and a test piece before production.
- Deposits and invoices tied to quote acceptance and shipping; the workshop starts making once the deposit is in.
- Combining shapes in one order, with the digital sketch the workshop draws for it.
- A mould library, so a reorder knows whether the mould still exists.
- Glaze lots recorded per batch, so a reorder can match the colour.
- Calendar booking for kiln days and site visits.
- Lead research and marketing campaigns, as workflows that run on a schedule.
