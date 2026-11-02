import { z } from "zod";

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

const PLAN_EPOCH = Date.UTC(2026, 9, 5);
const DAY_MS = 86_400_000;

export const PLAN_DAYS = 91;
export const dateOf = (day: number) => new Date(PLAN_EPOCH + (day - 1) * DAY_MS);
export const dayOf = (date: Date) => Math.floor((date.getTime() - PLAN_EPOCH) / DAY_MS) + 1;

export const todayDay = () => dayOf(new Date());

export const isWeekend = (day: number) => [0, 6].includes(dateOf(day).getUTCDay());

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
  colour: string,
  finish: Finish,
): PlanOrder => ({
  orderId,
  customer,
  tile,
  areaSqm,
  pieces,
  finish,
  dryingDays: DRYING_DAYS_BY_TILE[tile] ?? 8,
  colour,
  placedDay,
  promisedDay: placedDay + LEAD_DAYS,
});

export const ORDERS: PlanOrder[] = [
  order("maric", "Marić", "Arabesque", 4, 260, 1, "#c2603f", "sprej"),
  order("horvat", "Horvat", "Linea", 3, 1800, 2, "#3f6fb5", "sprej"),
  order("kovac", "Kovač", "Wave", 2, 84, 8, "#5b8a4e", "oslikano"),
  order("babic", "Babić", "Fish scale", 5, 450, 10, "#8e5ea2", "kist"),
];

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

const PIECES_PER_DAY: Record<SkillId, number> = { form: 400, cut: 350, glaze: 400, paint: 240 };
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
  name: string;
  stations: string[];
}

export const SKILLS: Skill[] = [
  { skillId: "form", name: "Oblikovanje", stations: ["form"] },
  { skillId: "cut", name: "Rezanje", stations: ["cut"] },
  { skillId: "glaze", name: "Glaziranje", stations: ["glaze"] },
  { skillId: "paint", name: "Oslikavanje", stations: ["paint"] },
];

export const Skills = z.array(z.array(SkillId));
export type Skills = z.infer<typeof Skills>;

export const DEFAULT_SKILLS: Skills = [
  ["glaze", "paint"],
  ["form", "cut"],
];

export const skillOf = (stationId: string) =>
  SKILLS.find((skill) => skill.stations.includes(stationId))?.skillId;

export const canWork = (skills: Skills, person: number, stationId: string) => {
  const skill = skillOf(stationId);
  return skill !== undefined && (skills[person] ?? []).includes(skill);
};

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
  for (let day = start; days.length < count; day++) if (isWorkday(day)) days.push(day);
  return days;
};

const daysFor = (pieces: number, rate: number) => Math.ceil(pieces / rate);

const byStart = (a: Bar, b: Bar) => a.start - b.start;

export const endOf = (bar: Bar) => bar.start + bar.days - 1;

export const short = (day: number) =>
  dateOf(day).toLocaleDateString("hr-HR", { day: "numeric", month: "numeric", timeZone: "UTC" });
export const full = (day: number) => dateOf(day).toLocaleDateString("hr-HR", { timeZone: "UTC" });
export const spanOf = (start: number, end: number) =>
  start === end ? full(start) : `${short(start)} – ${full(end)}`;

export const orderOf = (bar: Bar) => ORDERS.find((plan) => plan.orderId === bar.orderId)!;

export const stationOf = (bar: Bar) =>
  STATIONS.find((station) => station.stationId === bar.stationId)!;

