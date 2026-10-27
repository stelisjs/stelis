import { chartColour } from "../../domain/colourChart.ts";
import { leadTimeDays, piecesFor, piecesToMake, priceFor } from "../../domain/estimate.ts";
import { FINISH_NAMES, QUOTE_STATUS_NAMES, STAGE_NAMES } from "../../domain/labels.ts";
import { stageOf } from "../../domain/stage.ts";
import type { Enquiry, Quote } from "../../projections/sales.ts";
import type { QuoteTerms } from "../../events/schema.ts";
import { money } from "../../utils/format.ts";
import { moment } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

export function Colours({ codes }: { codes: string[] }) {
  return (
    <span className="colours">
      {codes.map((code) => (
        <span key={code}>
          <span className="swatch" style={{ background: chartColour(code)?.hex }} />
          {code}
        </span>
      ))}
    </span>
  );
}

const SHOP_URL = "http://localhost:1236/";

export function Enquiries({ enquiryId }: { enquiryId?: string }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const enquiries = Object.values(sales.enquiries).reverse();
  return (
    <div className="split">
      <ul className="index">
        {enquiries.map((enquiry) => (
          <li key={enquiry.enquiryId}>
            <a
              href={`#/enquiries/${enquiry.enquiryId}`}
              aria-current={enquiry.enquiryId === enquiryId}
            >
              <strong>{clients.customers[enquiry.customerId]?.name}</strong>
              <span>
                {catalogue.tiles[enquiry.tileId]?.name}, {enquiry.areaSqm} m²
              </span>
              <em className="stage">{STAGE_NAMES[stageOf(sales, production, enquiry)]}</em>
            </a>
          </li>
        ))}
        {enquiries.length === 0 && <li className="empty">Još nema upita.</li>}
      </ul>
      <section className="detail">
        {enquiryId && sales.enquiries[enquiryId] ? (
          <EnquiryDetail enquiry={sales.enquiries[enquiryId]} />
        ) : (
          <p className="empty">Odaberite upit.</p>
        )}
      </section>
    </div>
  );
}

function EnquiryDetail({ enquiry }: { enquiry: Enquiry }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const customer = clients.customers[enquiry.customerId];
  const tile = catalogue.tiles[enquiry.tileId];
  const quote = enquiry.quoteId ? sales.quotes[enquiry.quoteId] : undefined;
  if (!customer || !tile) return null;

  const pieces = piecesFor(enquiry.areaSqm, tile);
  const days = leadTimeDays(production, pieces);
  const suggested: QuoteTerms = {
    pieces,
    total: priceFor(enquiry.areaSqm, tile, enquiry.colours.length, enquiry.mesh),
    leadTimeDays: days,
    message:
      `Poštovani,\n\n` +
      `hvala na upitu za pločice ${tile.name} u ${enquiry.colours.length === 1 ? "boji" : "bojama"} ${enquiry.colours.join(", ")}, ${FINISH_NAMES[enquiry.finish]}` +
      `${enquiry.mesh ? ", zalijepljene na mrežice" : ""}` +
      `${enquiry.customColour ? `, uz custom nijansu (${enquiry.customColour})` : ""}. ` +
      `Za ${enquiry.areaSqm} m² izradili bismo ${pieces} komada, što uključuje rezervu za rezanje i lom. ` +
      `${enquiry.address ? `Gotove pločice dostavljamo na adresu ${enquiry.address}.` : "Gotove pločice preuzimate u radioni u Samoboru."}\n\n` +
      `Ponudu prihvaćate na stranici u nastavku, nakon čega kreće izrada. ` +
      `Pločice bi bile gotove u roku od ${days} dana od potvrde.\n\n` +
      `Srdačan pozdrav,\nLorena i Mihael`,
  };

  return (
    <>
      <h1>
        <a href={`#/clients/${customer.customerId}`}>{customer.name}</a>
        <em className="stage">{STAGE_NAMES[stageOf(sales, production, enquiry)]}</em>
      </h1>
      <dl className="facts">
        <dt>Pločica</dt>
        <dd>
          <span className="swatch" style={{ background: tile.colour }} />
          {tile.name}
        </dd>
        <dt>Boje</dt>
        <dd>
          <Colours codes={enquiry.colours} />
          {enquiry.customColour && ` + custom nijansa: ${enquiry.customColour}`}
        </dd>
        <dt>Završna obrada</dt>
        <dd>
          {FINISH_NAMES[enquiry.finish]}
          {enquiry.mesh && ", na mrežici"}
        </dd>
        {enquiry.layout && (
          <>
            <dt>Slaganje</dt>
            <dd>{enquiry.layout}</dd>
          </>
        )}
        <dt>Površina</dt>
        <dd>{enquiry.areaSqm} m²</dd>
        <dt>Isporuka</dt>
        <dd className="prose">{enquiry.address ?? "Preuzimanje u radioni"}</dd>
        <dt>Zaprimljeno</dt>
        <dd>{moment(enquiry.receivedAt)}</dd>
        {enquiry.message && (
          <>
            <dt>Poruka</dt>
            <dd className="prose">{enquiry.message}</dd>
          </>
        )}
      </dl>

      <h2>Procjena</h2>
      <dl className="facts">
        <dt>Komada za prodaju</dt>
        <dd>{pieces}</dd>
        <dt>Komada za izradu</dt>
        <dd>{piecesToMake(production, pieces)}, uz trenutnu iskoristivost peći</dd>
        <dt>Rok izrade</dt>
        <dd>{suggested.leadTimeDays} dana, prema redu izrade i dosadašnjim narudžbama</dd>
        <dt>Okvirna cijena</dt>
        <dd>{money(suggested.total)}</dd>
      </dl>

      {quote === undefined && <QuoteForm enquiryId={enquiry.enquiryId} terms={suggested} />}
      {quote?.status === "draft" && <QuoteForm quote={quote} terms={quote} />}
      {quote && quote.status !== "draft" && <SentQuote quote={quote} />}
    </>
  );
}

