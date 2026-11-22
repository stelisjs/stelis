import { useState } from "react";
import { Info } from "lucide-react";
import { COLOUR_CHART } from "../../domain/colourChart.ts";
import { leastColours } from "../../domain/estimate.ts";
import type { PlocicaUKatalogu } from "../../projections/catalogue.ts";
import { hex, priceFrom } from "./format.ts";
import { photoOf } from "./images.ts";
import type { Shape } from "../../domain/shapes.ts";
import { colourOrder } from "./defaults.ts";

function slotName(
  shape: Shape | undefined,
  index: number,
  count: number,
): string {
  if (shape?.motifs.length) {
    if (index === 0) {
      return "Podloga";
    }
    return count > 2 ? `Motiv ${index}` : "Motiv";
  }
  return count > 1 ? `Boja ${index + 1}` : "Boja";
}

export function Segmented<Option extends string>({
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

export function Shapes({
  tiles,
  chosen,
  onShape,
  onInfo,
}: {
  tiles: PlocicaUKatalogu[];
  chosen?: string;
  onShape: (tileId: string) => void;
  onInfo: (tileId: string) => void;
}) {
  return (
    <ul className="shape-grid">
      {tiles.map((tile) => {
        const photo = photoOf(tile.plocicaId);
        return (
          <li key={tile.plocicaId}>
            <button
              type="button"
              aria-pressed={tile.plocicaId === chosen}
              onClick={() => onShape(tile.plocicaId)}
            >
              {photo ? (
                <img src={photo} alt="" loading="lazy" />
              ) : (
                <span className="swatch" style={{ background: tile.boja }} />
              )}
              <span className="name">{tile.naziv}</span>
              <small>{priceFrom(tile)}</small>
            </button>
            <button
              type="button"
              className="info"
              aria-label={`Više o obliku ${tile.naziv}`}
              onClick={() => onInfo(tile.plocicaId)}
            >
              <Info aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function Colours({
  tile,
  shape,
  colours,
  onColours,
}: {
  tile: PlocicaUKatalogu;
  shape?: Shape;
  colours: string[];
  onColours: (colours: string[]) => void;
}) {
  const [active, setActive] = useState<number>();
  const least = leastColours(tile);

  const pick = (code: string) => {
    if (active === undefined) {
      return;
    }
    const next = [...colours];
    const taken = next.indexOf(code);
    if (taken >= 0) {
      next[taken] = next[active]!;
    }
    next[active] = code;
    onColours(next);
  };
  const add = () => {
    const code = colourOrder(tile).find(
      (candidate) => !colours.includes(candidate),
    );
    if (!code) {
      return;
    }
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
        {colours.length < tile.najviseBoja && (
          <li>
            <button type="button" className="slot add" onClick={add}>
              <span className="swatch">+</span>
              <span className="slot-name">Dodaj boju</span>
            </button>
          </li>
        )}
      </ol>
      {active === undefined ? (
        <p className="hint">
          Dodirnite boju da je zamijenite nekom iz karte boja.
        </p>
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
