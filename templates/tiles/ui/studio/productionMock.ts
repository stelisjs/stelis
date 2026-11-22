import { z } from "zod";
import type { Vjestina } from "../../events/schema.ts";
import type { Godisnji } from "../../projections/employees.ts";
import { orderColour } from "./schemes.ts";

export interface PlanOrder {
  orderId: string;
  customer: string;
  tile: string;
  areaSqm: number;
  pieces: number;
  finish: Finish;
  dryingDays: number;
  colour: string;
  placedDay: number;
  promisedDay: number;
}

export interface Station {
  stationId: string;
  name: string;
}

export type Firing = "biskvit" | "glazura";
export type Finish = "sprej" | "kist" | "oslikano";

export interface Bar {
  orderId: string;
  stationId: string;
  start: number;
  days: number;
  people: number;
  person?: number;
  firing?: Firing;
}

const DAY_MS = 86_400_000;
const PLAN_EPOCH = Math.floor(Date.now() / DAY_MS) * DAY_MS;

export const PLAN_DAYS = 91;
export const dateOf = (day: number) =>
  new Date(PLAN_EPOCH + (day - 1) * DAY_MS);
export const dayOf = (date: Date) =>
  Math.floor((date.getTime() - PLAN_EPOCH) / DAY_MS) + 1;

export const todayDay = () => dayOf(new Date());

export const isWeekend = (day: number) =>
  [0, 6].includes(dateOf(day).getUTCDay());

const LEAD_DAYS = 42;

const DRYING_DAYS_BY_TILE: Record<string, number> = {
  Linea: 4,
  Oval: 6,
  Arabesque: 8,
  "Fish scale": 8,
  Module: 10,
  Wave: 12,
};

const order = (
  orderId: string,
  customer: string,
  tile: string,
  areaSqm: number,
  pieces: number,
  placedDay: number,
  finish: Finish,
): Omit<PlanOrder, "colour"> => ({
  orderId,
  customer,
  tile,
  areaSqm,
  pieces,
  finish,
  dryingDays: DRYING_DAYS_BY_TILE[tile] ?? 8,
  placedDay,
  promisedDay: placedDay + LEAD_DAYS,
});

export const ORDERS: PlanOrder[] = [
  order("maric", "Marić", "Arabesque", 4, 260, 1, "sprej"),
  order("horvat", "Horvat", "Linea", 3, 1800, 2, "sprej"),
  order("kovac", "Kovač", "Wave", 2, 84, 8, "oslikano"),
  order("babic", "Babić", "Fish scale", 5, 450, 10, "kist"),
].map((plan, index) => ({ ...plan, colour: orderColour(index) }));

export const STATIONS: Station[] = [
  { stationId: "form", name: "Preša i ekstruder" },
  { stationId: "cut", name: "Stol za rezanje" },
  { stationId: "dry", name: "Police za sušenje" },
  { stationId: "kiln", name: "Peć" },
  { stationId: "glaze", name: "Glaziranje, sprej ili kist" },
  { stationId: "paint", name: "Oslikavanje" },
  { stationId: "ship", name: "Isporuka" },
];

export const SkillId = z.enum(["form", "cut", "glaze", "paint"]);
export type SkillId = z.infer<typeof SkillId>;

const PIECES_PER_DAY: Record<SkillId, number> = {
  form: 400,
  cut: 350,
  glaze: 400,
  paint: 240,
};
const FIRING_DAYS = 2;
const KILNS = ["kiln"];
const SEARCH_LIMIT = 365;

export const SHIPPING = "ship";
export const DRYING = "dry";

export interface Person {
  name: string;
}

export const CREW: Person[] = [{ name: "Lorena" }, { name: "Mihael" }];

export const PEOPLE = CREW.length;
export const PEOPLE_NAMES = CREW.map((person) => person.name);

export interface Skill {
  skillId: SkillId;
  vjestina: Vjestina;
  name: string;
  stations: string[];
}

