import { useState } from "react";
import { Info } from "lucide-react";
import { chartColour, COLOUR_CHART } from "../../events/colourChart.ts";
import { leastColours, tierFor } from "../../events/estimate.ts";
import type { ListedTile } from "../../events/projection.ts";
import type { Finish } from "../../events/schema.ts";
import { COLLECTIONS } from "../shop/content.ts";
import { FINISH_NAMES, perSqm, priceFrom } from "../shop/format.ts";
import { photoOf } from "../shop/images.ts";
import type { Layout, Shape } from "../shop/shapes.ts";
import { TilePreview } from "../shop/TileDrawing.tsx";
import { colourOrder } from "./defaults.ts";

const hex = (code: string) => chartColour(code)?.hex ?? "transparent";

function slotName(shape: Shape | undefined, index: number, count: number): string {
  if (shape?.motifs.length) {
    if (index === 0) return "Podloga";
    return count > 2 ? `Motiv ${index}` : "Motiv";
  }
  return count > 1 ? `Boja ${index + 1}` : "Boja";
}

function Segmented<Option extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string;
  options: [Option, string][];
  value: Option;
  onChange: (option: Option) => void;
}) {
  return (
    <fieldset className="segmented">
      <legend>{legend}</legend>
      <div>
        {options.map(([option, label]) => (
          <label key={option}>
            <input
              type="radio"
              name={legend}
              checked={option === value}
              onChange={() => onChange(option)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Shapes({
  tiles,
  chosen,
  onShape,
  onInfo,
}: {
  tiles: ListedTile[];
  chosen?: string;
  onShape: (tileId: string) => void;
  onInfo: (tileId: string) => void;
}) {
  return (
    <ul className="shape-grid">
      {tiles.map((tile) => {
        const photo = photoOf(tile.tileId);
        return (
          <li key={tile.tileId}>
            <button
              type="button"
              aria-pressed={tile.tileId === chosen}
              onClick={() => onShape(tile.tileId)}
            >
              {photo ? (
                <img src={photo} alt="" loading="lazy" />
              ) : (
                <span className="swatch" style={{ background: tile.colour }} />
              )}
              <span className="name">{tile.name}</span>
              <small>{priceFrom(tile)}</small>
            </button>
            <button
              type="button"
              className="info"
              aria-label={`Više o obliku ${tile.name}`}
              onClick={() => onInfo(tile.tileId)}
            >
              <Info aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Colours({
  tile,
  shape,
  colours,
  onColours,
}: {
  tile: ListedTile;
  shape?: Shape;
  colours: string[];
  onColours: (colours: string[]) => void;
}) {
  const [active, setActive] = useState<number>();
  const least = leastColours(tile);

  const pick = (code: string) => {
    if (active === undefined) return;
    const next = [...colours];
    const taken = next.indexOf(code);
    if (taken >= 0) next[taken] = next[active]!;
    next[active] = code;
    onColours(next);
  };
  const add = () => {
    const code = colourOrder(tile).find((candidate) => !colours.includes(candidate));
    if (!code) return;
    onColours([...colours, code]);
    setActive(colours.length);
  };
  const remove = (index: number) => {
    onColours(colours.filter((_, other) => other !== index));
    setActive(undefined);
  };

  return (
    <>
      <ol className="slots">
        {colours.map((code, index) => {
          const name = slotName(shape, index, colours.length);
          return (
            <li key={index}>
              <button
                type="button"
                className="slot"
                aria-pressed={index === active}
                aria-label={`${name}, boja ${code}`}
                onClick={() => setActive(index === active ? undefined : index)}
              >
                <span className="swatch" style={{ background: hex(code) }} />
                <span className="slot-name">{name}</span>
                <span className="code">{code}</span>
              </button>
              {colours.length > least && (
                <button
                  type="button"
                  className="remove"
                  aria-label={`Ukloni boju ${code}`}
                  onClick={() => remove(index)}
                >
                  ×
                </button>
              )}
            </li>
          );
        })}
        {colours.length < tile.maxColours && (
          <li>
            <button type="button" className="slot add" onClick={add}>
              <span className="swatch">+</span>
              <span className="slot-name">Dodaj boju</span>
            </button>
          </li>
        )}
      </ol>
      {active === undefined ? (
        <p className="hint">Dodirnite boju da je zamijenite nekom iz karte boja.</p>
      ) : (
        <ul
          className="palette"
          aria-label={`Karta boja: ${slotName(shape, active, colours.length)}`}
        >
          {COLOUR_CHART.map(({ code, hex }) => (
            <li key={code}>
              <button
                type="button"
                aria-label={`Boja ${code}`}
                aria-pressed={colours[active] === code}
                className={colours.includes(code) ? "used" : undefined}
                style={{ background: hex }}
                onClick={() => pick(code)}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function Picker({
  tiles,
  tile,
  shape,
  layout,
  colours,
  finish,
  note,
  busy,
  rendered,
  onShape,
  onInfo,
  onColours,
  onFinish,
  onLayout,
  onNote,
  onVisualise,
  onEnquire,
}: {
  tiles: Record<string, ListedTile>;
  tile?: ListedTile;
  shape?: Shape;
  layout?: Layout;
  colours: string[];
  finish: Finish;
  note: string;
  busy: boolean;
  rendered: boolean;
  onShape: (tileId: string) => void;
  onInfo: (tileId: string) => void;
  onColours: (colours: string[]) => void;
  onFinish: (finish: Finish) => void;
  onLayout: (index: number) => void;
  onNote: (note: string) => void;
  onVisualise: () => void;
  onEnquire: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const listed = COLLECTIONS.flatMap((collection) =>
    Object.values(tiles).filter((t) => !t.retired && t.collection === collection.id),
  );
  const shapesOpen = !tile || choosing;

  return (
    <aside className="panel" aria-label="Vaš odabir">
      <section className="step">
        <header>
          <span className="number">01</span>
          <h3>Oblik</h3>
          {!shapesOpen && (
            <>
              <span className="value">{tile.name}</span>
              <button type="button" className="link" onClick={() => onInfo(tile.tileId)}>
                Više
              </button>
              <button type="button" className="link" onClick={() => setChoosing(true)}>
                Promijeni
              </button>
            </>
          )}
        </header>
        {shapesOpen && (
          <Shapes
            tiles={listed}
            chosen={tile?.tileId}
            onShape={(tileId) => {
              setChoosing(false);
              onShape(tileId);
            }}
            onInfo={onInfo}
          />
        )}
      </section>

      <section className="step">
        <header>
          <span className="number">02</span>
          <h3>Boje</h3>
          {tile && shapesOpen && (
            <span className="value dots">
              {colours.map((code) => (
                <span key={code} className="dot" style={{ background: hex(code) }} />
              ))}
            </span>
          )}
        </header>
        {tile && !shapesOpen && (
          <div className="colours">
            {shape && layout && (
              <div className="tile-sample">
                <TilePreview
                  shape={shape}
                  layout={layout}
                  colours={colours.map(hex)}
                  gloss={finish === "sjaj"}
                />
              </div>
            )}
            <Colours
              key={tile.tileId}
              tile={tile}
              shape={shape}
              colours={colours}
              onColours={onColours}
            />
            <Segmented
              legend="Završna obrada"
              options={(Object.keys(FINISH_NAMES) as Finish[]).map((option) => [
                option,
                FINISH_NAMES[option],
              ])}
              value={finish}
              onChange={onFinish}
            />
            {shape && layout && shape.layouts.length > 1 && (
              <Segmented
                legend="Slaganje"
                options={shape.layouts.map((option, index) => [String(index), option.name])}
                value={String(shape.layouts.indexOf(layout))}
                onChange={(index) => onLayout(Number(index))}
              />
            )}
          </div>
        )}
      </section>

      <footer className="go">
        <details className="where">
          <summary>Gdje točno idu pločice?</summary>
          <input
            aria-label="Gdje idu pločice"
            value={note}
            placeholder="Zid iznad radne ploče, do prozora"
            onChange={(event) => onNote(event.target.value)}
          />
        </details>
        <button type="button" className="primary" disabled={!tile || busy} onClick={onVisualise}>
          {busy
            ? "Slažemo pločice…"
            : !tile
              ? "Odaberite oblik"
              : rendered
                ? "Prikaži s ovim odabirom"
                : "Prikaži u mom prostoru"}
        </button>
        {rendered && tile && (
          <div className="cta">
            <div>
              <strong>Sviđa vam se?</strong>
              <span>{perSqm(tierFor(tile, colours.length).pricePerSqm)} za ove boje</span>
            </div>
            <button type="button" className="quiet" onClick={onEnquire}>
              Zatražite ponudu
            </button>
          </div>
        )}
      </footer>
    </aside>
  );
}
