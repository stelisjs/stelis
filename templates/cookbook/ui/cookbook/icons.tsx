// Thin line glyphs for the facts row on the recipe opening. Drawn inline so no
// icon font or image request is needed; they take the text colour of their parent.

export type Glyph =
  | "prep"
  | "cook"
  | "serves"
  | "difficulty"
  | "protein"
  | "carbs"
  | "fat";

// Paths on a 24×24 grid, stroked with round joins.
const PATHS: Record<Glyph, string> = {
  // A mixing bowl with a spoon standing in it.
  prep: "M4 12h16a8 8 0 0 1-16 0zM4 12a8 8 0 0 0 16 0M14 12l4-8M17 4.5a1.5 1.5 0 1 1 2 0",
  // A pot on the hob with three lines of steam.
  cook: "M5 11h14v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM3 11h18M9 7c0-1 1-1 1-2s-1-1-1-2M12 7c0-1 1-1 1-2s-1-1-1-2M15 7c0-1 1-1 1-2s-1-1-1-2",
  // A plate seen from above.
  serves: "M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0",
  // A chef's hat.
  difficulty:
    "M7 20h10M7 20v-6.5M17 20v-6.5M7 13.5a4 4 0 0 1-1-7.9A4.5 4.5 0 0 1 12 3a4.5 4.5 0 0 1 6 2.6a4 4 0 0 1-1 7.9z",
  // A drumstick.
  protein:
    "M14.5 4.5a5 5 0 0 1 5 5c0 2.4-1.5 3.8-3.4 4.4L11 18.5a2 2 0 1 1-2.5 2.5a2 2 0 1 1-2.5-2.5l4.6-5.1C9.7 11.5 9.5 9.5 9.5 9.5a5 5 0 0 1 5-5z",
  // An ear of wheat.
  carbs:
    "M12 21V9M12 9c-2 0-3.5-1.5-3.5-3.5C10.5 5.5 12 7 12 9zM12 9c2 0 3.5-1.5 3.5-3.5C13.5 5.5 12 7 12 9zM12 13c-2 0-3.5-1.5-3.5-3.5c2 0 3.5 1.5 3.5 3.5zM12 13c2 0 3.5-1.5 3.5-3.5c-2 0-3.5 1.5-3.5 3.5zM12 17c-2 0-3.5-1.5-3.5-3.5c2 0 3.5 1.5 3.5 3.5zM12 17c2 0 3.5-1.5 3.5-3.5c-2 0-3.5 1.5-3.5 3.5z",
  // A drop of oil.
  fat: "M12 3.5c3 4 6 7 6 10.5a6 6 0 0 1-12 0c0-3.5 3-6.5 6-10.5zM9.5 14.5a2.5 2.5 0 0 0 2 2.5",
};

export function Icon({ glyph }: { glyph: Glyph }) {
  return (
    <svg
      className="glyph"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[glyph]} />
    </svg>
  );
}
