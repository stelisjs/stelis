import { z } from "zod";
import {
  dateOf,
  endOf,
  isWeekend,
  ORDERS,
  orderOf,
  PEOPLE_NAMES,
  PLAN_DAYS,
  planFor,
  SHIPPING,
  type Leave,
  type PlanOrder,
  type PlanSettings,
  type Skills,
} from "./productionMock.ts";

export const Kind = z.enum([
  "form",
  "cut",
  "dry",
  "kiln",
  "glaze",
  "paint",
  "ship",
  "deadline",
]);
export type Kind = z.infer<typeof Kind>;

export const KINDS: { kind: Kind; name: string }[] = [
  { kind: "form", name: "Oblikovanje" },
  { kind: "cut", name: "Rezanje" },
  { kind: "dry", name: "Sušenje" },
  { kind: "kiln", name: "Pečenje" },
  { kind: "glaze", name: "Glaziranje" },
  { kind: "paint", name: "Oslikavanje" },
  { kind: "ship", name: "Isporuka" },
  { kind: "deadline", name: "Rok" },
];

const GENERAL = "general";
export const WHO = [
  GENERAL,
  ...PEOPLE_NAMES.map((_, person) => `person-${person}`),
];
export const WHO_NAMES = ["Opće", ...PEOPLE_NAMES];

export const HiddenTasks = z.object({
  who: z.array(z.string()),
  orders: z.array(z.string()),
  calendars: z.array(z.string()),
});
export type HiddenTasks = z.infer<typeof HiddenTasks>;

export const nothingHidden: HiddenTasks = {
  who: [],
  orders: [],
  calendars: [],
};
export const anyHidden = (hidden: HiddenTasks) =>
  Object.values(hidden).some((values) => values.length > 0);

export interface Task {
  key: string;
  order: PlanOrder;
  kind: Kind;
  title: string;
  start: number;
  end: number;
  person?: number;
  late: number;
}

export function tasksOf(
  skills: Skills,
  settings: PlanSettings,
  leaves: Leave[],
): Task[] {
  const plan = planFor(ORDERS, skills, settings, leaves);
  const work = plan.bars.map((bar): Task => {
    const order = orderOf(bar);
    const kind = Kind.parse(bar.stationId);
    return {
      key: `${bar.orderId}-${bar.stationId}-${bar.start}`,
      order,
      kind,
      title:
        bar.firing === "biskvit"
          ? "Biskvitno pečenje"
          : bar.firing === "glazura"
            ? "Glazurno pečenje"
            : KINDS.find((entry) => entry.kind === kind)!.name,
      start: bar.start,
      end: endOf(bar),
      person: bar.person,
      late: bar.stationId === SHIPPING ? plan.lateBy(order) : 0,
    };
  });
  const deadlines = ORDERS.map((order): Task => ({
    key: `${order.orderId}-deadline`,
    order,
    kind: "deadline",
    title: "Rok",
    start: order.promisedDay,
    end: order.promisedDay,
    late: plan.lateBy(order),
  }));
  return [...work, ...deadlines];
}

const whoOf = (task: Task) =>
  task.person === undefined ? GENERAL : `person-${task.person}`;

export const isShown = (task: Task, hidden: HiddenTasks) =>
  !hidden.who.includes(whoOf(task)) &&
  !hidden.orders.includes(task.order.orderId);

const worksOn = (task: Task, day: number) =>
  task.start <= day &&
  day <= task.end &&
  (task.person === undefined || !isWeekend(day));

export const stretchesOf = (task: Task) => {
  const stretches: { start: number; end: number }[] = [];
  for (let day = task.start; day <= task.end; day++) {
    if (!worksOn(task, day)) {
      continue;
    }
    const last = stretches.at(-1);
    if (last && last.end === day - 1) {
      last.end = day;
    } else {
      stretches.push({ start: day, end: day });
    }
  }
  return stretches;
};

export const isoOf = (day: number) => dateOf(day).toISOString().slice(0, 10);
export const clampToPlan = (day: number) =>
  Math.min(PLAN_DAYS, Math.max(1, day));
