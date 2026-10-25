import type { ListedTile } from "../../events/projection.ts";
import { COLLECTIONS } from "../shop/content.ts";
import { colourwaysOf } from "../shop/images.ts";
import { Gallery, ShapeFacts } from "../shop/ShapesPage.tsx";

export function ShapeSheet({
  tile,
  onTry,
  onClose,
}: {
  tile: ListedTile;
  onTry: () => void;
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
              <button type="button" onClick={onTry}>
                Isprobajte u svom prostoru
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
