import {
  ChefHat,
  CookingPot,
  Droplet,
  Drumstick,
  Timer,
  Users,
  Wheat,
  type LucideIcon,
} from "lucide-react";

export type Glyph =
  | "prep"
  | "cook"
  | "serves"
  | "difficulty"
  | "protein"
  | "carbs"
  | "fat";

const ICONS: Record<Glyph, LucideIcon> = {
  prep: Timer,
  cook: CookingPot,
  serves: Users,
  difficulty: ChefHat,
  protein: Drumstick,
  carbs: Wheat,
  fat: Droplet,
};

export function Icon({ glyph }: { glyph: Glyph }) {
  const Glyph = ICONS[glyph];
  return (
    <Glyph
      className="glyph"
      strokeWidth={1.4}
      aria-hidden="true"
      focusable="false"
    />
  );
}
