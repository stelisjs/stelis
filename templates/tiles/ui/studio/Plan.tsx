import { cn } from "cn";
import { GripVertical, SlidersHorizontal, TreePalm } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import { clampToPlan, isoOf } from "./calendarTasks.ts";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "./components/ui/card.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Input } from "./components/ui/input.tsx";
import { Label } from "./components/ui/label.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/ui/tooltip.tsx";
import {
  dayOf,
  daysOf,
  defaultDaysOf,
  endOf,
  isHandWork,
  leavesOf,
  ORDERS,
  PEOPLE_NAMES,
  PLAN_DAYS,
  planFor,
  prioritised,
  short,
  skillsOf,
  spanOf,
  startOf,
  STATIONS,
  STEPS,
  stepOf,
  stepsOf,
  type OrderSettings,
  type PlanOrder,
  type PlanSettings,
  type Step,
  type StepId,
} from "./productionMock.ts";
import { PlanChart } from "./PlanChart.tsx";
import { useCommands, useStore } from "./store.ts";
import { Swatch } from "./Swatch.tsx";

const BAR_LABELS: Record<StepId, string> = {
  form: "Oblikovanje",
  cut: "Rezanje",
  dry: "Sušenje",
  biskvit: "Biskvit",
  glaze: "Glaziranje",
  paint: "Oslikavanje",
  glazura: "Glazura",
  ship: "Isporuka",
};

const duration = (days: number) => `${days} d`;
const dayFrom = (iso: string) => clampToPlan(dayOf(new Date(iso)));
const nameOf = (stationId: string) =>
  STATIONS.find((station) => station.stationId === stationId)!.name;

const segmentStyle = (step: Step, colour: string): CSSProperties =>
  isHandWork(step)
    ? { background: colour, color: "white" }
    : step.firing
      ? {
          background: `repeating-linear-gradient(135deg, color-mix(in srgb, ${colour} 33%, transparent) 0 4px, transparent 4px 8px)`,
          color: colour,
        }
      : {
          background: `color-mix(in srgb, ${colour} ${step.stepId === "dry" ? 18 : 45}%, var(--card))`,
          color: colour,
        };