export const SKILLS: Skill[] = [
  {
    skillId: "form",
    vjestina: "oblikovanje",
    name: "Oblikovanje",
    stations: ["form"],
  },
  { skillId: "cut", vjestina: "rezanje", name: "Rezanje", stations: ["cut"] },
  {
    skillId: "glaze",
    vjestina: "glaziranje",
    name: "Glaziranje",
    stations: ["glaze"],
  },
  {
    skillId: "paint",
    vjestina: "oslikavanje",
    name: "Oslikavanje",
    stations: ["paint"],
  },
];

export type Skills = SkillId[][];

export const skillsOf = (vjestine: Record<string, Vjestina[]>): Skills =>
  CREW.map((person) =>
    SKILLS.filter((skill) =>
      (vjestine[person.name] ?? []).includes(skill.vjestina),
    ).map((skill) => skill.skillId),
  );

export const skillOf = (stationId: string) =>
  SKILLS.find((skill) => skill.stations.includes(stationId))?.skillId;

export const canWork = (skills: Skills, person: number, stationId: string) => {
  const skill = skillOf(stationId);
  return skill !== undefined && (skills[person] ?? []).includes(skill);
};

export const StepId = z.enum([
  "form",
  "cut",
  "dry",
  "biskvit",
  "glaze",
  "paint",
  "glazura",
  "ship",
]);
export type StepId = z.infer<typeof StepId>;

export interface Step {
  stepId: StepId;
  name: string;
  stationId: string;
  firing?: Firing;
}

export const STEPS: Step[] = [
  { stepId: "form", name: "Oblikovanje", stationId: "form" },
  { stepId: "cut", name: "Rezanje", stationId: "cut" },
  { stepId: "dry", name: "Sušenje", stationId: DRYING },
  {
    stepId: "biskvit",
    name: "Biskvitno pečenje",
    stationId: "kiln",
    firing: "biskvit",
  },
  { stepId: "glaze", name: "Glaziranje", stationId: "glaze" },
  { stepId: "paint", name: "Oslikavanje", stationId: "paint" },
  {
    stepId: "glazura",
    name: "Glazurno pečenje",
    stationId: "kiln",
    firing: "glazura",
  },
  { stepId: "ship", name: "Isporuka", stationId: SHIPPING },
];

export const stepOf = (stepId: StepId) =>
  STEPS.find((step) => step.stepId === stepId)!;

export const isHandWork = (step: Step) => skillOf(step.stationId) !== undefined;

export const defaultStepsOf = (order: PlanOrder): StepId[] => {
  const skipped: StepId = order.finish === "oslikano" ? "glaze" : "paint";
  return STEPS.map((step) => step.stepId).filter(
    (stepId) => stepId !== skipped,
  );
};

export const defaultDaysOf = (order: PlanOrder, stepId: StepId) => {
  const step = stepOf(stepId);
  const skill = skillOf(step.stationId);
  if (skill) {
    return daysFor(order.pieces, PIECES_PER_DAY[skill]);
  }
  if (step.firing) {
    return FIRING_DAYS;
  }
  return stepId === "dry" ? order.dryingDays : 1;
};

export interface Leave {
  person: number;
  from: number;
  to: number;
}

export const leavesOf = (godisnji: Record<string, Godisnji>): Leave[] =>
  Object.values(godisnji).flatMap((leave) => {
    const person = PEOPLE_NAMES.indexOf(leave.zaposlenik);
    return person < 0
      ? []
      : [
          {
            person,
            from: dayOf(new Date(leave.od)),
            to: dayOf(new Date(leave.do)),
          },
        ];
  });

export const OrderSettings = z.object({
  start: z.number().int().optional(),
  steps: z.array(StepId).optional(),
  days: z.partialRecord(StepId, z.number().int().positive()).optional(),
});
export type OrderSettings = z.infer<typeof OrderSettings>;

export const PlanSettings = z.object({
  priority: z.array(z.string()),
  orders: z.record(z.string(), OrderSettings),
});
export type PlanSettings = z.infer<typeof PlanSettings>;

const byPlaced = (a: PlanOrder, b: PlanOrder) => a.placedDay - b.placedDay;

export const DEFAULT_PLAN_SETTINGS: PlanSettings = {
  priority: ORDERS.toSorted(byPlaced).map((order) => order.orderId),
  orders: {},
};

export const startOf = (order: PlanOrder, settings: PlanSettings) =>
  settings.orders[order.orderId]?.start ?? order.placedDay;

