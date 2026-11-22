import { stageOf, type Faza } from "../../domain/stage.ts";
import type { Proizvodnja } from "../../projections/production.ts";
import type { Upit, Prodaja } from "../../projections/sales.ts";
import { ColourDots } from "./ColourDots.tsx";
import { FINISH_NAMES } from "../../domain/labels.ts";
import { STEPS } from "./steps.ts";
import { useStore } from "./store.ts";

const STEP_OF_STAGE: Record<Faza, number> = {
  novo: 3,
  "u pripremi": 3,
  ponudeno: 3,
  odbijeno: 3,
  "u izradi": 4,
  isporuceno: 5,
  otkazano: 4,
};

function Progress({ stage }: { stage: Faza }) {
  const current = STEP_OF_STAGE[stage];
  return (
    <ol className="progress" aria-label="Faza narudžbe">
      {STEPS.map((step, index) => {
        const number = index + 1;
        const state =
          (stage === "odbijeno" || stage === "otkazano") && number === current
            ? "declined"
            : number < current
              ? "done"
              : number === current
                ? "current"
                : "ahead";
        return (
          <li
            key={step.number}
            className={state}
            aria-current={state === "current" || undefined}
          >
            <span className="number">{step.number}</span>
            <span>{step.title}</span>
          </li>
        );
      })}
    </ol>
  );
}

function enquiryStatus(sales: Prodaja, production: Proizvodnja, enquiry: Upit) {
  const quote = enquiry.ponudaId ? sales.ponude[enquiry.ponudaId] : undefined;
  if (!quote || quote.status === "nacrt") {
    return <span>Pripremamo vašu ponudu.</span>;
  }
  const link = <a href={`/ponude/${quote.ponudaId}`}>Pogledajte ponudu</a>;
  if (quote.status === "poslana") {
    return <span>Ponuda je spremna. {link}</span>;
  }
  if (quote.status === "odbijena") {
    return <span>Odbili ste ponudu. {link}</span>;
  }
  const order = quote.narudzbaId
    ? production.narudzbe[quote.narudzbaId]
    : undefined;
  return (
    <span>
      {order?.otkazana
        ? "Narudžba je otkazana."
        : order?.isporucena
          ? "Vaše pločice su isporučene."
          : "Vaše pločice su u izradi."}{" "}
      {link}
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
  const customer = clients.klijenti[customerId];
  if (!customer) {
    return <p className="empty">Još vas nemamo u evidenciji.</p>;
  }

  const samples = Object.values(clients.uzorci).filter(
    (s) => s.klijentId === customerId,
  );
  const enquiries = Object.values(sales.upiti).filter(
    (e) => e.klijentId === customerId,
  );

  return (
    <section className="customer">
      <a href="/" className="back">
        ← {home}
      </a>
      <h1>{customer.ime}</h1>
      <p className="lede">
        Dobar dan! Sačuvajte adresu ove stranice: ovdje pratite svoje uzorke i
        ponude dok ih pripremamo, a ovdje ćete ponudu i prihvatiti.
      </p>

      <h2>Uzorci</h2>
      {samples.length === 0 && <p className="empty">Niste zatražili uzorak.</p>}
      <ul className="list">
        {samples.map((sample) => (
          <li key={sample.uzorakId}>
            <strong>{catalogue.plocice[sample.plocicaId]?.naziv}</strong>
            <span>{sample.poslan ? "Poslano poštom" : "Pakiramo"}</span>
          </li>
        ))}
      </ul>

      <h2>Upiti i ponude</h2>
      {enquiries.length === 0 && (
        <p className="empty">Niste zatražili ponudu.</p>
      )}
      <ul className="enquiries">
        {enquiries.map((enquiry) => (
          <li key={enquiry.upitId}>
            <div className="summary">
              <strong>
                {catalogue.plocice[enquiry.plocicaId]?.naziv},{" "}
                {enquiry.povrsinaM2} m²
              </strong>
              <span>
                <ColourDots codes={enquiry.boje} />,{" "}
                {FINISH_NAMES[enquiry.povrsina]}
                {enquiry.slaganje && `, ${enquiry.slaganje}`}
                {enquiry.posebnaBoja &&
                  `, custom nijansa: ${enquiry.posebnaBoja}`}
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
