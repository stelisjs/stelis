import { useRef, useState } from "react";
import type { ListedTile } from "../../events/projection.ts";
import { About, Contact, Faq, Pillars } from "../shop/Catalogue.tsx";
import { COLLECTIONS } from "../shop/content.ts";
import { priceFrom } from "../shop/format.ts";
import { cover, glazeShelf, photoOf } from "../shop/images.ts";
import { STEPS } from "../shop/steps.ts";
import { useCommands, useStore } from "../shop/store.ts";
import { jump } from "./jump.ts";
import { ShapeSheet } from "./ShapeSheet.tsx";
import { Visualiser } from "./Visualiser.tsx";

function Collections({ tiles, onInfo }: { tiles: ListedTile[]; onInfo: (tileId: string) => void }) {
  return (
    <section id="kolekcije" className="collections">
      {COLLECTIONS.map((collection) => {
        const members = tiles.filter((tile) => tile.collection === collection.id);
        if (members.length === 0) return null;
        return (
          <article key={collection.id} className="collection">
            <header>
              <small>{collection.label}</small>
              <h2>{collection.title}</h2>
              <p>{collection.blurb}</p>
            </header>
            <ul className="tiles">
              {members.map((tile) => {
                const photo = photoOf(tile.tileId);
                return (
                  <li key={tile.tileId}>
                    <button type="button" onClick={() => onInfo(tile.tileId)}>
                      {photo ? (
                        <img src={photo} alt={tile.name} loading="lazy" />
                      ) : (
                        <span className="swatch" style={{ background: tile.colour }} />
                      )}
                      <span className="name">{tile.name}</span>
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
      {tiles.length === 0 && <p className="empty">Katalog je trenutno prazan.</p>}
    </section>
  );
}

function Process() {
  return (
    <section id="proces" className="process">
      <header>
        <h2>Proces narudžbe</h2>
        <p className="lede">Od prve fotografije zida do pločica na vašem pragu.</p>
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
          <img src={glazeShelf} alt="Police s glazurama i pigmentima u radioni" loading="lazy" />
          <figcaption>Glazure i pigmenti u radioni u Samoboru</figcaption>
        </figure>
      </div>
    </section>
  );
}

export function Showroom({ tileId, enquiring }: { tileId?: string; enquiring: boolean }) {
  const tiles = useStore((state) => state.ledger.tiles);
  const { Navigate } = useCommands();
  const [opened, setOpened] = useState(false);
  const [info, setInfo] = useState<string>();
  const visualiser = useRef<HTMLElement>(null);
  const listed = Object.values(tiles).filter((tile) => !tile.retired);
  const shown = info ? tiles[info] : undefined;

  const tryOn = (id?: string) => {
    setOpened(true);
    setInfo(undefined);
    if (id) Navigate({ location: { page: "tile", tileId: id } });
    visualiser.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <>
      <section className="hero">
        <div>
          <small>Ručno rađene pločice iz Samobora</small>
          <h1>Kako bi izgledale u vašem prostoru?</h1>
          <p>
            Svaka pločica prolazi kroz ručni proces izrade. Pošaljite nam fotografiju svog zida i
            pogledajte ih složene na njemu prije nego što zatražite ponudu.
          </p>
          <p className="actions">
            <button type="button" onClick={() => tryOn()}>
              Isprobajte u svom prostoru
            </button>
            <a className="button quiet" href="#kolekcije" onClick={jump}>
              Pogledajte kolekcije
            </a>
          </p>
        </div>
        <img src={cover} alt="Fish scale pločice u nijansama plave i zelene" />
      </section>

      <Pillars />

      <section id="vas-prostor" ref={visualiser} className="visualiser">
        <Visualiser
          tileId={tileId}
          enquiring={enquiring}
          open={opened || tileId !== undefined}
          onOpen={() => tryOn()}
          onInfo={setInfo}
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
          onTry={() => tryOn(shown.tileId)}
          onClose={() => setInfo(undefined)}
        />
      )}
    </>
  );
}