export const stepsOf = (order: PlanOrder, settings: PlanSettings) =>
  settings.orders[order.orderId]?.steps ?? defaultStepsOf(order);

export const daysOf = (
  order: PlanOrder,
  stepId: StepId,
  settings: PlanSettings,
) =>
  settings.orders[order.orderId]?.days?.[stepId] ??
  defaultDaysOf(order, stepId);

export const prioritised = (orders: PlanOrder[], settings: PlanSettings) => [
  ...settings.priority.flatMap((orderId) =>
    orders.filter((order) => order.orderId === orderId),
  ),
  ...orders
    .filter((order) => !settings.priority.includes(order.orderId))
    .sort(byPlaced),
];

export const onLeave = (leaves: Leave[], person: number, day: number) =>
  leaves.some(
    (leave) => leave.person === person && leave.from <= day && day <= leave.to,
  );

export interface Unstaffed {
  orderId: string;
  stationId: string;
}

export interface Plan {
  bars: Bar[];
  unstaffed: Unstaffed[];
  barsAt: (stationId: string) => Bar[];
  barsFor: (person: number) => Bar[];
  pathOf: (orderId: string) => Bar[];
  shippingOf: (order: PlanOrder) => Bar | undefined;
  lateBy: (order: PlanOrder) => number;
  previousOf: (bar: Bar) => Bar | undefined;
  combinableWith: (bar: Bar) => Bar[];
}

const isWorkday = (day: number) => !isWeekend(day);

const workdays = (start: number, count: number) => {
  const days: number[] = [];
  for (let day = start; days.length < count; day++) {
    if (isWorkday(day)) {
      days.push(day);
    }
  }
  return days;
};

const daysFor = (pieces: number, rate: number) => Math.ceil(pieces / rate);

const byStart = (a: Bar, b: Bar) => a.start - b.start;

export const endOf = (bar: Bar) => bar.start + bar.days - 1;

export const short = (day: number) =>
  dateOf(day).toLocaleDateString("hr-HR", {
    day: "numeric",
    month: "numeric",
    timeZone: "UTC",
  });
export const full = (day: number) =>
  dateOf(day).toLocaleDateString("hr-HR", { timeZone: "UTC" });
export const spanOf = (start: number, end: number) =>
  start === end ? full(start) : `${short(start)} – ${full(end)}`;

export const orderOf = (bar: Bar) =>
  ORDERS.find((plan) => plan.orderId === bar.orderId)!;

export const stationOf = (bar: Bar) =>
  STATIONS.find((station) => station.stationId === bar.stationId)!;

interface Booking {
  bookHand: (stationId: string, from: number, count: number) => Bar | undefined;
  bookKiln: (firing: Firing, from: number, count: number) => Bar;
}

const bookingOf = (skills: Skills, leaves: Leave[]): Booking => {
  const taken = new Map<string, Set<number>>();
  const busy = CREW.map(() => new Set<number>());
  const free = (stationId: string, day: number) =>
    !taken.get(stationId)?.has(day);
  const take = (stationId: string, days: number[]) => {
    const set = taken.get(stationId) ?? new Set<number>();
    for (const day of days) {
      set.add(day);
    }
    taken.set(stationId, set);
  };
  const qualified = (stationId: string) =>
    CREW.map((_, person) => person).filter((person) =>
      canWork(skills, person, stationId),
    );
  const present = (person: number, day: number) =>
    isWorkday(day) && !onLeave(leaves, person, day);

  const shiftFrom = (person: number, start: number, count: number) => {
    const days: number[] = [];
    for (let day = start; days.length < count; day++) {
      if (present(person, day)) {
        days.push(day);
      }
    }
    return days;
  };

  const handSlot = (stationId: string, from: number, count: number) => {
    const persons = qualified(stationId);
    if (persons.length === 0) {
      return undefined;
    }
    for (let start = from; start < from + SEARCH_LIMIT; start++) {
      for (const person of persons) {
        if (!present(person, start)) {
          continue;
        }
        const days = shiftFrom(person, start, count);
        if (
          days.every((day) => free(stationId, day) && !busy[person]!.has(day))
        ) {
          return { days, person };
        }
      }
    }
    return undefined;
  };

  const kilnSlot = (from: number, count: number) => {
    for (let start = from; ; start++) {
      const days = Array.from({ length: count }, (_, i) => start + i);
      const kiln = KILNS.find((kiln) => days.every((day) => free(kiln, day)));
      if (kiln) {
        return { kiln, days };
      }
    }
  };

  return {
    bookHand: (stationId, from, count) => {
      const slot = handSlot(stationId, from, count);
      if (!slot) {
        return undefined;
      }
      take(stationId, slot.days);
      for (const day of slot.days) {
        busy[slot.person]!.add(day);
      }
      const start = slot.days[0]!;
      return {
        orderId: "",
        stationId,
        start,
        days: slot.days.at(-1)! - start + 1,
        people: 1,
        person: slot.person,
      };
    },
    bookKiln: (firing, from, count) => {
      const { kiln, days } = kilnSlot(from, count);
      take(kiln, days);
      return {
        orderId: "",
        stationId: kiln,
        start: days[0]!,
        days: count,
        people: 0,
        firing,
      };
    },
  };
};

