import { ArcElement, Chart, DoughnutController } from "chart.js";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shapeOf } from "../../domain/shapes.ts";
import { ShapeOutline } from "../TileDrawing.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./components/ui/collapsible.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import { amount } from "./format.ts";
import {
  BUCKETS,
  demandOf,
  MATERIALS,
  neededOf,
  needsOf,
  sharesOf,
  toOrderOf,
  type Bucket,
  type Material,
} from "./componentsMock.ts";

export function Components() {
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
              <TableHead />
              <TableHead className="text-right">Na stanju</TableHead>
              <TableHead className="text-right">U upotrebi</TableHead>
              <TableHead className="text-right">Treba</TableHead>
              <TableHead className="pr-4 text-right">Za naručiti</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {MATERIALS.map((material) => (
              <MaterialRow key={material.materialId} material={material} />
            ))}
          </TableBody>
        </Table>
      </Card>

      <section className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">Komponente</h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(400px,1fr))] items-start gap-4">
          {BUCKETS.map((bucket) => (
            <BucketCard key={bucket.bucketId} bucket={bucket} />
          ))}
        </div>
      </section>
    </>
  );
}

Chart.register(DoughnutController, ArcElement);

function Allocation({
  demand,
  stock,
  size = 72,
}: {
  demand: number;
  stock: number;
  size?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const share = stock > 0 ? demand / stock : 0;
  const filled = Math.min(1, share);
  const over = demand > stock;
  useEffect(() => {
    if (!canvas.current) return;
    const chart = new Chart(canvas.current, {
      type: "doughnut",
      data: {
        datasets: [
          {
            data: [filled, 1 - filled],
            backgroundColor: [over ? "#c0392b" : "#5b8a4e", "#ebe7df"],
            borderWidth: 0,
          },
        ],
      },
      options: { responsive: false, cutout: "74%", events: [], animation: false },
    });
    return () => chart.destroy();
  }, [filled, over]);
  return (
    <span className="grid flex-none place-items-center *:col-start-1 *:row-start-1">
      <canvas ref={canvas} width={size} height={size} />
      <b
        className={over ? "font-semibold text-destructive" : "font-semibold"}
        style={{ fontSize: size / 4.8 }}
      >
        {stock > 0 ? `${Math.round(share * 100)}%` : "–"}
      </b>
    </span>
  );
}

function MaterialRow({ material }: { material: Material }) {
  const [open, setOpen] = useState(false);
  const toOrder = toOrderOf(material);
  const needs = needsOf(material);
  const quantity = (value: number) => `${amount(value)} ${material.unit}`;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <>
      <TableRow className="cursor-pointer" aria-expanded={open} onClick={() => setOpen(!open)}>
        <TableCell className="pl-4 font-medium">
          <span className="inline-flex items-center gap-2">
            <Chevron className="size-4 text-muted-foreground" />
            {material.name}
          </span>
        </TableCell>
        <TableCell className="py-1">
          <Allocation demand={material.inUse} stock={material.onHand} size={40} />
        </TableCell>
        <TableCell className="text-right tabular-nums">{quantity(material.onHand)}</TableCell>
        <TableCell className="text-right tabular-nums">{quantity(material.inUse)}</TableCell>
        <TableCell className="text-right tabular-nums">{quantity(neededOf(material))}</TableCell>
        <TableCell className="pr-4 text-right font-medium text-destructive tabular-nums">
          {toOrder > 0 ? quantity(toOrder) : ""}
        </TableCell>
      </TableRow>
      {open && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={6} className="pt-0 pb-3 pl-10">
            <ul className="flex max-w-xs flex-col gap-1 text-muted-foreground">
              {needs.map(({ bucket, quantity: need }) => (
                <li key={bucket.bucketId} className="flex justify-between">
                  <span>{bucket.name}</span>
                  <span className="text-foreground tabular-nums">{quantity(need)}</span>
                </li>
              ))}
              {needs.length === 0 && <li>Nijedna narudžba ga ne traži.</li>}
            </ul>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

function BucketCard({ bucket }: { bucket: Bucket }) {
  const shape = shapeOf(bucket.tileId);
  const shares = sharesOf(bucket);
  const demand = demandOf(bucket);
  const have = shares.reduce((sum, share) => sum + share.have, 0);
  const making = shares.reduce((sum, share) => sum + share.making, 0);
  const missing = demand - have - making;
  return (
    <Collapsible render={<Card />}>
      <CardHeader>
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-lg bg-muted [&_path]:fill-none [&_path]:stroke-current [&_path]:stroke-[1.2px] [&_path]:[stroke-linejoin:round] [&_path]:[vector-effect:non-scaling-stroke] [&_path:first-child]:fill-white [&_svg]:outline-none">
            {shape && (
              <ShapeOutline shape={shape} scale={36 / Math.max(shape.width, shape.height)} />
            )}
          </span>
          <div className="grid gap-0.5">
            <CardTitle>{bucket.name}</CardTitle>
            <CardDescription>{bucket.size}</CardDescription>
          </div>
        </div>
        <CardAction>
          <CollapsibleTrigger
            render={<Button variant="ghost" size="icon-sm" aria-label="Narudžbe" />}
          >
            <ChevronDown className="transition-transform group-data-[panel-open]/button:rotate-180" />
          </CollapsibleTrigger>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <dl className="flex gap-6">
            <Tally label="Na stanju" value={bucket.onHand} />
            <Tally label="U izradi" value={bucket.inProgress} />
            <Tally label="Traženo" value={demand} />
            <Tally label="Još izraditi" value={missing} missing={missing > 0} />
          </dl>
          <Allocation demand={demand} stock={bucket.onHand + bucket.inProgress} />
        </div>
        <CollapsibleContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Klijent</TableHead>
                <TableHead className="text-right">Traženo</TableHead>
                <TableHead className="text-right">Na stanju</TableHead>
                <TableHead className="text-right">U izradi</TableHead>
                <TableHead className="text-right">Još izraditi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shares.map(({ order, have, making, missing }) => (
                <TableRow key={order.orderId}>
                  <TableCell>{order.customer}</TableCell>
                  <TableCell className="text-right">{order.pieces}</TableCell>
                  <TableCell className="text-right">{have}</TableCell>
                  <TableCell className="text-right">{making}</TableCell>
                  <TableCell className={missing > 0 ? "text-right text-destructive" : "text-right"}>
                    {missing}
                  </TableCell>
                </TableRow>
              ))}
              {shares.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground">
                    Nema narudžbi.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CollapsibleContent>
      </CardContent>
    </Collapsible>
  );
}

function Tally({ label, value, missing }: { label: string; value: number; missing?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={missing ? "text-xl text-destructive tabular-nums" : "text-xl tabular-nums"}>
        {value}
      </dd>
    </div>
  );
}
