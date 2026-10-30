import { useId } from "react";
import { reorderQuantity } from "../../domain/estimate.ts";
import type { Stock } from "../../projections/catalogue.ts";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card.tsx";
import { Field, FieldLabel } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import { amount } from "./format.ts";
import { useCommands, useStore } from "./store.ts";

export function Inventory() {
  const materials = useStore((state) => state.catalogue.materials);
  const { AddMaterial } = useCommands();
  const id = useId();
  return (
    <>
      <Card className="pb-0">
        <CardHeader>
          <CardTitle>Materijali</CardTitle>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Materijal</TableHead>
              <TableHead>Na stanju</TableHead>
              <TableHead>Po komadu</TableHead>
              <TableHead>Naručiti ispod</TableHead>
              <TableHead>Za naručiti</TableHead>
              <TableHead className="pr-4">Nova dostava</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {Object.values(materials).map((material) => (
              <MaterialRow key={material.materialId} material={material} />
            ))}
          </TableBody>
        </Table>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Novi materijal</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const fields = new FormData(form);
              AddMaterial({
                name: fields.get("name") as string,
                unit: fields.get("unit") as string,
                perPiece: Number(fields.get("perPiece")),
                reorderLevel: Number(fields.get("reorderLevel")),
              });
              form.reset();
            }}
          >
            <Field className="w-56">
              <FieldLabel htmlFor={`${id}-name`}>Naziv</FieldLabel>
              <Input id={`${id}-name`} name="name" required pattern=".*\S.*" />
            </Field>
            <Field className="w-24">
              <FieldLabel htmlFor={`${id}-unit`}>Jedinica</FieldLabel>
              <Input id={`${id}-unit`} name="unit" defaultValue="kg" required pattern=".*\S.*" />
            </Field>
            <Field className="w-32">
              <FieldLabel htmlFor={`${id}-per-piece`}>Po komadu</FieldLabel>
              <Input
                id={`${id}-per-piece`}
                name="perPiece"
                type="number"
                min="0"
                step="0.001"
                defaultValue={0.05}
                required
              />
            </Field>
            <Field className="w-32">
              <FieldLabel htmlFor={`${id}-reorder`}>Naručiti ispod</FieldLabel>
              <Input
                id={`${id}-reorder`}
                name="reorderLevel"
                type="number"
                min="0"
                step="0.1"
                defaultValue={4}
                required
              />
            </Field>
            <Button type="submit">Dodaj</Button>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

function MaterialRow({ material }: { material: Stock }) {
  const { ReceiveStock } = useCommands();
  const toOrder = reorderQuantity(material);
  return (
    <TableRow>
      <TableCell className="pl-4 font-medium">{material.name}</TableCell>
      <TableCell>
        {amount(material.onHand)} {material.unit}
      </TableCell>
      <TableCell>
        {amount(material.perPiece)} {material.unit}
      </TableCell>
      <TableCell>
        {amount(material.reorderLevel)} {material.unit}
      </TableCell>
      <TableCell>
        {toOrder !== undefined && (
          <Badge variant="destructive">
            {amount(toOrder)} {material.unit}
          </Badge>
        )}
      </TableCell>
      <TableCell className="pr-4">
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            ReceiveStock({
              materialId: material.materialId,
              quantity: Number(new FormData(form).get("quantity")),
            });
            form.reset();
          }}
        >
          <Input
            name="quantity"
            type="number"
            min="0.001"
            step="0.001"
            placeholder={material.unit}
            aria-label={`Dostava, ${material.unit}`}
            className="h-7 w-28"
            required
          />
          <Button type="submit" size="sm" variant="outline">
            Dodaj na stanje
          </Button>
        </form>
      </TableCell>
    </TableRow>
  );
}
