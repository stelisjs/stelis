import { cn } from "cn";
import { Plus, TreePalm, X } from "lucide-react";
import { useMemo, useState } from "react";
import { clampToPlan, isoOf } from "./calendarTasks.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.tsx";
import { Field, FieldLabel } from "./components/ui/field.tsx";
import { Input } from "./components/ui/input.tsx";
import { NativeSelect } from "./components/ui/native-select.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import {
  CREW,
  dayOf,
  endOf,
  leavesOf,
  ORDERS,
  PLAN_DAYS,
  planFor,
  prioritised,
  short,
  skillsOf,
  todayDay,
  type Leave,
} from "./productionMock.ts";
import { useCommands, useStore } from "./store.ts";
import { Swatch } from "./Swatch.tsx";

const dayFrom = (iso: string) => clampToPlan(dayOf(new Date(iso)));
const shortSpan = (od: string, to: string) =>
  `${short(dayFrom(od))} – ${short(dayFrom(to))}`;

export function CreateMenu() {
  const [leave, setLeave] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
          <Plus />
          Novo
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={() => setLeave(true)}>
            <TreePalm />
            Godišnji
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={leave} onOpenChange={setLeave}>
        <DialogContent>
          <LeaveForm onDone={() => setLeave(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function LeaveForm({ onDone }: { onDone: () => void }) {
  const { OdobriGodisnji } = useCommands();
  const today = isoOf(clampToPlan(todayDay()));
  const [person, setPerson] = useState(0);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [od, do_] = [from, to].sort() as [string, string];
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        OdobriGodisnji({ zaposlenik: CREW[person]!.name, od, do: do_ });
        onDone();
      }}
    >
      <DialogHeader>
        <DialogTitle>Godišnji</DialogTitle>
        <DialogDescription>
          Dani kad netko nije u radioni. Njegov posao tada stoji, a plan pomiče
          sve iza njega.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="leave-person">Osoba</FieldLabel>
        <NativeSelect
          id="leave-person"
          className="w-full"
          value={person}
          onChange={(event) => setPerson(Number(event.target.value))}
        >
          {CREW.map((candidate, index) => (
            <option key={candidate.name} value={index}>
              {candidate.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel htmlFor="leave-from">Od</FieldLabel>
          <Input
            id="leave-from"
            type="date"
            required
            min={isoOf(1)}
            max={isoOf(PLAN_DAYS)}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="leave-to">Do</FieldLabel>
          <Input
            id="leave-to"
            type="date"
            required
            min={isoOf(1)}
            max={isoOf(PLAN_DAYS)}
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </Field>
      </div>
      {od && do_ && (
        <LeaveImpact leave={{ person, from: dayFrom(od), to: dayFrom(do_) }} />
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Odustani
        </Button>
        <Button type="submit">Spremi</Button>
      </DialogFooter>
    </form>
  );
}

function LeaveImpact({ leave: { person, from, to } }: { leave: Leave }) {
  const vjestine = useStore((state) => state.zaposlenici.vjestine);
  const godisnji = useStore((state) => state.zaposlenici.godisnji);
  const settings = useStore((state) => state.planSettings);
  const skills = useMemo(() => skillsOf(vjestine), [vjestine]);
  const leaves = useMemo(() => leavesOf(godisnji), [godisnji]);
  const current = useMemo(
    () => planFor(ORDERS, skills, settings, leaves),
    [skills, settings, leaves],
  );
  const proposed = useMemo(
    () => planFor(ORDERS, skills, settings, [...leaves, { person, from, to }]),
    [skills, settings, leaves, person, from, to],
  );
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Klijent</TableHead>
          <TableHead>Procjena</TableHead>
          <TableHead className="text-right">Kašnjenje</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {prioritised(ORDERS, settings).map((order) => {
          const before = current.shippingOf(order);
          const after = proposed.shippingOf(order);
          const delay = before && after ? endOf(after) - endOf(before) : 0;
          return (
            <TableRow key={order.orderId}>
              <TableCell className="font-medium">
                <span className="inline-flex items-center gap-2">
                  <Swatch colour={order.colour} />
                  {order.customer}
                </span>
              </TableCell>
              <TableCell className="tabular-nums">
                {after ? short(endOf(after)) : "—"}
              </TableCell>
              <TableCell
                className={cn(
                  "text-right tabular-nums",
                  delay > 0 ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {delay > 0 ? `+${delay} d` : "—"}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function LeaveList() {
  const leaves = useStore((state) => state.zaposlenici.godisnji);
  const { OtkaziGodisnji } = useCommands();
  const sorted = Object.values(leaves).sort(
    (a, b) =>
      a.zaposlenik.localeCompare(b.zaposlenik) || a.od.localeCompare(b.od),
  );
  if (sorted.length === 0) {
    return (
      <p className="px-2 py-1 text-xs text-muted-foreground">
        Nitko nije na godišnjem.
      </p>
    );
  }
  return sorted.map((leave) => {
    const span = shortSpan(leave.od, leave.do);
    return (
      <div
        key={leave.godisnjiId}
        className="flex h-8 items-center gap-2 px-2 text-sm"
      >
        <span>{leave.zaposlenik}</span>
        <span className="ml-auto text-xs whitespace-nowrap tabular-nums text-muted-foreground">
          {span}
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={`Otkaži godišnji: ${leave.zaposlenik}, ${span}`}
          onClick={() => OtkaziGodisnji({ godisnjiId: leave.godisnjiId })}
        >
          <X />
        </Button>
      </div>
    );
  });
}
