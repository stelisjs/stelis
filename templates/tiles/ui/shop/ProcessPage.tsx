import { EMAIL } from "./contact.ts";
import { glazeShelf } from "./images.ts";
import { STEPS } from "./steps.ts";

export function ProcessPage() {
  return (
    <article className="process">
      <header>
        <h1>Proces narudžbe</h1>
        <p className="lede">
          Karta boja jedan je od prvih koraka pri odabiru pločica, a cijeli proces izgleda ovako.
        </p>
        <p className="actions">
          <a className="button" href="#/odabir">
            Započnite odabir
          </a>
        </p>
      </header>
      <div className="process-body">
        <ol className="steps">
          {STEPS.map((step) => (
            <li key={step.number}>
              <span className="number">{step.number}</span>
              <div>
                <h2>{step.title}</h2>
                <p>{step.text}</p>
                {step.note && <p className="note">{step.note}</p>}
              </div>
            </li>
          ))}
        </ol>
        <figure>
          <img src={glazeShelf} alt="Police s glazurama i pigmentima u radioni" />
          <figcaption>Glazure i pigmenti u radioni u Samoboru</figcaption>
        </figure>
      </div>
      <section className="visit">
        <h2>Posjet radioni</h2>
        <p>
          Ako želite kartu boja pogledati uživo ili razgovarati o svom projektu, javite nam se kako
          bismo dogovorili termin posjeta radioni.
        </p>
        <p className="actions">
          <a className="button" href={`mailto:${EMAIL}?subject=Posjet radioni`}>
            Dogovorite posjet
          </a>
          <a className="button quiet" href="#/">
            Natrag na katalog
          </a>
        </p>
      </section>
    </article>
  );
}