function QuoteForm({
  enquiryId,
  quote,
  terms,
}: {
  enquiryId?: string;
  quote?: Quote;
  terms: QuoteTerms;
}) {
  const { DraftQuote, ReviseQuote, SendQuote } = useCommands();
  return (
    <form
      key={quote?.quoteId ?? enquiryId}
      className="quote-form"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const next: QuoteTerms = {
          pieces: Number(form.get("pieces")),
          total: Number(form.get("total")),
          leadTimeDays: Number(form.get("leadTimeDays")),
          message: form.get("message") as string,
        };
        if (quote) ReviseQuote({ quoteId: quote.quoteId, ...next });
        else if (enquiryId) DraftQuote({ enquiryId, ...next });
      }}
    >
      <h2>{quote ? "Ponuda u pripremi" : "Ponuda"}</h2>
      <div className="row">
        <label>
          Komada
          <input name="pieces" type="number" min="1" defaultValue={terms.pieces} required />
        </label>
        <label>
          Ukupno €
          <input
            name="total"
            type="number"
            min="0"
            step="0.01"
            defaultValue={terms.total}
            required
          />
        </label>
        <label>
          Rok izrade, dana
          <input
            name="leadTimeDays"
            type="number"
            min="1"
            defaultValue={terms.leadTimeDays}
            required
          />
        </label>
      </div>
      <label>
        E-mail klijentu
        <textarea name="message" rows={9} defaultValue={terms.message} required />
      </label>
      <div className="row">
        <button>{quote ? "Spremi izmjene" : "Spremi u pripremu"}</button>
        {quote && (
          <button type="button" onClick={() => SendQuote({ quoteId: quote.quoteId })}>
            Pošalji klijentu
          </button>
        )}
      </div>
    </form>
  );
}

function SentQuote({ quote }: { quote: Quote }) {
  const link = `${SHOP_URL}#/ponude/${quote.quoteId}`;
  return (
    <>
      <h2>Ponuda {QUOTE_STATUS_NAMES[quote.status]}</h2>
      <dl className="facts">
        <dt>Komada</dt>
        <dd>{quote.pieces}</dd>
        <dt>Ukupno</dt>
        <dd>{money(quote.total)}</dd>
        <dt>Rok izrade</dt>
        <dd>{quote.leadTimeDays} dana</dd>
        <dt>Poslano</dt>
        <dd>{quote.sentAt && moment(quote.sentAt)}</dd>
        <dt>Poveznica za klijenta</dt>
        <dd>
          <code>{link}</code>
        </dd>
        {quote.orderId && (
          <>
            <dt>Narudžba</dt>
            <dd>
              <a href="#/production">U izradi</a>
            </dd>
          </>
        )}
      </dl>
      <p className="prose">{quote.message}</p>
    </>
  );
}
