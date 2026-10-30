import { useId } from "react";
import { leastColours } from "../../domain/estimate.ts";
import { Collection, Mesh } from "../../events/schema.ts";
import { Swatch } from "./Colours.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card.tsx";
import { Field, FieldGroup, FieldLabel } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import { NativeSelect, NativeSelectOption } from "./components/ui/native-select.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { colourCount } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

const COLLECTION_NAMES: Record<Collection, string> = {
  oblici: "Oblici",
  oslikane: "Ručno oslikane",
  reljefne: "Reljefne",
};

const MESH_NAMES: Record<Mesh, string> = {
  none: "bez mrežice",
  optional: "mrežica po izboru",
  included: "na mrežici",
};

export function Catalogue() {
  const catalogue = useStore((state) => state.catalogue);
  const { ListTile, RetireTile } = useCommands();
  const materials = Object.values(catalogue.materials);
  const id = useId();
  return (
    <>
      <Card className="pb-0">
        <CardHeader>
          <CardTitle>Pločice</CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Naziv</TableHead>
              <TableHead>Kolekcija</TableHead>
              <TableHead>Dimenzija</TableHead>
              <TableHead>€ / m²</TableHead>
              <TableHead>Boje</TableHead>
              <TableHead>Komada / m²</TableHead>
              <TableHead className="pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {Object.values(catalogue.tiles).map((tile) => (
              <TableRow
                key={tile.tileId}
                className={tile.retired ? "text-muted-foreground" : undefined}
              >
                <TableCell className="pl-4 font-medium">
                  <span className="inline-flex items-center gap-2">
                    <Swatch colour={tile.colour} />
                    {tile.name}
                  </span>
                </TableCell>
                <TableCell>{COLLECTION_NAMES[tile.collection]}</TableCell>
                <TableCell>{tile.size}</TableCell>
                <TableCell className="whitespace-normal">
                  {tile.pricing
                    .map((tier) => `${colourCount(tier.colours)}: ${tier.pricePerSqm}`)
                    .join(", ")}
                </TableCell>
                <TableCell>
                  {leastColours(tile) === tile.maxColours
                    ? tile.maxColours
                    : `${leastColours(tile)}–${tile.maxColours}`}
                  , {MESH_NAMES[tile.mesh]}
                </TableCell>
                <TableCell>{tile.piecesPerSqm}</TableCell>
                <TableCell className="pr-4 text-right">
                  {tile.retired ? (
                    <Badge variant="ghost">povučeno</Badge>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => RetireTile({ tileId: tile.tileId })}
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
              ListTile({
                name: text("name"),
                collection: Collection.parse(text("collection")),
                size: text("size"),
                colour: text("colour"),
                pricing: [{ colours: 1, pricePerSqm }],
                maxColours: Number(text("maxColours")),
                mesh: Mesh.parse(text("mesh")),
                piecesPerSqm: Number(text("piecesPerSqm")),
                clayId: text("clayId"),
                glazeId: text("glazeId"),
                description: text("description"),
              });
              form.reset();
            }}
          >
            <FieldGroup>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Field>
                  <FieldLabel htmlFor={`${id}-name`}>Naziv</FieldLabel>
                  <Input id={`${id}-name`} name="name" required pattern=".*\S.*" />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-collection`}>Kolekcija</FieldLabel>
                  <NativeSelect
                    id={`${id}-collection`}
                    name="collection"
                    className="w-full"
                    required
                  >
                    {Collection.options.map((collection) => (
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
                  <FieldLabel htmlFor={`${id}-colour`}>Boja za prikaz</FieldLabel>
                  <Input
                    id={`${id}-colour`}
                    name="colour"
                    type="color"
                    defaultValue="#8a2a2e"
                    className="p-1"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-price`}>€ po m², jedna boja</FieldLabel>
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
                  <FieldLabel htmlFor={`${id}-max-colours`}>Najviše boja</FieldLabel>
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
                <Field>
                  <FieldLabel htmlFor={`${id}-mesh`}>Mrežica</FieldLabel>
                  <NativeSelect id={`${id}-mesh`} name="mesh" className="w-full" required>
                    {Mesh.options.map((mesh) => (
                      <NativeSelectOption key={mesh} value={mesh}>
                        {MESH_NAMES[mesh]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-pieces`}>Komada po m²</FieldLabel>
                  <Input
                    id={`${id}-pieces`}
                    name="piecesPerSqm"
                    type="number"
                    min="1"
                    defaultValue={65}
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-clay`}>Glina</FieldLabel>
                  <NativeSelect id={`${id}-clay`} name="clayId" className="w-full" required>
                    {materials.map((material) => (
                      <NativeSelectOption key={material.materialId} value={material.materialId}>
                        {material.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-glaze`}>Glazura</FieldLabel>
                  <NativeSelect id={`${id}-glaze`} name="glazeId" className="w-full" required>
                    {materials.map((material) => (
                      <NativeSelectOption key={material.materialId} value={material.materialId}>
                        {material.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
              </div>
              <Field>
                <FieldLabel htmlFor={`${id}-description`}>Opis, kako ga čita klijent</FieldLabel>
                <Textarea id={`${id}-description`} name="description" rows={2} />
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
