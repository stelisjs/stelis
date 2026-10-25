import { COLOUR_CHART } from "../../events/colourChart.ts";
import type { ListedTile } from "../../events/projection.ts";
import { ColourChart } from "./ColourChart.tsx";
import { EMAIL, INSTAGRAM, INSTAGRAM_URL } from "./contact.ts";
import { COLLECTIONS, FAQ } from "./content.ts";
import { priceFrom } from "./format.ts";
import { cover, founders, kitchen, photoOf, workshop } from "./images.ts";
import { STEPS } from "./steps.ts";
import { useStore } from "./store.ts";

function TileCard({ tile }: { tile: ListedTile }) {
  const photo = photoOf(tile.tileId);
  return (
    <li>
      <a href={`#/odabir/${tile.tileId}`}>
        {photo ? (
          <img src={photo} alt={tile.name} loading="lazy" />
        ) : (
          <span className="swatch" style={{ background: tile.colour }} />
        )}
        <span className="name">{tile.name}</span>
        <span className="meta">{tile.size}</span>
        <span className="meta">{priceFrom(tile)}</span>
      </a>
    </li>
  );
}

export function Pillars() {
  return (
    <section className="pillars">
      <div>
        <h2>Ručni rad. Osjeti se.</h2>
        <p>
          Ne kupujete gotov, generičan proizvod, već sudjelujete u procesu stvaranja kroz odabir
          svakog detalja: boja, finiš, konačni dojam.
        </p>
      </div>
      <div>
        <h2>Rezultat koji nadilazi očekivanja</h2>
        <p>
          Kupci često tek pri postavljanju do kraja vide puni efekt, i tada dolazi onaj pravi „wow“.
        </p>
      </div>
      <div>
        <h2>Iz radione u Samoboru</h2>
        <p>Svaka narudžba nastaje ručno u našoj radioni. Rok izrade najčešće je 6 do 8 tjedana.</p>
      </div>
    </section>
  );
}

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
          Mi smo Lorena i Mihael, duo iza studija Pločica. Kroz spoj kreativnog i tehničkog pristupa
          razvijamo keramičke pločice.
        </p>
        <p>
          Lorena dolazi iz umjetničkog svijeta i fokus stavlja na formu, boju, kompoziciju i
          detalje, dok Mihael razvija proizvodni proces i tehničku izvedbu koja omogućuje da svaka
          ideja zaživi u prostoru.
        </p>
        <p>
          <strong>Vjerujemo da kreativnost nije rezervirana samo za umjetnike i dizajnere.</strong>{" "}
          Kroz handmade proces i mogućnost kombiniranja boja i formata stvaramo pločice koje ljudima
          daju slobodu da oblikuju prostor na osoban način.
        </p>
      </div>
      <img src={founders} alt="Lorena i Mihael u radioni" loading="lazy" />
    </section>
  );
}

export function Contact() {
  return (
    <section className="contact">
      <img src={workshop} alt="Uzorci pločica na polici u radioni" loading="lazy" />
      <div>
        <h2>Stvorimo nešto zajedno</h2>
        <p>
          Ako imate pitanje, želite savjet oko odabira pločica ili planirate custom projekt, javite
          nam se. Kartu boja možete pogledati i uživo: dogovorimo termin posjeta radioni.
        </p>
        <p className="links">
          <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
          <a href={INSTAGRAM_URL}>@{INSTAGRAM}</a>
        </p>
      </div>
    </section>
  );
}

export function Catalogue() {
  const tiles = useStore((state) => state.ledger.tiles);
  const listed = Object.values(tiles).filter((tile) => !tile.retired);
  return (
    <>
      <section className="hero">
        <div>
          <small>Katalog 2026.</small>
          <h1>Gdje detalji postaju ono što svi primjete</h1>
          <p>
            Svaka pločica prolazi kroz ručni proces izrade. Male razlike u teksturi i nijansama dio
            su procesa. To je ono što svaku pločicu čini jedinstvenom.
          </p>
          <p className="actions">
            <a className="button" href="#/odabir">
              Odaberite svoje pločice
            </a>
            <a className="button quiet" href="#/proces">
              Kako naručiti
            </a>
          </p>
        </div>
        <img src={cover} alt="Fish scale pločice u nijansama plave i zelene" />
      </section>

      <Pillars />

      <section id="kolekcije" className="collections">
        {COLLECTIONS.map((collection) => {
          const members = listed.filter((tile) => tile.collection === collection.id);
          return (
            <article key={collection.id} className="collection">
              <header>
                <small>{collection.label}</small>
                <h2>{collection.title}</h2>
                <p>{collection.blurb}</p>
              </header>
              <ul className="tiles">
                {members.map((tile) => (
                  <TileCard key={tile.tileId} tile={tile} />
                ))}
              </ul>
              {members.length === 0 && <p className="empty">Trenutno ništa nije u ponudi.</p>}
            </article>
          );
        })}
        {listed.length === 0 && <p className="empty">Katalog je trenutno prazan.</p>}
      </section>

      <section id="karta-boja" className="chart-section">
        <header>
          <h2>Karta boja</h2>
          <p>
            Sve pločice iz ponude moguće je izraditi u nekoj od {COLOUR_CHART.length} boja iz karte
            boja. Boje birate na stranici pločice, prije slanja upita.
          </p>
        </header>
        <ColourChart />
        <aside>
          <h3>Posebna opcija: prilagodba boja prema prostoru</h3>
          <p>
            Po potrebi razvijamo pločice u točno određenom tonu kako bi se uskladile s kuhinjom,
            namještajem ili drugim elementima interijera. Uz nadoplatu, ovisno o projektu.
          </p>
        </aside>
      </section>

      <section className="process-teaser">
        <img src={kitchen} alt="Arabesque pločice u kuhinji" loading="lazy" />
        <div>
          <h2>Proces narudžbe</h2>
          <ol>
            {STEPS.map((step) => (
              <li key={step.number}>
                <span className="number">{step.number}</span>
                <span>{step.title}</span>
              </li>
            ))}
          </ol>
          <a className="button" href="#/proces">
            Kako izgleda svaki korak
          </a>
        </div>
      </section>

      <Faq />
      <About />
      <Contact />
    </>
  );
}