export function planFor(orders: PlanOrder[], skills: Skills): Plan {
  const taken = new Map<string, Set<number>>();
  const busy = CREW.map(() => new Set<number>());
  const bars: Bar[] = [];
  const unstaffed: Unstaffed[] = [];
  const free = (stationId: string, day: number) => !taken.get(stationId)?.has(day);
  const take = (stationId: string, days: number[]) => {
    const set = taken.get(stationId) ?? new Set<number>();
    for (const day of days) set.add(day);
    taken.set(stationId, set);
  };
  const qualified = (stationId: string) =>
    CREW.map((_, person) => person).filter((person) => canWork(skills, person, stationId));

  const crewFor = (stations: string[], days: number[]) => {
    const used = new Set<number>();
    const persons: number[] = [];
    for (const station of stations) {
      const person = qualified(station).find(
        (person) => !used.has(person) && days.every((day) => !busy[person]!.has(day)),
      );
      if (person === undefined) return undefined;
      used.add(person);
      persons.push(person);
    }
    return persons;
  };

  const workSlot = (from: number, count: number, stations: string[]) => {
    if (stations.some((station) => qualified(station).length === 0)) return undefined;
    for (let start = from; start < from + SEARCH_LIMIT; start++) {
      if (!isWorkday(start)) continue;
      const days = workdays(start, count);
      if (!days.every((day) => stations.every((station) => free(station, day)))) continue;
      const persons = crewFor(stations, days);
      if (persons) return { days, persons };
    }
    return undefined;
  };

  const kilnSlot = (from: number) => {
    for (let start = from; ; start++) {
      const days = Array.from({ length: FIRING_DAYS }, (_, i) => start + i);
      const kiln = KILNS.find((kiln) => days.every((day) => free(kiln, day)));
      if (kiln) return { kiln, days };
    }
  };

  const handWork = (plan: PlanOrder, stations: string[], from: number, count: number) => {
    const slot = workSlot(from, count, stations);
    if (!slot) {
      unstaffed.push({ orderId: plan.orderId, stationId: stations[0]! });
      return undefined;
    }
    const { days, persons } = slot;
    const start = days[0]!;
    const end = days.at(-1)!;
    stations.forEach((station, index) => {
      const person = persons[index]!;
      take(station, days);
      for (const day of days) busy[person]!.add(day);
      bars.push({
        orderId: plan.orderId,
        stationId: station,
        start,
        days: end - start + 1,
        people: 1,
        person,
      });
    });
    return end + 1;
  };

  const firing = (plan: PlanOrder, from: number, kind: Firing) => {
    const { kiln, days } = kilnSlot(from);
    take(kiln, days);
    bars.push({
      orderId: plan.orderId,
      stationId: kiln,
      start: days[0]!,
      days: FIRING_DAYS,
      people: 0,
      firing: kind,
    });
    return days.at(-1)! + 1;
  };

  for (const plan of [...orders].sort((a, b) => a.placedDay - b.placedDay)) {
    let t = handWork(plan, ["form"], plan.placedDay, daysFor(plan.pieces, PIECES_PER_DAY.form));
    if (t === undefined) continue;
    t = handWork(plan, ["cut"], t, daysFor(plan.pieces, PIECES_PER_DAY.cut));
    if (t === undefined) continue;

    bars.push({
      orderId: plan.orderId,
      stationId: DRYING,
      start: t,
      days: plan.dryingDays,
      people: 0,
    });
    t += plan.dryingDays;

    t = firing(plan, t, "biskvit");
    t =
      plan.finish === "oslikano"
        ? handWork(plan, ["paint"], t, daysFor(plan.pieces, PIECES_PER_DAY.paint))
        : handWork(plan, ["glaze"], t, daysFor(plan.pieces, PIECES_PER_DAY.glaze));
    if (t === undefined) continue;
    t = firing(plan, t, "glazura");

    bars.push({
      orderId: plan.orderId,
      stationId: SHIPPING,
      start: workdays(t, 1)[0]!,
      days: 1,
      people: 0,
    });
  }

  const shippingOf = (order: PlanOrder) =>
    bars.find((bar) => bar.orderId === order.orderId && bar.stationId === SHIPPING);

  return {
    bars,
    unstaffed,
    barsAt: (stationId) => bars.filter((bar) => bar.stationId === stationId).sort(byStart),
    barsFor: (person) => bars.filter((bar) => bar.person === person).sort(byStart),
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
    const lane = lanes.find((lane) => lane.every((other) => endOf(other) < bar.start));
    if (lane) lane.push(bar);
    else lanes.push([bar]);
  }
  return lanes;
};

export const extrasOf = (plan: PlanOrder) =>
  plan.finish === "oslikano"
    ? `ručno oslikana, suši ${plan.dryingDays} d`
    : `glazura ${plan.finish === "sprej" ? "sprejem" : "kistom"}, suši ${plan.dryingDays} d`;
