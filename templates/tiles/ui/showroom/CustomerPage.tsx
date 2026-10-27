import { stageOf, type Stage } from "../../domain/stage.ts";
import type { Production } from "../../projections/production.ts";
import type { Enquiry, Sales } from "../../projections/sales.ts";
import { ColourDots } from "./ColourDots.tsx";
import { FINISH_NAMES } from "../../domain/labels.ts";
import { STEPS } from "./steps.ts";
import { useStore } from "./store.ts";

const STEP_OF_STAGE: Record<Stage, number> = {
  new: 3,
  drafting: 3,
  quoted: 3,
  declined: 3,
  "in production": 4,
  shipped: 5,
};

function Progress({ stage }: { stage: Stage }) {
  const current = STEP_OF_STAGE[stage];
  return (
    <ol className="progress" aria-label="Faza narudžbe">
      {STEPS.map((step, index) => {
        const number = index + 1;
        const state =
          stage === "declined" && number === current
            ? "declined"
            : number < current
              ? "done"
              : number === current
                ? "current"
                : "ahead";
        return (
          <li key={step.number} className={state} aria-current={state === "current" || undefined}>
            <span className="number">{step.number}</span>
            <span>{step.title}</span>
          </li>
        );
      })}
    </ol>
  );
}

function enquiryStatus(sales: Sales, production: Production, enquiry: Enquiry) {
  const quote = enquiry.quoteId ? sales.quotes[enquiry.quoteId] : undefined;
  if (!quote || quote.status === "draft") return <span>Pripremamo vašu ponudu.</span>;
  const link = <a href={`#/ponude/${quote.quoteId}`}>Pogledajte ponudu</a>;
  if (quote.status === "sent") return <span>Ponuda je spremna. {link}</span>;
  if (quote.status === "declined") return <span>Odbili ste ponudu. {link}</span>;
  const order = quote.orderId ? production.orders[quote.orderId] : undefined;
  return (
    <span>
      {order?.shippedAt ? "Vaše pločice su isporučene." : "Vaše pločice su u izradi."} {link}
    </span>
  );
}

export function CustomerPage({
  customerId,
  home = "Katalog",
}: {
  customerId: string;
  home?: string;
}) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const sales = useStore((state) => state.sales);
  const production = useStore((state) => state.production);
  const customer = clients.customers[customerId];
  if (!customer) return <p className="empty">Još vas nemamo u evidenciji.</p>;

  const samples = Object.values(clients.samples).filter((s) => s.customerId === customerId);
  const enquiries = Object.values(sales.enquiries).filter((e) => e.customerId === customerId);

  return (
    <section className="customer">
      <a href="#/" className="back">
        ← {home}
      </a>
      <h1>{customer.name}</h1>
      <p className="lede">
        Dobar dan! Sačuvajte adresu ove stranice: ovdje pratite svoje uzorke i ponude dok ih
        pripremamo, a ovdje ćete ponudu i prihvatiti.
      </p>

      <h2>Uzorci</h2>
      {samples.length === 0 && <p className="empty">Niste zatražili uzorak.</p>}
      <ul className="list">
        {samples.map((sample) => (
          <li key={sample.sampleId}>
            <strong>{catalogue.tiles[sample.tileId]?.name}</strong>
            <span>{sample.shippedAt ? "Poslano poštom" : "Pakiramo"}</span>
          </li>
        ))}
      </ul>

      <h2>Upiti i ponude</h2>
      {enquiries.length === 0 && <p className="empty">Niste zatražili ponudu.</p>}
      <ul className="enquiries">
        {enquiries.map((enquiry) => (
          <li key={enquiry.enquiryId}>
            <div className="summary">
              <strong>
                {catalogue.tiles[enquiry.tileId]?.name}, {enquiry.areaSqm} m²
              </strong>
              <span>
                <ColourDots codes={enquiry.colours} />, {FINISH_NAMES[enquiry.finish]}
                {enquiry.layout && `, ${enquiry.layout}`}
                {enquiry.mesh && ", na mrežici"}
                {enquiry.customColour && `, custom nijansa: ${enquiry.customColour}`}
              </span>
              {enquiryStatus(sales, production, enquiry)}
            </div>
            <Progress stage={stageOf(sales, production, enquiry)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
