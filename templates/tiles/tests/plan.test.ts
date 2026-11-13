import { describe, expect, test } from "vitest";
import {
  DEFAULT_PLAN_SETTINGS,
  endOf,
  ORDERS,
  planFor,
  type Leave,
  type PlanSettings,
  type Skills,
} from "../ui/studio/productionMock.ts";

const DEFAULT_SKILLS: Skills = [
  ["glaze", "paint"],
  ["form", "cut"],
];

const orderNamed = (orderId: string) => ORDERS.find((order) => order.orderId === orderId)!;
const shipDay = (settings: PlanSettings, orderId: string, leaves: Leave[] = []) =>
  endOf(planFor(ORDERS, DEFAULT_SKILLS, settings, leaves).shippingOf(orderNamed(orderId))!);
const barOf = (orderId: string, stationId: string, leaves: Leave[] = []) =>
  planFor(ORDERS, DEFAULT_SKILLS, DEFAULT_PLAN_SETTINGS, leaves).bars.find(
    (bar) => bar.orderId === orderId && bar.stationId === stationId,
  )!;

describe("the production plan", () => {
  test("ships every order with the default settings", () => {
    const plan = planFor(ORDERS, DEFAULT_SKILLS, DEFAULT_PLAN_SETTINGS, []);
    expect(plan.unstaffed).toEqual([]);
    for (const order of ORDERS) {
      expect(plan.shippingOf(order)).toBeDefined();
    }
  });

  test("ships an order sooner once it is first in priority", () => {
    const first: PlanSettings = {
      ...DEFAULT_PLAN_SETTINGS,
      priority: ["babic", "maric", "horvat", "kovac"],
    };
    expect(shipDay(first, "babic")).toBeLessThan(shipDay(DEFAULT_PLAN_SETTINGS, "babic"));
    expect(shipDay(first, "horvat")).toBeGreaterThan(shipDay(DEFAULT_PLAN_SETTINGS, "horvat"));
  });

  test("stretches a step around the days its person is on leave", () => {
    const forming = barOf("horvat", "form");
    const leaves = [{ person: forming.person!, from: forming.start + 1, to: forming.start + 2 }];
    const stretched = barOf("horvat", "form", leaves);
    expect(stretched.start).toBe(forming.start);
    expect(endOf(stretched)).toBeGreaterThan(endOf(forming));
    expect(shipDay(DEFAULT_PLAN_SETTINGS, "horvat", leaves)).toBeGreaterThan(
      shipDay(DEFAULT_PLAN_SETTINGS, "horvat"),
    );
  });

  test("follows the order's own steps, days and start", () => {
    const tuned: PlanSettings = {
      ...DEFAULT_PLAN_SETTINGS,
      orders: {
        kovac: { start: 20, steps: ["form", "dry", "biskvit", "ship"], days: { dry: 3 } },
      },
    };
    const plan = planFor(ORDERS, DEFAULT_SKILLS, tuned, []);
    const path = plan.pathOf("kovac");
    expect(path.map((bar) => bar.stationId)).toEqual(["form", "dry", "kiln", "ship"]);
    expect(path[0]!.start).toBeGreaterThanOrEqual(20);
    expect(path[1]!.days).toBe(3);
  });
});