export function Plan() {
  const vjestine = useStore((state) => state.zaposlenici.vjestine);
  const skills = useMemo(() => skillsOf(vjestine), [vjestine]);
  const settings = useStore((state) => state.planSettings);
  const { ChangePlanSettings } = useCommands();
  const godisnji = useStore((state) => state.zaposlenici.godisnji);
  const leaves = useMemo(() => leavesOf(godisnji), [godisnji]);
  const plan = useMemo(
    () => planFor(ORDERS, skills, settings, leaves),
    [skills, settings, leaves],
  );
  const unhindered = useMemo(
    () => planFor(ORDERS, skills, settings, []),
    [skills, settings],
  );
  const orders = prioritised(ORDERS, settings);
  const [editing, setEditing] = useState<string | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const dropped = () => {
    setDragging(null);
    setOver(null);
  };

  const change = (next: Partial<PlanSettings>) =>
    ChangePlanSettings({ settings: { ...settings, ...next } });
  const changeOrder = (orderId: string, patch: Partial<OrderSettings>) =>
    change({
      orders: {
        ...settings.orders,
        [orderId]: { ...settings.orders[orderId], ...patch },
      },
    });
  const move = (index: number, by: number) => {
    const priority = orders.map((order) => order.orderId);
    const [moved] = priority.splice(index, 1);
    priority.splice(index + by, 0, moved!);
    change({ priority });
  };

  return (
    <TooltipProvider>
      <Card className="pb-0">
        <CardHeader>
          <CardTitle>Narudžbe po prioritetu</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Prioritet</TableHead>
                <TableHead>Klijent</TableHead>
                <TableHead>Pločica</TableHead>
                <TableHead>Početak</TableHead>
                <TableHead>Procjena</TableHead>
                <TableHead>Rok</TableHead>
                <TableHead className="w-2/5 pr-4">Koraci</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order, index) => {
                const shipping = plan.shippingOf(order);
                const late = plan.lateBy(order);
                const stuck = plan.unstaffed.find(
                  (entry) => entry.orderId === order.orderId,
                );
                const unhinderedShipping = unhindered.shippingOf(order);
                const delay =
                  shipping && unhinderedShipping
                    ? endOf(shipping) - endOf(unhinderedShipping)
                    : 0;
                const crew = new Set(
                  plan.pathOf(order.orderId).map((bar) => bar.person),
                );
                const away =
                  delay > 0
                    ? leaves.filter(
                        (leave) =>
                          crew.has(leave.person) &&
                          leave.from <= endOf(shipping!) &&
                          startOf(order, settings) <= leave.to,
                      )
                    : [];
                const open = editing === order.orderId;
                const target =
                  over === index && dragging !== null && dragging !== index;
                return [
                  <TableRow
                    key={order.orderId}
                    onDragOver={(event) => {
                      if (dragging === null) {
                        return;
                      }
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setOver(index);
                    }}
                    onDragLeave={() => over === index && setOver(null)}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (dragging !== null && dragging !== index) {
                        move(dragging, index - dragging);
                      }
                      dropped();
                    }}
                    className={cn(
                      open && "border-b-0",
                      dragging === index && "opacity-40",
                      target &&
                        (dragging < index
                          ? "shadow-[inset_0_-2px_0_0_var(--primary)]"
                          : "shadow-[inset_0_2px_0_0_var(--primary)]"),
                    )}
                  >
                    <TableCell className="pl-4">
                      <span className="inline-flex items-center gap-1">
                        <span
                          className={cn(
                            "w-4 text-right tabular-nums transition-opacity",
                            dragging !== null && "opacity-0",
                          )}
                        >
                          {index + 1}
                        </span>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          className="cursor-grab active:cursor-grabbing"
                          aria-label={`${order.customer}: premjesti`}
                          title="Povuci ili pomakni strelicama"
                          draggable
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData(
                              "text/plain",
                              order.orderId,
                            );
                            event.dataTransfer.setDragImage(
                              event.currentTarget.closest("tr")!,
                              0,
                              0,
                            );
                            setDragging(index);
                          }}
                          onDragEnd={dropped}
                          onKeyDown={(event) => {
                            const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
                            if (
                              !by ||
                              index + by < 0 ||
                              index + by >= orders.length
                            ) {
                              return;
                            }
                            event.preventDefault();
                            move(index, by);
                          }}
                        >
                          <GripVertical />
                        </Button>
                      </span>
                    </TableCell>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-2">
                        <Swatch colour={order.colour} />
                        {order.customer}
                      </span>
                    </TableCell>
                    <TableCell>
                      {order.tile}, {order.pieces} kom
                    </TableCell>
                    <TableCell>
                      <Input
                        type="date"
                        aria-label={`${order.customer}: početak`}
                        className="w-36"
                        min={isoOf(1)}
                        max={isoOf(PLAN_DAYS)}
                        value={isoOf(startOf(order, settings))}
                        onChange={(event) =>
                          event.target.value &&
                          changeOrder(order.orderId, {
                            start: dayFrom(event.target.value),
                          })
                        }
                      />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <span className="inline-flex items-center gap-2">
                        {shipping ? short(endOf(shipping)) : "—"}
                        {away.length > 0 && (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <TreePalm
                                  aria-label="Godišnji tijekom izrade"
                                  className="size-4 text-muted-foreground"
                                />
                              }
                            />
                            <TooltipContent className="grid gap-0.5">
                              {away.map((leave) => (
                                <span key={`${leave.person}-${leave.from}`}>
                                  {PEOPLE_NAMES[leave.person]} ·{" "}
                                  {spanOf(leave.from, leave.to)}
                                </span>
                              ))}
                              <span>Isporuka {duration(delay)} kasnije</span>
                            </TooltipContent>
                          </Tooltip>
                        )}
                        {late > 0 && (
                          <Badge variant="destructive">
                            kasni {duration(late)}
                          </Badge>
                        )}
                        {stuck && (
                          <Badge variant="destructive">
                            nema tko: {nameOf(stuck.stationId).toLowerCase()}
                          </Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {short(order.promisedDay)}
                    </TableCell>
                    <TableCell className="pr-4">
                      <div className="flex items-center gap-2">
                        <StepBar order={order} settings={settings} />
                        <Button
                          size="icon-xs"
                          variant={open ? "secondary" : "ghost"}
                          aria-label={`${order.customer}: uredi korake`}
                          aria-expanded={open}
                          onClick={() =>
                            setEditing(open ? null : order.orderId)
                          }
                        >
                          <SlidersHorizontal />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>,
                  open && (
                    <TableRow
                      key={`${order.orderId}-steps`}
                      className="bg-muted/40"
                    >
                      <TableCell colSpan={7} className="px-4 py-3">
                        <StepEditor
                          order={order}
                          settings={settings}
                          onChange={(patch) =>
                            changeOrder(order.orderId, patch)
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ),
                ];
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <PlanChart />
    </TooltipProvider>
  );
}

