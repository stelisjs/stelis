import { Check } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import { COLOURS } from "./schemes.ts";
import { useCommands, useStore } from "./store.ts";

export function Appearance() {
  const colour = useStore((state) => state.colour);
  const { ChangeColour } = useCommands();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Boja</CardTitle>
        <CardDescription>
          Boja gumba i odabranog dana. Narudžbe u planu i kalendaru dobivaju
          boje izvedene iz nje.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div
          role="radiogroup"
          aria-label="Boja"
          className="flex flex-wrap gap-3"
        >
          {COLOURS.map((candidate) => (
            <button
              key={candidate}
              type="button"
              role="radio"
              aria-checked={candidate === colour}
              aria-label={candidate}
              onClick={() => ChangeColour({ colour: candidate })}
              style={{ background: candidate }}
              className="flex size-9 items-center justify-center rounded-full text-white ring-offset-2 ring-offset-card transition-shadow hover:ring-2 hover:ring-foreground/40 aria-checked:ring-2 aria-checked:ring-foreground"
            >
              {candidate === colour && <Check className="size-4" />}
            </button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
