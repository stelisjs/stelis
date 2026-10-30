import { chartColour } from "../../domain/colourChart.ts";

export function Swatch({ colour }: { colour?: string }) {
  return (
    <span
      className="inline-block size-3.5 shrink-0 rounded-sm align-[-2px] ring-1 ring-black/15 ring-inset"
      style={{ background: colour }}
    />
  );
}

export function Colours({ codes }: { codes: string[] }) {
  return (
    <span className="inline-flex flex-wrap gap-x-2.5 gap-y-1">
      {codes.map((code) => (
        <span key={code} className="inline-flex items-center gap-1.5">
          <Swatch colour={chartColour(code)?.hex} />
          {code}
        </span>
      ))}
    </span>
  );
}
