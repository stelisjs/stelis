import { chartColour } from "../../domain/colourChart.ts";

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
