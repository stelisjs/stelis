import { STAGE_NAMES } from "../../domain/labels.ts";
import { stageOf } from "../../domain/stage.ts";
import type { Customer } from "../../projections/clients.ts";
import { day } from "../../utils/format.ts";
import { moment } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

export function Clients({ customerId }: { customerId?: string }) {
  const customers = useStore((state) => state.clients.customers);
  const list = Object.values(customers).reverse();
  return (
    <div className="split">
      <ul className="index">
        {list.map((customer) => (
          <li key={customer.customerId}>
            <a
              href={`#/clients/${customer.customerId}`}
              aria-current={customer.customerId === customerId}
            >
              <strong>{customer.name}</strong>
              <span>{customer.email}</span>
            </a>
          </li>
        ))}
        {list.length === 0 && <li className="empty">Još nema klijenata.</li>}
      </ul>
      <section className="detail">
        {customerId && customers[customerId] ? (
          <ClientDetail customer={customers[customerId]} />
        ) : (
          <p className="empty">Odaberite klijenta.</p>
        )}
      </section>
    </div>
  );
}

function ClientDetail({ customer }: { customer: Customer }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const { AddNote, ShipSample } = useCommands();
  const { customerId } = customer;
  const notes = clients.notes.filter((note) => note.customerId === customerId).reverse();
  const samples = Object.values(clients.samples).filter((s) => s.customerId === customerId);
  const enquiries = Object.values(sales.enquiries).filter((e) => e.customerId === customerId);

  return (
    <>
      <h1>{customer.name}</h1>
      <p>
        <a href={`mailto:${customer.email}`}>{customer.email}</a>
      </p>

      <h2>Bilješke</h2>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          AddNote({
            customerId,
            text: new FormData(form).get("text") as string,
          });
          form.reset();
        }}
      >
        <input name="text" placeholder="Poziv, posjet, želje…" required pattern=".*\S.*" />
        <button>Dodaj bilješku</button>
      </form>
      <ul className="notes">
        {notes.map((note) => (
          <li key={note.noteId}>
            <time>{moment(note.at)}</time>
            {note.text}
          </li>
        ))}
      </ul>

      <h2>Uzorci</h2>
      <ul className="rows">
        {samples.map((sample) => (
          <li key={sample.sampleId}>
            <span>{catalogue.tiles[sample.tileId]?.name}</span>
            {sample.shippedAt ? (
              <em>poslano {day(sample.shippedAt)}</em>
            ) : (
              <button onClick={() => ShipSample({ sampleId: sample.sampleId })}>
                Označi kao poslano
              </button>
            )}
          </li>
        ))}
        {samples.length === 0 && <li className="empty">Nema uzoraka.</li>}
      </ul>

      <h2>Upiti</h2>
      <ul className="rows">
        {enquiries.map((enquiry) => (
          <li key={enquiry.enquiryId}>
            <a href={`#/enquiries/${enquiry.enquiryId}`}>
              {catalogue.tiles[enquiry.tileId]?.name}, {enquiry.areaSqm} m²
            </a>
            <em className="stage">{STAGE_NAMES[stageOf(sales, production, enquiry)]}</em>
          </li>
        ))}
        {enquiries.length === 0 && <li className="empty">Nema upita.</li>}
      </ul>
    </>
  );
}