const barFor = (
  booking: Booking,
  step: Step,
  from: number,
  count: number,
): Bar | undefined => {
  if (step.firing) {
    return booking.bookKiln(step.firing, from, count);
  }
  if (isHandWork(step)) {
    return booking.bookHand(step.stationId, from, count);
  }
  if (step.stationId === DRYING) {
    return {
      orderId: "",
      stationId: DRYING,
      start: from,
      days: count,
      people: 0,
    };
  }
  const days = workdays(from, count);
  return {
    orderId: "",
    stationId: step.stationId,
    start: days[0]!,
    days: days.at(-1)! - days[0]! + 1,
    people: 0,
  };
};

export function planFor(
  orders: PlanOrder[],
  skills: Skills,
  settings: PlanSettings,
  leaves: Leave[],
): Plan {
  const booking = bookingOf(skills, leaves);
  const bars: Bar[] = [];
  const unstaffed: Unstaffed[] = [];

  for (const order of prioritised(orders, settings)) {
    let t = startOf(order, settings);
    for (const stepId of stepsOf(order, settings)) {
      const step = stepOf(stepId);
      const bar = barFor(booking, step, t, daysOf(order, stepId, settings));
      if (!bar) {
        unstaffed.push({ orderId: order.orderId, stationId: step.stationId });
        break;
      }
      bars.push({ ...bar, orderId: order.orderId });
      t = bar.start + bar.days;
    }
  }

  const shippingOf = (order: PlanOrder) =>
    bars.find(
      (bar) => bar.orderId === order.orderId && bar.stationId === SHIPPING,
    );

  return {
    bars,
    unstaffed,
    barsAt: (stationId) =>
      bars.filter((bar) => bar.stationId === stationId).sort(byStart),
    barsFor: (person) =>
      bars.filter((bar) => bar.person === person).sort(byStart),
    pathOf: (orderId) =>
      bars
        .filter((bar) => bar.orderId === orderId)
        .sort((a, b) => a.start - b.start || endOf(a) - endOf(b)),
    shippingOf,
    lateBy: (order) => {
      const shipping = shippingOf(order);
      return shipping ? Math.max(0, endOf(shipping) - order.promisedDay) : 0;
    },
    previousOf: (bar) =>
      bars
        .filter(
          (other) =>
            other.orderId === bar.orderId &&
            other.start < bar.start &&
            other.stationId !== bar.stationId,
        )
        .sort((a, b) => endOf(b) - endOf(a))
        .at(0),
    combinableWith: (bar) =>
      bar.firing === "biskvit"
        ? bars.filter(
            (other) =>
              other.firing === "biskvit" &&
              other.orderId !== bar.orderId &&
              other.start <= endOf(bar) + 1 &&
              endOf(other) >= bar.start - 1,
          )
        : [],
  };
}

export const lanesOf = (bars: Bar[]): Bar[][] => {
  const lanes: Bar[][] = [];
  for (const bar of bars) {
    const lane = lanes.find((lane) =>
      lane.every((other) => endOf(other) < bar.start),
    );
    if (lane) {
      lane.push(bar);
    } else {
      lanes.push([bar]);
    }
  }
  return lanes;
};