function StepBar({
  order,
  settings,
}: {
  order: PlanOrder;
  settings: PlanSettings;
}) {
  const steps = stepsOf(order, settings).map((stepId) => ({
    step: stepOf(stepId),
    days: daysOf(order, stepId, settings),
    standard: defaultDaysOf(order, stepId),
  }));
  const total = steps.reduce((sum, { days }) => sum + days, 0);
  return (
    <>
      <div
        role="img"
        aria-label={steps
          .map(({ step, days }) => `${step.name} ${duration(days)}`)
          .join(", ")}
        className="flex h-6 min-w-56 flex-1 gap-px overflow-hidden rounded-sm"
      >
        {steps.map(({ step, days, standard }) => {
          const label = BAR_LABELS[step.stepId];
          return (
            <Tooltip key={step.stepId}>
              <TooltipTrigger
                render={
                  <div
                    className="@container grid min-w-0 place-content-center overflow-hidden text-[10px] font-medium whitespace-nowrap"
                    style={{
                      width: `${(days / total) * 100}%`,
                      ...segmentStyle(step, order.colour),
                    }}
                  />
                }
              >
                <span
                  className={cn(
                    "hidden",
                    label.length <= 7
                      ? "@[3.25rem]:inline"
                      : "@[4.75rem]:inline",
                  )}
                >
                  {label}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {step.name} · {duration(days)}
                {days !== standard && ` (zadano ${duration(standard)})`}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
      <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
        {duration(total)}
      </span>
    </>
  );
}

function StepEditor({
  order,
  settings,
  onChange,
}: {
  order: PlanOrder;
  settings: PlanSettings;
  onChange: (patch: Partial<OrderSettings>) => void;
}) {
  const steps = stepsOf(order, settings);
  const overrides = settings.orders[order.orderId]?.days ?? {};
  const toggle = (stepId: StepId, included: boolean) =>
    onChange({
      steps: STEPS.map((step) => step.stepId).filter((candidate) =>
        candidate === stepId ? included : steps.includes(candidate),
      ),
    });
  const setDays = (stepId: StepId, value: string) => {
    const { [stepId]: _, ...rest } = overrides;
    onChange({
      days:
        value === ""
          ? rest
          : { ...rest, [stepId]: Math.max(1, Math.round(+value)) },
    });
  };
  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        Što se radi za ovu narudžbu i koliko dana. Prazno polje znači zadano
        trajanje iz količine i vrste pločice.
      </p>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {STEPS.map((step) => {
          const included = steps.includes(step.stepId);
          return (
            <div key={step.stepId} className="grid gap-1">
              <Label className="h-7 cursor-pointer font-normal">
                <Checkbox
                  checked={included}
                  onCheckedChange={(checked) =>
                    toggle(step.stepId, checked === true)
                  }
                />
                {step.name}
              </Label>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={1}
                  className="w-16"
                  aria-label={`${order.customer}: ${step.name}, dana`}
                  disabled={!included}
                  placeholder={String(defaultDaysOf(order, step.stepId))}
                  value={overrides[step.stepId] ?? ""}
                  onChange={(event) => setDays(step.stepId, event.target.value)}
                />
                <span className="text-xs text-muted-foreground">d</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
