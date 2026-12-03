import { seedNumber } from "./hash.js";

export const SQUISH_SHAPES = [
  "circle",
  "pebble",
  "squircle",
  "capsule",
  "triangle",
  "hexagon",
  "cloud",
  "drop",
  "square",
  "pentagon",
  "octagon",
  "star",
  "cat",
  "ghost",
  "ufo",
  "flower",
  "bot",
  "alien",
  "lion",
  "monkey",
  "mecha",
] as const;

export const SQUISH_EXPRESSIONS = [
  "neutral",
  "attentive",
  "surprised",
  "excited",
  "happy",
  "laughing",
  "angry",
  "sad",
  "scared",
  "suspicious",
  "confused",
  "curious",
  "proud",
  "shy",
  "bored",
  "sleepy",
  "crazy",
  "loving",
  "determined",
  "guilty",
  "amazed",
  "doubtful",
] as const;

export type SquishShape = (typeof SQUISH_SHAPES)[number];
export type SquishExpression = (typeof SQUISH_EXPRESSIONS)[number];

function pick<T extends string>(
  seed: string,
  channel: string,
  pool: readonly T[],
  choice: T | "all",
): T {
  return choice === "all"
    ? pool[seedNumber(`${seed}|${channel}`) % pool.length]!
    : choice;
}

export function resolveShape(
  seed: string,
  shape: SquishShape | "all",
): SquishShape {
  return pick(seed, "shape-picker", SQUISH_SHAPES, shape);
}

export function resolveExpression(
  seed: string,
  expression: SquishExpression | "all",
): SquishExpression {
  return pick(seed, "expression-picker", SQUISH_EXPRESSIONS, expression);
}
