import { useId } from "react";
import { daysPerPiece, kilnYield, piecesQueued } from "../../domain/estimate.ts";
import { FINISH_NAMES } from "../../domain/labels.ts";
import type { Batch, Order } from "../../projections/production.ts";
import { day } from "../../utils/format.ts";
import { Colours } from "./Colours.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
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

const today = () => new Date().toISOString().slice(0, 10);

export function Production() {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const production = useStore((state) => state.production);
  const orders = Object.values(production.orders);
  const open = orders.filter((order) => !order.shippedAt);
  const shipped = orders.filter((order) => order.shippedAt).reverse();
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Iskoristivost peći" value={`${Math.round(kilnYield(production) * 100)}%`} />
        <Stat label="Dana po komadu" value={amount(daysPerPiece(production))} />
        <Stat label="Komada u redu" value={piecesQueued(production)} />
      </div>

      <section className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">U izradi</h2>
        {open.length === 0 && <p className="text-muted-foreground">Peć je slobodna.</p>}
        {open.map((order) => (
          <OrderCard key={order.orderId} order={order} />
        ))}
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">Isporučeno</h2>
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Klijent</TableHead>
                <TableHead>Narudžba</TableHead>
                <TableHead className="pr-4 text-right">Isporučeno</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shipped.map((order) => (
                <TableRow key={order.orderId}>
                  <TableCell className="pl-4">
                    {clients.customers[order.customerId]?.name}
                  </TableCell>
                  <TableCell>
                    {order.pieces} × {catalogue.tiles[order.tileId]?.name}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    {order.shippedAt && day(order.shippedAt)}
                  </TableCell>
                </TableRow>
              ))}
              {shipped.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="pl-4 text-muted-foreground">
                    Još ništa nije isporučeno.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>
      </section>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}

function OrderCard({ order }: { order: Order }) {
  const catalogue = useStore((state) => state.catalogue);
  const clients = useStore((state) => state.clients);
  const production = useStore((state) => state.production);
  const { ScheduleBatch, ShipOrder } = useCommands();
  const id = useId();
  const { orderId } = order;
  const batches = Object.values(production.batches).filter((batch) => batch.orderId === orderId);
  const good = batches.reduce((sum, batch) => sum + (batch.good ?? 0), 0);
  const scheduled = batches.reduce((sum, batch) => sum + batch.pieces, 0);
  const customer = clients.customers[order.customerId];
  const tile = catalogue.tiles[order.tileId];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {customer?.name}: {order.pieces} × {tile?.name}
        </CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Colours codes={order.colours} />
          <span>{FINISH_NAMES[order.finish]}</span>
        </CardDescription>
        <CardAction>
          <Badge variant="outline">naručeno {day(order.placedAt)}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground">
          Zakazano za pečenje {scheduled} kom., ispravnih zasad {good} kom.
        </p>
        {batches.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Datum pečenja</TableHead>
                <TableHead>Komada</TableHead>
                <TableHead>Ispravno</TableHead>
                <TableHead>Škart</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((batch) => (
                <BatchRow key={batch.batchId} batch={batch} />
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <CardFooter className="border-t">
        <form
          className="flex w-full flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            ScheduleBatch({
              orderId,
              pieces: Number(form.get("pieces")),
              kilnDate: form.get("kilnDate") as string,
            });
          }}
        >
          <Field className="w-28">
            <FieldLabel htmlFor={`${id}-pieces`}>Komada</FieldLabel>
            <Input
              id={`${id}-pieces`}
              name="pieces"
              type="number"
              min="1"
              defaultValue={Math.max(1, order.pieces - scheduled)}
              required
            />
          </Field>
          <Field className="w-40">
            <FieldLabel htmlFor={`${id}-date`}>Datum pečenja</FieldLabel>
            <Input id={`${id}-date`} name="kilnDate" type="date" defaultValue={today()} required />
          </Field>
          <Button type="submit" variant="outline">
            Zakaži seriju
          </Button>
          <Button
            className="ml-auto"
            disabled={good < order.pieces}
            onClick={() => ShipOrder({ orderId })}
          >
            Isporuči narudžbu
          </Button>
        </form>
      </CardFooter>
    </Card>
  );
}

function BatchRow({ batch }: { batch: Batch }) {
  const { RecordFiring } = useCommands();
  if (batch.firedAt)
    return (
      <TableRow>
        <TableCell>{day(batch.kilnDate)}</TableCell>
        <TableCell>{batch.pieces}</TableCell>
        <TableCell>{batch.good}</TableCell>
        <TableCell>{batch.rejected}</TableCell>
        <TableCell className="text-right">
          <Badge variant="secondary">pečeno</Badge>
        </TableCell>
      </TableRow>
    );
  return (
    <TableRow>
      <TableCell>{day(batch.kilnDate)}</TableCell>
      <TableCell>{batch.pieces}</TableCell>
      <TableCell colSpan={3}>
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const good = Number(new FormData(event.currentTarget).get("good"));
            RecordFiring({
              batchId: batch.batchId,
              good,
              rejected: batch.pieces - good,
            });
          }}
        >
          <Input
            name="good"
            type="number"
            min="0"
            max={batch.pieces}
            placeholder="ispravnih komada"
            aria-label="Ispravnih komada"
            className="h-7 w-40"
            required
          />
          <Button type="submit" size="sm" variant="outline">
            Upiši pečenje
          </Button>
        </form>
      </TableCell>
    </TableRow>
  );
}
