import type { Eye } from "./expressions.js";
import type { ShapeOutline } from "./shapes.js";

const VIEW = 116;
const SAMPLES = 64;

const round = (value: number) => Math.round(value * 1000) / 1000;

function capsulePath(width: number, height: number): string {
  const halfWidth = Math.max(width, 0.01) / 2;
  const halfHeight = Math.max(height, 0.01) / 2;
  const radius = Math.min(halfWidth, halfHeight);
  return `M${round(-halfWidth)} ${round(-halfHeight + radius)}A${round(radius)} ${round(radius)} 0 0 1 ${round(-halfWidth + radius)} ${round(-halfHeight)}L${round(halfWidth - radius)} ${round(-halfHeight)}A${round(radius)} ${round(radius)} 0 0 1 ${round(halfWidth)} ${round(-halfHeight + radius)}L${round(halfWidth)} ${round(halfHeight - radius)}A${round(radius)} ${round(radius)} 0 0 1 ${round(halfWidth - radius)} ${round(halfHeight)}L${round(-halfWidth + radius)} ${round(halfHeight)}A${round(radius)} ${round(radius)} 0 0 1 ${round(-halfWidth)} ${round(halfHeight - radius)}Z`;
}

export function bodyPath(outline: ShapeOutline): string {
  const points = Array.from({ length: SAMPLES }, (_, index) => {
    const point = outline((index / SAMPLES) * Math.PI * 2);
    return { x: point.x * 100, y: point.y * 100 };
  });
  const at = (index: number) => points[(index + SAMPLES) % SAMPLES]!;
  let path = `M${round(at(0).x)} ${round(at(0).y)}`;
  for (let index = 0; index < SAMPLES; index++) {
    const before = at(index - 1);
    const start = at(index);
    const end = at(index + 1);
    const after = at(index + 2);
    path += `C${round(start.x + (end.x - before.x) / 6)} ${round(start.y + (end.y - before.y) / 6)} ${round(end.x - (after.x - start.x) / 6)} ${round(end.y - (after.y - start.y) / 6)} ${round(end.x)} ${round(end.y)}`;
  }
  return `${path}Z`;
}

export interface SquishFrame {
  body: string;
  eyes: Eye[];
}

export function squishSvg(
  frame: SquishFrame,
  color: string,
  size: number | string,
  transform?: string,
): string {
  const eyes = frame.eyes
    .map(
      (eye) =>
        `<path d="${capsulePath(eye.width, eye.height)}" transform="matrix(${eye.matrix.map(round).join(" ")})" fill="#fff"/>`,
    )
    .join("");
  const style = transform
    ? `overflow:visible;transform:${transform}`
    : "overflow:visible";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-VIEW} ${-VIEW} ${VIEW * 2} ${VIEW * 2}" width="${size}" height="${size}" style="${style}"><path d="${frame.body}" fill="${color}"/>${eyes}</svg>`;
}
