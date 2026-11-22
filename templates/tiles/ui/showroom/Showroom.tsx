import { useState } from "react";
import type { PlocicaUKatalogu } from "../../projections/catalogue.ts";
import { About, Contact, Faq } from "./Sections.tsx";
import { COLLECTIONS } from "./content.ts";
import { priceFrom } from "./format.ts";
import { glazeShelf, photoOf } from "./images.ts";
import { STEPS } from "./steps.ts";
import { useCommands, useStore } from "./store.ts";
import cover from "./images/naslovna.jpg";
import { jump } from "./jump.ts";
import { ShapeSheet } from "./ShapeSheet.tsx";

function Collections({
  tiles,
  onInfo,
}: {
  tiles: PlocicaUKatalogu[];
  onInfo: (tileId: string) => void;
}) {
  return (
    <section id="kolekcije" className="collections">
      {COLLECTIONS.map((collection) => {
        const members = tiles.filter(
          (tile) => tile.kolekcija === collection.id,
        );
        if (members.length === 0) {
          return null;
        }
        return (
          <article key={collection.id} className="collection">
            <header>
              <small>{collection.label}</small>
              <h2>{collection.title}</h2>
              <p>{collection.blurb}</p>
            </header>
            <ul className="tiles">
              {members.map((tile) => {
                const photo = photoOf(tile.plocicaId);
                return (
                  <li key={tile.plocicaId}>
                    <button
                      type="button"
                      onClick={() => onInfo(tile.plocicaId)}
                    >
                      {photo ? (
                        <img src={photo} alt={tile.naziv} loading="lazy" />
                      ) : (
                        <span
                          className="swatch"
                          style={{ background: tile.boja }}
                        />
                      )}
                      <span className="name">{tile.naziv}</span>
                      <span className="meta">{priceFrom(tile)}</span>
                      <span className="more">Više informacija</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </article>
        );
      })}
      {tiles.length === 0 && (
        <p className="empty">Katalog je trenutno prazan.</p>
      )}
    </section>
  );
}

function Process() {
  return (
    <section id="proces" className="process">
      <header>
        <h2>Proces narudžbe</h2>
        <p className="lede">
          Od prve fotografije zida do pločica na vašem pragu.
        </p>
      </header>
      <div className="process-body">
        <ol className="steps">
          {STEPS.map((step) => (
            <li key={step.number}>
              <span className="number">{step.number}</span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
                {step.note && <p className="note">{step.note}</p>}
              </div>
            </li>
          ))}
        </ol>
        <figure>
          <img
            src={glazeShelf}
            alt="Police s glazurama i pigmentima u radioni"
            loading="lazy"
          />
          <figcaption>Glazure i pigmenti u radioni u Samoboru</figcaption>
        </figure>
      </div>
    </section>
  );
}

export function Showroom() {
  const tiles = useStore((state) => state.catalogue.plocice);
  const { Navigate } = useCommands();
  const [info, setInfo] = useState<string>();
  const listed = Object.values(tiles).filter((tile) => !tile.povucena);
  const shown = info ? tiles[info] : undefined;

  const order = (tileId?: string) =>
    Navigate({ location: { page: "order", tileId } });

  return (
    <>
      <section className="hero">
        <div>
          <small>Ručno rađene pločice iz Samobora</small>
          <h1>Pločice po vašoj mjeri, boji i obliku.</h1>
          <p>
            Za kuhinje, kupaonice i svaki zid između. Odaberite oblik iz naše
            kolekcije i boje iz karte boja, ili zatražite pločicu po vlastitoj
            zamisli.
          </p>
          <p className="actions">
            <button type="button" onClick={() => order()}>
              Naruči online
            </button>
            <a className="link" href="#kolekcije" onClick={jump}>
              Pogledajte kolekcije
            </a>
          </p>
        </div>
        <img
          src={cover}
          alt="Kuhinjski zid s pločicama Curve u plavoj, oker, terakota i crnoj"
        />
      </section>

      <Collections tiles={listed} onInfo={setInfo} />
      <Process />
      <Faq />
      <About />
      <Contact />

      {shown && (
        <ShapeSheet
          tile={shown}
          action="Naruči online"
          onAction={() => order(shown.plocicaId)}
          onClose={() => setInfo(undefined)}
        />
      )}
    </>
  );
}
