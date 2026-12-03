import { paletteSeed, seededRandom } from "./hash.js";

const PALETTES = [
  ["#7cf0c4", "#3aa0ff", "#0f2f5c", "#1b6b4a", "#8ceaff"],
  ["#ff8f6b", "#ffd76b", "#6b4bff", "#ff8a0f", "#ffd9bd"],
  ["#ffb1e4", "#8f6bff", "#2a1450", "#ff5596", "#bdc0ff"],
  ["#ffd2a8", "#ff6b8f", "#4a1030", "#ffd34c", "#8b2252"],
  ["#a8e6ff", "#5e7bff", "#101a4a", "#4c9bff", "#b0d6ff"],
  ["#bcd6ff", "#1f4fd8", "#0a1a4a", "#6073ff", "#59adef"],
  ["#e6d2ff", "#43c8ff", "#1a2a6b", "#7af0e6", "#2a7bba"],
  ["#f7c63c", "#e93a2c", "#5c1208", "#ffaa1c", "#8b1a1a"],
  ["#ffc2c2", "#c26bff", "#2e0f4a", "#9b59b6", "#e8a0ff"],
  ["#cde7f3", "#2178e6", "#0a2a5c", "#7fa9e5", "#64cff5"],
  ["#cdd7e6", "#5f7391", "#141c2b", "#87ceeb", "#86acbc"],
  ["#dfe9f5", "#4682b4", "#16273d", "#96a4e2", "#77c6d4"],
  ["#f6ca3a", "#20a85d", "#0b3d28", "#6bffaa", "#2d7a4f"],
  ["#e8c4ff", "#6b4bff", "#1a0f3d", "#a67bff", "#d4a0ff"],
  ["#cdd7e6", "#141c2b", "#87ceeb", "#87ceeb", "#6b8fff"],
  ["#ff6b8f", "#6bff8f", "#8f6bff", "#ffff6b", "#ff8f6b"],
  ["#4dbfff", "#00a8cc", "#001f3f", "#0083b0", "#2db8ff"],
  ["#6b4bff", "#a76bff", "#2a1a5c", "#8f6bff", "#c4a0ff"],
  ["#d46bff", "#9b6bff", "#3d1a6b", "#c99bff", "#e8c4ff"],
  ["#090909", "#2770EA", "#06C4F8", "#0CBFF9", "#1A8BBF"],
  ["#3a5cff", "#1c2f8f", "#0a1440", "#6b8fff", "#c9a832"],
  ["#4c6bff", "#1a2f9c", "#050a2e", "#7f9aff", "#2140c4"],
  ["#d4ff6b", "#8fbf1c", "#2a3d0a", "#e8ff9e", "#5c8f14"],
] as const;

export function bodyColor(seed: string): string {
  const hash = paletteSeed(seed);
  const palette = PALETTES[hash % PALETTES.length]!;
  const picked = Math.floor(seededRandom(hash)() * palette.length);
  return palette[(picked + hash) % palette.length]!;
}
