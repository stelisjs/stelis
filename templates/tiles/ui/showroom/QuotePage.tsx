import { ColourDots } from "./ColourDots.tsx";
import { day, money } from "../../utils/format.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import { photoOf } from "./images.ts";
import { useCommands, useStore } from "./store.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export function QuotePage({ quoteId }: { quoteId: string }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const { AcceptQuote, DeclineQuote } = useCommands();
  const quote = sales.quotes[quoteId];
  const enquiry = quote && sales.enquiries[quote.enquiryId];
  const customer = enquiry && clients.customers[enquiry.customerId];
  const tile = enquiry && catalogue.tiles[enquiry.tileId];
  if (!quote || !enquiry || !customer || !tile || quote.status === "draft")
    return <p className="empty">Ta ponuda još nije spremna.</p>;

  const order = quote.orderId ? production.orders[quote.orderId] : undefined;
  const expected =
    quote.decidedAt &&
    day(new Date(Date.parse(quote.decidedAt) + quote.leadTimeDays * DAY_MS).toISOString());
  const photo = photoOf(tile.tileId);

  return (
    <section className="quote">
      <a href={`#/klijenti/${customer.customerId}`} className="back">
        ← Vaša stranica
      </a>
      <h1>Ponuda</h1>
      <p className="lede">
        {customer.name}
        {quote.sentAt && `, ${day(quote.sentAt)}`}
      </p>
      <div className="tile-hero">
        {photo ? (
          <img src={photo} alt={tile.name} />
        ) : (
          <div className="swatch large" style={{ background: tile.colour }} />
        )}
        <dl className="facts">
          <dt>Pločica</dt>
          <dd>{tile.name}</dd>
          <dt>Boje</dt>
          <dd>
            <ColourDots codes={enquiry.colours} />
            {enquiry.customColour && <span className="note">Custom: {enquiry.customColour}</span>}
          </dd>
          <dt>Završna obrada</dt>
          <dd>
            {FINISH_NAMES[enquiry.finish]}
            {enquiry.mesh && ", zalijepljeno na mrežice"}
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
          <dd>{enquiry.address ?? "Preuzimanje u radioni"}</dd>
          <dt>Komada</dt>
          <dd>{quote.pieces}</dd>
          <dt>Cijena</dt>
          <dd className="total">{money(quote.total)}</dd>
          <dt>Rok izrade</dt>
          <dd>{quote.leadTimeDays} dana od potvrde</dd>
        </dl>
      </div>
      <p className="message">{quote.message}</p>

      {quote.status === "sent" && (
        <p className="actions">
          <button onClick={() => AcceptQuote({ quoteId })}>Prihvaćam ponudu</button>
          <button className="quiet" onClick={() => DeclineQuote({ quoteId })}>
            Odbijam
          </button>
        </p>
      )}
      {quote.status === "accepted" && (
        <p className="status">
          {order?.shippedAt
            ? `Isporučeno ${day(order.shippedAt)}.`
            : `Hvala vam. Vaše pločice ulaze u izradu i trebale bi biti gotove do ${expected}.`}
        </p>
      )}
      {quote.status === "declined" && <p className="status">Odbili ste ovu ponudu.</p>}
    </section>
  );
}
