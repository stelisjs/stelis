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
  const { PrihvatiPonudu, OdbijiPonudu } = useCommands();
  const quote = sales.ponude[quoteId];
  const enquiry = quote && sales.upiti[quote.upitId];
  const customer = enquiry && clients.klijenti[enquiry.klijentId];
  const tile = enquiry && catalogue.plocice[enquiry.plocicaId];
  if (!quote || !enquiry || !customer || !tile || quote.status === "nacrt") {
    return <p className="empty">Ta ponuda još nije spremna.</p>;
  }

  const order = quote.narudzbaId
    ? production.narudzbe[quote.narudzbaId]
    : undefined;
  const expected =
    quote.odlucena &&
    day(
      new Date(
        Date.parse(quote.odlucena) + quote.rokIzradeDana * DAY_MS,
      ).toISOString(),
    );
  const photo = photoOf(tile.plocicaId);

  return (
    <section className="quote">
      <a href={`/klijenti/${customer.klijentId}`} className="back">
        ← Vaša stranica
      </a>
      <h1>Ponuda</h1>
      <p className="lede">
        {customer.ime}
        {quote.poslana && `, ${day(quote.poslana)}`}
      </p>
      <div className="tile-hero">
        {photo ? (
          <img src={photo} alt={tile.naziv} />
        ) : (
          <div className="swatch large" style={{ background: tile.boja }} />
        )}
        <dl className="facts">
          <dt>Pločica</dt>
          <dd>{tile.naziv}</dd>
          <dt>Boje</dt>
          <dd>
            <ColourDots codes={enquiry.boje} />
            {enquiry.posebnaBoja && (
              <span className="note">Custom: {enquiry.posebnaBoja}</span>
            )}
          </dd>
          <dt>Završna obrada</dt>
          <dd>{FINISH_NAMES[enquiry.povrsina]}</dd>
          {enquiry.slaganje && (
            <>
              <dt>Slaganje</dt>
              <dd>{enquiry.slaganje}</dd>
            </>
          )}
          <dt>Površina</dt>
          <dd>{enquiry.povrsinaM2} m²</dd>
          <dt>Isporuka</dt>
          <dd>{enquiry.adresa ?? "Preuzimanje u radioni"}</dd>
          <dt>Komada</dt>
          <dd>{quote.komada}</dd>
          <dt>Cijena</dt>
          <dd className="total">{money(quote.ukupno)}</dd>
          <dt>Rok izrade</dt>
          <dd>{quote.rokIzradeDana} dana od potvrde</dd>
        </dl>
      </div>
      <p className="message">{quote.poruka}</p>

      {quote.status === "poslana" && (
        <p className="actions">
          <button onClick={() => PrihvatiPonudu({ ponudaId: quoteId })}>
            Prihvaćam ponudu
          </button>
          <button
            className="quiet"
            onClick={() => OdbijiPonudu({ ponudaId: quoteId })}
          >
            Odbijam
          </button>
        </p>
      )}
      {quote.status === "prihvacena" && (
        <p className="status">
          {order?.otkazana
            ? "Narudžba je otkazana."
            : order?.isporucena
              ? `Isporučeno ${day(order.isporucena)}.`
              : `Hvala vam. Vaše pločice ulaze u izradu i trebale bi biti gotove do ${expected}.`}
        </p>
      )}
      {quote.status === "odbijena" && (
        <p className="status">Odbili ste ovu ponudu.</p>
      )}
    </section>
  );
}
