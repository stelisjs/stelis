import { COLOUR_CHART, chartColour } from "../../events/colourChart.ts";

export function ColourChart({
  chosen = [],
  limit,
  onToggle,
}: {
  chosen?: string[];
  limit?: number;
  onToggle?: (code: string) => void;
}) {
  const full = limit !== undefined && chosen.length >= limit;
  return (
    <ul className="chart" role={onToggle ? "listbox" : undefined} aria-multiselectable>
      {COLOUR_CHART.map(({ code, hex }) => {
        const order = chosen.indexOf(code);
        const picked = order >= 0;
        return (
          <li key={code}>
            {onToggle ? (
              <button
                type="button"
                role="option"
                aria-selected={picked}
                aria-label={`Boja ${code}`}
                disabled={!picked && full}
                className={picked ? "picked" : undefined}
                onClick={() => onToggle(code)}
              >
                <span className="swatch" style={{ background: hex }}>
                  {picked && chosen.length > 1 && <b>{order + 1}</b>}
                </span>
                <span className="code">{code}</span>
              </button>
            ) : (
              <>
                <span className="swatch" style={{ background: hex }} />
                <span className="code">{code}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function ColourDots({ codes }: { codes: string[] }) {
  return (
    <span className="dots">
      {codes.map((code) => (
        <span
          key={code}
          className="dot"
          title={code}
          style={{ background: chartColour(code)?.hex ?? "transparent" }}
        />
      ))}
      <span>{codes.join(", ")}</span>
    </span>
  );
}
