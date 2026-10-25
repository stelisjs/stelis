import { useState } from "react";
import { COLOUR_CHART } from "../../events/colourChart.ts";
import { leastColours, MESH_PER_SQM } from "../../events/estimate.ts";
import type { ListedTile } from "../../events/projection.ts";
import { COLLECTIONS } from "./content.ts";
import { colourRange, perSqm, priceFrom, tierLabel } from "./format.ts";
import { colourwaysOf, galleryOf } from "./images.ts";
import { OrderSteps } from "./OrderSteps.tsx";
import { shapeOf } from "./shapes.ts";
import { useStore } from "./store.ts";
import { ShapeDimensions, ShapeOutline, TilePreview } from "./TileDrawing.tsx";

const RAIL_SCALE = 3.2;

function ShapeChoice({ tile, chosen }: { tile: ListedTile; chosen: boolean }) {
  const shape = shapeOf(tile.tileId);
  return (
    <li>
      <a href={`#/odabir/${tile.tileId}`} aria-current={chosen || undefined}>
        <span className="icon">
          {shape ? (
            <ShapeOutline shape={shape} scale={RAIL_SCALE} />
          ) : (
            <span className="swatch" style={{ background: tile.colour }} />
          )}
        </span>
        <span className="name">{tile.name}</span>
        <span className="meta">{tile.size.split(", ")[0]}</span>
        <span className="meta">{priceFrom(tile)}</span>
      </a>
    </li>
  );
}

function Gallery({ tile }: { tile: ListedTile }) {
  const pictures = galleryOf(tile.tileId, tile.name);
  const [shown, setShown] = useState(0);
  const main = pictures[shown];
  if (!main) return <div className="swatch large" style={{ background: tile.colour }} />;
  return (
    <div className="gallery">
      <img src={main.src} alt={main.alt} />
      {pictures.length > 1 && (
        <ul>
          {pictures.map((picture, index) => (
            <li key={picture.src}>
              <button
                type="button"
                aria-pressed={index === shown}
                aria-label={picture.alt}
                onClick={() => setShown(index)}
              >
                <img src={picture.src} alt="" loading="lazy" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ShapeDetail({ tile }: { tile: ListedTile }) {
  const shape = shapeOf(tile.tileId);
  const collection = COLLECTIONS.find((candidate) => candidate.id === tile.collection);
  const colourways = colourwaysOf(tile.tileId);
  return (
    <>
      <section className="shape-detail" aria-label={tile.name}>
        <Gallery key={tile.tileId} tile={tile} />
        <div className="specs">
          {collection && <small>{collection.title}</small>}
          <h2>{tile.name}</h2>
          <p>{tile.description}</p>
          <dl className="facts">
            <dt>Dimenzija</dt>
            <dd>
              {shape && <ShapeDimensions shape={shape} />}
              <span>{tile.size}</span>
            </dd>
            {shape && (
              <>
                <dt>Shema slaganja</dt>
                <dd className="schemes">
                  {shape.layouts.map((layout) => (
                    <figure key={layout.name}>
                      <TilePreview shape={shape} layout={layout} />
                      <figcaption>{layout.name}</figcaption>
                    </figure>
                  ))}
                </dd>
              </>
            )}
            <dt>Završna obrada</dt>
            <dd>mat i sjajno</dd>
            <dt>Boje</dt>
            <dd>
              {colourRange(leastColours(tile), tile.maxColours)} iz karte s {COLOUR_CHART.length}{" "}
              boja
            </dd>
            <dt>Cijena</dt>
            <dd>
              {tile.pricing.map((tier, index) => {
                const next = tile.pricing[index + 1];
                return (
                  <span key={tier.colours}>
                    {tile.collection === "reljefne" ? "od " : ""}
                    {perSqm(tier.pricePerSqm)}{" "}
                    {tierLabel(tier.colours, next ? next.colours - 1 : tile.maxColours)}
                  </span>
                );
              })}
              {tile.mesh === "optional" && (
                <span className="note">
                  Moguća usluga lijepljenja na mrežice radi lakšeg postavljanja,{" "}
                  {perSqm(MESH_PER_SQM)}
                </span>
              )}
              {tile.mesh === "included" && (
                <span className="note">Lijepljenje na mrežice uključeno je u cijenu</span>
              )}
            </dd>
          </dl>
          <p className="actions">
            <a className="button" href={`#/plocice/${tile.tileId}`}>
              Nastavite na odabir boja
            </a>
          </p>
        </div>
      </section>
      {colourways.length > 0 && (
        <section className="colourways">
          <header>
            <h2>{tile.name} u bojama iz kataloga</h2>
            <p className="hint">
              Kombinacije koje smo već izradili. Svoje boje birate u sljedećem koraku.
            </p>
          </header>
          <ul>
            {colourways.map((colourway) => (
              <li key={colourway.src}>
                <img src={colourway.src} alt={`${tile.name}, ${colourway.alt}`} loading="lazy" />
                <span>{colourway.alt}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function ShapesPage({ tileId }: { tileId?: string }) {
  const tiles = useStore((state) => state.ledger.tiles);
  const listed = Object.values(tiles).filter((tile) => !tile.retired);
  const chosen = listed.find((tile) => tile.tileId === tileId) ?? listed[0];

  return (
    <article className="shapes">
      <OrderSteps current={1} tileId={chosen?.tileId} />
      <header>
        <h1>Odaberite oblik</h1>
        <p className="lede">
          Oblici su nacrtani u istom mjerilu, pa odmah vidite kako se veličine odnose. Odaberite
          oblik za dimenzije, sheme slaganja i primjere boja iz kataloga.
        </p>
      </header>
      <nav className="shape-rail" aria-label="Oblici">
        {COLLECTIONS.map((collection) => {
          const members = listed.filter((tile) => tile.collection === collection.id);
          if (members.length === 0) return null;
          return (
            <div key={collection.id}>
              <small>{collection.title}</small>
              <ul>
                {members.map((tile) => (
                  <ShapeChoice
                    key={tile.tileId}
                    tile={tile}
                    chosen={tile.tileId === chosen?.tileId}
                  />
                ))}
              </ul>
            </div>
          );
        })}
      </nav>
      {chosen ? (
        <ShapeDetail tile={chosen} />
      ) : (
        <p className="empty">Katalog je trenutno prazan.</p>
      )}
    </article>
  );
}
