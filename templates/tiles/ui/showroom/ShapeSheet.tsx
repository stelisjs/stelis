import { useState } from "react";
import { COLOUR_CHART } from "../../domain/colourChart.ts";
import { leastColours } from "../../domain/estimate.ts";
import type { PlocicaUKatalogu } from "../../projections/catalogue.ts";
import { COLLECTIONS } from "./content.ts";
import { colourRange, perSqm, tierLabel } from "./format.ts";
import { colourwaysOf, galleryOf } from "./images.ts";
import { shapeOf } from "../../domain/shapes.ts";
import { ShapeDimensions, TilePreview } from "../TileDrawing.tsx";

function Gallery({ tile }: { tile: PlocicaUKatalogu }) {
  const pictures = galleryOf(tile.plocicaId, tile.naziv);
  const [shown, setShown] = useState(0);
  const main = pictures[shown];
  if (!main) {
    return <div className="swatch large" style={{ background: tile.boja }} />;
  }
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

function ShapeFacts({ tile }: { tile: PlocicaUKatalogu }) {
  const shape = shapeOf(tile.plocicaId);
  return (
    <dl className="facts">
      <dt>Dimenzija</dt>
      <dd>
        {shape && <ShapeDimensions shape={shape} />}
        <span>{tile.dimenzije}</span>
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
        {colourRange(leastColours(tile), tile.najviseBoja)} iz karte s{" "}
        {COLOUR_CHART.length} boja
      </dd>
      <dt>Cijena</dt>
      <dd>
        {tile.cijene.map((tier, index) => {
          const next = tile.cijene[index + 1];
          return (
            <span key={tier.brojBoja}>
              {tile.kolekcija === "reljefne" ? "od " : ""}
              {perSqm(tier.cijenaPoM2)}{" "}
              {tierLabel(
                tier.brojBoja,
                next ? next.brojBoja - 1 : tile.najviseBoja,
              )}
            </span>
          );
        })}
      </dd>
    </dl>
  );
}

export function ShapeSheet({
  tile,
  action,
  onAction,
  onClose,
}: {
  tile: PlocicaUKatalogu;
  action: string;
  onAction: () => void;
  onClose: () => void;
}) {
  const collection = COLLECTIONS.find(
    (candidate) => candidate.id === tile.kolekcija,
  );
  const colourways = colourwaysOf(tile.plocicaId);
  return (
    <div
      className="sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="sheet shape-sheet"
        role="dialog"
        aria-modal
        aria-labelledby="shape-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onClose();
          }
        }}
      >
        <button
          type="button"
          className="close"
          aria-label="Zatvori"
          onClick={onClose}
          autoFocus
        >
          ×
        </button>
        <div className="shape-detail">
          <Gallery tile={tile} />
          <div className="specs">
            {collection && <small>{collection.title}</small>}
            <h2 id="shape-title">{tile.naziv}</h2>
            <p>{tile.opis}</p>
            <ShapeFacts tile={tile} />
            <p className="actions">
              <button type="button" onClick={onAction}>
                {action}
              </button>
            </p>
          </div>
        </div>
        {colourways.length > 0 && (
          <section className="colourways">
            <h3>U bojama iz kataloga</h3>
            <ul>
              {colourways.map((colourway) => (
                <li key={colourway.src}>
                  <img
                    src={colourway.src}
                    alt={`${tile.naziv}, ${colourway.alt}`}
                    loading="lazy"
                  />
                  <span>{colourway.alt}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
