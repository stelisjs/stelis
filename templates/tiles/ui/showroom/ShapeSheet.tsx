import { useState } from "react";
import { COLOUR_CHART } from "../../domain/colourChart.ts";
import { leastColours, MESH_PER_SQM } from "../../domain/estimate.ts";
import type { ListedTile } from "../../projections/catalogue.ts";
import { COLLECTIONS } from "./content.ts";
import { colourRange, perSqm, tierLabel } from "./format.ts";
import { colourwaysOf, galleryOf } from "./images.ts";
import { shapeOf } from "../../domain/shapes.ts";
import { ShapeDimensions, TilePreview } from "../TileDrawing.tsx";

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

function ShapeFacts({ tile }: { tile: ListedTile }) {
  const shape = shapeOf(tile.tileId);
  return (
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
        {colourRange(leastColours(tile), tile.maxColours)} iz karte s {COLOUR_CHART.length} boja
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
            Moguća usluga lijepljenja na mrežice radi lakšeg postavljanja, {perSqm(MESH_PER_SQM)}
          </span>
        )}
        {tile.mesh === "included" && (
          <span className="note">Lijepljenje na mrežice uključeno je u cijenu</span>
        )}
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
  tile: ListedTile;
  action: string;
  onAction: () => void;
  onClose: () => void;
}) {
  const collection = COLLECTIONS.find((candidate) => candidate.id === tile.collection);
  const colourways = colourwaysOf(tile.tileId);
  return (
    <div
      className="sheet-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="sheet shape-sheet"
        role="dialog"
        aria-modal
        aria-labelledby="shape-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      >
        <button type="button" className="close" aria-label="Zatvori" onClick={onClose} autoFocus>
          ×
        </button>
        <div className="shape-detail">
          <Gallery tile={tile} />
          <div className="specs">
            {collection && <small>{collection.title}</small>}
            <h2 id="shape-title">{tile.name}</h2>
            <p>{tile.description}</p>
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
                  <img src={colourway.src} alt={`${tile.name}, ${colourway.alt}`} loading="lazy" />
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
