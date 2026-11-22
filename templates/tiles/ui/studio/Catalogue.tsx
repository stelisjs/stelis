import { useId } from "react";
import { leastColours } from "../../domain/estimate.ts";
import { Kolekcija } from "../../events/schema.ts";
import { Swatch } from "./Colours.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import { Field, FieldGroup, FieldLabel } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  NativeSelect,
  NativeSelectOption,
} from "./components/ui/native-select.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { colourCount, dimensionsOf } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

const COLLECTION_NAMES: Record<Kolekcija, string> = {
  oblici: "Oblici",
  oslikane: "Ručno oslikane",
  reljefne: "Reljefne",
};

export function Catalogue() {
  const catalogue = useStore((state) => state.catalogue);
  const { DodajVrstuPlocice, DodajPlocicu, PovuciVrstuPlocice, PovuciPlocicu } =
    useCommands();
  const id = useId();
  const vrste = Object.values(catalogue.vrste);
  return (
    <>
      <Card className="pb-0">
        <CardHeader>
          <CardTitle>Vrste pločica</CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Naziv</TableHead>
              <TableHead>Dimenzije</TableHead>
              <TableHead>Sušenje</TableHead>
              <TableHead>Komada / m²</TableHead>
              <TableHead className="pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {vrste.map((vrsta) => (
              <TableRow
                key={vrsta.vrstaId}
                className={vrsta.povucena ? "text-muted-foreground" : undefined}
              >
                <TableCell className="pl-4 font-medium">
                  {vrsta.naziv}
                </TableCell>
                <TableCell>{dimensionsOf(vrsta)}</TableCell>
                <TableCell>{vrsta.danaSusenja} d</TableCell>
                <TableCell>{vrsta.komadaPoM2}</TableCell>
                <TableCell className="pr-4 text-right">
                  {vrsta.povucena ? (
                    <Badge variant="ghost">povučeno</Badge>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        PovuciVrstuPlocice({ vrstaId: vrsta.vrstaId })
                      }
                    >
                      Povuci
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Nova vrsta</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const fields = new FormData(form);
              const number = (name: string) => Number(fields.get(name));
              DodajVrstuPlocice({
                naziv: fields.get("naziv") as string,
                sirinaMm: number("sirinaMm"),
                visinaMm: number("visinaMm"),
                debljinaMm: number("debljinaMm"),
                danaSusenja: number("danaSusenja"),
                komadaPoM2: number("komadaPoM2"),
              });
              form.reset();
            }}
          >
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-6">
                <Field>
                  <FieldLabel htmlFor={`${id}-naziv`}>Naziv</FieldLabel>
                  <Input
                    id={`${id}-naziv`}
                    name="naziv"
                    required
                    pattern=".*\S.*"
                  />
                </Field>
                {(
                  [
                    ["sirinaMm", "Širina, mm", 0.1],
                    ["visinaMm", "Visina, mm", 0.1],
                    ["debljinaMm", "Debljina, mm", 0.1],
                    ["danaSusenja", "Dana sušenja", 1],
                    ["komadaPoM2", "Komada po m²", 0.1],
                  ] as const
                ).map(([name, label, step]) => (
                  <Field key={name}>
                    <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
                    <Input
                      id={`${id}-${name}`}
                      name={name}
                      type="number"
                      min={step}
                      step={step}
                      required
                    />
                  </Field>
                ))}
              </div>
              <Field orientation="horizontal">
                <Button type="submit">Dodaj vrstu</Button>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Card className="pb-0">
        <CardHeader>
          <CardTitle>Pločice</CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Naziv</TableHead>
              <TableHead>Kolekcija</TableHead>
              <TableHead>Vrsta</TableHead>
              <TableHead>Dimenzija</TableHead>
              <TableHead>€ / m²</TableHead>
              <TableHead>Boje</TableHead>
              <TableHead className="pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {Object.values(catalogue.plocice).map((tile) => (
              <TableRow
                key={tile.plocicaId}
                className={tile.povucena ? "text-muted-foreground" : undefined}
              >
                <TableCell className="pl-4 font-medium">
                  <span className="inline-flex items-center gap-2">
                    <Swatch colour={tile.boja} />
                    {tile.naziv}
                  </span>
                </TableCell>
                <TableCell>{COLLECTION_NAMES[tile.kolekcija]}</TableCell>
                <TableCell>{catalogue.vrste[tile.vrstaId]?.naziv}</TableCell>
                <TableCell>{tile.dimenzije}</TableCell>
                <TableCell className="whitespace-normal">
                  {tile.cijene
                    .map(
                      (tier) =>
                        `${colourCount(tier.brojBoja)}: ${tier.cijenaPoM2}`,
                    )
                    .join(", ")}
                </TableCell>
                <TableCell>
                  {leastColours(tile) === tile.najviseBoja
                    ? tile.najviseBoja
                    : `${leastColours(tile)}–${tile.najviseBoja}`}
                </TableCell>
                <TableCell className="pr-4 text-right">
                  {tile.povucena ? (
                    <Badge variant="ghost">povučeno</Badge>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        PovuciPlocicu({ plocicaId: tile.plocicaId })
                      }
                    >
                      Povuci
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Nova pločica</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const fields = new FormData(form);
              const text = (name: string) => fields.get(name) as string;
              const pricePerSqm = Number(text("pricePerSqm"));
              DodajPlocicu({
                naziv: text("name"),
                vrstaId: text("vrstaId"),
                kolekcija: Kolekcija.parse(text("collection")),
                dimenzije: text("size"),
                boja: text("colour"),
                cijene: [{ brojBoja: 1, cijenaPoM2: pricePerSqm }],
                najviseBoja: Number(text("maxColours")),
                opis: text("description"),
              });
              form.reset();
            }}
          >
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Field>
                  <FieldLabel htmlFor={`${id}-name`}>Naziv</FieldLabel>
                  <Input
                    id={`${id}-name`}
                    name="name"
                    required
                    pattern=".*\S.*"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-vrsta`}>Vrsta</FieldLabel>
                  <NativeSelect
                    id={`${id}-vrsta`}
                    name="vrstaId"
                    className="w-full"
                    required
                  >
                    {vrste
                      .filter((vrsta) => !vrsta.povucena)
                      .map((vrsta) => (
                        <NativeSelectOption
                          key={vrsta.vrstaId}
                          value={vrsta.vrstaId}
                        >
                          {vrsta.naziv}
                        </NativeSelectOption>
                      ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-collection`}>
                    Kolekcija
                  </FieldLabel>
                  <NativeSelect
                    id={`${id}-collection`}
                    name="collection"
                    className="w-full"
                    required
                  >
                    {Kolekcija.options.map((collection) => (
                      <NativeSelectOption key={collection} value={collection}>
                        {COLLECTION_NAMES[collection]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-size`}>Dimenzija</FieldLabel>
                  <Input
                    id={`${id}-size`}
                    name="size"
                    placeholder="14,5 × 14,5 cm, debljina 0,8 cm"
                    required
                    pattern=".*\S.*"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-colour`}>
                    Boja za prikaz
                  </FieldLabel>
                  <Input
                    id={`${id}-colour`}
                    name="colour"
                    type="color"
                    defaultValue="#8a2a2e"
                    className="p-1"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-price`}>
                    € po m², jedna boja
                  </FieldLabel>
                  <Input
                    id={`${id}-price`}
                    name="pricePerSqm"
                    type="number"
                    min="1"
                    step="0.01"
                    defaultValue={300}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-max-colours`}>
                    Najviše boja
                  </FieldLabel>
                  <Input
                    id={`${id}-max-colours`}
                    name="maxColours"
                    type="number"
                    min="1"
                    max="6"
                    defaultValue={1}
                    required
                  />
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor={`${id}-description`}>
                  Opis, kako ga čita klijent
                </FieldLabel>
                <Textarea
                  id={`${id}-description`}
                  name="description"
                  rows={2}
                />
              </Field>
              <Field orientation="horizontal">
                <Button type="submit">Dodaj pločicu</Button>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </>
  );
}
