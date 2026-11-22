import { EMAIL, INSTAGRAM, INSTAGRAM_URL } from "./contact.ts";
import { FAQ } from "./content.ts";
import { founders, workshop } from "./images.ts";

export function Faq() {
  return (
    <section className="faq">
      <h2>Najčešća pitanja</h2>
      <dl>
        {FAQ.map(({ q, a }) => (
          <div key={q}>
            <dt>{q}</dt>
            <dd>{a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function About() {
  return (
    <section id="o-nama" className="about">
      <div>
        <h2>O nama</h2>
        <p>
          Mi smo Lorena i Mihael, duo iza studija Pločica. Kroz spoj kreativnog
          i tehničkog pristupa razvijamo keramičke pločice.
        </p>
        <p>
          Lorena dolazi iz umjetničkog svijeta i fokus stavlja na formu, boju,
          kompoziciju i detalje, dok Mihael razvija proizvodni proces i tehničku
          izvedbu koja omogućuje da svaka ideja zaživi u prostoru.
        </p>
        <p>
          <strong>
            Vjerujemo da kreativnost nije rezervirana samo za umjetnike i
            dizajnere.
          </strong>{" "}
          Kroz handmade proces i mogućnost kombiniranja boja i formata stvaramo
          pločice koje ljudima daju slobodu da oblikuju prostor na osoban način.
        </p>
      </div>
      <img src={founders} alt="Lorena i Mihael u radioni" loading="lazy" />
    </section>
  );
}

export function Contact() {
  return (
    <section className="contact">
      <img
        src={workshop}
        alt="Uzorci pločica na polici u radioni"
        loading="lazy"
      />
      <div>
        <h2>Stvorimo nešto zajedno</h2>
        <p>
          Ako imate pitanje, želite savjet oko odabira pločica ili planirate
          custom projekt, javite nam se. Kartu boja možete pogledati i uživo:
          dogovorimo termin posjeta radioni.
        </p>
        <p className="links">
          <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
          <a href={INSTAGRAM_URL}>@{INSTAGRAM}</a>
        </p>
      </div>
    </section>
  );
}
