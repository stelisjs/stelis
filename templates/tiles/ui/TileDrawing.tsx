/* oxlint-disable stelis/no-inline-svg */
import { useId } from "react";
import {
  noise,
  type Layout,
  type Placed,
  type Shape,
} from "../domain/shapes.ts";
import { cm } from "../utils/format.ts";

function transform(shape: Shape, tile: Placed): string {
  const steps = [`translate(${tile.x} ${tile.y})`];
  if (tile.rotate) {
    steps.push(`rotate(${tile.rotate} ${shape.width / 2} ${shape.height / 2})`);
  }
  if (tile.mirror) {
    steps.push(`translate(${shape.width} 0) scale(-1 1)`);
  }
  return steps.join(" ");
}

function shade(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const toward = amount < 0 ? 0 : 255;
  const channel = (shift: number) => {
    const c = (value >> shift) & 255;
    return Math.round(c + (toward - c) * Math.abs(amount));
  };
  return `rgb(${channel(16)} ${channel(8)} ${channel(0)})`;
}

export function ShapeOutline({
  shape,
  scale,
}: {
  shape: Shape;
  scale: number;
}) {
  const pad = 1.5 / scale;
  return (
    <svg
      className="outline"
      width={(shape.width + 2 * pad) * scale}
      height={(shape.height + 2 * pad) * scale}
      viewBox={`${-pad} ${-pad} ${shape.width + 2 * pad} ${shape.height + 2 * pad}`}
      aria-hidden
    >
      <path d={shape.outline} />
      {shape.motifs.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export function ShapeDimensions({ shape }: { shape: Shape }) {
  return (
    <figure className="dimensions">
      <ShapeOutline shape={shape} scale={8} />
      <span className="height">{cm(shape.height)}</span>
      <span className="width">{shape.widthLabel ?? cm(shape.width)}</span>
    </figure>
  );
}

export function TilePreview({
  shape,
  layout,
  colours,
  gloss = false,
}: {
  shape: Shape;
  layout: Layout;
  colours?: string[];
  gloss?: boolean;
}) {
  const id = useId().replace(/[^\w-]/g, "");
  const width = shape.view;
  const height = shape.view * 0.75;
  const fill = (slot: number, ...seed: number[]) =>
    colours
      ? shade(colours[slot % colours.length]!, (noise(...seed) - 0.5) * 0.14)
      : undefined;
  return (
    <svg
      className={colours ? "preview" : "preview drawing"}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Shema slaganja: ${layout.name}`}
    >
      <rect className="grout" width={width} height={height} />
      {layout.place(colours?.length ?? 1).map((tile, i) => (
        <g key={i} transform={transform(shape, tile)}>
          <path
            className="body"
            d={shape.outline}
            fill={fill(tile.fills[0] ?? 0, i, 7)}
          />
          {shape.motifs.map((d, m) => (
            <path
              key={d}
              className="motif"
              d={d}
              fill={fill(tile.fills[m + 1] ?? 0, i, m, 9)}
            />
          ))}
          <path className="edge" d={shape.outline} />
        </g>
      ))}
      {gloss && (
        <>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="white" stopOpacity="0.35" />
              <stop offset="0.45" stopColor="white" stopOpacity="0" />
              <stop offset="1" stopColor="white" stopOpacity="0.12" />
            </linearGradient>
          </defs>
          <rect width={width} height={height} fill={`url(#${id})`} />
        </>
      )}
    </svg>
  );
}
